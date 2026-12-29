"use server";

import {
  requireAdminDeAlgumModulo,
  requireAdminModulo,
  requireAcessoModulo,
  requireAcessoPessoas,
  requirePermissao,
  requireUsuarioAutenticado,
} from "@/lib/auth";
import { MODULOS } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { validarPessoaParaVinculo } from "@/lib/situacaoPessoaGuard";
import { registrarAuditoria } from "@/lib/audit";
import { normalizarNomeCaixaAlta } from "@/lib/nomeCaixaAlta";
import { revalidatePath } from "next/cache";
import { situacaoRegistro } from "@/components/cadastros/situacaoCadastro";
import {
  criarPessoaTx,
  atualizarPessoaTx,
  gravarEnderecoTx,
} from "@/lib/pessoa";
import { gerarCpfProvisorio, isCpfProvisorio, normalizarCpfChave } from "@/lib/cpf";
import { dataLocalDeInstante, intervaloDoAno } from "@/lib/datas/diaLocal";

// Função auxiliar com fuso horário seguro para formatar DATE em DD/MM/YYYY
function formatDateToBR(dateObjOrString) {
  if (!dateObjOrString) return "-";

  try {
    if (typeof dateObjOrString === "string") {
      const cleanStr = dateObjOrString.split("T")[0];
      const parts = cleanStr.split("-");
      if (parts.length === 3) {
        return `${parts[2].padStart(2, "0")}/${parts[1].padStart(2, "0")}/${parts[0]}`;
      }
      return cleanStr;
    }

    if (dateObjOrString instanceof Date && !isNaN(dateObjOrString.getTime())) {
      const day = String(dateObjOrString.getUTCDate()).padStart(2, "0");
      const month = String(dateObjOrString.getUTCMonth() + 1).padStart(2, "0");
      const year = dateObjOrString.getUTCFullYear();
      return `${day}/${month}/${year}`;
    }
  } catch (err) {
    console.error("Erro ao formatar data:", err);
  }

  return "-";
}

// Converte string de data em Date válida, aceitando ISO (YYYY-MM-DD) ou BR
// (DD/MM/YYYY). Retorna null se vazia/inválida (evita `new Date("Invalid Date")`).
function parseDataSegura(valor) {
  if (!valor) return null;
  const s = String(valor).trim();
  if (!s || s === "-") return null;

  // BR: DD/MM/YYYY -> YYYY-MM-DD
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  const iso = br ? `${br[3]}-${br[2]}-${br[1]}` : s;

  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
}

// Monta a competência "YYYY-MM" a partir de mês/ano (com fallback na data de liberação).
function montarCompetenciaCota({
  quotaCompetenceYear,
  quotaCompetenceMonth,
  releaseDate,
  releaseDateRaw,
}) {
  const ano = String(quotaCompetenceYear || "").slice(0, 4);
  const mes = String(quotaCompetenceMonth || "").padStart(2, "0").slice(0, 2);
  if (ano && mes && ano.length === 4 && mes !== "00") return `${ano}-${mes}`;
  // Fallback: deriva da data de liberação, se válida.
  const d = parseDataSegura(releaseDateRaw || releaseDate);
  if (d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    return `${y}-${m}`;
  }
  return null;
}

// 1. Buscar todos os pedidos relacionando as tabelas pessoa, procedimento, ubs e medicos
export async function getPedidosExames() {
  // Leitura de dados do módulo Regulação: exige vínculo (GESTOR sempre passa).
  try {
    await requireAcessoModulo(MODULOS.REGULACAO);
    return buscarPedidosMapeados();
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      console.error("Acesso negado a getPedidosExames:", error.message);
      return [];
    }
    throw error;
  }
}

// ── DASHBOARD DA REGULAÇÃO: pedidos filtrados por ANO (servidor) ────────────
// `ano`: number (ex.: 2026) | "todos"/null (sem filtro) | undefined (ano atual).
// REGRA DE DATA (única para todo o dashboard, para que taxa de liberação,
// valores, fila, auditoria e tempo médio fiquem coerentes entre si):
//   • o pedido pertence ao ano de PedidoExame.dataSolicitacao (data do pedido).
// Janela do ano no dia de Brasília: [1º jan 00:00 local, 1º jan seguinte),
// fim EXCLUSIVO, igual ao resto do sistema. Pedidos sem dataSolicitacao ficam
// fora quando há filtro de ano.
export async function getPedidosDashboard(ano) {
  try {
    await requireAcessoModulo(MODULOS.REGULACAO);
    let where;
    const janela = intervaloDoAno(ano);
    if (janela) {
      where = { dataSolicitacao: { gte: janela.de, lt: janela.ate } };
    }
    return { success: true, data: await buscarPedidosMapeados(where) };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao buscar pedidos do dashboard:", error);
    return { success: false, error: "Erro ao carregar o dashboard." };
  }
}

async function buscarPedidosMapeados(where) {
  try {
    const data = await prisma.pedidoExame.findMany({
      where,
      include: {
        pessoa: true,
        procedimento: {
          include: { tipoExame: true },
        },
        ubs: true,
        medicoSolicitante: true,
        medicoResponsavel: true,
      },
      orderBy: { dataSolicitacao: "desc" },
    });

    return data.map((item) => {
      // Instante → dia de Brasília (toISOString trocava de dia após as 21h).
      const dataLiberacaoStr = dataLocalDeInstante(item.dataLiberacao);
      const dataSolicitacaoRaw = dataLocalDeInstante(item.dataSolicitacao) || "";

      const examName = item.procedimento?.tipoExame?.nome || "EXA";
      const prefix = examName.trim().substring(0, 3).toUpperCase();
      const customCode = `${prefix}${item.id}`;

      return {
        id: customCode,
        dbId: item.id,
        examType: item.procedimento?.tipoExame?.nome || "",
        examTypeId: item.procedimento?.tipoExameId || null,
        procedure: item.procedimento?.nome || "",
        procedureId: item.procedimentoId,
        // Valor efetivo do pedido: o histórico gravado em `valor` prevalece;
        // sem ele, o preço do procedimento (regra anterior).
        estimatedCost: item.valor != null
          ? Number(item.valor)
          : item.procedimento
            ? Number(item.procedimento.valor)
            : 0,
        patientName: item.pessoa?.nomeCompleto || "",
        motherName: item.pessoa?.nomeMae || "",
        birthDate: item.pessoa?.dataNascimento
          ? formatDateToBR(item.pessoa.dataNascimento)
          : "",
        cpf: item.pessoaCpf,
        susCard: item.cnsPaciente || "",

        requestDate: formatDateToBR(dataSolicitacaoRaw),
        requestDateRaw: dataSolicitacaoRaw,

        classification: item.classificacaoRisco || "Verde",
        localRealizacao: item.localRealizacao || "",
        // Competência que debita o financeiro: usa competenciaCota ("YYYY-MM")
        // se existir; senão, cai no fallback antigo (mês/ano da data de liberação).
        competence: item.competenciaCota
          ? `${item.competenciaCota.slice(5, 7)}/${item.competenciaCota.slice(0, 4)}`
          : dataLiberacaoStr
            ? `${dataLiberacaoStr.slice(5, 7)}/${dataLiberacaoStr.slice(0, 4)}`
            : "",
        quotaCompetenceMonth: item.competenciaCota
          ? item.competenciaCota.slice(5, 7)
          : dataLiberacaoStr
            ? dataLiberacaoStr.slice(5, 7)
            : "",
        quotaCompetenceYear: item.competenciaCota
          ? item.competenciaCota.slice(0, 4)
          : dataLiberacaoStr
            ? dataLiberacaoStr.slice(0, 4)
            : "",
        requestDoctor: item.medicoSolicitante?.nome || "",
        requestDoctorId: item.medicoSolicitanteId || "",
        requestUbs: item.ubs?.nome || "",
        requestUbsId: item.ubsResponsavelId || "",
        justification: item.observacao || "",
        status: item.status,
        communicationDate: dataLocalDeInstante(item.dataComunicacao) || "",
        communicationStatus: item.statusComunicacao || "",
        quota: item.tipoCota || "",
        generalObservation: item.observacao || "",
        regulatorDoctor: item.medicoResponsavel?.nome || null,
        regulatorDoctorId: item.medicoResponsavelId || "",
        releaseDate: formatDateToBR(dataLiberacaoStr),
        releaseDateRaw: dataLiberacaoStr,
        billingDate: "",
      };
    });
  } catch (error) {
    console.error("Erro ao buscar pedidos no banco:", error);
    return [];
  }
}

// 2. Buscar Dados Auxiliares
// ATENÇÃO: além da tela de novo pedido da Regulação, esta função alimenta as telas
// de Gerenciamento > Médicos e UBS (ambas GESTOR ∨ REGULACAO/ADMIN). Por isso a
// guarda é "admin de módulo" e não "acesso ao módulo": fechar por módulo quebraria
// essas duas telas de Gerenciamento.
export async function getAuxiliaryData() {
  try {
    await requireAdminDeAlgumModulo();
    const [tiposExame, procedimentos, medicos, ubsList, pessoas] =
      await Promise.all([
        prisma.tipoExame.findMany({ orderBy: { nome: "asc" } }),
        prisma.procedimento.findMany({
          include: { tipoExame: true },
          orderBy: { nome: "asc" },
        }),
        prisma.medico.findMany({
          where: { ativo: true },
          orderBy: { nome: "asc" },
        }),
        prisma.ubs.findMany({
          where: { ativo: true },
          orderBy: { nome: "asc" },
        }),
        prisma.pessoa.findMany({
          // Inclui pessoas FALECIDAS: pesquisa e consulta são permitidas; o
          // bloqueio de novo pedido acontece ao selecionar (frontend) e na
          // gravação (backend), com a mensagem única.
          where: { unificadoEmCpf: null },
          include: {
            enderecos: { where: { enderecoAtual: true } },
            ubsReferencia: true,
          },
          orderBy: { nomeCompleto: "asc" },
          // Removido: take: 100 (limitava a lista)
        }),
      ]);

    // Catálogo do formulário: um tipo de exame (categoria) só é oferecido se
    // estiver ativo; o procedimento, se ele E o tipo dele estiverem ativos.
    // `disponivel` repete a mesma regra no dado, para a tela não recalculá-la.
    const disponivelDe = (p) =>
      situacaoRegistro({ ativo: p.ativo, paiAtivo: p.tipoExame?.ativo !== false })
        .operacional;

    return {
      tiposExame: tiposExame
        .filter((t) => t.ativo !== false)
        .map((t) => ({ id: t.id, nome: t.nome })),
      procedimentos: procedimentos.map((p) => ({
        id: p.id,
        nome: p.nome,
        valor: Number(p.valor),
        tipoExameId: p.tipoExameId,
        tipoExameNome: p.tipoExame.nome,
        disponivel: disponivelDe(p),
      })),
      medicos: medicos.map((m) => ({
        id: m.id,
        nome: m.nome,
        crm: m.crm,
        ufCrm: m.ufCrm,
        especialidade: m.especialidade,
        tipo: m.tipo || "Solicitante",
      })),
      ubsList: ubsList.map((u) => ({ id: u.id, nome: u.nome, cnes: u.cnes })),
      pessoas: pessoas.map((p) => {
        const endereco = p.enderecos && p.enderecos[0];
        return {
          cpf: p.cpf,
          cns: p.cns || "",
          nomeCompleto: p.nomeCompleto,
          situacao: p.situacao,
          nomeMae: p.nomeMae,
          sexo: p.sexo || "",
          telefone: p.telefone,
          dataNascimento: formatDateToBR(p.dataNascimento),
          ubsReferenciaId: p.ubsReferenciaId || "",
          ubsReferencia: p.ubsReferencia?.nome || "",
          logradouro: endereco?.logradouro || "",
          numero: endereco?.numero || "",
          complemento: endereco?.complemento || "",
          bairro: endereco?.bairro || "",
          cidade: endereco?.cidade || "",
          uf: endereco?.uf || "",
          cep: endereco?.cep || "",
        };
      }),
    };
  } catch (error) {
    console.error("Erro ao carregar dados auxiliares:", error);
    return {
      tiposExame: [],
      procedimentos: [],
      medicos: [],
      ubsList: [],
      pessoas: [],
    };
  }
}

// 3. Buscar uma pessoa específica por CPF ou Nome (Suporta CPF limpo ou formatado)
// Busca de pessoa = cadastro ÚNICO compartilhado entre Regulação, Junta, Farmácia e
// CCZ. Deve continuar disponível para qualquer usuário logado (integração do EMPI).
export async function searchPessoa(term) {
  // Cadastro único (EMPI): qualquer usuário LOGADO pode buscar, mas a busca
  // exige sessão válida — nunca é pública.
  await requireUsuarioAutenticado();
  try {
    if (!term) return null;
    const cleanTerm = term.replace(/\D/g, "");

    const pessoa = await prisma.pessoa.findFirst({
      where: {
        ativo: true,
        OR: [
          { cpf: term },
          ...(cleanTerm ? [{ cpf: cleanTerm }] : []),
          { nomeCompleto: { contains: term, mode: "insensitive" } },
        ],
      },
    });

    if (!pessoa) return null;

    return {
      ...pessoa,
      dataNascimento: formatDateToBR(pessoa.dataNascimento),
    };
  } catch (error) {
    console.error("Erro ao buscar pessoa:", error);
    return null;
  }
}

// 4. Autocomplete de Pessoas (Suporta CPF limpo ou formatado)
// Idem item 3: cadastro único, aberto a qualquer usuário logado (máx. 10 resultados).
export async function searchPessoasAutocomplete(term) {
  await requireUsuarioAutenticado();
  if (!term || term.trim().length < 2) return [];

  try {
    const cleanTerm = term.replace(/\D/g, "");

    const pessoas = await prisma.pessoa.findMany({
      where: {
        ativo: true,
        OR: [
          { cpf: { contains: term } },
          ...(cleanTerm ? [{ cpf: { contains: cleanTerm } }] : []),
          { nomeCompleto: { contains: term, mode: "insensitive" } },
        ],
      },
      take: 10,
    });

    return pessoas.map((p) => ({
      cpf: p.cpf,
      cns: p.cns || "",
      nomeCompleto: p.nomeCompleto,
      nomeMae: p.nomeMae,
      dataNascimento: formatDateToBR(p.dataNascimento),
    }));
  } catch (error) {
    console.error("Erro no autocomplete de pessoa:", error);
    return [];
  }
}

// 5. Salvar Novo Pedido
export async function createPedidoExame(data) {
  try {
    const user = await requirePermissao(MODULOS.REGULACAO, "novo_pedido", "criar");

    // Situação cadastral (fonte única): validação central refeita no backend
    // no momento de salvar, ANTES de qualquer catálogo — pessoa falecida
    // recebe a mensagem única de bloqueio de novos vínculos.
    const aptoPedido = await validarPessoaParaVinculo(data.cpf);
    if (!aptoPedido.ok) return { success: false, error: aptoPedido.error };

    // Disponibilidade operacional validada no servidor: não basta o
    // procedimento estar ativo, o tipo de exame dele também precisa estar.
    const procedimentoPedido = await prisma.procedimento.findUnique({
      where: { id: Number(data.procedureId) },
      include: { tipoExame: { select: { ativo: true } } },
    });
    if (!procedimentoPedido) {
      return { success: false, error: "Selecione um procedimento válido." };
    }
    if (
      !situacaoRegistro({
        ativo: procedimentoPedido.ativo,
        paiAtivo: procedimentoPedido.tipoExame?.ativo !== false,
      }).operacional
    ) {
      return {
        success: false,
        error:
          "Este procedimento está indisponível (inativo ou com o tipo de exame inativo) e não pode ser usado em novos pedidos.",
      };
    }


    const newRecord = await prisma.pedidoExame.create({
      data: {
        pessoaCpf: data.cpf,
        cnsPaciente: data.susCard || null,
        procedimentoId: Number(data.procedureId),
        medicoSolicitanteId: data.medicoSolicitanteId
          ? Number(data.medicoSolicitanteId)
          : null,
        ubsResponsavelId: data.ubsResponsavelId
          ? Number(data.ubsResponsavelId)
          : null,
        classificacaoRisco: data.classification,
        localRealizacao: data.localRealizacao || null,
        observacao: data.justification,
        status: "Aguardando",
      },
    });

    await registrarAuditoria({
      user,
      acao: "CRIAR",
      modulo: "REGULACAO",
      entidade: "PedidoExame",
      entidadeId: String(newRecord.id),
      descricao: `Pedido de exame #${newRecord.id} criado`,
    });

    revalidatePath("/regulacao");
    return { success: true, data: newRecord };
  } catch (error) {
    console.error("Erro ao criar pedido:", error);
    return { success: false, error: error.message };
  }
}

// 6. Atualizar Comunicação (data e/ou status)
// `extra` pode conter { statusComunicacao }. Quando não informado, mantém a
// lógica antiga de marcar ENVIADO/PENDENTE conforme a data.
export async function updateCommunicationDate(idStr, dateStr, extra = {}) {
  try {
    const user = await requirePermissao(MODULOS.REGULACAO, "lista_espera", "editar");
    const numericId = Number(String(idStr).replace(/\D/g, ""));

    const data = {
      dataComunicacao: dateStr ? new Date(dateStr) : null,
    };

    if (extra && typeof extra.statusComunicacao === "string") {
      data.statusComunicacao = extra.statusComunicacao || null;
    } else {
      data.statusComunicacao = dateStr ? "ENVIADO" : "PENDENTE";
    }

    await prisma.pedidoExame.update({
      where: { id: numericId },
      data,
    });

    await registrarAuditoria({
      user,
      acao: "EDITAR",
      modulo: "REGULACAO",
      entidade: "PedidoExame",
      entidadeId: String(numericId),
      descricao: `Comunicação do pedido #${numericId} atualizada`,
      detalhes: { statusComunicacao: data.statusComunicacao },
    });

    revalidatePath("/regulacao");
    return { success: true };
  } catch (error) {
    console.error("Erro ao atualizar comunicação:", error);
    return { success: false };
  }
}

// 7. Liberar Paciente
export async function releasePaciente(idStr, releaseData) {
  try {
    const user = await requirePermissao(MODULOS.REGULACAO, "liberados", "liberar");
    const numericId = Number(String(idStr).replace(/\D/g, ""));
    const pedidoAtual = await prisma.pedidoExame.findUnique({
      where: { id: numericId },
      select: { valor: true, procedimento: { select: { valor: true } } },
    });
    await prisma.pedidoExame.update({
      where: { id: numericId },
      data: {
        status: "Liberado",
        // Congela o valor efetivo na liberação (histórico), sem tocar no preço
        // do procedimento.
        valor: pedidoAtual?.valor ?? pedidoAtual?.procedimento?.valor ?? null,
        tipoCota: releaseData.quota,
        dataLiberacao: new Date(releaseData.releaseDate),
        competenciaCota: montarCompetenciaCota(releaseData),
        observacao: releaseData.generalObservation,
        dataComunicacao: parseDataSegura(releaseData.communicationDate),
        statusComunicacao: releaseData.communicationStatus || null,
        medicoResponsavelId: releaseData.regulatorDoctorId
          ? Number(releaseData.regulatorDoctorId)
          : null,
      },
    });

    await registrarAuditoria({
      user,
      acao: "LIBERAR",
      modulo: "REGULACAO",
      entidade: "PedidoExame",
      entidadeId: String(numericId),
      descricao: `Pedido de exame #${numericId} liberado`,
    });

    revalidatePath("/regulacao");
    return { success: true };
  } catch (error) {
    console.error("Erro ao liberar paciente:", error);
    return { success: false };
  }
}

// 8. Cadastrar Nova Pessoa / Paciente
export async function createPessoa(data) {
  try {
    const user = await requireAcessoPessoas();
    const result = await prisma.$transaction(async (tx) => {
      // Pessoa sem CPF: a chave vem do gerador do banco (T + 10 dígitos).
      // O CPF oficial é informado depois, na edição, quando o provisório
      // pode ser substituído (atualizarPessoaComCpf).
      const semCpf = !String(data?.cpf || "").replace(/\D/g, "");
      const cpfChave = semCpf ? await gerarCpfProvisorio(tx) : data.cpf;
      // Pessoa já existente não é recadastrada nem tem dados sobrescritos: o
      // cadastro é único e a edição é parcial (campo ausente é preservado).
      // Só se cria registro novo quando o CPF não existe na Pessoa central.
      const existente = await tx.pessoa.findUnique({
        where: { cpf: normalizarCpfChave(cpfChave) },
        select: { cpf: true },
      });
      if (existente) {
        await gravarEnderecoTx(tx, cpfChave, data);
        return { ...existente, jaExistia: true };
      }
      // criarPessoaTx grava todos os campos obrigatórios (inclui sexo e cns).
      const pessoa = await criarPessoaTx(tx, { ...data, cpf: cpfChave });
      await gravarEnderecoTx(tx, pessoa.cpf, data);
      return pessoa;
    });

    await registrarAuditoria({
      user,
      acao: "CRIAR",
      modulo: "REGULACAO",
      entidade: "Pessoa",
      entidadeId: String(result.cpf),
      descricao: `Pessoa '${result.nomeCompleto || result.cpf}' cadastrada`,
      detalhes: isCpfProvisorio(result.cpf) ? { cpfProvisorio: true } : undefined,
    });

    revalidatePath("/regulacao");
    return { success: true, data: result };
  } catch (error) {
    console.error("Erro ao cadastrar pessoa:", error);
    return { success: false, error: error.message };
  }
}

// 9. Cadastrar Novo Médico
export async function createMedico(data) {
  try {
    const user = await requireAdminModulo(MODULOS.REGULACAO);
    const medico = await prisma.medico.create({
      data: {
        nome: normalizarNomeCaixaAlta(data.nome),
        crm: data.crm,
        ufCrm: data.ufCrm.toUpperCase(),
        especialidade: data.especialidade,
        tipo: data.tipo || "Solicitante",
      },
    });

    await registrarAuditoria({
      user,
      acao: "CRIAR",
      modulo: "REGULACAO",
      entidade: "Medico",
      entidadeId: String(medico.id),
      descricao: `Médico '${medico.nome}' cadastrado`,
    });

    revalidatePath("/regulacao");
    return { success: true, data: medico };
  } catch (error) {
    console.error("Erro ao cadastrar médico:", error);
    return { success: false, error: error.message };
  }
}

// 10. Cadastrar Nova UBS
export async function createUbs(data) {
  try {
    const user = await requireAdminModulo(MODULOS.REGULACAO);
    const ubs = await prisma.ubs.create({
      data: {
        nome: normalizarNomeCaixaAlta(data.nome),
        cnes: data.cnes,
      },
    });

    await registrarAuditoria({
      user,
      acao: "CRIAR",
      modulo: "REGULACAO",
      entidade: "Ubs",
      entidadeId: String(ubs.id),
      descricao: `UBS '${ubs.nome}' cadastrada`,
    });

    revalidatePath("/regulacao");
    return { success: true, data: ubs };
  } catch (error) {
    console.error("Erro ao cadastrar UBS:", error);
    return { success: false, error: error.message };
  }
}

// 11. Cadastrar Novo Procedimento
export async function createProcedimento(data) {
  try {
    const user = await requireAdminModulo(MODULOS.REGULACAO);
    const procedimento = await prisma.procedimento.create({
      data: {
        nome: normalizarNomeCaixaAlta(data.nome),
        valor: parseFloat(data.valor),
        tipoExameId: Number(data.tipoExameId),
      },
    });

    await registrarAuditoria({
      user,
      acao: "CRIAR",
      modulo: "REGULACAO",
      entidade: "Procedimento",
      entidadeId: String(procedimento.id),
      descricao: `Procedimento '${procedimento.nome}' cadastrado`,
    });

    revalidatePath("/regulacao");
    return { success: true, data: procedimento };
  } catch (error) {
    console.error("Erro ao cadastrar procedimento:", error);
    return { success: false, error: error.message };
  }
}

// 12. Atualizar Procedimento
export async function updateProcedimento(id, data) {
  try {
    const user = await requireAdminModulo(MODULOS.REGULACAO);
    const procedimento = await prisma.procedimento.update({
      where: { id: Number(id) },
      data: {
        nome: normalizarNomeCaixaAlta(data.nome),
        valor: parseFloat(data.valor),
        tipoExameId: Number(data.tipoExameId),
      },
    });

    await registrarAuditoria({
      user,
      acao: "EDITAR",
      modulo: "REGULACAO",
      entidade: "Procedimento",
      entidadeId: String(procedimento.id),
      descricao: `Procedimento '${procedimento.nome}' atualizado`,
    });

    revalidatePath("/regulacao");
    return { success: true, data: procedimento };
  } catch (error) {
    console.error("Erro ao atualizar procedimento:", error);
    return { success: false, error: error.message };
  }
}

// 12b. Excluir Procedimento
export async function deleteProcedimento(id) {
  try {
    const user = await requireAdminModulo(MODULOS.REGULACAO);
    await prisma.procedimento.delete({ where: { id: Number(id) } });
    await registrarAuditoria({
      user,
      acao: "EXCLUIR",
      modulo: "REGULACAO",
      entidade: "Procedimento",
      entidadeId: String(Number(id)),
      descricao: `Procedimento #${Number(id)} excluído`,
    });
    revalidatePath("/regulacao");
    return { success: true };
  } catch (error) {
    console.error("Erro ao excluir procedimento:", error);
    // P2003: procedimento vinculado a pedidos de exame.
    if (error.code === "P2003") {
      return {
        success: false,
        error: "Não é possível excluir: há pedidos de exame usando este procedimento.",
      };
    }
    return { success: false, error: error.message };
  }
}

// 13. Buscar Tetos de Cotas Financeiras
export async function getCotasFinanceiras(tipoExameId = null) {
  try {
    // Leitura: OPERADOR também visualiza (Financeiro somente-leitura, FR-8).
    await requireAcessoModulo(MODULOS.REGULACAO);
    // Sem categoria: devolve todas (usos legados). Com categoria: só as dela.
    const filtro = tipoExameId === null || tipoExameId === undefined || tipoExameId === ""
      ? {}
      : { tipoExameId: Number(tipoExameId) };
    const data = await prisma.cotaFinanceira.findMany({
      where: filtro,
      orderBy: [{ tipoExameId: "asc" }, { tipoCota: "asc" }],
    });
    return data.map((c) => ({
      id: c.id,
      tipoExameId: c.tipoExameId,
      tipoCota: c.tipoCota,
      mes: c.mes,
      ano: c.ano,
      valorTeto: Number(c.valorTeto),
    }));
  } catch (error) {
    console.error("Erro ao buscar cotas financeiras:", error);
    return [];
  }
}

// 13. Salvar Teto de Cota
export async function saveCotaFinanceira({ tipoCota, mes, ano, valorTeto, tipoExameId = null }) {
  try {
    const user = await requireAdminModulo(MODULOS.REGULACAO);

    // Normaliza a competência (mês com 2 dígitos, ano com 4).
    const mesStr = String(mes ?? "").padStart(2, "0").slice(0, 2);
    const anoStr = String(ano ?? "").slice(0, 4);

    // Aceita número (1000.5) ou string ("1.000,50"/"1000,50"/"1000.5").
    let valorNum;
    if (typeof valorTeto === "number") {
      valorNum = valorTeto;
    } else {
      const normalizado = String(valorTeto ?? "")
        .replace(/[R$\s]/g, "")
        .replace(/\./g, "")
        .replace(",", ".");
      valorNum = parseFloat(normalizado);
    }

    if (!Number.isFinite(valorNum) || valorNum < 0) {
      return { success: false, error: "Informe um valor de teto válido." };
    }
    if (!tipoCota || !mesStr || !anoStr) {
      return { success: false, error: "Competência (mês/ano) ou tipo de cota inválidos." };
    }

    // A categoria faz parte da chave: salvar um Tipo de Exame nunca altera
    // o teto de outro.
    const categoriaId = tipoExameId === null || tipoExameId === undefined || tipoExameId === ""
      ? null
      : Number(tipoExameId);

    const record = await prisma.cotaFinanceira.upsert({
      where: {
        tipoExameId_tipoCota_mes_ano: {
          tipoExameId: categoriaId,
          tipoCota,
          mes: mesStr,
          ano: anoStr,
        },
      },
      update: {
        valorTeto: valorNum,
      },
      create: {
        tipoExameId: categoriaId,
        tipoCota,
        mes: mesStr,
        ano: anoStr,
        valorTeto: valorNum,
      },
    });

    await registrarAuditoria({
      user,
      acao: "SALVAR",
      modulo: "REGULACAO",
      entidade: "CotaFinanceira",
      entidadeId: String(record.id),
      descricao: `Teto de cota '${tipoCota}' salvo para ${mesStr}/${anoStr}`,
      detalhes: { tipoCota, tipoExameId: categoriaId, mes: mesStr, ano: anoStr, valorTeto: valorNum },
    });

    revalidatePath("/regulacao");
    // Serializa para tipos simples (Decimal/Date não podem ir para o client).
    return {
      success: true,
      data: {
        id: record.id,
        tipoExameId: record.tipoExameId,
        tipoCota: record.tipoCota,
        mes: record.mes,
        ano: record.ano,
        valorTeto: Number(record.valorTeto),
        createdAt: record.createdAt ? record.createdAt.toISOString() : null,
      },
    };
  } catch (error) {
    console.error("Erro ao salvar teto de cota:", error);
    return { success: false, error: error.message };
  }
}

// 13c. Buscar Planejamento Mensal por Cidade (de um ano)
export async function getPlanejamentoCidades(ano, tipoExameId = null) {
  try {
    // Leitura: OPERADOR também visualiza (Financeiro somente-leitura, FR-8).
    await requireAcessoModulo(MODULOS.REGULACAO);
    const anoStr = String(ano ?? "").slice(0, 4);
    // Planejamento independente por categoria. Sem categoria, devolve tudo.
    const filtro = tipoExameId === null || tipoExameId === undefined || tipoExameId === ""
      ? { ano: anoStr }
      : { ano: anoStr, tipoExameId: Number(tipoExameId) };
    const registros = await prisma.planejamentoCidade.findMany({ where: filtro });
    return registros.map((r) => ({
      tipoExameId: r.tipoExameId,
      cidade: r.cidade,
      ano: r.ano,
      mes: r.mes,
      valor: Number(r.valor),
      updatedBy: r.updatedBy || null,
      updatedAt: r.updatedAt ? r.updatedAt.toISOString() : null,
    }));
  } catch (error) {
    console.error("Erro ao buscar planejamento por cidade:", error);
    return [];
  }
}

// 13d. Salvar uma célula do Planejamento (cidade + ano + mês)
export async function savePlanejamentoCidade({ cidade, ano, mes, valor, tipoExameId = null }) {
  try {
    const user = await requireAdminModulo(MODULOS.REGULACAO);

    const cidadeStr = String(cidade ?? "").trim();
    const anoStr = String(ano ?? "").slice(0, 4);
    const mesStr = String(mes ?? "").padStart(2, "0").slice(0, 2);

    let valorNum;
    if (typeof valor === "number") {
      valorNum = valor;
    } else {
      const normalizado = String(valor ?? "")
        .replace(/[R$\s]/g, "")
        .replace(/\./g, "")
        .replace(",", ".");
      valorNum = parseFloat(normalizado);
    }
    if (!Number.isFinite(valorNum) || valorNum < 0) valorNum = 0;

    if (!cidadeStr || !anoStr || !mesStr) {
      return { success: false, error: "Cidade ou competência inválidas." };
    }

    // A categoria faz parte da chave: salvar uma nunca sobrescreve outra.
    const categoriaId = tipoExameId === null || tipoExameId === undefined || tipoExameId === ""
      ? null
      : Number(tipoExameId);

    const record = await prisma.planejamentoCidade.upsert({
      where: {
        tipoExameId_cidade_ano_mes: {
          tipoExameId: categoriaId,
          cidade: cidadeStr,
          ano: anoStr,
          mes: mesStr,
        },
      },
      update: { valor: valorNum, updatedBy: user?.nome || null },
      create: {
        tipoExameId: categoriaId,
        cidade: cidadeStr,
        ano: anoStr,
        mes: mesStr,
        valor: valorNum,
        updatedBy: user?.nome || null,
      },
    });

    await registrarAuditoria({
      user,
      acao: "SALVAR",
      modulo: "REGULACAO",
      entidade: "PlanejamentoCidade",
      entidadeId: `${categoriaId ?? "geral"}/${cidadeStr}/${anoStr}/${mesStr}`,
      descricao: `Planejamento de '${cidadeStr}' salvo para ${mesStr}/${anoStr}`,
      detalhes: { cidade: cidadeStr, tipoExameId: categoriaId, ano: anoStr, mes: mesStr, valor: valorNum },
    });

    revalidatePath("/regulacao");
    return {
      success: true,
      data: {
        cidade: record.cidade,
        ano: record.ano,
        mes: record.mes,
        valor: Number(record.valor),
        updatedBy: record.updatedBy || null,
        updatedAt: record.updatedAt ? record.updatedAt.toISOString() : null,
      },
    };
  } catch (error) {
    console.error("Erro ao salvar planejamento por cidade:", error);
    return { success: false, error: error.message };
  }
}

// 14. Atualizar Data de Faturamento
export async function updateBillingDate(idStr, dateStr) {
  try {
    const user = await requireAdminModulo(MODULOS.REGULACAO);
    const numericId = Number(String(idStr).replace(/\D/g, ""));
    await prisma.pedidoExame.update({
      where: { id: numericId },
      data: {
        dataComunicacao: dateStr ? new Date(dateStr) : null,
      },
    });

    await registrarAuditoria({
      user,
      acao: "EDITAR",
      modulo: "REGULACAO",
      entidade: "PedidoExame",
      entidadeId: String(numericId),
      descricao: `Data de faturamento do pedido #${numericId} atualizada`,
    });

    revalidatePath("/regulacao");
    return { success: true };
  } catch (error) {
    console.error("Erro ao atualizar data de faturamento:", error);
    return { success: false };
  }
}

// 15. Atualizar Pedido
export async function updatePedidoExame(idStr, updateData) {
  try {
    const user = await requirePermissao(MODULOS.REGULACAO, "novo_pedido", "editar");
    const numericId = Number(String(idStr).replace(/\D/g, ""));
    const isRevertingToWaiting = updateData.status === "Aguardando";

    const payload = {
      status: updateData.status,
      classificacaoRisco: updateData.classification,
      localRealizacao: updateData.localRealizacao ?? null,
      cnsPaciente: updateData.susCard || null,
      observacao:
        updateData.justification || updateData.generalObservation || null,
      medicoSolicitanteId: updateData.requestDoctorId
        ? Number(updateData.requestDoctorId)
        : null,
      ubsResponsavelId: updateData.requestUbsId
        ? Number(updateData.requestUbsId)
        : null,
    };

    if (updateData.procedureId) {
      const procedimentoTroca = await prisma.procedimento.findUnique({
        where: { id: Number(updateData.procedureId) },
        include: { tipoExame: { select: { ativo: true } } },
      });
      if (
        !procedimentoTroca ||
        !situacaoRegistro({
          ativo: procedimentoTroca.ativo,
          paiAtivo: procedimentoTroca.tipoExame?.ativo !== false,
        }).operacional
      ) {
        return {
          success: false,
          error:
            "Este procedimento está indisponível (inativo ou com o tipo de exame inativo).",
        };
      }
      payload.procedimentoId = Number(updateData.procedureId);
    }

    // Data de comunicação (quando editada na tela de autorização).
    if (updateData.communicationDate !== undefined) {
      payload.dataComunicacao = parseDataSegura(updateData.communicationDate);
    }
    // Status de comunicação (quando editado na tela de autorização).
    if (updateData.communicationStatus !== undefined) {
      payload.statusComunicacao = updateData.communicationStatus || null;
    }

    if (isRevertingToWaiting) {
      payload.tipoCota = null;
      payload.dataLiberacao = null;
      payload.competenciaCota = null;
      payload.medicoResponsavelId = null;
    } else {
      payload.tipoCota = updateData.quota || null;
      // Prefere a data ISO (releaseDateRaw); aceita BR como fallback.
      payload.dataLiberacao = parseDataSegura(
        updateData.releaseDateRaw || updateData.releaseDate,
      );
      payload.competenciaCota = montarCompetenciaCota(updateData);
      payload.medicoResponsavelId = updateData.regulatorDoctorId
        ? Number(updateData.regulatorDoctorId)
        : null;
    }

    await prisma.pedidoExame.update({
      where: { id: numericId },
      data: payload,
    });

    await registrarAuditoria({
      user,
      acao: "EDITAR",
      modulo: "REGULACAO",
      entidade: "PedidoExame",
      entidadeId: String(numericId),
      descricao: `Pedido de exame #${numericId} atualizado`,
      detalhes: { status: payload.status },
    });

    revalidatePath("/regulacao");
    return { success: true };
  } catch (error) {
    console.error("Erro ao atualizar pedido:", error);
    return { success: false, error: error.message };
  }
}

// 16. Cancelar Pedido (padrão da Regulação)
//
// A Regulação NÃO exclui pedido. Pedido cancelado continua existindo com
// status "Cancelado": some das listas de trabalho, mantém o histórico de quem
// pediu, quem liberou e o que foi comunicado — informação que a exclusão
// definitiva apagaria. Exclusão de verdade é permissão excepcional
// (`novo_pedido:excluir`), para corrigir lançamento errado.
export async function cancelarPedidoExame(idStr, motivo) {
  try {
    const user = await requirePermissao(MODULOS.REGULACAO, "novo_pedido", "editar");
    const numericId = Number(String(idStr).replace(/\D/g, ""));
    if (!Number.isInteger(numericId) || numericId <= 0) {
      return { success: false, error: "Pedido inválido." };
    }

    const motivoTexto = String(motivo || "").trim();
    if (motivoTexto.length < 5) {
      return { success: false, error: "Informe o motivo do cancelamento (mínimo 5 caracteres)." };
    }

    const pedido = await prisma.pedidoExame.findUnique({
      where: { id: numericId },
      select: { id: true, status: true },
    });
    if (!pedido) return { success: false, error: "Pedido não encontrado." };
    if (pedido.status === "Cancelado") {
      return { success: false, error: "Este pedido já está cancelado." };
    }

    await prisma.$transaction([
      prisma.pedidoExame.update({
        where: { id: numericId },
        data: { status: "Cancelado" },
      }),
      // Histórico do pedido: por que foi cancelado e por quem.
      prisma.pedidoExameHistorico.create({
        data: {
          pedidoId: numericId,
          usuarioCpf: user.id,
          usuarioNome: user.nome,
          acao: "CANCELAR",
          campoAlterado: "status",
          valorAnterior: pedido.status,
          valorNovo: "Cancelado",
          observacao: motivoTexto,
        },
      }),
    ]);

    await registrarAuditoria({
      user,
      acao: "CANCELAR",
      modulo: "REGULACAO",
      entidade: "PedidoExame",
      entidadeId: String(numericId),
      descricao: `Pedido de exame #${numericId} cancelado`,
      detalhes: { statusAnterior: pedido.status, motivo: motivoTexto },
    });

    revalidatePath("/regulacao");
    return { success: true };
  } catch (error) {
    console.error("Erro ao cancelar pedido:", error);
    return { success: false, error: error.message };
  }
}

// Excluir Pedido — excepção: só com a permissão `novo_pedido:excluir`.
// Antes esta função exigia apenas acesso ao módulo, o que deixava qualquer
// OPERADOR apagar o pedido de outro setor.
export async function deletePedidoExame(idStr) {
  try {
    const user = await requirePermissao(MODULOS.REGULACAO, "novo_pedido", "excluir");
    const numericId = Number(String(idStr).replace(/\D/g, ""));
    if (!Number.isInteger(numericId) || numericId <= 0) {
      return { success: false, error: "Pedido inválido." };
    }

    const pedido = await prisma.pedidoExame.findUnique({
      where: { id: numericId },
      select: { id: true, status: true, pessoaCpf: true, procedimentoId: true },
    });
    if (!pedido) return { success: false, error: "Pedido não encontrado." };

    // A exclusão apaga também o histórico do pedido (dependência em cascata do
    // banco). Fica registrado na auditoria o que existia antes.
    await prisma.pedidoExame.delete({ where: { id: numericId } });

    await registrarAuditoria({
      user,
      acao: "EXCLUIR",
      modulo: "REGULACAO",
      entidade: "PedidoExame",
      entidadeId: String(numericId),
      descricao: `Pedido de exame #${numericId} excluído definitivamente`,
      detalhes: {
        status: pedido.status,
        pessoaCpf: pedido.pessoaCpf,
        procedimentoId: pedido.procedimentoId,
      },
    });

    revalidatePath("/regulacao");
    return { success: true };
  } catch (error) {
    console.error("Erro ao excluir pedido:", error);
    return { success: false, error: error.message };
  }
}

// 17. Atualizar Médico
export async function updateMedico(id, data) {
  try {
    const user = await requireAdminModulo(MODULOS.REGULACAO);
    const medico = await prisma.medico.update({
      where: { id: Number(id) },
      data: {
        nome: normalizarNomeCaixaAlta(data.nome),
        crm: data.crm,
        ufCrm: data.ufCrm.toUpperCase(),
        especialidade: data.especialidade,
        tipo: data.tipo || "Solicitante",
      },
    });

    await registrarAuditoria({
      user,
      acao: "EDITAR",
      modulo: "REGULACAO",
      entidade: "Medico",
      entidadeId: String(medico.id),
      descricao: `Médico '${medico.nome}' atualizado`,
    });

    revalidatePath("/regulacao");
    return { success: true, data: medico };
  } catch (error) {
    console.error("Erro ao atualizar médico:", error);
    return { success: false, error: error.message };
  }
}

// 18. Excluir Médico
export async function deleteMedico(id) {
  try {
    const user = await requireAdminModulo(MODULOS.REGULACAO);
    await prisma.medico.update({
      where: { id: Number(id) },
      data: { ativo: false },
    });

    await registrarAuditoria({
      user,
      acao: "EXCLUIR",
      modulo: "REGULACAO",
      entidade: "Medico",
      entidadeId: String(Number(id)),
      descricao: `Médico #${Number(id)} desativado`,
    });

    revalidatePath("/regulacao");
    return { success: true };
  } catch (error) {
    console.error("Erro ao excluir médico:", error);
    return { success: false, error: error.message };
  }
}

// 19. Atualizar Pessoa / Paciente
export async function updatePessoa(cpf, data) {
  try {
    const user = await requireAcessoPessoas();
    const result = await prisma.$transaction(async (tx) => {
      const pessoa = await atualizarPessoaTx(tx, cpf, data);
      await gravarEnderecoTx(tx, cpf, data);
      return pessoa;
    });

    await registrarAuditoria({
      user,
      acao: "EDITAR",
      modulo: "REGULACAO",
      entidade: "Pessoa",
      entidadeId: String(cpf),
      descricao: `Pessoa '${result?.nomeCompleto || cpf}' atualizada`,
    });

    revalidatePath("/regulacao");
    return { success: true, data: result };
  } catch (error) {
    console.error("Erro ao atualizar pessoa:", error);
    return { success: false, error: error.message };
  }
}

// 20. Excluir Pessoa / Paciente
// REMOVIDA: existia aqui um `deletePessoa(cpf)` que apagava `endereco` e
// `pessoa` direto, sem contar vínculos e sem a permissão `pessoas:excluir` —
// furava a proteção da Pessoa Central (podia apagar registro em uso por outros
// módulos). A exclusão de pessoa é única e vive em
// `@/app/gerenciamento/pessoas/actions` (`excluirPessoa`), com contagem de
// dependências, unificação/bloqueio e auditoria. Não reintroduzir aqui.

// 21. Atualizar UBS
export async function updateUbs(id, data) {
  try {
    const user = await requireAdminModulo(MODULOS.REGULACAO);
    const ubs = await prisma.ubs.update({
      where: { id: Number(id) },
      data: {
        nome: normalizarNomeCaixaAlta(data.nome),
        cnes: data.cnes,
      },
    });

    await registrarAuditoria({
      user,
      acao: "EDITAR",
      modulo: "REGULACAO",
      entidade: "Ubs",
      entidadeId: String(ubs.id),
      descricao: `UBS '${ubs.nome}' atualizada`,
    });

    revalidatePath("/regulacao");
    return { success: true, data: ubs };
  } catch (error) {
    console.error("Erro ao atualizar UBS:", error);
    return { success: false, error: error.message };
  }
}

// 22. Excluir UBS
export async function deleteUbs(id) {
  try {
    const user = await requireAdminModulo(MODULOS.REGULACAO);
    await prisma.ubs.update({
      where: { id: Number(id) },
      data: { ativo: false },
    });

    await registrarAuditoria({
      user,
      acao: "EXCLUIR",
      modulo: "REGULACAO",
      entidade: "Ubs",
      entidadeId: String(Number(id)),
      descricao: `UBS #${Number(id)} desativada`,
    });

    revalidatePath("/regulacao");
    return { success: true };
  } catch (error) {
    console.error("Erro ao excluir UBS:", error);
    return { success: false, error: error.message };
  }
}