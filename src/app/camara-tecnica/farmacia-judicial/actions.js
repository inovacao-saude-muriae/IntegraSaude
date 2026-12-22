// src/app/camara-tecnica/farmacia-judicial/actions.js
"use server";

import {
  requireAdminModulo,
  requireAcessoModulo,
  requirePermissao,
  requireUsuarioAutenticado,
} from "@/lib/auth";
import { intervaloDePeriodo, intervaloDoAno } from "@/lib/datas/diaLocal";
import { MODULOS } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { exigirPessoaAptaParaVinculo } from "@/lib/situacaoPessoaGuard";
import { registrarAuditoria } from "@/lib/audit";
import { normalizarNomeCaixaAlta } from "@/lib/nomeCaixaAlta";
import { revalidatePath } from "next/cache";
import { normalizarCpfChave } from "@/lib/cpf";

// Helper para converter tipos especiais do Prisma (BigInt/Dates) para objetos JS simples
function serializeData(data) {
  return JSON.parse(JSON.stringify(data));
}

// ==========================================
// 1. PACIENTES JUDICIAIS
// ==========================================
export async function getPacientesJudiciais() {
  try {
    await requireAcessoModulo(MODULOS.FARMACIA);
    const rows = await prisma.$queryRaw`
      SELECT 
        pfj.numero_pasta AS "numeroPasta",
        pfj.numero_processo AS "numeroProcesso",
        pfj.status AS status,
        pfj.justificativa_inativacao AS "justificativaInativacao",
        p.cpf AS cpf,
        p.cns AS cns,
        p.nome_completo AS "patientName",
        p.nome_mae AS "motherName",
        p.telefone AS telefone,
        TO_CHAR(p.data_nascimento, 'YYYY-MM-DD') AS "dataNascimento",
        COALESCE(
          (
            SELECT STRING_AGG(CONCAT(m.nome, ' (', m.dosagem, ') - Qtd: ', tp.qtd_prescrita_mensal), '; ')
            FROM public.farmacia_tratamentos_pacientes tp
            JOIN public.farmacia_medicamentos m ON tp.medicamento_id = m.id
            WHERE tp.paciente_pasta = pfj.numero_pasta AND tp.ativo = true
          ),
          'Sem medicamentos cadastrados'
        ) AS "medicamentosTratamento"
      FROM public.farmacia_pacientes pfj
      JOIN public.pessoa p ON pfj.pessoa_cpf = p.cpf
      ORDER BY p.nome_completo ASC
    `;
    return serializeData(rows);
  } catch (error) {
    console.error("Erro ao buscar pacientes judiciais:", error);
    return [];
  }
}

// Situação na Farmácia Judicial: OPERACIONAL, independente da Situação
// Cadastral da pessoa (que fica em `pessoa.situacao`). Somente ATIVO/INATIVO.
// Valores legados gravados fora destes dois (ex.: "ÓBITO") são identificados
// separadamente — nunca convertidos automaticamente.
function normalizarStatusPaciente(status) {
  return (status || "").trim().toUpperCase() === "INATIVO" ? "INATIVO" : "ATIVO";
}

const JUSTIFICATIVA_MIN = 15;
const JUSTIFICATIVA_MAX = 500;

// ── Vínculo pasta ↔ pessoa: a pasta pertence a UMA pessoa ─────────────────
// `farmacia_pacientes.numero_pasta` é a chave da pasta e `pessoa_cpf` é único:
// uma pessoa tem uma pasta, e uma pasta pertence a uma pessoa. Nenhum cadastro
// pode transferir a pasta para outro CPF — tratamentos e dispensações ficariam
// com o titular errado. A proteção é feita aqui, no backend, dentro da
// transação e sob advisory lock da pasta (duas requisições simultâneas com o
// mesmo número não conseguem passar juntas pela checagem).
class ConflitoPastaError extends Error {}

function falhaPasta(mensagem) {
  return new ConflitoPastaError(mensagem);
}

// Converte o número da pasta em chave de advisory lock (inteiro de 32 bits).
function chaveDaPasta(numeroPasta) {
  let h = 0;
  for (const ch of String(numeroPasta)) {
    h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0;
  }
  return h;
}

// Erros de vínculo e de regra de negócio viram mensagem limpa na interface,
// em vez de "erro interno".
function mensagemDeErro(error) {
  if (error instanceof ConflitoPastaError) return error.message;
  const texto = String(error?.message || "");
  if (/^[A-ZÀ-Ú][^\n]{4,240}$/.test(texto)) return texto;
  return "Não foi possível salvar o processo. Tente novamente.";
}

export async function createPacienteJudicial(data) {
  // CPF provisório (T + 10 dígitos) também é uma chave válida de pessoa.
  const cleanCpf = normalizarCpfChave(data.cpf);

  try {
    const user = await requireAdminModulo(MODULOS.FARMACIA);

    if (cleanCpf.length !== 11) {
      throw new Error("Selecione uma pessoa válida (CPF com 11 dígitos).");
    }

    // Situação cadastral (fonte única): validação central, refeita no backend
    // no momento de salvar — pessoa falecida não abre novo acompanhamento.
    await exigirPessoaAptaParaVinculo(cleanCpf, {
      mensagemPessoa:
        "Pessoa não encontrada. Cadastre-a primeiro em Gerenciamento > Pacientes.",
    });

    if (!data.numeroPasta || !data.numeroProcesso) {
      throw new Error("Informe o número da pasta e do processo.");
    }

    // Todo processo NOVO nasce Ativo: a inativação só existe pela edição
    // (aba Consultar Processos → Editar). Validado aqui, no backend.
    const statusDb = "ATIVO";

    const numeroPasta = String(data.numeroPasta).trim();
    const numeroProcesso = String(data.numeroProcesso).trim();

    // Situação ANTERIOR do vínculo (se já existia), apenas para registrar a
    // transição na auditoria.
    const anterior = await prisma.$queryRaw`
      SELECT status FROM public.farmacia_pacientes
      WHERE numero_pasta = ${numeroPasta}
      LIMIT 1
    `;
    const anteriorStatus = (serializeData(anterior)[0]?.status || "").toUpperCase();

    await prisma.$transaction(async (tx) => {
      // Serializa cadastros simultâneos do MESMO número de pasta.
      await tx.$executeRaw`
        SELECT pg_advisory_xact_lock(${chaveDaPasta(numeroPasta)}::bigint)
      `;

      const daPasta = serializeData(await tx.$queryRaw`
        SELECT pessoa_cpf AS "pessoaCpf" FROM public.farmacia_pacientes
        WHERE numero_pasta = ${numeroPasta}
        LIMIT 1
      `)[0];
      const daPessoa = serializeData(await tx.$queryRaw`
        SELECT numero_pasta AS "numeroPasta" FROM public.farmacia_pacientes
        WHERE pessoa_cpf = ${cleanCpf}
        LIMIT 1
      `)[0];

      if (daPasta && daPasta.pessoaCpf !== cleanCpf) {
        // Pasta já vinculada a outro CPF: nunca transfere.
        throw falhaPasta(
          `A pasta ${numeroPasta} já está vinculada a outra pessoa. ` +
            "Cada número de pasta pertence a uma única pessoa e não pode ser " +
            "transferido. Verifique o número informado.",
        );
      }

      if (!daPasta && daPessoa) {
        // A pessoa já tem pasta: não cria uma segunda.
        throw falhaPasta(
          `Esta pessoa já possui a pasta ${daPessoa.numeroPasta} na Farmácia ` +
            "Judicial. Cada pessoa tem uma única pasta; localize-a em " +
            "Consultar Processos.",
        );
      }

      if (daPasta) {
        // Reutilização legítima: mesma pasta, mesmo CPF. Atualiza apenas os
        // dados operacionais — `pessoa_cpf` nunca é reescrito.
        await tx.$executeRaw`
          UPDATE public.farmacia_pacientes
             SET numero_processo = ${numeroProcesso}
           WHERE numero_pasta = ${numeroPasta}
        `;
      } else {
        await tx.$executeRaw`
          INSERT INTO public.farmacia_pacientes (numero_pasta, pessoa_cpf, numero_processo, status, justificativa_inativacao)
          VALUES (${numeroPasta}, ${cleanCpf}, ${numeroProcesso}, ${statusDb}, NULL)
        `;
      }

      await tx.tratamentoPaciente.deleteMany({
        where: { pacientePasta: numeroPasta },
      });

      if (Array.isArray(data.medicamentos) && data.medicamentos.length > 0) {
        for (const med of data.medicamentos) {
          if (med.medicamentoId && med.qtdMensal) {
            const ativo =
              (med.statusMedication || "Ativo").toUpperCase() === "ATIVO";
            await tx.tratamentoPaciente.create({
              data: {
                pacientePasta: numeroPasta,
                medicamentoId: Number(med.medicamentoId),
                qtdPrescritaMensal: Number(med.qtdMensal),
                ativo,
              },
            });
          }
        }
      }
    });

    const rotuloSituacao = statusDb === "INATIVO" ? "Inativo" : "Ativo";

    await registrarAuditoria({
      user,
      acao: "SALVAR",
      modulo: "FARMACIA_JUDICIAL",
      entidade: "PacienteJudicial",
      entidadeId: String(numeroPasta),
      descricao: `Processo da pasta ${numeroPasta} salvo (situação ${rotuloSituacao})`,
      detalhes: {
        campo: "situacao_processo",
        situacao: rotuloSituacao,
        situacaoAnterior: anteriorStatus || null,
        motivoRegistrado: false,
      },
    });

    revalidatePath("/camara-tecnica/farmacia-judicial");
    return { success: true };
  } catch (error) {
    console.error("Erro ao cadastrar paciente judicial:", error);
    return { success: false, error: mensagemDeErro(error) };
  }
}

// Edição do processo (aba Consultar Processos → Editar): dados do processo,
// medicamentos e SITUAÇÃO do processo. Inativar exige justificativa (15–500);
// reativar oculta o campo e PRESERVA o histórico da última inativação.
export async function editarProcessoFarmacia(data) {
  try {
    // Mesma permissão do botão Editar (FARMACIA > Pacientes > editar).
    const user = await requirePermissao(MODULOS.FARMACIA, "pacientes", "editar");

    const pasta = String(data?.numeroPasta || "").trim();
    if (!pasta) throw new Error("Processo não informado.");

    const numeroProcesso = String(data?.numeroProcesso || "").trim();
    if (!numeroProcesso) throw new Error("Informe o número do processo.");

    const atualReg = serializeData(await prisma.$queryRaw`
      SELECT status, justificativa_inativacao AS "justificativaInativacao"
      FROM public.farmacia_pacientes WHERE numero_pasta = ${pasta} LIMIT 1
    `)[0];
    if (!atualReg) throw new Error("Processo não encontrado.");

    const statusAnterior = normalizarStatusPaciente(atualReg.status);
    const status = normalizarStatusPaciente(data?.status);
    const justificativa = String(data?.justificativaInativacao || "").trim();

    // Inativar exige justificativa; um processo que já está inativo sem texto
    // registrado também precisa informá-la.
    const inativandoAgora =
      status === "INATIVO" && statusAnterior !== "INATIVO";
    const inativoSemJustificativa =
      status === "INATIVO" && !atualReg.justificativaInativacao;
    let justificativaDb = atualReg.justificativaInativacao || null;
    if (inativandoAgora || inativoSemJustificativa) {
      if (justificativa.length < JUSTIFICATIVA_MIN) {
        throw new Error(
          "Informe a Justificativa da Inativação (mínimo de 15 caracteres).",
        );
      }
      if (justificativa.length > JUSTIFICATIVA_MAX) {
        throw new Error(
          "A Justificativa da Inativação deve ter no máximo 500 caracteres.",
        );
      }
      justificativaDb = justificativa;
    }

    const medicamentos = Array.isArray(data?.medicamentos) ? data.medicamentos : null;

    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        UPDATE public.farmacia_pacientes
        SET numero_processo = ${numeroProcesso},
            status = ${status},
            justificativa_inativacao = ${justificativaDb}
        WHERE numero_pasta = ${pasta}
      `;

      if (medicamentos) {
        await tx.tratamentoPaciente.deleteMany({ where: { pacientePasta: pasta } });
        for (const med of medicamentos) {
          if (med.medicamentoId && med.qtdMensal) {
            await tx.tratamentoPaciente.create({
              data: {
                pacientePasta: pasta,
                medicamentoId: Number(med.medicamentoId),
                qtdPrescritaMensal: Number(med.qtdMensal),
                ativo: (med.statusMedication || "Ativo").toUpperCase() === "ATIVO",
              },
            });
          }
        }
      }
    });

    // Transição de situação tem ação própria na auditoria.
    const acao =
      statusAnterior !== status
        ? status === "INATIVO"
          ? "DESATIVAR"
          : "REATIVAR"
        : "EDITAR";
    const rotulo = status === "INATIVO" ? "Inativo" : "Ativo";
    const marcaJustificativa =
      inativandoAgora || inativoSemJustificativa
        ? " — justificativa da inativação registrada"
        : "";

    await registrarAuditoria({
      user,
      acao,
      modulo: "FARMACIA_JUDICIAL",
      entidade: "PacienteJudicial",
      entidadeId: pasta,
      descricao:
        statusAnterior !== status
          ? `Situação do processo da pasta ${pasta}: ${statusAnterior} → ${status}${marcaJustificativa}`
          : `Processo da pasta ${pasta} editado (situação ${rotulo})`,
      detalhes: {
        campo: statusAnterior !== status ? "situacao_processo" : "processo",
        numeroProcesso,
        situacao: rotulo,
        situacaoAnterior: statusAnterior,
        motivoRegistrado: Boolean(
          inativandoAgora || inativoSemJustificativa,
        ),
      },
    });

    revalidatePath("/camara-tecnica/farmacia-judicial");
    return { success: true };
  } catch (error) {
    console.error("Erro ao editar processo da Farmácia Judicial:", error);
    return { success: false, error: error.message };
  }
}

// ==========================================
// 2. ESTOQUE E MEDICAMENTOS
// ==========================================
export async function getMedicamentosEEstoque() {
  try {
    await requireAcessoModulo(MODULOS.FARMACIA);
    const rows = await prisma.$queryRaw`
      SELECT 
        lm.id AS "loteId",
        m.id AS "medicamentoId",
        m.nome AS "medicamentoNome",
        m.tipo AS tipo,
        m.dosagem AS dosagem,
        lm.numero_lote AS "numeroLote",
        lm.fornecedor AS fornecedor,
        lm.qtd_inicial AS "qtdInicial",
        lm.valor_unitario AS "valorUnitario",
        TO_CHAR(lm.data_entrada, 'YYYY-MM-DD') AS "dataEntrada",
        TO_CHAR(lm.data_validade, 'YYYY-MM-DD') AS "dataValidade",
        (
          lm.qtd_inicial
          - COALESCE((
              SELECT SUM(dm.qtd_entregue)
              FROM public.farmacia_dispensacoes_medicamentos dm
              WHERE dm.lote_medicamento_id = lm.id
            ), 0)
          - COALESCE((
              SELECT SUM(b.quantidade)
              FROM public.farmacia_baixas_estoque b
              WHERE b.lote_medicamento_id = lm.id
            ), 0)
        )::integer AS "qtdAtual"
      FROM public.farmacia_lotes_medicamentos lm
      JOIN public.farmacia_medicamentos m ON lm.medicamento_id = m.id
      ORDER BY m.nome ASC, lm.data_validade ASC
    `;
    return serializeData(rows);
  } catch (error) {
    console.error("Erro ao buscar estoque de medicamentos:", error);
    return [];
  }
}

export async function getCatalogoMedicamentos() {
  try {
    await requireAcessoModulo(MODULOS.FARMACIA);
    const rows = await prisma.$queryRaw`
      SELECT id, nome, tipo, dosagem, ativo 
      FROM public.farmacia_medicamentos 
      WHERE ativo = true 
      ORDER BY nome ASC
    `;
    return serializeData(rows);
  } catch (error) {
    console.error("Erro ao buscar catálogo de medicamentos:", error);
    return [];
  }
}

export async function getCatalogoCompleto() {
  try {
    await requireAcessoModulo(MODULOS.FARMACIA);
    const rows = await prisma.$queryRaw`
      SELECT id, nome, tipo, dosagem, volume_frasco_ml AS "volumeFrascoMl"
      FROM public.farmacia_medicamentos
      WHERE ativo = true
      ORDER BY nome ASC
    `;
    return serializeData(rows);
  } catch (error) {
    console.error("Erro ao buscar catálogo completo:", error);
    return [];
  }
}

/**
 * Chave de unicidade do catálogo: NOME + CONCENTRAÇÃO.
 * Tipo de apresentação e volume do frasco NÃO entram na comparação.
 * Concentração vazia é um valor válido na chave (vazia = vazia é duplicado).
 */
function normalizarChaveMedicamento(nome, dosagem) {
  const nomeNorm = normalizarNomeCaixaAlta(nome);
  const dosagemNorm = String(dosagem ?? "").replace(/\s+/g, " ").trim().toUpperCase();
  return { nomeNorm, dosagemNorm };
}

/** Mensagem única de conflito (formulário, backend e importação). */
const MSG_MEDICAMENTO_DUPLICADO =
  "Já existe um medicamento cadastrado com este nome e concentração.";

/**
 * Verifica no PostgreSQL se já existe outro medicamento com o mesmo nome e
 * concentração. `ignorarId` exclui o próprio registro na edição.
 */
async function verificarMedicamentoDuplicado(nome, dosagem, ignorarId = null) {
  const { nomeNorm, dosagemNorm } = normalizarChaveMedicamento(nome, dosagem);
  const rows = await prisma.$queryRaw`
    SELECT id
    FROM public.farmacia_medicamentos
    WHERE upper(regexp_replace(btrim(nome), '\s+', ' ', 'g')) = ${nomeNorm}
      AND upper(regexp_replace(btrim(coalesce(dosagem, '')), '\s+', ' ', 'g')) = ${dosagemNorm}
      AND (${ignorarId}::int IS NULL OR id <> ${ignorarId}::int)
    LIMIT 1
  `;
  return rows.length > 0;
}

/** Volume do frasco: só inteiro positivo quando o tipo é "Frasco"; senão, NULL. */
function resolverVolumeFrasco(tipo, volume) {
  const ehFrasco = String(tipo ?? "").trim().toLowerCase() === "frasco";
  if (!ehFrasco) return null;
  if (volume === null || volume === undefined || volume === "") return null;
  const n = Number(String(volume).trim());
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new Error("Informe o volume do frasco em mL (número inteiro positivo).");
  }
  return n;
}

export async function createMedicamento(data) {
  try {
    const user = await requireAdminModulo(MODULOS.FARMACIA);

    const volumeFrascoMl = resolverVolumeFrasco(data.tipo, data.volumeFrascoMl);

    if (await verificarMedicamentoDuplicado(data.nome, data.dosagem)) {
      return { success: false, error: MSG_MEDICAMENTO_DUPLICADO };
    }

    await prisma.$executeRaw`
      INSERT INTO public.farmacia_medicamentos (nome, tipo, dosagem, volume_frasco_ml, ativo)
      VALUES (${normalizarNomeCaixaAlta(data.nome)}, ${data.tipo}, ${data.dosagem}, ${volumeFrascoMl}, true)
    `;
    await registrarAuditoria({
      user,
      acao: "CRIAR",
      modulo: "FARMACIA_JUDICIAL",
      entidade: "Medicamento",
      descricao: `Medicamento '${data.nome}' cadastrado`,
    });
    revalidatePath("/camara-tecnica/farmacia-judicial");
    return { success: true };
  } catch (error) {
    console.error("Erro ao cadastrar medicamento:", error);
    return { success: false, error: error.message };
  }
}

export async function updateMedicamento(id, data) {
  try {
    const user = await requireAdminModulo(MODULOS.FARMACIA);

    const medId = Number(id);
    if (!Number.isSafeInteger(medId) || medId <= 0) {
      throw new Error("Medicamento inválido.");
    }
    // Concentração é opcional: vazia participa da chave de unicidade.
    if (!data.nome || !data.tipo) {
      throw new Error("Informe o nome e o tipo do medicamento.");
    }

    const volumeFrascoMl = resolverVolumeFrasco(data.tipo, data.volumeFrascoMl);

    if (await verificarMedicamentoDuplicado(data.nome, data.dosagem, medId)) {
      return { success: false, error: MSG_MEDICAMENTO_DUPLICADO };
    }

    await prisma.$executeRaw`
      UPDATE public.farmacia_medicamentos
      SET nome = ${normalizarNomeCaixaAlta(data.nome)}, tipo = ${data.tipo},
          dosagem = ${data.dosagem}, volume_frasco_ml = ${volumeFrascoMl}
      WHERE id = ${medId}
    `;

    await registrarAuditoria({
      user,
      acao: "EDITAR",
      modulo: "FARMACIA_JUDICIAL",
      entidade: "Medicamento",
      entidadeId: String(medId),
      descricao: `Medicamento '${data.nome}' atualizado`,
    });

    revalidatePath("/camara-tecnica/farmacia-judicial");
    return { success: true };
  } catch (error) {
    console.error("Erro ao atualizar medicamento:", error);
    return { success: false, error: error.message };
  }
}

export async function deleteMedicamento(id) {
  try {
    const user = await requireAdminModulo(MODULOS.FARMACIA);

    const medId = Number(id);
    if (!Number.isSafeInteger(medId) || medId <= 0) {
      throw new Error("Medicamento inválido.");
    }

    await prisma.$executeRaw`
      UPDATE public.farmacia_medicamentos
      SET ativo = false
      WHERE id = ${medId}
    `;

    await registrarAuditoria({
      user,
      acao: "EXCLUIR",
      modulo: "FARMACIA_JUDICIAL",
      entidade: "Medicamento",
      entidadeId: String(medId),
      descricao: `Medicamento #${medId} desativado`,
    });

    revalidatePath("/camara-tecnica/farmacia-judicial");
    return { success: true };
  } catch (error) {
    console.error("Erro ao excluir medicamento:", error);
    return { success: false, error: error.message };
  }
}

export async function createLoteMedicamento(data) {
  try {
    const user = await requireAdminModulo(MODULOS.FARMACIA);

    // RETURNING id: a entrada do lote passa a ser auditada com o ID do lote,
    // não só com o número — é o que permite rastrear uma movimentação depois.
    const inserido = await prisma.$queryRaw`
      INSERT INTO public.farmacia_lotes_medicamentos 
        (medicamento_id, numero_lote, fornecedor, qtd_inicial, valor_unitario, data_entrada, data_validade)
      VALUES (
        ${Number(data.medicamentoId)}, 
        ${data.numeroLote}, 
        ${data.fornecedor}, 
        ${Number(data.qtdInicial)}, 
        ${data.valorUnitario ? Number(data.valorUnitario) : 0}, 
        ${data.dataEntrada}::date, 
        ${data.dataValidade}::date
      )
      RETURNING id
    `;
    const loteId = inserido?.[0]?.id;

    await registrarAuditoria({
      user,
      acao: "CRIAR",
      modulo: "FARMACIA_JUDICIAL",
      entidade: "LoteMedicamento",
      entidadeId: loteId != null ? String(loteId) : undefined,
      descricao: `Entrada do lote '${data.numeroLote}' (medicamento #${Number(data.medicamentoId)}): ${Number(data.qtdInicial)} unidade(s)`,
      detalhes: {
        medicamentoId: Number(data.medicamentoId),
        qtdInicial: Number(data.qtdInicial),
        valorUnitario: data.valorUnitario ? Number(data.valorUnitario) : 0,
        dataEntrada: data.dataEntrada,
        dataValidade: data.dataValidade,
      },
    });
    revalidatePath("/camara-tecnica/farmacia-judicial");
    return { success: true };
  } catch (error) {
    console.error("Erro ao dar entrada no lote:", error);
    return { success: false, error: error.message };
  }
}

export async function updateLoteMedicamento(loteId, data) {
  try {
    const user = await requireAdminModulo(MODULOS.FARMACIA);

    const id = Number(loteId);
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new Error("Lote inválido.");
    }
    if (!data.numeroLote || !data.fornecedor) {
      throw new Error("Informe o número do lote e o fornecedor.");
    }
    if (!data.dataEntrada || !data.dataValidade) {
      throw new Error("Informe a data de entrada e a validade.");
    }

    const qtdInicial = Number(data.qtdInicial);
    if (!Number.isSafeInteger(qtdInicial) || qtdInicial < 0) {
      throw new Error("Quantidade inválida.");
    }

    const entregas = await prisma.dispensacaoMedicamento.aggregate({
      where: { loteMedicamentoId: id },
      _sum: { qtdEntregue: true },
    });
    const totalEntregue = entregas._sum.qtdEntregue || 0;
    const baixasLote = await prisma.$queryRaw`
      SELECT COALESCE(SUM(quantidade), 0)::integer AS total
      FROM public.farmacia_baixas_estoque
      WHERE lote_medicamento_id = ${id}
    `;
    const totalBaixado = Number(baixasLote?.[0]?.total || 0);
    if (qtdInicial < totalEntregue + totalBaixado) {
      throw new Error(
        `A quantidade não pode ser menor que o já movimentado (${totalEntregue + totalBaixado}: ${totalEntregue} dispensado(s) + ${totalBaixado} baixado(s)).`
      );
    }

    await prisma.$executeRaw`
      UPDATE public.farmacia_lotes_medicamentos
      SET
        numero_lote = ${data.numeroLote},
        fornecedor = ${data.fornecedor},
        qtd_inicial = ${qtdInicial},
        valor_unitario = ${data.valorUnitario ? Number(data.valorUnitario) : 0},
        data_entrada = ${data.dataEntrada}::date,
        data_validade = ${data.dataValidade}::date
      WHERE id = ${id}
    `;

    await registrarAuditoria({
      user,
      acao: "EDITAR",
      modulo: "FARMACIA_JUDICIAL",
      entidade: "LoteMedicamento",
      entidadeId: String(id),
      descricao: `Lote '${data.numeroLote}' atualizado`,
      detalhes: { qtdInicial },
    });

    revalidatePath("/camara-tecnica/farmacia-judicial");
    return { success: true };
  } catch (error) {
    console.error("Erro ao atualizar lote:", error);
    return { success: false, error: error.message };
  }
}

export async function getEstoqueAgrupado() {
  try {
    await requireAcessoModulo(MODULOS.FARMACIA);
    // Saldo do medicamento = lotes (qtd_inicial − dispensações − baixas)
    // + ajustes manuais. `qtdTotal` é o saldo FÍSICO; `qtdDisponivel` exclui os
    // lotes vencidos (não dispensáveis, mas ainda contabilizados até a baixa).
    const rows = await prisma.$queryRaw`
      SELECT
        m.id AS "medicamentoId",
        m.nome AS "medicamentoNome",
        m.dosagem AS dosagem,
        m.tipo AS tipo,
        m.estoque_minimo AS "estoqueMinimo",
        (
          COALESCE(SUM(lm.qtd_inicial - COALESCE(entregas.total_entregue, 0) - COALESCE(baixas.total_baixa, 0)), 0)
          + COALESCE(
              (
                SELECT SUM(a.delta)
                FROM public.farmacia_ajustes_estoque a
                WHERE a.medicamento_id = m.id
              ),
              0
            )
        )::integer AS "qtdTotal",
        (
          COALESCE(SUM(
            CASE WHEN lm.data_validade >= CURRENT_DATE
              THEN lm.qtd_inicial - COALESCE(entregas.total_entregue, 0) - COALESCE(baixas.total_baixa, 0)
              ELSE 0 END
          ), 0)
          + COALESCE(
              (
                SELECT SUM(a.delta)
                FROM public.farmacia_ajustes_estoque a
                WHERE a.medicamento_id = m.id
              ),
              0
            )
        )::integer AS "qtdDisponivel",
        COALESCE(
          (
            SELECT lm2.valor_unitario
            FROM public.farmacia_lotes_medicamentos lm2
            WHERE lm2.medicamento_id = m.id
            ORDER BY lm2.data_entrada DESC, lm2.id DESC
            LIMIT 1
          ),
          0
        ) AS "valorUnitario"
      FROM public.farmacia_medicamentos m
      LEFT JOIN public.farmacia_lotes_medicamentos lm ON lm.medicamento_id = m.id
      LEFT JOIN (
        SELECT lote_medicamento_id, SUM(qtd_entregue) AS total_entregue
        FROM public.farmacia_dispensacoes_medicamentos
        GROUP BY lote_medicamento_id
      ) entregas ON entregas.lote_medicamento_id = lm.id
      LEFT JOIN (
        SELECT lote_medicamento_id, SUM(quantidade) AS total_baixa
        FROM public.farmacia_baixas_estoque
        GROUP BY lote_medicamento_id
      ) baixas ON baixas.lote_medicamento_id = lm.id
      WHERE m.ativo = true
      GROUP BY m.id, m.nome, m.dosagem, m.tipo, m.estoque_minimo
      ORDER BY m.nome ASC
    `;
    return serializeData(rows);
  } catch (error) {
    console.error("Erro ao buscar estoque agrupado:", error);
    return [];
  }
}

// ==========================================
// 3. AJUSTE DE ESTOQUE (SALDO)
// ==========================================
async function calcularSaldoMedicamento(medicamentoId, cliente = prisma) {
  const rows = await cliente.$queryRaw`
    SELECT (
      COALESCE(
        (
          SELECT SUM(lm.qtd_inicial - COALESCE(e.total, 0) - COALESCE(b.total, 0))
          FROM public.farmacia_lotes_medicamentos lm
          LEFT JOIN (
            SELECT lote_medicamento_id, SUM(qtd_entregue) AS total
            FROM public.farmacia_dispensacoes_medicamentos
            GROUP BY lote_medicamento_id
          ) e ON e.lote_medicamento_id = lm.id
          LEFT JOIN (
            SELECT lote_medicamento_id, SUM(quantidade) AS total
            FROM public.farmacia_baixas_estoque
            GROUP BY lote_medicamento_id
          ) b ON b.lote_medicamento_id = lm.id
          WHERE lm.medicamento_id = ${medicamentoId}
        ),
        0
      )
      + COALESCE(
        (SELECT SUM(delta) FROM public.farmacia_ajustes_estoque WHERE medicamento_id = ${medicamentoId}),
        0
      )
    )::integer AS saldo
  `;
  return Number(rows?.[0]?.saldo || 0);
}

export async function ajustarEstoque(medicamentoId, data) {
  try {
    const session = await requireAdminModulo(MODULOS.FARMACIA);

    const id = Number(medicamentoId);
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new Error("Medicamento inválido.");
    }

    const saldoNovo = Number(data.saldoNovo);
    if (!Number.isSafeInteger(saldoNovo) || saldoNovo < 0) {
      throw new Error("Informe um novo saldo válido (número não negativo).");
    }

    const justificativa = (data.justificativa || "").trim();
    if (!justificativa) {
      throw new Error("Informe a justificativa do ajuste.");
    }

    const responsavel = session?.nome || null;

    // Transação com trava na linha do medicamento: ajuste, baixa e dispensação
    // do mesmo medicamento não calculam o saldo ao mesmo tempo.
    const { saldoAnterior, delta } = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM public.farmacia_medicamentos WHERE id = ${id} FOR UPDATE
      `;
      const anterior = await calcularSaldoMedicamento(id, tx);
      const d = saldoNovo - anterior;
      if (d === 0) {
        throw new Error("O novo saldo é igual ao saldo atual.");
      }
      await tx.ajusteEstoque.create({
        data: {
          medicamentoId: id,
          saldoAnterior: anterior,
          saldoNovo,
          delta: d,
          justificativa,
          responsavel,
        },
      });
      return { saldoAnterior: anterior, delta: d };
    });

    await registrarAuditoria({
      user: session,
      acao: "AJUSTAR",
      modulo: "FARMACIA_JUDICIAL",
      entidade: "Estoque",
      entidadeId: String(id),
      descricao: `Estoque do medicamento #${id} ajustado: ${saldoAnterior} → ${saldoNovo} (Δ ${delta})`,
      // A justificativa fica registrada em farmacia_ajustes_estoque; aqui só o
      // número do ajuste, para não duplicar texto livre nos logs.
      detalhes: { saldoAnterior, saldoNovo, delta },
    });

    revalidatePath("/camara-tecnica/farmacia-judicial");
    return { success: true };
  } catch (error) {
    console.error("Erro ao ajustar estoque:", error);
    return { success: false, error: error.message };
  }
}

// ==========================================
// 3.1 BAIXA DE ESTOQUE POR LOTE
// ==========================================
// Movimentação própria de SAÍDA do lote (vencimento, avaria, perda/extravio,
// recolhimento, outros). Não exclui o lote, não simula dispensação e não altera
// o saldo sem registro: o saldo do lote é qtd_inicial − dispensações − baixas.
const MOTIVOS_BAIXA = [
  "VENCIMENTO",
  "AVARIA",
  "PERDA_EXTRAVIO",
  "RECOLHIMENTO",
  "OUTROS",
];

const MOTIVOS_BAIXA_LABEL = {
  VENCIMENTO: "Vencimento",
  AVARIA: "Avaria",
  PERDA_EXTRAVIO: "Perda ou extravio",
  RECOLHIMENTO: "Recolhimento",
  OUTROS: "Outros motivos",
};

const JUSTIFICATIVA_BAIXA_MIN = 10;

async function saldoDoLote(tx, loteId) {
  const rows = await tx.$queryRaw`
    SELECT (
      lm.qtd_inicial
      - COALESCE((
          SELECT SUM(dm.qtd_entregue)
          FROM public.farmacia_dispensacoes_medicamentos dm
          WHERE dm.lote_medicamento_id = lm.id
        ), 0)
      - COALESCE((
          SELECT SUM(b.quantidade)
          FROM public.farmacia_baixas_estoque b
          WHERE b.lote_medicamento_id = lm.id
        ), 0)
    )::integer AS saldo
    FROM public.farmacia_lotes_medicamentos lm
    WHERE lm.id = ${loteId}
  `;
  return rows.length ? Number(rows[0].saldo) : null;
}

export async function darBaixaEstoque(data) {
  try {
    // Baixa exige a permissão nominal do catálogo (estoque › baixa_estoque).
    const user = await requirePermissao(MODULOS.FARMACIA, "baixa_estoque", "gerenciar");

    const loteId = Number(data?.loteId);
    if (!Number.isSafeInteger(loteId) || loteId <= 0) {
      throw new Error("Informe o lote para dar baixa.");
    }

    const motivo = String(data?.motivo || "").trim().toUpperCase();
    if (!MOTIVOS_BAIXA.includes(motivo)) {
      throw new Error("Informe um motivo válido para a baixa.");
    }

    const justificativa = String(data?.justificativa || "").trim();
    if (justificativa.length < JUSTIFICATIVA_BAIXA_MIN) {
      throw new Error(
        `Informe a justificativa da baixa (mínimo ${JUSTIFICATIVA_BAIXA_MIN} caracteres).`
      );
    }

    const quantidade = Number(data?.quantidade);
    if (!Number.isSafeInteger(quantidade) || quantidade <= 0) {
      throw new Error("Informe uma quantidade válida (número inteiro positivo).");
    }

    const responsavel = user?.nome || null;

    const resultado = await prisma.$transaction(async (tx) => {
      // Ordem fixa de trava: medicamento → lote (a mesma da dispensação e do
      // ajuste). Serializa baixas, dispensações e ajustes simultâneos.
      const loteRows = await tx.$queryRaw`
        SELECT lm.id, lm.medicamento_id AS "medicamentoId"
        FROM public.farmacia_lotes_medicamentos lm
        WHERE lm.id = ${loteId}
      `;
      if (!loteRows.length) {
        throw new Error("Lote não encontrado.");
      }
      const medicamentoId = Number(loteRows[0].medicamentoId);

      await tx.$queryRaw`
        SELECT id FROM public.farmacia_medicamentos WHERE id = ${medicamentoId} FOR UPDATE
      `;
      await tx.$queryRaw`
        SELECT lm.id FROM public.farmacia_lotes_medicamentos lm WHERE lm.id = ${loteId} FOR UPDATE
      `;

      const saldoAnterior = await saldoDoLote(tx, loteId);
      if (quantidade > saldoAnterior) {
        throw new Error(
          `Quantidade maior que o saldo físico do lote (${saldoAnterior}).`
        );
      }
      const saldoPosterior = saldoAnterior - quantidade;

      await tx.$executeRaw`
        INSERT INTO public.farmacia_baixas_estoque
          (lote_medicamento_id, medicamento_id, quantidade, motivo, justificativa,
           saldo_anterior, saldo_posterior, responsavel)
        VALUES (
          ${loteId}, ${medicamentoId}, ${quantidade}, ${motivo}, ${justificativa},
          ${saldoAnterior}, ${saldoPosterior}, ${responsavel}
        )
      `;

      return { medicamentoId, saldoAnterior, saldoPosterior };
    });

    await registrarAuditoria({
      user,
      acao: "BAIXAR",
      modulo: "FARMACIA_JUDICIAL",
      entidade: "BaixaEstoque",
      entidadeId: String(loteId),
      descricao: `Baixa de ${quantidade} unidade(s) do lote #${loteId} (medicamento #${resultado.medicamentoId}) — ${MOTIVOS_BAIXA_LABEL[motivo]}: ${resultado.saldoAnterior} → ${resultado.saldoPosterior}`,
      detalhes: {
        loteId,
        medicamentoId: resultado.medicamentoId,
        quantidade,
        motivo,
        saldoAnterior: resultado.saldoAnterior,
        saldoPosterior: resultado.saldoPosterior,
      },
    });

    revalidatePath("/camara-tecnica/farmacia-judicial");
    return {
      success: true,
      saldoAnterior: resultado.saldoAnterior,
      saldoPosterior: resultado.saldoPosterior,
    };
  } catch (error) {
    console.error("Erro ao dar baixa no estoque:", error);
    return { success: false, error: error.message };
  }
}

export async function getBaixasEstoque(loteId) {
  try {
    await requireAcessoModulo(MODULOS.FARMACIA);
    const id = Number(loteId);
    if (!Number.isSafeInteger(id) || id <= 0) return [];

    const rows = await prisma.$queryRaw`
      SELECT
        b.id,
        b.lote_medicamento_id AS "loteId",
        b.medicamento_id AS "medicamentoId",
        b.quantidade,
        b.motivo,
        b.justificativa,
        b.saldo_anterior AS "saldoAnterior",
        b.saldo_posterior AS "saldoPosterior",
        b.responsavel,
        TO_CHAR(b.created_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') AS "dataBaixa"
      FROM public.farmacia_baixas_estoque b
      WHERE b.lote_medicamento_id = ${id}
      ORDER BY b.created_at DESC, b.id DESC
    `;
    return serializeData(rows).map((b) => ({
      ...b,
      motivoLabel: MOTIVOS_BAIXA_LABEL[b.motivo] || b.motivo,
    }));
  } catch (error) {
    console.error("Erro ao buscar baixas de estoque:", error);
    return [];
  }
}

// ==========================================
// 3.2 ESTOQUE MÍNIMO
// ==========================================
export async function configurarEstoqueMinimo(medicamentoId, data) {
  try {
    // Configuração do mínimo: permissão nominal (estoque › estoque_minimo).
    const user = await requirePermissao(MODULOS.FARMACIA, "estoque_minimo", "gerenciar");

    const id = Number(medicamentoId);
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new Error("Medicamento inválido.");
    }

    const bruto = data?.estoqueMinimo;
    const vazio = bruto === null || bruto === undefined || String(bruto).trim() === "";
    const valor = vazio ? null : Number(bruto);
    if (!vazio && (!Number.isSafeInteger(valor) || valor < 0)) {
      throw new Error("Informe um estoque mínimo válido (número inteiro não negativo).");
    }

    const existe = await prisma.$queryRaw`
      SELECT id FROM public.farmacia_medicamentos WHERE id = ${id} LIMIT 1
    `;
    if (!existe.length) {
      throw new Error("Medicamento não encontrado.");
    }

    await prisma.$executeRaw`
      UPDATE public.farmacia_medicamentos
      SET estoque_minimo = ${valor}
      WHERE id = ${id}
    `;

    await registrarAuditoria({
      user,
      acao: "CONFIGURAR",
      modulo: "FARMACIA_JUDICIAL",
      entidade: "EstoqueMinimo",
      entidadeId: String(id),
      descricao: valor === null
        ? `Estoque mínimo do medicamento #${id} removido (sem mínimo configurado)`
        : `Estoque mínimo do medicamento #${id} definido em ${valor}`,
      detalhes: { medicamentoId: id, estoqueMinimo: valor },
    });

    revalidatePath("/camara-tecnica/farmacia-judicial");
    return { success: true, estoqueMinimo: valor };
  } catch (error) {
    console.error("Erro ao configurar estoque mínimo:", error);
    return { success: false, error: error.message };
  }
}

// ==========================================
// 3.3 ALERTAS DE ESTOQUE (vencimento, baixo, zerado)
// ==========================================
// Lotes com saldo físico positivo são classificados por validade:
//   VENCIDO  → validade < hoje
//   PROXIMO  → validade de hoje até hoje + diasAvisoVencimento (inclusive)
//   VALIDO   → acima do prazo de alerta
// Lotes com saldo zero não geram alerta de vencimento.
const DIAS_AVISO_VENCIMENTO_PADRAO = 30;
const DIAS_AVISO_VENCIMENTO_MAX = 365;

export async function getAlertasEstoque(diasAviso) {
  try {
    await requireAcessoModulo(MODULOS.FARMACIA);

    const n = Number(diasAviso);
    const dias = Number.isSafeInteger(n) && n >= 1 && n <= DIAS_AVISO_VENCIMENTO_MAX
      ? n
      : DIAS_AVISO_VENCIMENTO_PADRAO;

    const lotes = await prisma.$queryRaw`
      SELECT
        lm.id AS "loteId",
        lm.medicamento_id AS "medicamentoId",
        m.nome AS "medicamentoNome",
        m.dosagem AS dosagem,
        m.tipo AS tipo,
        lm.numero_lote AS "numeroLote",
        TO_CHAR(lm.data_validade, 'YYYY-MM-DD') AS "dataValidade",
        (lm.data_validade - CURRENT_DATE)::integer AS "diasParaVencer",
        (
          lm.qtd_inicial
          - COALESCE((
              SELECT SUM(dm.qtd_entregue)
              FROM public.farmacia_dispensacoes_medicamentos dm
              WHERE dm.lote_medicamento_id = lm.id
            ), 0)
          - COALESCE((
              SELECT SUM(b.quantidade)
              FROM public.farmacia_baixas_estoque b
              WHERE b.lote_medicamento_id = lm.id
            ), 0)
        )::integer AS "saldoFisico"
      FROM public.farmacia_lotes_medicamentos lm
      JOIN public.farmacia_medicamentos m ON m.id = lm.medicamento_id
      WHERE m.ativo = true
      ORDER BY lm.data_validade ASC, lm.id ASC
    `;

    const classificacao = serializeData(lotes).map((l) => {
      const saldo = Number(l.saldoFisico);
      const diasRestantes = Number(l.diasParaVencer);
      let situacao = "VALIDO";
      if (saldo <= 0) situacao = "SEM_SALDO";
      else if (diasRestantes < 0) situacao = "VENCIDO";
      else if (diasRestantes <= dias) situacao = "PROXIMO";
      return { ...l, saldoFisico: saldo, diasParaVencer: diasRestantes, situacao };
    });

    const vencidos = classificacao.filter((l) => l.situacao === "VENCIDO");
    const proximos = classificacao.filter((l) => l.situacao === "PROXIMO");

    const medicamentos = await prisma.$queryRaw`
      SELECT
        m.id AS "medicamentoId",
        m.nome AS "medicamentoNome",
        m.dosagem AS dosagem,
        m.tipo AS tipo,
        m.estoque_minimo AS "estoqueMinimo",
        (
          COALESCE(SUM(lm.qtd_inicial - COALESCE(entregas.total_entregue, 0) - COALESCE(baixas.total_baixa, 0)), 0)
          + COALESCE((
              SELECT SUM(a.delta)
              FROM public.farmacia_ajustes_estoque a
              WHERE a.medicamento_id = m.id
            ), 0)
        )::integer AS "saldoFisico",
        (
          COALESCE(SUM(
            CASE WHEN lm.data_validade >= CURRENT_DATE
              THEN lm.qtd_inicial - COALESCE(entregas.total_entregue, 0) - COALESCE(baixas.total_baixa, 0)
              ELSE 0 END
          ), 0)
          + COALESCE((
              SELECT SUM(a.delta)
              FROM public.farmacia_ajustes_estoque a
              WHERE a.medicamento_id = m.id
            ), 0)
        )::integer AS "saldoDisponivel"
      FROM public.farmacia_medicamentos m
      LEFT JOIN public.farmacia_lotes_medicamentos lm ON lm.medicamento_id = m.id
      LEFT JOIN (
        SELECT lote_medicamento_id, SUM(qtd_entregue) AS total_entregue
        FROM public.farmacia_dispensacoes_medicamentos
        GROUP BY lote_medicamento_id
      ) entregas ON entregas.lote_medicamento_id = lm.id
      LEFT JOIN (
        SELECT lote_medicamento_id, SUM(quantidade) AS total_baixa
        FROM public.farmacia_baixas_estoque
        GROUP BY lote_medicamento_id
      ) baixas ON baixas.lote_medicamento_id = lm.id
      WHERE m.ativo = true
      GROUP BY m.id, m.nome, m.dosagem, m.tipo, m.estoque_minimo
      ORDER BY m.nome ASC
    `;

    const meds = serializeData(medicamentos).map((m) => {
      const disponivel = Number(m.saldoDisponivel);
      const minimo = m.estoqueMinimo === null || m.estoqueMinimo === undefined
        ? null
        : Number(m.estoqueMinimo);
      let situacao = "OK";
      if (disponivel <= 0) situacao = "ZERADO";
      else if (minimo !== null && disponivel <= minimo) situacao = "BAIXO";
      return {
        ...m,
        saldoFisico: Number(m.saldoFisico),
        saldoDisponivel: disponivel,
        estoqueMinimo: minimo,
        situacao,
      };
    });

    // No máximo uma entrada por medicamento: lotes vencidos e próximos do
    // vencimento contados sem duplicar quando o medicamento tem vários lotes.
    const medicamentosVencidos = new Map();
    for (const l of vencidos) {
      if (!medicamentosVencidos.has(l.medicamentoId)) {
        medicamentosVencidos.set(l.medicamentoId, {
          medicamentoId: l.medicamentoId,
          medicamentoNome: l.medicamentoNome,
          dosagem: l.dosagem,
          tipo: l.tipo,
        });
      }
    }
    const medicamentosProximos = new Map();
    for (const l of proximos) {
      if (!medicamentosProximos.has(l.medicamentoId)) {
        medicamentosProximos.set(l.medicamentoId, {
          medicamentoId: l.medicamentoId,
          medicamentoNome: l.medicamentoNome,
          dosagem: l.dosagem,
          tipo: l.tipo,
        });
      }
    }

    const zerados = meds.filter((m) => m.situacao === "ZERADO");
    const baixos = meds.filter((m) => m.situacao === "BAIXO");

    return {
      diasAviso: dias,
      lotesVencidos: vencidos.length,
      lotesProximosVencimento: proximos.length,
      medicamentosZerados: zerados.length,
      medicamentosBaixo: baixos.length,
      medicamentosAlerta: zerados.length + baixos.length,
      lotes: classificacao,
      medicamentos: meds,
      lotesVencidosLista: vencidos,
      lotesProximosLista: proximos,
      medicamentosVencidosLista: [...medicamentosVencidos.values()],
      medicamentosProximosLista: [...medicamentosProximos.values()],
      medicamentosZeradosLista: zerados,
      medicamentosBaixoLista: baixos,
    };
  } catch (error) {
    console.error("Erro ao calcular alertas de estoque:", error);
    return {
      diasAviso: DIAS_AVISO_VENCIMENTO_PADRAO,
      lotesVencidos: 0,
      lotesProximosVencimento: 0,
      medicamentosZerados: 0,
      medicamentosBaixo: 0,
      medicamentosAlerta: 0,
      lotes: [],
      medicamentos: [],
      lotesVencidosLista: [],
      lotesProximosLista: [],
      medicamentosVencidosLista: [],
      medicamentosProximosLista: [],
      medicamentosZeradosLista: [],
      medicamentosBaixoLista: [],
    };
  }
}

export async function getAjustesEstoque(medicamentoId) {
  try {
    await requireAcessoModulo(MODULOS.FARMACIA);
    const id = Number(medicamentoId);
    if (!Number.isSafeInteger(id) || id <= 0) return [];

    const rows = await prisma.$queryRaw`
      SELECT
        id,
        saldo_anterior AS "saldoAnterior",
        saldo_novo AS "saldoNovo",
        delta,
        justificativa,
        responsavel,
        TO_CHAR(created_at, 'DD/MM/YYYY HH24:MI') AS "dataAjuste"
      FROM public.farmacia_ajustes_estoque
      WHERE medicamento_id = ${id}
      ORDER BY created_at DESC
    `;
    return serializeData(rows);
  } catch (error) {
    console.error("Erro ao buscar ajustes de estoque:", error);
    return [];
  }
}

// ==========================================
// 4. DISPENSAÇÃO DE MEDICAMENTOS (FEFO)
// ==========================================
export async function getMedicamentosDoPaciente(numeroPasta) {
  try {
    await requireAcessoModulo(MODULOS.FARMACIA);
    if (!numeroPasta) return [];

    const meds = await prisma.$queryRaw`
      SELECT
        tp.medicamento_id AS "medicamentoId",
        m.nome AS "medicamentoNome",
        m.dosagem AS dosagem,
        m.tipo AS tipo,
        tp.qtd_prescrita_mensal AS "qtdPrescritaMensal",
        tp.ativo AS ativo,
        (
          COALESCE(
            (
              SELECT SUM(lm.qtd_inicial - COALESCE(e.total, 0) - COALESCE(b.total, 0))
              FROM public.farmacia_lotes_medicamentos lm
              LEFT JOIN (
                SELECT lote_medicamento_id, SUM(qtd_entregue) AS total
                FROM public.farmacia_dispensacoes_medicamentos
                GROUP BY lote_medicamento_id
              ) e ON e.lote_medicamento_id = lm.id
              LEFT JOIN (
                SELECT lote_medicamento_id, SUM(quantidade) AS total
                FROM public.farmacia_baixas_estoque
                GROUP BY lote_medicamento_id
              ) b ON b.lote_medicamento_id = lm.id
              WHERE lm.medicamento_id = tp.medicamento_id
            ),
            0
          )
          + COALESCE(
            (
              SELECT SUM(a.delta)
              FROM public.farmacia_ajustes_estoque a
              WHERE a.medicamento_id = tp.medicamento_id
            ),
            0
          )
        )::integer AS "saldoTotal"
      FROM public.farmacia_tratamentos_pacientes tp
      JOIN public.farmacia_medicamentos m ON tp.medicamento_id = m.id
      WHERE tp.paciente_pasta = ${numeroPasta} AND tp.ativo = true
      ORDER BY m.nome ASC
    `;

    return serializeData({ medicamentos: meds });
  } catch (error) {
    console.error("Erro ao buscar medicamentos do paciente:", error);
    return { medicamentos: [], lotes: [] };
  }
}

export async function registrarDispensacao(data) {
  try {
    // Dispensar exige a permissão de criar dispensação (não basta o vínculo
    // no módulo: AUDITOR, que só consulta/exporta, não dispensa).
    const usuario = await requirePermissao(MODULOS.FARMACIA, "dispensacao", "criar");

    if (!Array.isArray(data?.itens) || data.itens.length === 0) {
      throw new Error("Informe os medicamentos para dispensação.");
    }

    const responsavelEntrega = usuario?.nome || "Operador do Sistema";

    await prisma.$transaction(async (tx) => {
      for (const item of data.itens) {
        const medId = Number(item.medicamentoId);
        const qtdSolicitada = Number(item.qtdEntregue);

        if (!medId || qtdSolicitada <= 0) {
          throw new Error("Medicamento ou quantidade inválida.");
        }

        // Serializa as dispensações do mesmo medicamento antes de calcular o
        // saldo: o FOR UPDATE da query de lotes não trava as linhas quando há
        // subquery agregada, então a trava é tomada na linha do medicamento.
        await tx.$queryRaw`
          SELECT id FROM public.farmacia_medicamentos WHERE id = ${medId} FOR UPDATE
        `;
        // Trava também a linha do LOTE: é ela que serializa baixa e dispensação
        // do mesmo lote (a baixa trava o lote; a dispensação trava o medicamento).
        await tx.$queryRaw`
          SELECT lm.id
          FROM public.farmacia_lotes_medicamentos lm
          WHERE lm.medicamento_id = ${medId}
          ORDER BY lm.id ASC
          FOR UPDATE
        `;

        // Lotes com saldo, em ordem FEFO (validade mais próxima primeiro).
        // Obs.: PostgreSQL não permite FOR UPDATE com GROUP BY; por isso o saldo
        // é calculado por subquery (sem agregação na query principal).
        const lotes = await tx.$queryRaw`
          SELECT
            lm.id,
            (
              lm.qtd_inicial
              - COALESCE(
                (
                  SELECT SUM(dm.qtd_entregue)
                  FROM public.farmacia_dispensacoes_medicamentos dm
                  WHERE dm.lote_medicamento_id = lm.id
                ),
                0
              )
              - COALESCE(
                (
                  SELECT SUM(bx.quantidade)
                  FROM public.farmacia_baixas_estoque bx
                  WHERE bx.lote_medicamento_id = lm.id
                ),
                0
              )
            ) AS saldo_disponivel
          FROM public.farmacia_lotes_medicamentos lm
          WHERE lm.medicamento_id = ${medId}
            AND lm.data_validade >= CURRENT_DATE
            AND (
              lm.qtd_inicial
              - COALESCE(
                (
                  SELECT SUM(dm.qtd_entregue)
                  FROM public.farmacia_dispensacoes_medicamentos dm
                  WHERE dm.lote_medicamento_id = lm.id
                ),
                0
              )
              - COALESCE(
                (
                  SELECT SUM(bx.quantidade)
                  FROM public.farmacia_baixas_estoque bx
                  WHERE bx.lote_medicamento_id = lm.id
                ),
                0
              )
            ) > 0
          ORDER BY lm.data_validade ASC, lm.id ASC
          FOR UPDATE
        `;

        let restante = qtdSolicitada;

        for (const lote of lotes) {
          if (restante <= 0) break;

          const saldoLote = Number(lote.saldo_disponivel);
          const qtdAEntregar = Math.min(restante, saldoLote);

          await tx.dispensacaoMedicamento.create({
            data: {
              pacientePasta: data.numeroPasta,
              loteMedicamentoId: lote.id,
              qtdEntregue: qtdAEntregar,
              dataDispensacao: new Date(),
              observacao: `Entregue por: ${responsavelEntrega} | Obs: ${data.observacao || 'S/N'}`
            }
          });

          restante -= qtdAEntregar;
        }

        if (restante > 0) {
          throw new Error(`Estoque insuficiente para o medicamento solicitado.`);
        }
      }
    });

    await registrarAuditoria({
      user: usuario,
      acao: "DISPENSAR",
      modulo: "FARMACIA_JUDICIAL",
      entidade: "Dispensacao",
      entidadeId: data.numeroPasta ? String(data.numeroPasta) : undefined,
      descricao: `Dispensação registrada (pasta ${data.numeroPasta ?? "-"})`,
      detalhes: { itens: data.itens.length },
    });

    revalidatePath("/camara-tecnica/farmacia-judicial");
    return { success: true, responsavelEntrega };
  } catch (error) {
    console.error("Erro na transação de dispensação:", error);
    return { success: false, error: error.message };
  }
}

// ==========================================
// 5. RELATÓRIOS
// ==========================================
// Datas dos relatórios: sempre em America/Sao_Paulo (o banco roda em UTC; sem isso
// uma dispensação às 22h de 31/12 apareceria como 01/01 do ano seguinte).
// Os anos do filtro são derivados no cliente dos MESMOS registros listados.
// Período dos relatórios: datas 'AAAA-MM-DD' (vazio = sem limite). O dia final é
// incluído por inteiro porque a comparação é por DATA (em America/Sao_Paulo), não por hora.
function periodoRelatorio(inicio, fim) {
  const ok = (v) => (v && /^\d{4}-\d{2}-\d{2}$/.test(String(v)) && !Number.isNaN(Date.parse(v)) ? String(v) : null);
  const i = ok(inicio), f = ok(fim);
  if (i && f && i > f) throw new Error("A data inicial não pode ser posterior à data final.");
  return { i, f };
}

export async function getRelatorioEntradas(inicio, fim) {
  try {
    await requireAcessoModulo(MODULOS.FARMACIA);
    const { i, f } = periodoRelatorio(inicio, fim);
    const filtro = Prisma.sql`WHERE (${i}::date IS NULL OR lm.data_entrada >= ${i}::date)
        AND (${f}::date IS NULL OR lm.data_entrada <= ${f}::date)`;
    const rows = await prisma.$queryRaw`
      SELECT 
        lm.id AS "loteId",
        m.nome AS "medicamentoNome",
        m.dosagem AS dosagem,
        m.tipo AS tipo,
        lm.numero_lote AS "numeroLote",
        lm.fornecedor AS fornecedor,
        lm.qtd_inicial AS quantidade,
        lm.valor_unitario AS "valorUnitario",
        (lm.qtd_inicial * lm.valor_unitario) AS "valorTotal",
        TO_CHAR(lm.data_entrada, 'DD/MM/YYYY') AS "dataEntrada",
        TO_CHAR(lm.data_validade, 'DD/MM/YYYY') AS "dataValidade"
      FROM public.farmacia_lotes_medicamentos lm
      JOIN public.farmacia_medicamentos m ON lm.medicamento_id = m.id
      ${filtro}
      ORDER BY lm.data_entrada DESC, lm.id DESC
    `;
    return serializeData(rows);
  } catch (error) {
    console.error("Erro ao buscar relatório de entradas:", error);
    return [];
  }
}

export async function getRelatorioSaidas(inicio, fim) {
  try {
    await requireAcessoModulo(MODULOS.FARMACIA);
    const { i, f } = periodoRelatorio(inicio, fim);
    const filtro = Prisma.sql`WHERE (${i}::date IS NULL OR (dm.data_dispensacao AT TIME ZONE 'America/Sao_Paulo')::date >= ${i}::date)
        AND (${f}::date IS NULL OR (dm.data_dispensacao AT TIME ZONE 'America/Sao_Paulo')::date <= ${f}::date)`;
    const rows = await prisma.$queryRaw`
      SELECT 
        dm.id AS "dispensacaoId",
        m.id AS "medicamentoId",
        pfj.numero_pasta AS "numeroPasta",
        p.nome_completo AS "pacienteNome",
        p.cpf AS cpf,
        m.nome AS "medicamentoNome",
        m.dosagem AS dosagem,
        lm.numero_lote AS "numeroLote",
        dm.qtd_entregue AS quantidade,
        TO_CHAR(dm.data_dispensacao AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') AS "dataDispensacao",
        dm.observacao AS observacao
      FROM public.farmacia_dispensacoes_medicamentos dm
      JOIN public.farmacia_pacientes pfj ON dm.paciente_pasta = pfj.numero_pasta
      JOIN public.pessoa p ON pfj.pessoa_cpf = p.cpf
      JOIN public.farmacia_lotes_medicamentos lm ON dm.lote_medicamento_id = lm.id
      JOIN public.farmacia_medicamentos m ON lm.medicamento_id = m.id
      ${filtro}
      ORDER BY dm.data_dispensacao DESC, dm.id DESC
    `;
    return serializeData(rows);
  } catch (error) {
    console.error("Erro ao buscar relatório de saídas:", error);
    return [];
  }
}

export async function getRelatorioSaidaPorMedicamento(inicio, fim) {
  try {
    await requireAcessoModulo(MODULOS.FARMACIA);
    const { i, f } = periodoRelatorio(inicio, fim);
    const filtro = Prisma.sql`WHERE (${i}::date IS NULL OR (dm.data_dispensacao AT TIME ZONE 'America/Sao_Paulo')::date >= ${i}::date)
        AND (${f}::date IS NULL OR (dm.data_dispensacao AT TIME ZONE 'America/Sao_Paulo')::date <= ${f}::date)`;
    const rows = await prisma.$queryRaw`
      SELECT
        m.id AS "medicamentoId",
        m.nome AS "medicamentoNome",
        m.dosagem AS dosagem,
        m.tipo AS tipo,
        COALESCE(SUM(dm.qtd_entregue), 0)::integer AS "totalSaida",
        COUNT(DISTINCT DATE_TRUNC('month', dm.data_dispensacao AT TIME ZONE 'America/Sao_Paulo'))::integer AS "mesesComSaida",
        TO_CHAR(MIN(dm.data_dispensacao AT TIME ZONE 'America/Sao_Paulo'), 'DD/MM/YYYY') AS "primeiraSaida",
        TO_CHAR(MAX(dm.data_dispensacao AT TIME ZONE 'America/Sao_Paulo'), 'DD/MM/YYYY') AS "ultimaSaida"
      FROM public.farmacia_medicamentos m
      JOIN public.farmacia_lotes_medicamentos lm ON lm.medicamento_id = m.id
      JOIN public.farmacia_dispensacoes_medicamentos dm ON dm.lote_medicamento_id = lm.id
      ${filtro}
      GROUP BY m.id, m.nome, m.dosagem, m.tipo
      HAVING SUM(dm.qtd_entregue) > 0
      ORDER BY "totalSaida" DESC, m.nome ASC
    `;

    return serializeData(rows).map((r) => {
      const meses = Number(r.mesesComSaida) || 1;
      const total = Number(r.totalSaida) || 0;
      return {
        ...r,
        mediaMensal: Math.round((total / meses) * 100) / 100,
      };
    });
  } catch (error) {
    console.error("Erro ao buscar saída por medicamento:", error);
    return [];
  }
}

// ==========================================
// 6. DASHBOARD
// ==========================================
// FILTRO DE ANO (parâmetro opcional `ano`):
//   • number (ex.: 2026) → filtra aquele ano;
//   • "todos" ou null    → sem filtro de data;
//   • undefined          → sem filtro (comportamento anterior; outras telas
//                          que chamam sem parâmetro não mudam).
// Janela em UTC [1º jan, 1º jan do ano seguinte), igual ao CCZ.
//
// REGRA DE DATA DE CADA INDICADOR:
//   • Catálogo de Medicamentos (ativos) → POSIÇÃO ATUAL (não filtra por ano)
//   • Estoque Físico Total (saldo dos lotes) → POSIÇÃO ATUAL (não filtra)
//   • Pacientes (ativos/inativos/óbito/base) → PacienteFarmaciaJudicial.createdAt
//     (pacientes cadastrados no ano, separados pelo status atual)
//   • Entradas de lotes (unidades e nº de lotes) → LoteMedicamento.dataEntrada
//   • Dispensações (unidades e nº de registros) → DispensacaoMedicamento.dataDispensacao
export async function getDashboardMetrics(ano) {
  try {
    await requireAcessoModulo(MODULOS.FARMACIA);
    const janela = intervaloDoAno(ano === undefined ? undefined : ano);
    // timestamptz (created_at, data_dispensacao): instante do dia de Brasília.
    const tsIni = janela ? janela.de : null;
    const tsFim = janela ? janela.ate : null;
    // date (data_entrada): dia de calendário, sem fuso.
    const dIni = janela ? janela.de.toISOString().slice(0, 10) : null;
    const dFim = janela ? janela.ate.toISOString().slice(0, 10) : null;

    const resMedsCat = await prisma.$queryRaw`
      SELECT COUNT(*)::integer AS total FROM public.farmacia_medicamentos WHERE ativo = true
    `;

    const resEntradas = await prisma.$queryRaw`
      SELECT COUNT(*)::integer AS lotes, COALESCE(SUM(qtd_inicial), 0)::integer AS unidades
      FROM public.farmacia_lotes_medicamentos
      WHERE (${dIni}::date IS NULL OR (data_entrada >= ${dIni}::date AND data_entrada < ${dFim}::date))
    `;

    const resDispensacoes = await prisma.$queryRaw`
      SELECT COUNT(*)::integer AS registros, COALESCE(SUM(qtd_entregue), 0)::integer AS unidades
      FROM public.farmacia_dispensacoes_medicamentos
      WHERE (${tsIni}::timestamptz IS NULL
             OR (data_dispensacao >= ${tsIni}::timestamptz AND data_dispensacao < ${tsFim}::timestamptz))
    `;

    const resEstoque = await prisma.$queryRaw`
      SELECT COALESCE(SUM(lm.qtd_inicial - COALESCE(sub.total_entregue, 0) - COALESCE(bx.total_baixa, 0)), 0)::integer AS total
      FROM public.farmacia_lotes_medicamentos lm
      LEFT JOIN (
        SELECT lote_medicamento_id, SUM(qtd_entregue) AS total_entregue
        FROM public.farmacia_dispensacoes_medicamentos
        GROUP BY lote_medicamento_id
      ) sub ON lm.id = sub.lote_medicamento_id
      LEFT JOIN (
        SELECT lote_medicamento_id, SUM(quantidade) AS total_baixa
        FROM public.farmacia_baixas_estoque
        GROUP BY lote_medicamento_id
      ) bx ON lm.id = bx.lote_medicamento_id
    `;

    const resPacientes = await prisma.$queryRaw`
      SELECT status, COUNT(*)::integer AS total
      FROM public.farmacia_pacientes
      WHERE (${tsIni}::timestamptz IS NULL
             OR (created_at >= ${tsIni}::timestamptz AND created_at < ${tsFim}::timestamptz))
      GROUP BY status
    `;

    let ativos = 0;
    let inativos = 0;
    // Valores legados fora de ATIVO/INATIVO são IDENTIFICADOS, não somados a
    // nenhuma das duas situações (nada é convertido automaticamente).
    let legados = 0;

    const formattedPacientes = serializeData(resPacientes);
    formattedPacientes.forEach((row) => {
      const st = String(row.status || "").trim().toUpperCase();
      if (st === "INATIVO") inativos += Number(row.total);
      else if (st === "ATIVO") ativos += Number(row.total);
      else legados += Number(row.total);
    });

    const catObj = serializeData(resMedsCat);
    const estObj = serializeData(resEstoque);

    return {
      totalMedicamentosCadastrados: Number(catObj[0]?.total || 0),
      totalEstoqueUnidades: Number(estObj[0]?.total || 0),
      pacientesAtivos: ativos,
      pacientesInativos: inativos,
      pacientesSituacaoLegada: legados,
      entradasLotes: Number(serializeData(resEntradas)[0]?.lotes || 0),
      entradasUnidades: Number(serializeData(resEntradas)[0]?.unidades || 0),
      dispensacoesRegistros: Number(serializeData(resDispensacoes)[0]?.registros || 0),
      dispensacoesUnidades: Number(serializeData(resDispensacoes)[0]?.unidades || 0),
    };
  } catch (error) {
    console.error("Erro ao buscar métricas do dashboard:", error);
    return {
      totalMedicamentosCadastrados: 0,
      totalEstoqueUnidades: 0,
      pacientesAtivos: 0,
      pacientesInativos: 0,
      pacientesSituacaoLegada: 0,
      entradasLotes: 0,
      entradasUnidades: 0,
      dispensacoesRegistros: 0,
      dispensacoesUnidades: 0,
    };
  }
}
// src/app/camara-tecnica/farmacia-judicial/actions.js

// ... (todas as outras funções que você já tem no arquivo) ...

// ==========================================
// 7. BUSCA DE PESSOA NO BANCO (PESSOAS)
// ==========================================
export async function buscarPessoaExistente(termo) {
  // Cadastro único (EMPI): busca aberta a qualquer usuário logado, nunca anônima.
  await requireUsuarioAutenticado();
  try {
    const searchTerm = `%${(termo || "").trim()}%`;
    const rows = await prisma.$queryRaw`
      SELECT 
        p.cpf AS cpf,
        p.cns AS cns,
        p.nome_completo AS "nomeCompleto",
        p.situacao AS situacao,
        p.sexo AS sexo,
        TO_CHAR(p.data_nascimento, 'YYYY-MM-DD') AS "dataNascimento",
        p.nome_mae AS "nomeMae",
        p.telefone AS telefone,
        u.nome AS "ubsReferencia",
        e.logradouro AS logradouro,
        e.numero AS numero,
        e.complemento AS complemento,
        e.bairro AS bairro,
        e.cidade AS cidade,
        e.uf AS uf,
        e.cep AS cep
      FROM public.pessoa p
      LEFT JOIN public.pessoa_endereco e ON p.cpf = e.pessoa_cpf AND e.endereco_atual = true
      LEFT JOIN public.regula_ubs u ON p.ubs_referencia_id = u.id
      WHERE p.cpf ILIKE ${searchTerm} 
         OR p.nome_completo ILIKE ${searchTerm}
      LIMIT 10
    `;
    return serializeData(rows);
  } catch (error) {
    console.error("Erro ao buscar pessoa existente:", error);
    return [];
  }
}
// ==========================================
// 1b. CONSULTAR PROCESSOS (aba de consulta)
// ==========================================
// Filtros: período do cadastro (created_at do servidor), medicamento e
// Situação na Farmácia Judicial. Consulta e paginação SEMPRE no backend;
// um processo com vários medicamentos nunca é duplicado (um registro por
// `farmacia_pacientes`, com os medicamentos agregados).
const CONSULTA_PAGINA_TAMANHO = 100;

export async function listarProcessosFarmacia({
  busca = "",
  dataInicio = "",
  dataFim = "",
  medicamentoId = "",
  situacao = "todos",
  pagina = 1,
} = {}) {
  try {
    await requireAcessoModulo(MODULOS.FARMACIA);

    // Período do cadastro: início inclusivo e fim EXCLUSIVO (00:00 de
    // Brasília), sobre pfj.created_at (@db.Timestamptz).
    const { de: inicio, ate: fim } = intervaloDePeriodo(dataInicio, dataFim);
    const med = Number(medicamentoId) || null;
    const sit = String(situacao || "todos").toLowerCase();

    // Condições como fragmentos SQL simples (sem fragmento booleano solto).
    const condicoes = [];
    // Busca unificada: nome do paciente, número do processo ou número da pasta.
    const termo = String(busca || "").trim();
    if (termo) {
      const like = `%${termo}%`;
      const digitos = termo.replace(/\D/g, "");
      const likeDigitos = digitos ? `%${digitos}%` : null;
      condicoes.push(Prisma.sql`(
        p.nome_completo ILIKE ${like}
        OR pfj.numero_processo ILIKE ${like}
        OR pfj.numero_pasta ILIKE ${like}
        ${likeDigitos ? Prisma.sql`OR REPLACE(REPLACE(REPLACE(p.cpf,'.',''),'-',''),' ','') ILIKE ${likeDigitos}` : Prisma.sql``}
      )`);
    }
    if (inicio) condicoes.push(Prisma.sql`pfj.created_at >= ${inicio}`);
    if (fim) condicoes.push(Prisma.sql`pfj.created_at < ${fim}`);
    if (sit === "ativos") condicoes.push(Prisma.sql`UPPER(pfj.status) = 'ATIVO'`);
    if (sit === "inativos") condicoes.push(Prisma.sql`UPPER(pfj.status) <> 'ATIVO'`);
    if (med) {
      condicoes.push(Prisma.sql`EXISTS (
        SELECT 1 FROM public.farmacia_tratamentos_pacientes tp
        WHERE tp.paciente_pasta = pfj.numero_pasta AND tp.medicamento_id = ${med}
      )`);
    }
    // Sem nenhum filtro, a condição é verdadeira: devolve todos os registros.
    const condicao = condicoes.length ? Prisma.join(condicoes, " AND ") : Prisma.sql`TRUE`;

    const tamanho = CONSULTA_PAGINA_TAMANHO;
    const paginaAtual = Math.max(1, Number(pagina) || 1);
    const offset = (paginaAtual - 1) * tamanho;

    const contagem = await prisma.$queryRaw`
      SELECT COUNT(*)::int AS total
      FROM public.farmacia_pacientes pfj
      JOIN public.pessoa p ON pfj.pessoa_cpf = p.cpf
      WHERE ${condicao}
    `;
    const total = Number(serializeData(contagem)[0]?.total || 0);

    const rows = await prisma.$queryRaw`
      SELECT
        pfj.numero_pasta AS "numeroPasta",
        pfj.numero_processo AS "numeroProcesso",
        pfj.status AS status,
        pfj.justificativa_inativacao AS "justificativaInativacao",
        TO_CHAR(pfj.created_at, 'YYYY-MM-DD') AS "dataCadastro",
        p.cpf AS cpf,
        p.nome_completo AS "patientName"
      FROM public.farmacia_pacientes pfj
      JOIN public.pessoa p ON pfj.pessoa_cpf = p.cpf
      WHERE ${condicao}
      ORDER BY pfj.created_at DESC, pfj.numero_pasta DESC
      LIMIT ${tamanho} OFFSET ${offset}
    `;

    return {
      success: true,
      registros: serializeData(rows),
      total,
      pagina: paginaAtual,
      tamanho,
      totalPaginas: Math.max(1, Math.ceil(total / tamanho)),
    };
  } catch (error) {
    console.error("Erro ao consultar processos da Farmácia Judicial:", error);
    return {
      success: false,
      error: error.message || "Erro ao consultar os processos.",
      registros: [],
      total: 0,
      pagina: 1,
      tamanho: CONSULTA_PAGINA_TAMANHO,
      totalPaginas: 1,
    };
  }
}

// Detalhe completo do processo (visualização somente leitura, mesmo padrão do
// formulário de cadastro).
export async function obterProcessoFarmacia(numeroPasta) {
  try {
    await requireAcessoModulo(MODULOS.FARMACIA);

    const pasta = String(numeroPasta || "").trim();
    if (!pasta) throw new Error("Processo não informado.");

    const rows = serializeData(await prisma.$queryRaw`
      SELECT
        pfj.numero_pasta AS "numeroPasta",
        pfj.numero_processo AS "numeroProcesso",
        pfj.status AS status,
        pfj.justificativa_inativacao AS "justificativaInativacao",
        TO_CHAR(pfj.created_at, 'YYYY-MM-DD') AS "dataCadastro",
        TO_CHAR(pfj.created_at, 'HH24:MI') AS "horaCadastro",
        p.cpf AS cpf,
        p.cns AS cns,
        p.nome_completo AS "patientName",
        p.nome_mae AS "motherName",
        p.telefone AS telefone,
        p.sexo AS sexo,
        p.situacao AS situacao,
        TO_CHAR(p.data_nascimento, 'YYYY-MM-DD') AS "dataNascimento",
        ubs.nome AS "ubsReferencia",
        (SELECT COUNT(*)::int FROM public.farmacia_dispensacoes_medicamentos d
          WHERE d.paciente_pasta = pfj.numero_pasta) AS "totalDispensacoes"
      FROM public.farmacia_pacientes pfj
      JOIN public.pessoa p ON pfj.pessoa_cpf = p.cpf
      LEFT JOIN public.regula_ubs ubs ON p.ubs_referencia_id = ubs.id
      WHERE pfj.numero_pasta = ${pasta}
      LIMIT 1
    `);
    const processo = rows[0];
    if (!processo) throw new Error("Processo não encontrado.");

    // Endereço atual da pessoa (mesma fonte do container de identificação).
    const endereco = serializeData(await prisma.$queryRaw`
      SELECT logradouro, numero, complemento, bairro, cidade, uf, cep
      FROM public.pessoa_endereco
      WHERE pessoa_cpf = ${processo.cpf} AND endereco_atual = true
      LIMIT 1
    `)[0] || null;

    const medicamentos = serializeData(await prisma.$queryRaw`
      SELECT
        m.nome, m.tipo, m.dosagem,
        tp.qtd_prescrita_mensal AS "qtdPrescritaMensal",
        tp.ativo AS "medicamentoAtivo",
        TO_CHAR(tp.created_at, 'YYYY-MM-DD') AS "desde"
      FROM public.farmacia_tratamentos_pacientes tp
      JOIN public.farmacia_medicamentos m ON tp.medicamento_id = m.id
      WHERE tp.paciente_pasta = ${pasta}
      ORDER BY m.nome ASC
    `);

    return {
      success: true,
      processo: { ...processo, ...(endereco || {}), medicamentos },
    };
  } catch (error) {
    console.error("Erro ao carregar o processo da Farmácia Judicial:", error);
    return { success: false, error: error.message || "Erro ao carregar o processo." };
  }
}

// Exclusão permitida apenas quando NÃO há dispensação, movimentação de estoque
// ou qualquer outro registro histórico vinculado. Nada é apagado em cascata.
async function dependenciasDoProcessoFarmacia(pasta) {
  const dispensacoes = serializeData(await prisma.$queryRaw`
    SELECT COUNT(*)::int AS total FROM public.farmacia_dispensacoes_medicamentos
    WHERE paciente_pasta = ${pasta}
  `)[0]?.total || 0;
  const tratamentos = serializeData(await prisma.$queryRaw`
    SELECT COUNT(*)::int AS total FROM public.farmacia_tratamentos_pacientes
    WHERE paciente_pasta = ${pasta}
  `)[0]?.total || 0;
  return { dispensacoes: Number(dispensacoes), tratamentos: Number(tratamentos) };
}

export async function verificarExclusaoProcessoFarmacia(numeroPasta) {
  try {
    await requireAcessoModulo(MODULOS.FARMACIA);
    const deps = await dependenciasDoProcessoFarmacia(String(numeroPasta || "").trim());
    return { success: true, dependencias: deps, podeExcluir: deps.dispensacoes === 0 };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

export async function excluirProcessoFarmacia(numeroPasta, { confirmado = false } = {}) {
  try {
    // Exclusão é ação administrativa do módulo (mesma regra do cadastro).
    const user = await requireAdminModulo(MODULOS.FARMACIA);

    const pasta = String(numeroPasta || "").trim();
    if (!pasta) throw new Error("Processo não informado.");
    if (confirmado !== true) throw new Error("A exclusão precisa ser confirmada.");

    const registro = serializeData(await prisma.$queryRaw`
      SELECT numero_pasta AS "numeroPasta", pessoa_cpf AS "pessoaCpf",
             numero_processo AS "numeroProcesso", status
      FROM public.farmacia_pacientes WHERE numero_pasta = ${pasta} LIMIT 1
    `)[0];
    if (!registro) throw new Error("Processo não encontrado.");

    const deps = await dependenciasDoProcessoFarmacia(pasta);
    if (deps.dispensacoes > 0) {
      throw new Error(
        `Este processo possui ${deps.dispensacoes} dispensação(ões) registrada(s) ` +
          "e não pode ser excluído: o histórico de dispensações e as movimentações " +
          "de estoque precisam ser preservados. Utilize a Situação Inativo com justificativa.",
      );
    }

    await prisma.$transaction(async (tx) => {
      await tx.tratamentoPaciente.deleteMany({ where: { pacientePasta: pasta } });
      await tx.pacienteFarmaciaJudicial.delete({ where: { numeroPasta: pasta } });
    });

    await registrarAuditoria({
      user,
      acao: "EXCLUIR",
      modulo: "FARMACIA_JUDICIAL",
      entidade: "PacienteJudicial",
      entidadeId: pasta,
      descricao: `Processo ${registro.numeroProcesso} da pasta ${pasta} excluído`,
      detalhes: {
        numeroPasta: pasta,
        numeroProcesso: registro.numeroProcesso,
        pacienteCpf: registro.pessoaCpf,
        situacao: registro.status,
        medicamentosRemovidos: deps.tratamentos,
        dispensacoes: deps.dispensacoes,
      },
    });

    revalidatePath("/camara-tecnica/farmacia-judicial");
    return { success: true };
  } catch (error) {
    console.error("Erro ao excluir processo da Farmácia Judicial:", error);
    return { success: false, error: error.message };
  }
}

// Dados do formulário de edição: processo + medicamentos vinculados.
export async function obterProcessoParaEdicao(numeroPasta) {
  try {
    await requireAcessoModulo(MODULOS.FARMACIA);
    const pasta = String(numeroPasta || "").trim();
    if (!pasta) throw new Error("Processo não informado.");

    const registro = serializeData(await prisma.$queryRaw`
      SELECT numero_pasta AS "numeroPasta", numero_processo AS "numeroProcesso",
             status, justificativa_inativacao AS "justificativaInativacao",
             pessoa_cpf AS "pessoaCpf"
      FROM public.farmacia_pacientes WHERE numero_pasta = ${pasta} LIMIT 1
    `)[0];
    if (!registro) throw new Error("Processo não encontrado.");

    const medicamentos = serializeData(await prisma.$queryRaw`
      SELECT medicamento_id AS "medicamentoId",
             qtd_prescrita_mensal AS "qtdMensal",
             CASE WHEN ativo THEN 'Ativo' ELSE 'Inativo' END AS "statusMedication"
      FROM public.farmacia_tratamentos_pacientes
      WHERE paciente_pasta = ${pasta}
      ORDER BY id ASC
    `);

    return { success: true, processo: { ...registro, medicamentos } };
  } catch (error) {
    return { success: false, error: error.message || "Erro ao carregar o processo." };
  }
}

// Busca de processos para a tabela suspensa da consulta (backend, por termo).
// Devolve UM registro por processo — o paciente pode ter vários processos e
// cada um aparece em sua própria linha.
export async function buscarProcessosFarmacia(termo) {
  try {
    await requireAcessoModulo(MODULOS.FARMACIA);
    const t = String(termo || "").trim();
    if (t.length < 1) return [];

    const like = `%${t}%`;
    const digitos = t.replace(/\D/g, "");
    const likeDigitos = digitos ? `%${digitos}%` : null;

    const rows = await prisma.$queryRaw`
      SELECT pfj.numero_pasta AS "numeroPasta",
             pfj.numero_processo AS "numeroProcesso",
             p.nome_completo AS "patientName",
             p.cpf AS cpf
      FROM public.farmacia_pacientes pfj
      JOIN public.pessoa p ON pfj.pessoa_cpf = p.cpf
      WHERE p.nome_completo ILIKE ${like}
         OR pfj.numero_processo ILIKE ${like}
         OR pfj.numero_pasta ILIKE ${like}
         ${likeDigitos ? Prisma.sql`OR REPLACE(REPLACE(REPLACE(p.cpf,'.',''),'-',''),' ','') ILIKE ${likeDigitos}` : Prisma.sql``}
      ORDER BY p.nome_completo ASC, pfj.created_at DESC
      LIMIT 30
    `;
    return serializeData(rows);
  } catch (error) {
    console.error("Erro ao buscar processos da Farmácia Judicial:", error);
    return [];
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// IMPORTAÇÃO POR PLANILHA — ESTOQUE DA FARMÁCIA JUDICIAL
// ─────────────────────────────────────────────────────────────────────────
// A planilha é lida no navegador; aqui chegam só as linhas normalizadas:
//   Medicamento · MG (concentração) · TIPO · QTD_MEDICAMENTO ·
//   Valor Unitário · Ajuste N - Data / Justificativa / Qtd inserida
//
// O estoque é DERIVADO: saldo = lotes − dispensações + ajustes. Por isso a
// importação grava duas coisas por linha:
//   • o LOTE de entrada com a quantidade da planilha (saldo inicial);
//   • os AJUSTES já lançados, na ordem do arquivo, com a data e a
//     justificativa originais.
// O saldo final é exatamente o QTD_MEDICAMENTO da planilha.
//
// O que já existe é APROVEITADO, nunca duplicado: medicamento pela chave
// nome + concentração (sem acento, sem espaço antes da unidade) e lote pelo
// número. Tudo em UMA transação.
// ═══════════════════════════════════════════════════════════════════════════

const IMPORTACAO_ESTOQUE_LOTE = 100;
const LOTE_IMPORTACAO_ESTOQUE = "IMPORTACAO-INICIAL";
const FORNECEDOR_IMPORTACAO_ESTOQUE = "Importação de planilha";
const JUSTIFICATIVA_ENTRADA_ESTOQUE = "Saldo inicial importado por planilha";

/** "1mg" e "1 mg" são a mesma concentração; "2.5mg" mantém o ponto. */
function chaveDosagem(valor) {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, "")
    .toUpperCase();
}

/** Tipo da planilha → tipo do cadastro (mantém a informação original). */
function tipoDaPlanilha(valor) {
  const bruto = String(valor ?? "").replace(/\s+/g, " ").trim();
  if (!bruto) return "Comprimido";
  const caixa = bruto.toUpperCase();
  if (caixa.startsWith("FRASCO")) return "Frasco";
  if (caixa.startsWith("BISNAGA")) return "Bisnaga";
  if (caixa.startsWith("SACHE")) return "Sachê";
  if (caixa.startsWith("COMPRIMIDO") || caixa.startsWith("CAPSULA")) return "Comprimido";
  return bruto.slice(0, 50);
}

/** Volume do frasco em mL a partir do próprio texto ("FRASCO 150 ML"). */
function volumeDaPlanilha(valor, tipo) {
  if (tipo !== "Frasco") return null;
  const m = String(valor ?? "").match(/(\d+)\s*ML/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Converte a data da planilha (serial do Excel, ISO ou dd/mm/aaaa). */
function dataDaPlanilhaEstoque(valor) {
  if (valor === null || valor === undefined || valor === "") return null;
  if (valor instanceof Date && !Number.isNaN(valor.getTime())) return valor;
  const texto = String(valor).trim();
  if (!texto) return null;
  const numero = Number(texto.replace(",", "."));
  if (Number.isFinite(numero) && numero > 20000 && numero < 80000) {
    // Serial do Excel: 1 = 01/01/1900.
    const ms = Math.round((numero - 25569) * 86400 * 1000);
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const br = texto.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (br) return new Date(Number(br[3]), Number(br[2]) - 1, Number(br[1]));
  const iso = new Date(texto);
  return Number.isNaN(iso.getTime()) ? null : iso;
}

/** Classifica as linhas sem gravar nada (prévia da tela). */
async function classificarImportacaoEstoque(linhas) {
  const existentes = await prisma.$queryRaw`
    SELECT id, nome, dosagem, tipo FROM public.farmacia_medicamentos
  `;
  const porChave = new Map();
  for (const m of existentes) {
    porChave.set(
      `${normalizarNomeCaixaAlta(m.nome)}|${chaveDosagem(m.dosagem)}`,
      m,
    );
  }
  const lotesExistentes = new Set(
    (
      await prisma.$queryRaw`
        SELECT medicamento_id AS "medicamentoId", numero_lote AS "numeroLote"
        FROM public.farmacia_lotes_medicamentos
        WHERE numero_lote = ${LOTE_IMPORTACAO_ESTOQUE}
      `
    ).map((l) => Number(l.medicamentoId)),
  );

  const registros = [];
  const vistos = new Set();
  for (const linha of linhas) {
    const nome = String(linha.medicamento ?? "").replace(/\s+/g, " ").trim();
    const dosagem = String(linha.mg ?? "").replace(/\s+/g, " ").trim();
    const tipoOriginal = String(linha.tipo ?? "").replace(/\s+/g, " ").trim();
    const quantidade = Number(linha.quantidade);
    const base = { linha: linha.linha, medicamento: nome, mg: dosagem, tipo: tipoOriginal };

    if (!nome) {
      registros.push({ ...base, situacao: "INVALIDO", detalhe: "Medicamento em branco." });
      continue;
    }
    // Concentração em branco é aceita: o medicamento é cadastrado só com o
    // nome e a concentração pode ser completada depois.
    if (!Number.isSafeInteger(quantidade) || quantidade < 0) {
      registros.push({
        ...base,
        situacao: "INVALIDO",
        detalhe: "QTD_MEDICAMENTO deve ser um número inteiro não negativo.",
      });
      continue;
    }

    // TIPO em branco: mantém o tipo já cadastrado do medicamento (ou
    // "Comprimido" quando o medicamento ainda não existe).
    const chave = `${normalizarNomeCaixaAlta(nome)}|${chaveDosagem(dosagem)}`;
    if (vistos.has(chave)) {
      registros.push({
        ...base,
        situacao: "DUPLICADO",
        detalhe: "Medicamento + concentração repetidos no arquivo — vale só a primeira linha.",
      });
      continue;
    }
    vistos.add(chave);

    const cadastrado = porChave.get(chave) || null;
    const medicamentoId = cadastrado ? cadastrado.id : null;
    const tipo = tipoOriginal
      ? tipoDaPlanilha(tipoOriginal)
      : cadastrado?.tipo || "Comprimido";
    const jaTemLote = medicamentoId ? lotesExistentes.has(medicamentoId) : false;
    registros.push({
      ...base,
      tipo,
      dosagem,
      quantidade,
      valorUnitario: Number(linha.valorUnitario) > 0 ? Number(linha.valorUnitario) : null,
      volumeFrascoMl: volumeDaPlanilha(tipoOriginal || cadastrado?.tipo || "", tipo),
      ajustes: Array.isArray(linha.ajustes) ? linha.ajustes : [],
      medicamentoId,
      situacao: jaTemLote ? "EXISTENTE" : medicamentoId ? "NOVO" : "NOVO",
      detalhe: jaTemLote
        ? "Este medicamento já tem o lote de importação — não será lançado de novo."
        : medicamentoId
          ? "Medicamento já cadastrado: só a entrada e os ajustes serão lançados."
          : "Medicamento novo: será cadastrado com a entrada e os ajustes.",
    });
  }

  const novos = registros.filter((r) => r.situacao === "NOVO");
  const resumo = {
    total: registros.length,
    novos: novos.length,
    existentes: registros.filter((r) => r.situacao === "EXISTENTE").length,
    duplicados: registros.filter((r) => r.situacao === "DUPLICADO").length,
    invalidos: registros.filter((r) => r.situacao === "INVALIDO").length,
    medicamentosNovos: novos.filter((r) => !r.medicamentoId).length,
    medicamentosCadastrados: novos.filter((r) => r.medicamentoId).length,
    ajustes: novos.reduce((s, r) => s + r.ajustes.length, 0),
    unidades: novos.reduce((s, r) => s + r.quantidade, 0),
  };
  return { registros, resumo };
}

/** Prévia: classifica sem gravar nada. */
export async function analisarImportacaoEstoque(linhas = []) {
  try {
    await requireAdminModulo(MODULOS.FARMACIA);
    const { registros, resumo } = await classificarImportacaoEstoque(linhas);
    return { success: true, registros, resumo };
  } catch (error) {
    console.error("Erro ao analisar importação de estoque:", error);
    return { success: false, error: error.message };
  }
}

/** Grava as linhas novas em uma transação única. Idempotente. */
export async function importarEstoque(linhas = []) {
  try {
    const user = await requireAdminModulo(MODULOS.FARMACIA);
    const { registros, resumo } = await classificarImportacaoEstoque(linhas);
    const novos = registros.filter((r) => r.situacao === "NOVO");
    if (!novos.length) return { success: true, inseridos: 0, resumo };

    let medicamentosCriados = 0;
    let lotesCriados = 0;
    let ajustesCriados = 0;
    let unidades = 0;

    await prisma.$transaction(async (tx) => {
      for (let i = 0; i < novos.length; i += IMPORTACAO_ESTOQUE_LOTE) {
        for (const r of novos.slice(i, i + IMPORTACAO_ESTOQUE_LOTE)) {
          let medicamentoId = r.medicamentoId;
          if (!medicamentoId) {
            const criado = await tx.$queryRaw`
              INSERT INTO public.farmacia_medicamentos
                (nome, tipo, dosagem, volume_frasco_ml, ativo)
              VALUES (
                ${normalizarNomeCaixaAlta(r.medicamento)},
                ${r.tipo},
                ${r.dosagem},
                ${r.volumeFrascoMl},
                true
              )
              RETURNING id
            `;
            medicamentoId = Number(criado[0].id);
            medicamentosCriados += 1;
          }

          const hoje = new Date();
          const dataEntrada = r.ajustes.length
            ? (dataDaPlanilhaEstoque(r.ajustes[0].data) || hoje)
            : hoje;

          // Lote de entrada: o saldo inicial da planilha.
          if (r.quantidade > 0) {
            await tx.$executeRaw`
              INSERT INTO public.farmacia_lotes_medicamentos
                (medicamento_id, numero_lote, fornecedor, qtd_inicial,
                 valor_unitario, data_entrada, data_validade)
              VALUES (
                ${medicamentoId},
                ${LOTE_IMPORTACAO_ESTOQUE},
                ${FORNECEDOR_IMPORTACAO_ESTOQUE},
                ${r.quantidade},
                ${r.valorUnitario ?? 0},
                ${dataEntrada},
                ${dataEntrada}
              )
            `;
            lotesCriados += 1;
            unidades += r.quantidade;
          }

          // Ajustes já lançados, na ordem do arquivo.
          let saldo = r.quantidade;
          for (const ajuste of r.ajustes) {
            const delta = Number(ajuste.qtd);
            if (!Number.isSafeInteger(delta) || delta === 0) continue;
            const saldoAnterior = saldo;
            saldo += delta;
            if (saldo < 0) saldo = 0;
            await tx.$executeRaw`
              INSERT INTO public.farmacia_ajustes_estoque
                (medicamento_id, saldo_anterior, saldo_novo, delta,
                 justificativa, responsavel, created_at)
              VALUES (
                ${medicamentoId},
                ${saldoAnterior},
                ${saldo},
                ${saldo - saldoAnterior},
                ${String(ajuste.justificativa || "Ajuste importado por planilha").slice(0, 500)},
                ${user?.nome || null},
                ${dataDaPlanilhaEstoque(ajuste.data) || dataEntrada}
              )
            `;
            ajustesCriados += 1;
          }
        }
      }
    });

    await registrarAuditoria({
      user,
      acao: "CRIAR",
      modulo: "FARMACIA_JUDICIAL",
      entidade: "Estoque",
      entidadeId: "importacao",
      descricao: `Importação de estoque por planilha: ${lotesCriados} entrada(s), ${ajustesCriados} ajuste(s) de ${resumo.total} linha(s)`,
      detalhes: {
        origem: "importacao_excel",
        total: resumo.total,
        medicamentosCriados,
        lotesCriados,
        ajustesCriados,
        existentes: resumo.existentes,
        duplicados: resumo.duplicados,
        invalidos: resumo.invalidos,
      },
    });

    revalidatePath("/camara-tecnica/farmacia-judicial");
    return {
      success: true,
      inseridos: lotesCriados,
      medicamentosCriados,
      lotesCriados,
      ajustesCriados,
      unidades,
      resumo,
    };
  } catch (error) {
    console.error("Erro ao importar estoque:", error);
    return { success: false, error: error.message };
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// IMPORTAÇÃO POR PLANILHA — ENTRADAS DE MEDICAMENTOS (lotes)
// ─────────────────────────────────────────────────────────────────────────
// Planilha do sistema anterior:
//   Medicacao · TIPO · QTD_MEDICAMENTO · Valor_Unitario · Data_Entrada ·
//   Fornecedor · Data_Registro · Valor total · Lote · Validade
//
// Cada linha é UMA ENTRADA (um lote) e vira um registro em
// `farmacia_lotes_medicamentos`. O saldo do estoque passa a somar essas
// entradas automaticamente, porque o saldo é derivado dos lotes.
//
// O nome vem junto com a concentração ("ALPRAZOLAM 1 MG"), então ele é
// separado em nome + dosagem e casado com o cadastro pela chave normalizada
// (sem acento, sem espaço antes da unidade). O que não casar é cadastrado como
// medicamento novo. Lote repetido para o mesmo medicamento não é lançado duas
// vezes. Tudo em UMA transação.
// ═══════════════════════════════════════════════════════════════════════════

/** Unidades reconhecidas ao final do nome da planilha. */
const UNIDADES_MEDICAMENTO = [
  "MG/G", "MG/ML", "MG", "MCG", "G", "ML", "UI/ML", "UI", "MUI", "%", "MEQ",
];

/**
 * "ALPRAZOLAM 1 MG" → { nome: "ALPRAZOLAM", dosagem: "1 MG" }
 * "CARBOMERO 2MG/ G (VIDISIC GEL)" → { nome: "CARBOMERO / G (VIDISIC GEL)", dosagem: "2MG" }
 * Nome sem número no fim fica inteiro, com dosagem em branco.
 */
function separarNomeDosagem(texto) {
  const bruto = String(texto ?? "").replace(/\s+/g, " ").trim();
  if (!bruto) return { nome: "", dosagem: "" };
  const unidade = UNIDADES_MEDICAMENTO.join("|");
  const re = new RegExp(
    `^(.*?)\\s*(\\d+(?:[.,]\\d+)?(?:\\s*/\\s*\\d+(?:[.,]\\d+)?)?)\\s*(${unidade})\\b\\s*(.*)$`,
    "i",
  );
  const m = bruto.match(re);
  if (!m) return { nome: bruto, dosagem: "" };
  const [, inicio, numero, un, resto] = m;
  const numeroLimpo = numero.replace(/\s+/g, "").replace(",", ".");
  const unidadeLimpa = un.toUpperCase();
  const restoLimpo = resto.trim();
  const nome = `${inicio.trim()}${restoLimpo ? ` ${restoLimpo}` : ""}`.replace(/\s+/g, " ").trim();
  return {
    nome: nome || bruto,
    dosagem: `${numeroLimpo} ${unidadeLimpa}`.trim(),
  };
}

/**
 * Número tolerante a texto vazio e a vírgula decimal.
 * O ponto continua sendo decimal ("12.58" é doze e cinquenta e oito), então só
 * a vírgula é convertida — remover o ponto transformaria 12.58 em 1258.
 */
function numeroDaPlanilha(valor) {
  if (valor === null || valor === undefined || valor === "") return null;
  if (typeof valor === "number") return Number.isFinite(valor) ? valor : null;
  const texto = String(valor).trim().replace(/\s|R\$/g, "");
  if (!texto) return null;
  const n = Number(texto.includes(",") ? texto.replace(/\./g, "").replace(",", ".") : texto);
  return Number.isFinite(n) ? n : null;
}

/** Classifica as linhas sem gravar nada (prévia da tela). */
async function classificarImportacaoEntradas(linhas) {
  const medicamentos = await prisma.$queryRaw`
    SELECT id, nome, dosagem, tipo FROM public.farmacia_medicamentos
  `;
  const porChave = new Map();
  for (const m of medicamentos) {
    porChave.set(
      `${normalizarNomeCaixaAlta(m.nome)}|${chaveDosagem(m.dosagem)}`,
      m,
    );
  }
  const lotesExistentes = new Set(
    (
      await prisma.$queryRaw`
        SELECT medicamento_id AS "medicamentoId", upper(numero_lote) AS "numeroLote"
        FROM public.farmacia_lotes_medicamentos
      `
    ).map((l) => `${Number(l.medicamentoId)}|${String(l.numeroLote).trim()}`),
  );

  const registros = [];
  for (const linha of linhas) {
    const bruto = String(linha.medicacao ?? "").replace(/\s+/g, " ").trim();
    const { nome, dosagem } = separarNomeDosagem(bruto);
    const quantidade = numeroDaPlanilha(linha.quantidade);
    const numeroLote = String(linha.lote ?? "").trim();
    const base = {
      linha: linha.linha,
      medicacao: bruto,
      nome,
      dosagem,
      quantidade,
      numeroLote,
      fornecedor: String(linha.fornecedor ?? "").trim(),
    };

    if (!bruto) {
      registros.push({ ...base, situacao: "INVALIDO", detalhe: "Medicação em branco." });
      continue;
    }
    // Quantidade em branco é aceita como zero: a entrada fica registrada e pode
    // ser completada depois.
    if (quantidade === null) base.quantidade = 0;
    const qtd = quantidade === null ? 0 : quantidade;
    if (!Number.isFinite(qtd) || qtd < 0 || !Number.isInteger(qtd)) {
      registros.push({
        ...base,
        situacao: "INVALIDO",
        detalhe: "QTD_MEDICAMENTO deve ser um número inteiro.",
      });
      continue;
    }
    // Lote em branco é aceito: a entrada recebe um número provisório derivado
    // da linha do arquivo, que pode ser corrigido depois no histórico.
    const loteFinal = numeroLote || `SEM-LOTE-${linha.linha}`;

    // Repetição é aceita: cada linha da planilha é uma ENTRADA, e o mesmo lote
    // pode chegar mais de uma vez (reposição, compra diferente). Só é
    // EXISTENTE a linha cujo lote já estava lançado no banco ANTES desta
    // importação — assim reimportar o mesmo arquivo não duplica.
    const chave = `${normalizarNomeCaixaAlta(nome)}|${chaveDosagem(dosagem)}`;
    const cadastrado = porChave.get(chave) || null;
    const medicamentoId = cadastrado ? cadastrado.id : null;

    const tipo = String(linha.tipo ?? "").trim()
      ? tipoDaPlanilha(linha.tipo)
      : cadastrado?.tipo || "Comprimido";
    const jaExisteNoBanco =
      medicamentoId && lotesExistentes.has(`${medicamentoId}|${loteFinal.toUpperCase()}`);

    registros.push({
      ...base,
      tipo,
      medicamentoId,
      numeroLote: loteFinal,
      valorUnitario: numeroDaPlanilha(linha.valorUnitario) || 0,
      dataEntrada: dataDaPlanilhaEstoque(linha.dataEntrada),
      dataValidade: dataDaPlanilhaEstoque(linha.dataValidade),
      situacao: jaExisteNoBanco ? "EXISTENTE" : "NOVO",
      detalhe: jaExisteNoBanco
        ? "Este lote já está lançado para o medicamento — não será lançado de novo."
        : medicamentoId
          ? "Medicamento já cadastrado: só a entrada será lançada."
          : "Medicamento novo: será cadastrado e a entrada lançada.",
    });
  }

  const novos = registros.filter((r) => r.situacao === "NOVO");
  const resumo = {
    total: registros.length,
    novos: novos.length,
    existentes: registros.filter((r) => r.situacao === "EXISTENTE").length,
    duplicados: registros.filter((r) => r.situacao === "DUPLICADO").length,
    invalidos: registros.filter((r) => r.situacao === "INVALIDO").length,
    medicamentosNovos: novos.filter((r) => !r.medicamentoId).length,
    medicamentosCadastrados: novos.filter((r) => r.medicamentoId).length,
    unidades: novos.reduce((s, r) => s + r.quantidade, 0),
    valorTotal: Number(
      novos
        .reduce((s, r) => s + r.quantidade * (r.valorUnitario || 0), 0)
        .toFixed(2),
    ),
  };
  return { registros, resumo };
}

/** Prévia: classifica sem gravar nada. */
export async function analisarImportacaoEntradas(linhas = []) {
  try {
    await requireAdminModulo(MODULOS.FARMACIA);
    const { registros, resumo } = await classificarImportacaoEntradas(linhas);
    return { success: true, registros, resumo };
  } catch (error) {
    console.error("Erro ao analisar importação de entradas:", error);
    return { success: false, error: error.message };
  }
}

/** Grava as entradas novas em uma transação única. Idempotente. */
export async function importarEntradas(linhas = []) {
  try {
    const user = await requireAdminModulo(MODULOS.FARMACIA);
    const { registros, resumo } = await classificarImportacaoEntradas(linhas);
    const novos = registros.filter((r) => r.situacao === "NOVO");
    if (!novos.length) return { success: true, inseridos: 0, resumo };

    let medicamentosCriados = 0;
    let lotesCriados = 0;
    let unidades = 0;
    const hoje = new Date();

    await prisma.$transaction(async (tx) => {
      const cache = new Map();
      for (const r of novos) {
        let medicamentoId = r.medicamentoId;
        if (!medicamentoId) {
          const chave = `${normalizarNomeCaixaAlta(r.nome)}|${chaveDosagem(r.dosagem)}`;
          if (cache.has(chave)) {
            medicamentoId = cache.get(chave);
          } else {
            const criado = await tx.$queryRaw`
              INSERT INTO public.farmacia_medicamentos
                (nome, tipo, dosagem, volume_frasco_ml, ativo)
              VALUES (
                ${normalizarNomeCaixaAlta(r.nome)},
                ${r.tipo},
                ${r.dosagem},
                ${null},
                true
              )
              RETURNING id
            `;
            medicamentoId = Number(criado[0].id);
            cache.set(chave, medicamentoId);
            medicamentosCriados += 1;
          }
        }

        const dataEntrada = r.dataEntrada || hoje;
        const dataValidade = r.dataValidade || dataEntrada;
        await tx.$executeRaw`
          INSERT INTO public.farmacia_lotes_medicamentos
            (medicamento_id, numero_lote, fornecedor, qtd_inicial,
             valor_unitario, data_entrada, data_validade)
          VALUES (
            ${medicamentoId},
            ${r.numeroLote},
            ${r.fornecedor || "Não informado"},
            ${r.quantidade},
            ${r.valorUnitario || 0},
            ${dataEntrada},
            ${dataValidade}
          )
        `;
        lotesCriados += 1;
        unidades += r.quantidade;
      }
    });

    await registrarAuditoria({
      user,
      acao: "CRIAR",
      modulo: "FARMACIA_JUDICIAL",
      entidade: "LoteMedicamento",
      entidadeId: "importacao",
      descricao: `Importação de entradas por planilha: ${lotesCriados} lote(s) de ${resumo.total} linha(s)`,
      detalhes: {
        origem: "importacao_excel",
        total: resumo.total,
        medicamentosCriados,
        lotesCriados,
        unidades,
        existentes: resumo.existentes,
        duplicados: resumo.duplicados,
        invalidos: resumo.invalidos,
      },
    });

    revalidatePath("/camara-tecnica/farmacia-judicial");
    return {
      success: true,
      inseridos: lotesCriados,
      medicamentosCriados,
      lotesCriados,
      unidades,
      resumo,
    };
  } catch (error) {
    console.error("Erro ao importar entradas:", error);
    return { success: false, error: error.message };
  }
}
