"use server";

// ═══════════════════════════════════════════════════════════════════════════
// REGULAÇÃO › PEDIDOS — Importação por Excel
//
// Fluxo: `analisarImportacaoPedidos` (prévia, NÃO grava) →
//        `importarPedidos` (grava só os registros válidos e sem vínculo pendente).
//
// Regras preservadas do sistema (nada é reimplementado):
//   • Competência da cota = colunas Mes/Ano do arquivo (`competenciaCota`
//     "AAAA-MM"), nunca a data de solicitação nem a de liberação;
//   • Só `status = 'Liberado'` consome cota, igual ao Financeiro
//     (`calculateMonthQuotaDetails`) e ao dashboard gerencial;
//   • Valor do pedido = `regula_procedimentos.valor` (fonte única dos cálculos);
//   • Pessoa Central é a única origem de dados pessoais: o vínculo é feito por
//     CNS válido e inequívoco. Sem CNS resolvido o registro fica pendente —
//     nunca se cria CPF, pessoa ou vínculo por nome igual.
//
// Duplicidade: pessoa + procedimento + dia da solicitação + competência.
// Reimportar o mesmo arquivo não cria pedidos nem débitos repetidos.
// ═══════════════════════════════════════════════════════════════════════════

import { prisma } from "@/lib/prisma";
import { MODULOS } from "@/lib/permissions";
import { requirePermissao } from "@/lib/auth";
import { registrarAuditoria } from "@/lib/audit";
import { revalidatePath } from "next/cache";
import { STATUS_COMUNICACAO, STATUS_PEDIDO, LOCAIS_REALIZACAO } from "./constants";
import {
  chaveNome,
  apenasDigitos,
  normalizarData,
  valorParaCentavos,
  centavosParaTexto,
  competenciaDe,
  chaveDuplicidade,
  cotaAdministrativa,
  tipoExameEquivalente,
} from "@/lib/pedidosImportacao";

const FUNCIONALIDADE = "lista_espera";
const LOTE = 200;
const STATUS_QUE_CONSOMEM = "Liberado";

const dataDeIso = (iso) => (iso ? new Date(`${iso}T00:00:00.000Z`) : null);

const STATUS_POR_CHAVE = new Map(
  STATUS_PEDIDO.map((s) => [chaveNome(s), s]).concat([
    ["PENDENTE", "Aguardando"],
    ["EMESPERA", "Aguardando"],
  ]),
);
const COMUNICACAO_POR_CHAVE = new Map(STATUS_COMUNICACAO.map((s) => [chaveNome(s), s]));
const RISCO_POR_CHAVE = new Map([
  ["VERDE", "Verde"],
  ["AMARELO", "Amarelo"],
  ["VERMELHO", "Vermelho"],
  ["AZUL", "Azul"],
]);
const LOCAL_POR_CHAVE = new Map(LOCAIS_REALIZACAO.map((l) => [chaveNome(l), l]));

/** Índice nome → registros (para detectar ambiguidade). */
function indexarPorNome(lista) {
  const mapa = new Map();
  for (const item of lista) {
    const k = chaveNome(item.nome);
    if (!mapa.has(k)) mapa.set(k, []);
    mapa.get(k).push(item);
  }
  return mapa;
}

/**
 * Resolve um nome contra um índice. Quando não há correspondência segura, o
 * motivo vai para `advertencias` (não impede a importação) ou para `pendencias`
 * (exige decisão do usuário), conforme `opcoes.impeditivo`.
 */
function resolverNome(mapa, valor, rotulo, advertencias, pendencias, opcoes = {}) {
  const texto = String(valor ?? "").trim();
  if (!texto) return null;
  const achados = mapa.get(chaveNome(texto)) || [];
  if (achados.length === 1) return achados[0];
  if (achados.length > 1) {
    const msg = `${rotulo} "${texto}" é ambíguo (${achados.length} cadastros)`;
    if (opcoes.impeditivo) pendencias.push(msg);
    else advertencias.push(msg);
    return null;
  }
  const msg = `${rotulo} "${texto}" não localizado no cadastro`;
  if (opcoes.impeditivo) pendencias.push(msg);
  else advertencias.push(msg);
  return null;
}

/** Normaliza uma linha crua vinda do cliente. */
function normalizarLinha(linha, indice) {
  const texto = (v) => String(v ?? "").trim();
  return {
    linha: Number(linha?.linha) || indice + 2,
    dataSolicitacao: normalizarData(linha?.dataSolicitacao),
    paciente: texto(linha?.paciente),
    cns: apenasDigitos(linha?.cns),
    // Associação manual feita na prévia (CNS não localizado): CPF de uma pessoa
    // existente escolhida pelo usuário. Nunca vem do arquivo.
    procedimento: texto(linha?.procedimento),
    nomeExame: texto(linha?.nomeExame),
    classificacaoRisco: texto(linha?.classificacaoRisco),
    tipoCota: texto(linha?.tipoCota),
    ubs: texto(linha?.ubs),
    medicoSolicitante: texto(linha?.medicoSolicitante),
    localEncaminhamento: texto(linha?.localEncaminhamento),
    medicoResponsavel: texto(linha?.medicoResponsavel),
    status: texto(linha?.status),
    statusComunicacao: texto(linha?.statusComunicacao),
    dataComunicacao: normalizarData(linha?.dataComunicacao),
    observacao: texto(linha?.observacao) || null,
    motivoLiberacao: texto(linha?.motivoLiberacao) || null,
    dataLiberacao: normalizarData(linha?.dataLiberacao),
    valorCentavos: valorParaCentavos(linha?.valor),
    municipioOrigem: texto(linha?.municipioOrigem) || null,
    dataFaturado: normalizarData(linha?.dataFaturado),
    mes: linha?.mes,
    ano: linha?.ano,
    pessoaCpfManual: apenasDigitos(linha?.pessoaCpfManual) || null,
  };
}

/**
 * Valida e classifica as linhas. Situações:
 * NOVO | DUPLICADO (já no banco) | REPETIDO (mesma chave no arquivo) |
 * PENDENTE (vínculo não resolvido) | INVALIDO.
 */
async function classificar(linhas) {
  const registros = (Array.isArray(linhas) ? linhas : []).map(normalizarLinha);

  const [pessoas, procedimentos, ubs, medicos, cotas] = await Promise.all([
    prisma.pessoa.findMany({
      where: { cns: { not: null } },
      select: {
        cpf: true,
        nomeCompleto: true,
        cns: true,
        situacao: true,
        ubsReferenciaId: true,
        ubsReferencia: { select: { id: true, nome: true } },
      },
    }),
    prisma.procedimento.findMany({
      select: {
        id: true,
        nome: true,
        valor: true,
        ativo: true,
        tipoExame: { select: { ativo: true, nome: true } },
      },
    }),
    prisma.ubs.findMany({ select: { id: true, nome: true, ativo: true } }),
    prisma.medico.findMany({ select: { id: true, nome: true, ativo: true } }),
    prisma.cotaFinanceira.findMany({
      select: { tipoCota: true, mes: true, ano: true },
    }),
  ]);

  const pessoaPorCns = new Map();
  for (const p of pessoas) {
    const k = apenasDigitos(p.cns);
    if (k) pessoaPorCns.set(k, p);
  }
  const procPorNome = indexarPorNome(procedimentos);
  const ubsPorNome = indexarPorNome(ubs);
  const medicoPorNome = indexarPorNome(medicos);
  const cotaPorChave = new Set(
    cotas.map((c) => `${c.ano}-${String(c.mes).padStart(2, "0")}|${chaveNome(c.tipoCota)}`),
  );

  // Pedidos existentes dos mesmos pacientes (para duplicidade).
  const cpfs = [...new Set(
    registros
      .map((r) => (r.cns ? pessoaPorCns.get(r.cns)?.cpf : null))
      .filter(Boolean),
  )];
  const existentes = new Set();
  for (let i = 0; i < cpfs.length; i += 1000) {
    const pedidos = await prisma.pedidoExame.findMany({
      where: { pessoaCpf: { in: cpfs.slice(i, i + 1000) } },
      select: {
        pessoaCpf: true,
        procedimentoId: true,
        dataSolicitacao: true,
        competenciaCota: true,
      },
    });
    for (const p of pedidos) {
      existentes.add(
        chaveDuplicidade({
          pessoaCpf: p.pessoaCpf,
          procedimentoId: p.procedimentoId,
          dataSolicitacao: p.dataSolicitacao
            ? p.dataSolicitacao.toISOString().slice(0, 10)
            : null,
          competencia: p.competenciaCota,
        }),
      );
    }
  }

  const vistosNoArquivo = new Map();
  const resumo = {
    totalLinhas: registros.length,
    validos: 0,
    invalidos: 0,
    pendentes: 0,
    duplicados: 0,
    repetidos: 0,
    comAdvertencia: 0,
    pacientesNaoIdentificados: 0,
    procedimentosNaoLocalizados: 0,
    ubsNaoLocalizadas: 0,
    medicosNaoLocalizados: 0,
    competenciaInconsistente: 0,
    divergenciaExame: 0,
    divergenciaCota: 0,
    valorDivergente: 0,
    pedidosQueConsomemCota: 0,
  };
  const consumo = new Map();

  const classificados = registros.map((r) => {
    const erros = [];
    const pendencias = [];
    const advertencias = [];

    // ── Situação do pedido (fonte: constants.STATUS_PEDIDO) ──────────────
    const status = STATUS_POR_CHAVE.get(chaveNome(r.status)) || null;
    if (!status) erros.push(`Status "${r.status || "vazio"}" não reconhecido`);

    const statusComunicacao = r.statusComunicacao
      ? COMUNICACAO_POR_CHAVE.get(chaveNome(r.statusComunicacao)) || null
      : null;
    if (r.statusComunicacao && !statusComunicacao) {
      pendencias.push(`Status comunicação "${r.statusComunicacao}" não reconhecido`);
    }

    if (!r.dataSolicitacao) erros.push("Data da solicitação ausente ou inválida");

    // ── Competência da cota: SEMPRE das colunas Mes/Ano ─────────────────
    // Pedido que não consome cota (Aguardando, Cancelado, Devolvido) é aceito
    // sem competência: sem competência não há débito, liberação nem movimento.
    const competencia = competenciaDe(r.mes, r.ano);
    const consomeCota = status === STATUS_QUE_CONSOMEM;
    const cotaAdmin = cotaAdministrativa(r.tipoCota);
    const tipoCotaEfetivo = cotaAdmin || r.tipoCota || null;
    let tipoExameVinculado = null;
    if (!competencia) {
      if (consomeCota) erros.push("Competência da cota ausente ou inválida (Mes/Ano)");
      else advertencias.push("Sem competência financeira (Mes/Ano): pedido não consome cota");
    } else if (!tipoCotaEfetivo) {
      if (consomeCota) erros.push("Tipo de cota ausente para pedido que consome cota");
    } else if (!cotaPorChave.has(`${competencia}|${chaveNome(tipoCotaEfetivo)}`)) {
      const msg = `Cota ${tipoCotaEfetivo} sem teto cadastrado na competência ${competencia.slice(5)}/${competencia.slice(0, 4)}`;
      if (consomeCota) erros.push(msg);
      else advertencias.push(msg);
      resumo.competenciaInconsistente += 1;
    }

    // ── Paciente: Pessoa Central por CNS inequívoco ─────────────────────
    // Nunca por nome igual: sem CNS resolvido o pedido fica pendente para
    // associação manual na prévia (CPF de pessoa existente escolhida).
    let pessoa = null;
    if (r.cns) pessoa = pessoaPorCns.get(r.cns) || null;
    if (!pessoa && r.pessoaCpfManual) {
      const manual = pessoas.find((p) => p.cpf === r.pessoaCpfManual) || null;
      if (manual) pessoa = manual;
      else pendencias.push(`CPF ${r.pessoaCpfManual} da associação manual não localizado`);
    }
    if (!r.cns && !r.pessoaCpfManual) {
      pendencias.push("CNS ausente: paciente não identificado");
      resumo.pacientesNaoIdentificados += 1;
    } else if (!pessoa) {
      if (r.cns) {
        pendencias.push(
          `CNS ${r.cns} não localizado na Pessoa Central: associe manualmente a um paciente existente`,
        );
      }
      resumo.pacientesNaoIdentificados += 1;
    } else if (pessoa.situacao && pessoa.situacao !== "ATIVO") {
      pendencias.push(`Paciente com situação cadastral ${pessoa.situacao}`);
    }

    // ── Procedimento (disponibilidade operacional validada) ─────────────
    let procedimento = null;
    if (!r.procedimento) {
      erros.push("Procedimento não informado");
    } else {
      procedimento = resolverNome(procPorNome, r.procedimento, "Procedimento", advertencias, pendencias, { impeditivo: true });
      if (procedimento) {
        // Categoria (Tipo de Exame) vinculada ao procedimento no cadastro.
        // A comparação é por equivalência: "Ressonância Magnética" equivale a
        // "RESSONÂNCIA". Divergência real é advertência, não bloqueio.
        tipoExameVinculado = procedimento.tipoExame?.nome || null;
        if (r.nomeExame && tipoExameVinculado && !tipoExameEquivalente(r.nomeExame, tipoExameVinculado)) {
          advertencias.push(
            `Nome do Exame "${r.nomeExame}" diverge da categoria do procedimento ("${tipoExameVinculado}")`,
          );
          resumo.divergenciaExame += 1;
        }
        if (procedimento.ativo === false || procedimento.tipoExame?.ativo === false) {
          erros.push("Procedimento indisponível (inativo ou com o tipo de exame inativo)");
        }
        // Valor da planilha é o valor EFETIVO do pedido histórico. Divergência
        // em relação ao cadastro é apenas informativa (não altera o preço).
        if (
          r.valorCentavos !== null &&
          centavosParaTexto(r.valorCentavos) !==
            centavosParaTexto(BigInt(Math.round(Number(procedimento.valor) * 100)))
        ) {
          resumo.valorDivergente += 1;
        }
      } else {
        resumo.procedimentosNaoLocalizados += 1;
      }
    }

    // ── UBS: vem do cadastro do paciente na Pessoa Central ──────────────
    // A coluna "UBS Responsável" da planilha é ignorada para definir o vínculo:
    // a unidade é a de referência do paciente. Sem unidade cadastrada o pedido
    // fica sem vínculo (coluna anulável no modelo) e sem bloquear a importação.
    const ubsResp = pessoa?.ubsReferencia || null;
    if (!ubsResp) {
      advertencias.push("Paciente sem UBS de referência no cadastro: pedido sem UBS vinculada");
    }
    if (r.ubs && !ubsPorNome.get(chaveNome(r.ubs))) {
      resumo.ubsNaoLocalizadas += 1;
    }

    // ── Médicos: opcionais, só vinculam com correspondência segura ──────
    const medSolic = resolverNome(
      medicoPorNome, r.medicoSolicitante, "Médico solicitante", advertencias, pendencias,
    );
    const medResp = resolverNome(
      medicoPorNome, r.medicoResponsavel, "Médico responsável", advertencias, pendencias,
    );
    if ((r.medicoSolicitante && !medSolic) || (r.medicoResponsavel && !medResp)) {
      resumo.medicosNaoLocalizados += 1;
    }

    // ── Local de encaminhamento (HSP/FCV) ───────────────────────────────
    let local = null;
    if (r.localEncaminhamento) {
      local = LOCAL_POR_CHAVE.get(chaveNome(r.localEncaminhamento)) || null;
      if (!local) erros.push(`Local de encaminhamento "${r.localEncaminhamento}" inválido (use HSP ou FCV)`);
    }

    // Valor efetivo do pedido: planilha válida prevalece; em branco usa o cadastro.
    const valorEfetivoCentavos =
      r.valorCentavos !== null
        ? r.valorCentavos
        : procedimento
          ? BigInt(Math.round(Number(procedimento.valor) * 100))
          : null;

    // Tipo Cota é classificação administrativa (SUS/OCI/PPI/Credenciamento) e
    // convive com a categoria do exame: não é comparado com ela. Um valor que
    // não seja do catálogo oficial é gravado como veio, com advertência.
    if (r.tipoCota && !cotaAdmin) {
      advertencias.push(
        `Tipo Cota "${r.tipoCota}" fora do catálogo administrativo (SUS, OCI, PPI, Credenciamento): gravado como informado`,
      );
    }

    const risco = r.classificacaoRisco
      ? RISCO_POR_CHAVE.get(chaveNome(r.classificacaoRisco)) || r.classificacaoRisco
      : null;

    // ── Duplicidade ─────────────────────────────────────────────────────
    let situacao = "NOVO";
    if (erros.length) {
      situacao = "INVALIDO";
    } else if (pendencias.length) {
      situacao = "PENDENTE";
    }

    if (pessoa && procedimento && r.dataSolicitacao) {
      const chave = chaveDuplicidade({
        pessoaCpf: pessoa.cpf,
        procedimentoId: procedimento.id,
        dataSolicitacao: r.dataSolicitacao,
        competencia,
      });
      if (existentes.has(chave)) {
        situacao = "DUPLICADO";
      } else if (vistosNoArquivo.has(chave)) {
        situacao = "REPETIDO";
        erros.push(`Linha repetida no arquivo (igual à linha ${vistosNoArquivo.get(chave)})`);
      } else {
        vistosNoArquivo.set(chave, r.linha);
      }
    }

    if (situacao === "NOVO") {
      resumo.validos += 1;
      if (advertencias.length) resumo.comAdvertencia += 1;
    } else if (situacao === "INVALIDO") resumo.invalidos += 1;
    else if (situacao === "PENDENTE") resumo.pendentes += 1;
    else if (situacao === "DUPLICADO") resumo.duplicados += 1;
    else resumo.repetidos += 1;

    if (situacao === "NOVO" && consomeCota) {
      resumo.pedidosQueConsomemCota += 1;
      const chaveConsumo = `${competencia}|${chaveNome(tipoCotaEfetivo)}`;
      const atual = consumo.get(chaveConsumo) || {
        competencia,
        tipoCota: tipoCotaEfetivo,
        quantidade: 0,
        valorCentavos: 0n,
      };
      atual.quantidade += 1;
      atual.valorCentavos += valorEfetivoCentavos ?? 0n;
      consumo.set(chaveConsumo, atual);
    }

    return {
      linha: r.linha,
      situacao,
      erros,
      pendencias,
      advertencias,
      paciente: pessoa?.nomeCompleto || r.paciente,
      pessoaCpf: pessoa?.cpf || null,
      pessoaCpfManual: r.pessoaCpfManual,
      cns: r.cns || null,
      ubsPlanilha: r.ubs || null,
      procedimento: procedimento?.nome || r.procedimento,
      nomeExame: r.nomeExame || null,
      tipoExameVinculado,
      procedimentoId: procedimento?.id || null,
      ubs: ubsResp?.nome || null,
      ubsResponsavelId: ubsResp?.id || null,
      medicoSolicitante: medSolic?.nome || r.medicoSolicitante || null,
      medicoSolicitanteId: medSolic?.id || null,
      medicoResponsavel: medResp?.nome || r.medicoResponsavel || null,
      medicoResponsavelId: medResp?.id || null,
      status,
      statusComunicacao,
      competencia,
      tipoCota: r.tipoCota || null,
      tipoCotaEfetivo,
      consomeCota,
      localRealizacao: local,
      classificacaoRisco: risco,
      dataSolicitacao: r.dataSolicitacao,
      dataComunicacao: r.dataComunicacao,
      dataLiberacao: r.dataLiberacao,
      dataFaturado: r.dataFaturado,
      observacao: r.observacao,
      motivoLiberacao: r.motivoLiberacao,
      municipioOrigem: r.municipioOrigem,
      valor: valorEfetivoCentavos === null ? null : Number(valorEfetivoCentavos) / 100,
      valorPlanilha: r.valorCentavos === null ? null : Number(r.valorCentavos) / 100,
      valorCadastro: procedimento ? Number(procedimento.valor) : null,
      valorDiferenca:
        r.valorCentavos === null || !procedimento
          ? null
          : Number(r.valorCentavos - BigInt(Math.round(Number(procedimento.valor) * 100))) / 100,
    };
  });

  resumo.consumoPorCompetencia = [...consumo.values()]
    .map((c) => ({
      competencia: c.competencia,
      tipoCota: c.tipoCota,
      quantidade: c.quantidade,
      valor: Number(c.valorCentavos) / 100,
    }))
    .sort((a, b) => a.competencia.localeCompare(b.competencia) || a.tipoCota.localeCompare(b.tipoCota));

  return { registros: classificados, resumo };
}

/** Prévia: valida tudo e não grava nada. */
export async function analisarImportacaoPedidos(linhas) {
  try {
    await requirePermissao(MODULOS.REGULACAO, FUNCIONALIDADE, "importar");
    const { registros, resumo } = await classificar(linhas);
    return { success: true, registros, resumo };
  } catch (error) {
    console.error("Erro ao analisar importação de pedidos:", error);
    return { success: false, error: error.message };
  }
}

/**
 * Grava apenas os registros NOVO (válidos, com vínculo resolvido e sem
 * duplicidade). Tudo em UMA transação, em lotes, com trava de importação
 * simultânea. Idempotente: reimportar o mesmo arquivo não cria nada.
 */
export async function importarPedidos(linhas, opcoes = {}) {
  try {
    const user = await requirePermissao(MODULOS.REGULACAO, FUNCIONALIDADE, "importar");
    const arquivo = String(opcoes?.arquivo || "").slice(0, 150) || "planilha";
    const { registros, resumo } = await classificar(linhas);
    const novos = registros.filter((r) => r.situacao === "NOVO");

    if (novos.length === 0) {
      return { success: true, inseridos: 0, resumo };
    }

    let inseridos = 0;
    await prisma.$transaction(
      async (tx) => {
        // Trava de transação: duas importações simultâneas não se sobrepõem.
        const [{ travou }] = await tx.$queryRaw`
          SELECT pg_try_advisory_xact_lock(hashtext('regula_importacao_pedidos')) AS travou`;
        if (!travou) {
          throw Object.assign(
            new Error("Já existe uma importação de pedidos em andamento."),
            { status: 409 },
          );
        }

        for (let i = 0; i < novos.length; i += LOTE) {
          const lote = novos.slice(i, i + LOTE);
          const resultado = await tx.pedidoExame.createMany({
            data: lote.map((r) => ({
              pessoaCpf: r.pessoaCpf,
              cnsPaciente: r.cns,
              procedimentoId: r.procedimentoId,
              ubsResponsavelId: r.ubsResponsavelId,
              medicoSolicitanteId: r.medicoSolicitanteId,
              medicoResponsavelId: r.medicoResponsavelId,
              classificacaoRisco: r.classificacaoRisco,
              tipoCota: r.tipoCotaEfetivo,
              status: r.status,
              statusComunicacao: r.statusComunicacao,
              motivoLiberacao: r.motivoLiberacao,
              observacao: r.observacao,
              dataSolicitacao: dataDeIso(r.dataSolicitacao),
              dataComunicacao: dataDeIso(r.dataComunicacao),
              dataLiberacao: dataDeIso(r.dataLiberacao),
              competenciaCota: r.competencia,
              valor: r.valor === null ? null : r.valor.toFixed(2),
              localRealizacao: r.localRealizacao,
            })),
          });
          inseridos += resultado.count;
        }
      },
      { timeout: 120000, maxWait: 20000 },
    );

    await registrarAuditoria({
      user,
      acao: "IMPORTAR",
      modulo: "REGULACAO",
      entidade: "PedidoExame",
      entidadeId: "lote",
      descricao: `Importação de pedidos por planilha "${arquivo}": ${inseridos} pedido(s) criado(s)`,
      detalhes: {
        arquivo,
        totalLinhas: resumo.totalLinhas,
        validos: resumo.validos,
        invalidos: resumo.invalidos,
        pendentes: resumo.pendentes,
        duplicados: resumo.duplicados,
        repetidos: resumo.repetidos,
        pedidosQueConsomemCota: resumo.pedidosQueConsomemCota,
      },
    });

    revalidatePath("/regulacao");
    return { success: true, inseridos, resumo };
  } catch (error) {
    console.error("Erro ao importar pedidos:", error);
    return { success: false, error: error.message };
  }
}
