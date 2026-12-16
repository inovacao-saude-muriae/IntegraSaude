"use server";

// ═══════════════════════════════════════════════════════════════════════════
// CCZ › ESPOROTRICOSE — AÇÕES
// ─────────────────────────────────────────────────────────────────────────
// Cadastro/edição, listagem, encerramento, exclusão, reabertura, incineração
// e relatórios de visita da esporotricose. Extraído de `actions.js` sem
// alterar implementação, assinatura, permissões, transações, vínculos de
// visitas, agendamento/conclusão de retornos, auditoria, revalidação de
// rotas, tratamento de datas e erros nem estrutura dos retornos.
// A consulta paginada da tela fica em `esporotricoseConsultaActions.js`.
// ═══════════════════════════════════════════════════════════════════════════

import { prisma } from "@/lib/prisma";
import { DESFECHOS_ESPOROTRICOSE } from "./esporotricosePdf";
import {
  RETORNO_ESPOROTRICOSE,
  agendarRetorno,
} from "./retornosCcz";
import {
  dateParaYMD,
  ehRetornoFiscalizacao,
  ymdParaDateUTC,
  zoonoseDoTipo,
  TIPOS_RETORNO,
} from "./helpersCcz";
import { requirePermissao } from "@/lib/auth";
import { registrarAuditoria } from "@/lib/audit";
import { MODULOS, usuarioTemPermissao } from "@/lib/permissions";
import { revalidatePath } from "next/cache";

// Normaliza um Sim/Não vindo do form (default "Não").
const simNao = (v) => (v === "Sim" ? "Sim" : "Não");

// ── SALVAR ESPOROTRICOSE (cria ou atualiza) ─────────────────────────────────
export async function salvarEsporotricose(dados) {
  try {
    const user = await requirePermissao(MODULOS.CCZ, "zoonoses", "criar");

    const animalId = String(dados.animalId || "").trim();
    if (!animalId) return { success: false, error: "Selecione o animal." };

    const dataVisita = ymdParaDateUTC(dados.dataVisita);
    if (!dataVisita)
      return { success: false, error: "Informe a data da visita." };

    // Id: usa o informado (edição) ou gera um novo.
    const idInformado = dados.id ? String(dados.id).trim() : "";
    const id = (idInformado || `ESP-${Date.now().toString(36)}`)
      .toUpperCase()
      .slice(0, 50);

    // O animal precisa existir.
    const animal = await prisma.animal.findUnique({
      where: { id: animalId },
      select: { id: true },
    });
    if (!animal) return { success: false, error: "Animal não encontrado." };

    const encAcompanhamentoCcz = Boolean(dados.encAcompanhamentoCcz);

    // Responsável pelo registro: SEMPRE o usuário autenticado (o formulário
    // não pede mais o nome do fiscal). O nome é preservado no histórico.
    const usuarioLogado = await prisma.user.findUnique({
      where: { id: user.id },
      select: { cpf: true, nome: true, cargo: true },
    });
    const nomeResponsavel = String(
      usuarioLogado?.nome || user.nome || "",
    ).slice(0, 150);
    if (!nomeResponsavel) {
      return {
        success: false,
        error: "Não foi possível identificar o usuário responsável.",
      };
    }

    const dadosEsporo = {
      animalId,
      dataVisita,
      fiscalResponsavel: nomeResponsavel,
      apresentaLesoes: simNao(dados.apresentaLesoes),
      descricaoLesoes:
        dados.apresentaLesoes === "Sim" && dados.descricaoLesoes
          ? String(dados.descricaoLesoes)
          : null,
      emTratamentoVeterinario: simNao(dados.emTratamentoVeterinario),
      descricaoTratamentoVet:
        dados.emTratamentoVeterinario === "Sim" && dados.descricaoTratamentoVet
          ? String(dados.descricaoTratamentoVet)
          : null,
      medicamentosPrescritos: dados.medicamentosPrescritos
        ? String(dados.medicamentosPrescritos)
        : null,
      interrupcaoTratamento: simNao(dados.interrupcaoTratamento),
      retornoVeterinario: simNao(dados.retornoVeterinario),
      isolamentoDomiciliar: simNao(dados.isolamentoDomiciliar),
      observacoesIsolamento:
        dados.isolamentoDomiciliar === "Sim" && dados.observacoesIsolamento
          ? String(dados.observacoesIsolamento)
          : null,
      acessoRua: simNao(dados.acessoRua),
      usoEpi: simNao(dados.usoEpi),
      quaisEpis:
        dados.usoEpi === "Sim" && dados.quaisEpis
          ? String(dados.quaisEpis).slice(0, 150)
          : null,
      higienizacaoAmbiente: dados.higienizacaoAmbiente
        ? String(dados.higienizacaoAmbiente)
        : null,
      outrosAnimaisResidencia: simNao(dados.outrosAnimaisResidencia),
      outrosAnimaisDescricao:
        dados.outrosAnimaisResidencia === "Sim" && dados.outrosAnimaisDescricao
          ? String(dados.outrosAnimaisDescricao)
          : null,
      pessoasComLesoes: simNao(dados.pessoasComLesoes),
      pessoasLesoesDescricao: dados.pessoasLesoesDescricao
        ? String(dados.pessoasLesoesDescricao)
        : null,
      cienteTratamentoContinuo: simNao(dados.cienteTratamentoContinuo),
      cienteContencao: simNao(dados.cienteContencao),
      cienteEpi: simNao(dados.cienteEpi),
      cienteResiduos: simNao(dados.cienteResiduos),
      condicoesGeraisAmbiente: dados.condicoesGeraisAmbiente
        ? String(dados.condicoesGeraisAmbiente)
        : null,
      conclusaoTecnica: dados.conclusaoTecnica
        ? String(dados.conclusaoTecnica)
        : null,
      encAcompanhamentoCcz,
      encNotificacaoTutor: Boolean(dados.encNotificacaoTutor),
      encMinisterioPublico: Boolean(dados.encMinisterioPublico),
      encOutrasMedidas: Boolean(dados.encOutrasMedidas),
      outrasMedidasDescricao: dados.outrasMedidasDescricao
        ? String(dados.outrasMedidasDescricao)
        : null,
    };

    // Visitas válidas (apenas as que têm data). Só persistidas quando o
    // acompanhamento periódico pelo CCZ está marcado.
    // `id` identifica uma visita JÁ existente: é o que permite atualizá-la no
    // lugar em vez de recriá-la (o id antigo perdia os relatórios vinculados).
    const visitasValidas = encAcompanhamentoCcz
      ? (Array.isArray(dados.visitas) ? dados.visitas : [])
          .map((v) => ({
            id: v.id ? String(v.id).trim() : "",
            data: ymdParaDateUTC(v.data),
            observacao: v.observacao || null,
            // Remoção EXPLÍCITA pedida na interface. Omitir uma visita no
            // envio nunca a exclui.
            remover: v.remover === true,
          }))
          .filter((v) => v.data)
      : [];

    // Rejeita ids repetidos no mesmo envio (antes de abrir a transação).
    const idsEnviados = visitasValidas.map((v) => v.id).filter(Boolean);
    if (new Set(idsEnviados).size !== idsEnviados.length) {
      return {
        success: false,
        error: "Visitas repetidas no formulário. Recarregue o registro.",
      };
    }

    await prisma.$transaction(async (tx) => {
      // Upsert do registro principal. Na criação o animal é escrito
      // explicitamente: `animalId` é NOT NULL no banco e a edição não pode
      // alterá-lo (o vínculo do caso é imutável).
      await tx.esporotricose.upsert({
        where: { id },
        update: dadosEsporo,
        create: { id, ...dadosEsporo, animalId },
      });

      // Reconciliação individual das visitas de acompanhamento: atualiza as
      // existentes (preservando id e relatório), cria só as novas, exclui
      // APENAS o que foi marcado com `remover` e nunca apaga uma visita por
      // ter sido omitida no envio.
      const visitasAtuais = await tx.esporotricoseVisita.findMany({
        where: { esporotricoseId: id },
        select: {
          id: true,
          data: true,
          relatorio: { select: { id: true } },
        },
      });
      const idsDoCaso = new Set(visitasAtuais.map((v) => v.id));

      // Id informado que não pertence a ESTE caso: recusa a edição inteira.
      const idDeOutroCaso = idsEnviados.find((v) => !idsDoCaso.has(v));
      if (idDeOutroCaso) {
        throw Object.assign(
          new Error("Visita informada não pertence a este registro."),
          { status: 400 },
        );
      }

      const remocoes = visitasValidas.filter((v) => v.remover);
      if (remocoes.some((v) => !v.id)) {
        throw Object.assign(
          new Error("Só é possível remover uma visita já registrada."),
          { status: 400 },
        );
      }

      // Remover visita é exclusão de registro. A funcionalidade do registro é
      // `zoonoses`, que no catálogo não possui a permissão EXCLUIR (apenas
      // V/C/E): a exclusão efetiva do CCZ é `animais:excluir`, a mesma que a
      // tela de acessos oferece como "Excluir".
      if (remocoes.length) {
        // A guarda não pode ser `requirePermissao("animais", "excluir")`: ela
        // reavalia a sessão e, no contexto da transação, poderia ler o estado
        // fora dela. A decisão é tomada sobre o usuário JÁ autenticado.
        if (
          !(await usuarioTemPermissao(
            user,
            MODULOS.CCZ,
            "animais",
            "excluir",
          ))
        ) {
          await registrarAuditoria({
            user,
            acao: "NEGAR",
            modulo: MODULOS.CCZ,
            entidade: `Permissao:${MODULOS.CCZ}:animais:excluir`,
            descricao:
              "Acesso negado: requer a permissão excluir em animais (CCZ)",
          });
          throw Object.assign(
            new Error(
              "Acesso negado: você não tem permissão para esta operação.",
            ),
            { status: 403 },
          );
        }
        const comRelatorio = remocoes.find((v) =>
          visitasAtuais.find((a) => a.id === v.id)?.relatorio,
        );
        if (comRelatorio) {
          throw Object.assign(
            new Error(
              "Esta visita possui relatório registrado e não pode ser removida.",
            ),
            { status: 400 },
          );
        }
      }

      const diasRemovidos = new Set();
      const idsRemovidos = new Set(remocoes.map((v) => v.id));
      const removidas = visitasAtuais.filter((v) => idsRemovidos.has(v.id));

      for (const v of visitasValidas) {
        if (v.remover) continue;
        if (v.id) {
          await tx.esporotricoseVisita.update({
            where: { id: v.id },
            data: { data: v.data, observacao: v.observacao },
          });
        } else {
          await tx.esporotricoseVisita.create({
            data: {
              esporotricoseId: id,
              data: v.data,
              observacao: v.observacao,
            },
          });
        }
      }

      for (const v of removidas) {
        // O dia da visita deixa de existir no acompanhamento: o agendamento
        // daquele dia (mesmo animal e mesmo tipo) é identificado AQUI, antes
        // da exclusão, e desativado depois da remarcação — sem tocar em
        // outros acompanhamentos nem em outros tipos de atendimento.
        diasRemovidos.add(v.data.toISOString().slice(0, 10));
        await tx.esporotricoseVisita.delete({ where: { id: v.id } });
      }

      // Agenda do CCZ — uma pendência por acompanhamento.
      // 1) Remarcação: pendências deste acompanhamento que não correspondem a
      //    nenhuma data futura atual deixam de estar ativas. O histórico da
      //    data anterior é mantido com o status "Cancelado" (status já
      //    existente) — nada é excluído. Feito ANTES da conclusão para que o
      //    realizado do dia da visita nunca seja cancelado por engano.
      const diaDaVisitaPrincipal = dataVisita.toISOString().slice(0, 10);
      const diasFuturos = [
        ...new Set(
          visitasValidas
            .filter((v) => !v.remover)
            .map((v) => v.data.toISOString().slice(0, 10))
            .filter((ymd) => ymd > diaDaVisitaPrincipal),
        ),
      ].sort();

      const pendentesAgenda = await tx.cadastroProcedimento.findMany({
        where: { animalId, tipo: RETORNO_ESPOROTRICOSE, status: "Agendado" },
        select: { id: true, dataProcedimento: true },
      });
      for (const p of pendentesAgenda) {
        const ymd = p.dataProcedimento.toISOString().slice(0, 10);
        if (diasFuturos.includes(ymd) || ymd === diaDaVisitaPrincipal) continue;
        await tx.cadastroProcedimento.update({
          where: { id: p.id },
          data: { status: "Cancelado" },
        });
      }

      // 1b) Visita removida: o agendamento pendente daquele dia não fica
      //     pendente por um acompanhamento que não existe mais. Status
      //     existente ("Cancelado"), histórico preservado, nada excluído.
      if (diasRemovidos.size) {
        for (const ymd of diasRemovidos) {
          const doDia = await tx.cadastroProcedimento.findMany({
            where: {
              animalId,
              tipo: RETORNO_ESPOROTRICOSE,
              status: "Agendado",
              dataProcedimento: ymdParaDateUTC(ymd),
            },
            select: { id: true },
          });
          for (const p of doDia) {
            await tx.cadastroProcedimento.update({
              where: { id: p.id },
              data: { status: "Cancelado" },
            });
          }
        }
      }

      // 2) Retorno realizado: o agendamento pendente do dia da visita principal
      //    é concluído. É o ÚNICO caminho que conclui — data passada sozinha
      //    não prova realização.
      //    A conclusão é feita aqui, e não por `concluirAgendamentoPorOrigem`,
      //    porque aquela função converte a data pelo fuso (`dataParaYmd` sobre
      //    uma coluna @db.Date) e conclui o pendente mais antigo quando o dia
      //    não casa: concluiria o retorno errado.
      const pendenteDoDia = await tx.cadastroProcedimento.findFirst({
        where: {
          animalId,
          tipo: RETORNO_ESPOROTRICOSE,
          status: "Agendado",
          dataProcedimento: dataVisita,
        },
        select: { id: true },
      });
      if (pendenteDoDia) {
        await tx.cadastroProcedimento.update({
          where: { id: pendenteDoDia.id },
          data: {
            status: "Realizado",
            ...(nomeResponsavel ? { veterinario: nomeResponsavel } : {}),
          },
        });
      }

      // 3) Visitas futuras: cada data futura tem UM agendamento pendente.
      for (const ymd of diasFuturos) {
        await agendarRetorno(tx, {
          animalId,
          tipo: RETORNO_ESPOROTRICOSE,
          data: ymd,
          origemId: id,
          veterinario: nomeResponsavel,
          descricao: "Visita de acompanhamento de esporotricose",
        });
      }

      // Auditoria das remoções explícitas de visita.
      for (const v of removidas) {
        await registrarAuditoria({
          user,
          acao: "EXCLUIR",
          modulo: MODULOS.CCZ,
          entidade: "EsporotricoseVisita",
          entidadeId: v.id,
          descricao: `Visita de ${v.data.toISOString().slice(0, 10)} removida do acompanhamento de esporotricose ${id}`,
          detalhes: { esporotricoseId: id, animalId, data: v.data.toISOString().slice(0, 10) },
        });
      }
    });

    await registrarAuditoria({
      user,
      acao: idInformado ? "EDITAR" : "CRIAR",
      modulo: "CCZ",
      entidade: "Esporotricose",
      entidadeId: id,
      descricao: `Registro de esporotricose ${idInformado ? "atualizado" : "cadastrado"} (animal ${animalId})`,
    });

    // Revalida MÚLTIPLAS rotas para garantir atualização
    revalidatePath("/ccz");
    revalidatePath("/ccz", "layout"); // Revalida layout também

    return { success: true, data: { id } };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    if (error.status === 400) {
      return { success: false, error: error.message };
    }
    if (error.code === "P2003") {
      return {
        success: false,
        error: "Animal selecionado inválido ou inexistente.",
      };
    }
    console.error("Erro ao salvar esporotricose (CCZ):", error);
    return {
      success: false,
      error: error.message || "Erro ao salvar a esporotricose.",
    };
  }
}

// ── ABRIR RETORNO PELA AGENDA (formulário Novo Registro) ────────────────────
// Devolve a zoonose de origem do agendamento e o registro inicial para o
// formulário existente: animal do agendamento e data da visita = data do
// agendamento (editável). Nenhuma resposta clínica é copiada.
export async function obterRetornoAgendado(procedimentoId) {
  try {
    await requirePermissao(MODULOS.CCZ, "procedimentos", "visualizar");

    const id = String(procedimentoId || "").trim();
    if (!id) return { success: false, error: "Agendamento não informado." };

    const proc = await prisma.cadastroProcedimento.findUnique({
      where: { id },
      include: {
        animal: { include: { tutor: { include: { pessoa: true } } } },
      },
    });
    if (!proc) return { success: false, error: "Agendamento não encontrado." };

    // Retorno da Ficha de Fiscalização: a zoonose vem do próprio agendamento
    // ("Retorno de Fiscalização: <Zoonose>") e o formulário abre identificado.
    // A chave da aba do CCZ é "FICHA_FISCALIZACAO" (a mesma de `activeTab`):
    // "FISCALIZACAO" levava à aba antiga de Procedimentos.
    const retornoFiscalizacao = ehRetornoFiscalizacao(proc.tipo);
    const zoonose = retornoFiscalizacao
      ? "FICHA_FISCALIZACAO"
      : TIPOS_RETORNO[proc.tipo] || "";
    if (!zoonose) {
      return {
        success: false,
        error: "Este agendamento não é um retorno de zoonose.",
      };
    }
    if (proc.status === "Realizado") {
      return {
        success: false,
        error: "Este retorno já foi realizado.",
      };
    }

    const animal = proc.animal || null;
    if (!animal) return { success: false, error: "Animal não encontrado." };

    // Dados atuais do animal e do tutor (vínculo central, sem cópia clínica).
    const animalRes = await obterAnimal(animal.id);
    const animalDados = animalRes.success ? animalRes.data : {};

    return {
      success: true,
      data: {
        zoonose,
        zoonoseNome: retornoFiscalizacao ? zoonoseDoTipo(proc.tipo) : "",
        procedimentoId: proc.id,
        dataAgendada: dateParaYMD(proc.dataProcedimento),
        animalId: animal.id,
        animalLabel: `${animal.nome?.trim() || "Sem nome"} — ${animal.id}`,
        registroInicial: {
          animalId: animal.id,
          animalNome: animal.nome || "",
          animalEspecie: animal.especie || "",
          animalSexo:
            animal.sexo === "F"
              ? "Fêmea"
              : animal.sexo === "M"
                ? "Macho"
                : animal.sexo || "",
          animalIdade: animal.idade || "",
          animalPorte: animal.porte || "",
          animalRaca: animal.raca || "",
          animalPelagem: animal.pelagem || "",
          animalIdentificacao: animal.possuiIdentificacao || "",
          animalLabel: `${animal.nome?.trim() || "Sem nome"} — ${animal.id}`,
          temTutor: Boolean(animal.tutor?.pessoa),
          tutor: animal.tutor?.pessoa
            ? {
                nome: animal.tutor.pessoa.nomeCompleto || "",
                cpf: animal.tutor.pessoa.cpf || "",
                telefone: animal.tutor.pessoa.telefone || "",
              }
            : null,
          dataVisita: dateParaYMD(proc.dataProcedimento),
          dataFiscalizacao: dateParaYMD(proc.dataProcedimento),
          animalDados,
        },
      },
    };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao abrir o retorno pela agenda (CCZ):", error);
    return { success: false, error: "Erro ao abrir o retorno agendado." };
  }
}

// ── LISTAR ESPOROTRICOSE (aba Esporotricose > Lista) ────────────────────────
export async function listarEsporotricose() {
  try {
    await requirePermissao(MODULOS.CCZ, "zoonoses", "visualizar");

    const registros = await prisma.esporotricose.findMany({
      include: {
        animal: { include: { tutor: { include: { pessoa: true } } } },
        _count: { select: { visitas: true } },
      },
      orderBy: { dataVisita: "desc" },
    });

    const data = registros.map((r) => ({
      id: r.id,
      animalId: r.animalId || "",
      animalNome: r.animal?.nome || "",
      animalFotoUrl: r.animal?.fotoUrl || "",
      tutorNome: r.animal?.tutor?.pessoa?.nomeCompleto || "",
      dataVisita: dateParaYMD(r.dataVisita),
      apresentaLesoes: r.apresentaLesoes || "Não",
      visitasCount: r._count?.visitas || 0,
      encerrado: Boolean(r.encerrado),
    }));

    return { success: true, data };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao listar esporotricose (CCZ):", error);
    return {
      success: false,
      error: "Erro ao carregar os registros de esporotricose.",
    };
  }
}

// ── ENCERRAR O ACOMPANHAMENTO DA ESPOROTRICOSE ───────────────────────────────
// Mesmo modelo do encerramento da Leishmaniose: o registro ganha desfecho,
// data e justificativa obrigatória, mantém `encerrado` como conclusão e é
// auditado com usuário, data e hora. Nenhum campo do registro é apagado.
// Mesma lista compartilhada com a ficha e o PDF (esporotricosePdf.js).
const DESFECHO_ESPOROTRICOSE = DESFECHOS_ESPOROTRICOSE;

export async function encerrarCasoEsporotricose(dados) {
  try {
    const user = await requirePermissao(MODULOS.CCZ, "zoonoses", "editar");

    const regId = String(dados?.id || "").trim();
    if (!regId) return { success: false, error: "ID não informado." };

    const desfecho = String(dados?.desfecho || "").trim();
    if (!DESFECHO_ESPOROTRICOSE.includes(desfecho)) {
      return { success: false, error: "Desfecho do caso inválido." };
    }

    const dataEncerramento = String(dados?.dataEncerramento || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dataEncerramento)) {
      return { success: false, error: "Informe a data do encerramento." };
    }

    const justificativa = String(dados?.justificativa || "").trim();
    if (justificativa.length < 15 || justificativa.length > 500) {
      return {
        success: false,
        error:
          "A justificativa do encerramento deve ter entre 15 e 500 caracteres.",
      };
    }

    const registro = await prisma.esporotricose.findUnique({
      where: { id: regId },
      select: { id: true, encerrado: true, animalId: true },
    });
    if (!registro) {
      return {
        success: false,
        error: "Registro de esporotricose não encontrado.",
      };
    }
    if (registro.encerrado) {
      return { success: false, error: "Este caso já está encerrado." };
    }

    await prisma.esporotricose.update({
      where: { id: regId },
      data: {
        encerrado: true,
        desfecho,
        // A data do encerramento é a INFORMADA no modal (dia local, gravado ao
        // meio-dia UTC para não deslocar o dia). A data/hora reais da operação
        // ficam em `encerradoEm` e na auditoria — nunca são usadas no histórico.
        dataEncerramento: new Date(`${dataEncerramento}T12:00:00.000Z`),
        justificativaEncerramento: justificativa,
        encerradoPor: user?.nome ? String(user.nome).slice(0, 150) : null,
        encerradoPorCpf: user?.id ? String(user.id).slice(0, 50) : null,
        encerradoEm: new Date(),
      },
    });

    await registrarAuditoria({
      user,
      acao: "ENCERRAR",
      modulo: "CCZ",
      entidade: "EsporotricoseEncerramento",
      entidadeId: regId,
      descricao: `Acompanhamento da esporotricose encerrado (${desfecho})`,
      // O texto da justificativa fica no registro; a auditoria marca o fato.
      detalhes: {
        desfecho,
        dataEncerramento,
        justificativaInformada: true,
        situacaoAnterior: "EM_ANDAMENTO",
        situacaoNova: "ENCERRADO",
        animalId: registro.animalId,
      },
    });

    revalidatePath("/ccz");
    return { success: true, data: { id: regId, desfecho, dataEncerramento } };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error(
      "Erro ao encerrar o acompanhamento da esporotricose (CCZ):",
      error,
    );
    return { success: false, error: "Erro ao encerrar o acompanhamento." };
  }
}

// ── EXCLUIR REGISTRO DE ESPOROTRICOSE ────────────────────────────────────────
export async function excluirEsporotricose(id) {
  "use server";
  try {
    const user = await requirePermissao(MODULOS.CCZ, "zoonoses", "excluir");

    const regId = String(id || "").trim();
    if (!regId) return { success: false, error: "ID não informado." };

    // Verifica se o registro existe
    const registro = await prisma.esporotricose.findUnique({
      where: { id: regId },
    });

    if (!registro) {
      return {
        success: false,
        error: "Registro de esporotricose não encontrado.",
      };
    }

    // Remove o registro (as visitas e relatórios devem ser removidos em cascata pelo schema)
    await prisma.esporotricose.delete({
      where: { id: regId },
    });

    await registrarAuditoria({
      user,
      acao: "EXCLUIR",
      modulo: "CCZ",
      entidade: "Esporotricose",
      entidadeId: regId,
      descricao: `Registro de esporotricose excluído (animal ${registro.animalId})`,
    });

    revalidatePath("/ccz");
    return { success: true };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao excluir esporotricose (CCZ):", error);
    return {
      success: false,
      error: "Erro ao excluir o registro de esporotricose.",
    };
  }
}

// ── ENCERRAR CASO DE ESPOROTRICOSE ──────────────────────────────────────────
// Marca o caso como encerrado, registrando data e o responsável (nome do
// usuário logado). Não permite encerrar um caso já encerrado.
// ── REABRIR CASO DE ESPOROTRICOSE ───────────────────────────────────────────
// Reverte o encerramento de um caso: volta o status para "Em andamento",
// limpando a data e o responsável pelo encerramento. Não altera a incineração.
export async function reabrirEsporotricose(id) {
  try {
    const user = await requirePermissao(MODULOS.CCZ, "zoonoses", "editar");

    const regId = String(id || "").trim();
    if (!regId) return { success: false, error: "ID não informado." };

    const registro = await prisma.esporotricose.findUnique({
      where: { id: regId },
      select: { id: true, encerrado: true },
    });

    if (!registro) {
      return {
        success: false,
        error: "Registro de esporotricose não encontrado.",
      };
    }
    if (!registro.encerrado) {
      return { success: false, error: "Este caso não está encerrado." };
    }

    await prisma.esporotricose.update({
      where: { id: regId },
      data: {
        encerrado: false,
        dataEncerramento: null,
        encerradoPor: null,
        // Limpa apenas os complementares do encerramento: visitas, dados
        // clínicos e cadastrais permanecem intactos.
        desfecho: null,
        justificativaEncerramento: null,
        encerradoPorCpf: null,
        encerradoEm: null,
      },
    });

    await registrarAuditoria({
      user,
      acao: "REABRIR",
      modulo: "CCZ",
      entidade: "Esporotricose",
      entidadeId: regId,
      descricao: "Caso de esporotricose reaberto",
    });

    revalidatePath("/ccz");
    return { success: true };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao reabrir esporotricose (CCZ):", error);
    return {
      success: false,
      error: "Erro ao reabrir o caso de esporotricose.",
    };
  }
}

// ── REGISTRAR INCINERAÇÃO DO ANIMAL (ESPOROTRICOSE) ─────────────────────────
// Registra se o animal do caso foi incinerado. Independente do encerramento:
// pode ser alterado a qualquer momento. Valores aceitos: "Sim", "Não" ou ""
// (não informado). Ao marcar "Sim", grava a data da incineração; caso
// contrário, limpa a data.
export async function registrarIncineracaoEsporotricose(id, valor) {
  try {
    const user = await requirePermissao(MODULOS.CCZ, "zoonoses", "editar");

    const regId = String(id || "").trim();
    if (!regId) return { success: false, error: "ID não informado." };

    const permitidos = ["", "Sim", "Não"];
    const novoValor = permitidos.includes(valor) ? valor : "";

    const registro = await prisma.esporotricose.findUnique({
      where: { id: regId },
      select: { id: true },
    });

    if (!registro) {
      return {
        success: false,
        error: "Registro de esporotricose não encontrado.",
      };
    }

    await prisma.esporotricose.update({
      where: { id: regId },
      data: {
        incinerado: novoValor,
        dataIncineracao: novoValor === "Sim" ? new Date() : null,
      },
    });

    await registrarAuditoria({
      user,
      acao: "OUTRO",
      modulo: "CCZ",
      entidade: "Esporotricose",
      entidadeId: regId,
      descricao: "Incineração registrada",
    });

    revalidatePath("/ccz");
    return { success: true };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao registrar incineração (CCZ):", error);
    return {
      success: false,
      error: "Erro ao registrar a incineração do animal.",
    };
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// RELATÓRIOS DE VISITA DE ESPOROTRICOSE
// ─────────────────────────────────────────────────────────────────────────
// Actions para gerenciar os relatórios de acompanhamento das visitas de
// esporotricose. Cada visita pode ter um relatório detalhado preenchido pelo
// profissional responsável durante ou após a visita.
// ═══════════════════════════════════════════════════════════════════════════

// ── SALVAR RELATÓRIO DE VISITA ──────────────────────────────────────────────
export async function salvarRelatorioVisita(dados) {
  try {
    const user = await requirePermissao(MODULOS.CCZ, "zoonoses", "criar");

    const visitaId = String(dados.visitaId || "").trim();
    if (!visitaId)
      return { success: false, error: "ID da visita não informado." };

    // Verificar se a visita existe
    const visita = await prisma.esporotricoseVisita.findUnique({
      where: { id: visitaId },
      select: { id: true },
    });
    if (!visita) return { success: false, error: "Visita não encontrada." };

    const profissional = String(dados.profissionalResponsavel || "").trim();
    if (!profissional) {
      return { success: false, error: "Informe o profissional responsável." };
    }

    const dataProximaVisita = dados.dataProximaVisita
      ? ymdParaDateUTC(dados.dataProximaVisita)
      : null;

    const dadosRelatorio = {
      visitaId,
      profissionalResponsavel: profissional.slice(0, 150),
      // Condição clínica
      apresentaLesoes: simNao(dados.apresentaLesoes),
      descricaoLesoes:
        dados.apresentaLesoes === "Sim" && dados.descricaoLesoes
          ? String(dados.descricaoLesoes)
          : null,
      evolucaoQuadro: dados.evolucaoQuadro
        ? String(dados.evolucaoQuadro).slice(0, 50)
        : "Estável",
      // Tratamento
      emTratamento: simNao(dados.emTratamento),
      medicamentosAtuais:
        dados.emTratamento === "Sim" && dados.medicamentosAtuais
          ? String(dados.medicamentosAtuais)
          : null,
      adesaoTratamento: dados.adesaoTratamento
        ? String(dados.adesaoTratamento).slice(0, 50)
        : "Boa",
      // Manejo
      isolamentoAdequado: dados.isolamentoAdequado
        ? String(dados.isolamentoAdequado).slice(0, 10)
        : "Sim",
      usoEpiAdequado: dados.usoEpiAdequado
        ? String(dados.usoEpiAdequado).slice(0, 10)
        : "Sim",
      higienizacaoAdequada: dados.higienizacaoAdequada
        ? String(dados.higienizacaoAdequada).slice(0, 10)
        : "Sim",
      // Orientações
      orientacoesRepassadas: dados.orientacoesRepassadas
        ? String(dados.orientacoesRepassadas)
        : null,
      // Avaliação
      observacoesGerais: dados.observacoesGerais
        ? String(dados.observacoesGerais)
        : null,
      necessidadeNovaVisita: simNao(dados.necessidadeNovaVisita),
      dataProximaVisita,
      // Encaminhamentos
      encVeterinario: Boolean(dados.encVeterinario),
      encNotificacao: Boolean(dados.encNotificacao),
      encOutros: Boolean(dados.encOutros),
      descricaoEncaminhamentos:
        (dados.encVeterinario || dados.encNotificacao || dados.encOutros) &&
        dados.descricaoEncaminhamentos
          ? String(dados.descricaoEncaminhamentos)
          : null,
    };

    await prisma.esporotricoseRelatorio.upsert({
      where: { visitaId },
      update: dadosRelatorio,
      create: dadosRelatorio,
    });

    // Se marcou necessidade de nova visita E informou a data, cria automaticamente
    let proximaVisitaAgendada = null;
    if (dados.necessidadeNovaVisita === "Sim" && dataProximaVisita) {
      // Buscar o ID da esporotricose dessa visita
      const visitaAtual = await prisma.esporotricoseVisita.findUnique({
        where: { id: visitaId },
        select: { esporotricoseId: true },
      });

      if (visitaAtual) {
        // Verificar se já existe uma visita nessa data para esse registro
        const visitaExistente = await prisma.esporotricoseVisita.findFirst({
          where: {
            esporotricoseId: visitaAtual.esporotricoseId,
            data: dataProximaVisita,
          },
        });

        // Se não existe, cria a nova visita
        if (!visitaExistente) {
          await prisma.esporotricoseVisita.create({
            data: {
              esporotricoseId: visitaAtual.esporotricoseId,
              data: dataProximaVisita,
              observacao: "",
            },
          });
          proximaVisitaAgendada = dateParaYMD(dataProximaVisita);
        }
      }
    }

    await registrarAuditoria({
      user,
      acao: "SALVAR",
      modulo: "CCZ",
      entidade: "RelatorioVisita",
      entidadeId: visitaId,
      descricao: "Relatório de visita de esporotricose salvo",
    });

    revalidatePath("/ccz");
    revalidatePath("/ccz", "layout");

    return {
      success: true,
      proximaVisitaAgendada, // Retorna a data se foi agendada
    };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao salvar relatório de visita (CCZ):", error);
    return {
      success: false,
      error: error.message || "Erro ao salvar o relatório de visita.",
    };
  }
}

// ── OBTER RELATÓRIO DE VISITA ───────────────────────────────────────────────
export async function obterRelatorioVisita(visitaId) {
  try {
    await requirePermissao(MODULOS.CCZ, "zoonoses", "visualizar");

    const idVisita = String(visitaId || "").trim();
    if (!idVisita)
      return { success: false, error: "ID da visita não informado." };

    const relatorio = await prisma.esporotricoseRelatorio.findUnique({
      where: { visitaId: idVisita },
    });

    if (!relatorio) {
      // Não existe relatório ainda
      return { success: true, data: null };
    }

    const data = {
      visitaId: relatorio.visitaId,
      profissionalResponsavel: relatorio.profissionalResponsavel || "",
      // Condição clínica
      apresentaLesoes: relatorio.apresentaLesoes || "Não",
      descricaoLesoes: relatorio.descricaoLesoes || "",
      evolucaoQuadro: relatorio.evolucaoQuadro || "Estável",
      // Tratamento
      emTratamento: relatorio.emTratamento || "Sim",
      medicamentosAtuais: relatorio.medicamentosAtuais || "",
      adesaoTratamento: relatorio.adesaoTratamento || "Boa",
      // Manejo
      isolamentoAdequado: relatorio.isolamentoAdequado || "Sim",
      usoEpiAdequado: relatorio.usoEpiAdequado || "Sim",
      higienizacaoAdequada: relatorio.higienizacaoAdequada || "Sim",
      // Orientações
      orientacoesRepassadas: relatorio.orientacoesRepassadas || "",
      // Avaliação
      observacoesGerais: relatorio.observacoesGerais || "",
      necessidadeNovaVisita: relatorio.necessidadeNovaVisita || "Sim",
      dataProximaVisita: dateParaYMD(relatorio.dataProximaVisita),
      // Encaminhamentos
      encVeterinario: Boolean(relatorio.encVeterinario),
      encNotificacao: Boolean(relatorio.encNotificacao),
      encOutros: Boolean(relatorio.encOutros),
      descricaoEncaminhamentos: relatorio.descricaoEncaminhamentos || "",
    };

    return { success: true, data };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao obter relatório de visita (CCZ):", error);
    return {
      success: false,
      error: "Erro ao carregar o relatório de visita.",
    };
  }
}
