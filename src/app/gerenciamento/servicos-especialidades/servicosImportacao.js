"use server";

// ═══════════════════════════════════════════════════════════════════════════
// SERVIÇOS E ESPECIALIDADES — Importação de planilha
// (Gerenciamento › Serviços e Especialidades)
//
// Duas colunas: SERVIÇOS · ESPECIALIDADES.
//
// Reaproveita o MESMO catálogo da Junta Reguladora (`junta_servicos` +
// `junta_especialidades`, via lib/servicosCatalogo) e as MESMAS regras do
// cadastro manual (`createRegistro` em junta-reguladora/servicosActions).
// Nada de tabela paralela e nenhum catálogo novo.
//
// O arquivo é lido no navegador autorizado: aqui só chegam as linhas já
// normalizadas. Nada é enviado a serviços externos de IA e nenhum arquivo é
// gravado em diretório público.
//
// Fluxo: `analisarImportacaoServicos` (prévia, não grava) →
//        `importarServicos` (grava só o que falta, em lote, idempotente).
//
// Situação de cada linha:
//   NOVO      — serviço e/ou especialidade que ainda não existem
//   EXISTENTE — o par serviço + especialidade já está cadastrado
//   DUPLICADO — a mesma linha aparece mais de uma vez no arquivo
//   INVALIDO  — falta o serviço ou o texto é longo demais
//
// Importar NUNCA reativa nem sobrescreve: o serviço/especialidade inativo
// continua inativo, e o nome já gravado não é renomeado.
// ═══════════════════════════════════════════════════════════════════════════

import { requireImportacao } from "@/lib/auth";
import { MODULOS } from "@/lib/permissions";
import { registrarAuditoria } from "@/lib/audit";
import { normalizarNomeCaixaAlta } from "@/lib/nomeCaixaAlta";
import { prisma } from "@/lib/prisma";
import {
  carregarCatalogoServicos,
  criarServicoTx,
  criarEspecialidadeTx,
} from "@/lib/servicosCatalogo";

const FUNCIONALIDADE = "servicos";

/** Nome em CAIXA ALTA, com acentos preservados e espaços normalizados. */
function normalizarNome(valor) {
  return normalizarNomeCaixaAlta(valor);
}

/** Comparação de nome sem acento e sem caixa (só para casar, nunca para gravar). */
function chaveNome(valor) {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

/**
 * Valida e classifica as linhas recebidas do cliente.
 * Devolve a lista com `situacao`: NOVO | EXISTENTE | DUPLICADO | INVALIDO.
 */
async function classificar(linhas) {
  const registros = Array.isArray(linhas) ? linhas : [];
  const { servicos, especialidades } = await carregarCatalogoServicos();

  // nome (chave) → serviço já cadastrado
  const servicoPorChave = new Map(
    servicos.map((s) => [chaveNome(s.nome), s]),
  );
  // O `nome` do serviço é @unique no banco. A conferência acima ignora acento e
  // caixa; se o nome já existir em OUTRA forma, o insert seria recusado. Aqui
  // guardamos o nome EXATO já gravado para reaproveitá-lo em vez de criar.
  const servicoPorNomeExato = new Map(
    servicos.map((s) => [String(s.nome ?? "").trim(), s]),
  );
  // "chaveServico|chaveEspecialidade" → especialidade já cadastrada
  const especialidadePorChave = new Map(
    especialidades.map((e) => [
      `${chaveNome(e.servicoNome)}|${chaveNome(e.nome)}`,
      e,
    ]),
  );

  const vistos = new Map();
  const classificados = registros.map((linha, indice) => {
    const numeroLinha = Number(linha?.linha) || indice + 2;
    const servico = normalizarNome(linha?.servico);
    const especialidade = normalizarNome(linha?.especialidade);
    const problemas = [];

    if (!servico) problemas.push("Serviço não informado.");
    else if (servico.length < 2) problemas.push("Nome do serviço incompleto.");
    else if (servico.length > 150) problemas.push("Serviço acima de 150 caracteres.");
    if (especialidade.length > 150)
      problemas.push("Especialidade acima de 150 caracteres.");

    let situacao = problemas.length ? "INVALIDO" : "NOVO";
    let detalhe = problemas.join(" ");
    let servicoNovo = false;
    let especialidadeNova = false;

    if (situacao === "NOVO") {
      const chaveLinha = `${chaveNome(servico)}|${chaveNome(especialidade)}`;
      const anterior = vistos.get(chaveLinha);
      if (anterior) {
        situacao = "DUPLICADO";
        detalhe = `Mesma linha do arquivo (linha ${anterior}).`;
      } else {
        vistos.set(chaveLinha, numeroLinha);
        const servicoExistente = servicoPorChave.get(chaveNome(servico));
        const especialidadeExistente = especialidade
          ? especialidadePorChave.get(chaveLinha)
          : null;

        if (servicoExistente && (!especialidade || especialidadeExistente)) {
          situacao = "EXISTENTE";
          detalhe = especialidade
            ? `Já cadastrada: ${servicoExistente.nome} › ${especialidadeExistente.nome}.`
            : `Serviço já cadastrado: ${servicoExistente.nome}.`;
        } else if (!servicoExistente && servicoPorNomeExato.has(servico)) {
          // Mesmo nome exato de um serviço já cadastrado: reaproveita.
          situacao = especialidade && !especialidadeExistente ? "NOVO" : "EXISTENTE";
          servicoNovo = false;
          especialidadeNova = Boolean(especialidade) && !especialidadeExistente;
          detalhe = servicoNovo
            ? "Serviço novo."
            : especialidadeNova
              ? "Especialidade nova."
              : "Serviço já cadastrado.";
        } else {
          servicoNovo = !servicoExistente;
          especialidadeNova = Boolean(especialidade) && !especialidadeExistente;
          if (servicoNovo && especialidadeNova)
            detalhe = "Serviço e especialidade novos.";
          else if (servicoNovo) detalhe = "Serviço novo.";
          else if (especialidadeNova) detalhe = "Especialidade nova.";
        }
      }
    }

    return {
      linha: numeroLinha,
      servico,
      especialidade,
      servicoNovo,
      especialidadeNova,
      situacao,
      detalhe,
    };
  });

  const contar = (s) => classificados.filter((r) => r.situacao === s).length;
  const resumo = {
    total: classificados.length,
    novos: contar("NOVO"),
    existentes: contar("EXISTENTE"),
    duplicados: contar("DUPLICADO"),
    invalidos: contar("INVALIDO"),
    // O que será efetivamente criado (só o que falta).
    servicosNovos: new Set(
      classificados
        .filter((r) => r.situacao === "NOVO" && r.servicoNovo)
        .map((r) => chaveNome(r.servico)),
    ).size,
    especialidadesNovas: new Set(
      classificados
        .filter((r) => r.situacao === "NOVO" && r.especialidadeNova)
        .map((r) => `${chaveNome(r.servico)}|${chaveNome(r.especialidade)}`),
    ).size,
  };

  return { registros: classificados, resumo };
}

/** Prévia: classifica sem gravar nada. */
export async function analisarImportacaoServicos(linhas) {
  try {
    await requireImportacao(MODULOS.JUNTA, FUNCIONALIDADE);
    const { registros, resumo } = await classificar(linhas);
    return { success: true, registros, resumo };
  } catch (error) {
    console.error("Erro ao analisar importação de serviços:", error);
    return { success: false, error: error.message };
  }
}

/**
 * Grava somente o que falta. Idempotente: reimportar o mesmo arquivo não
 * duplica. Nada é renomeado, reativado ou sobrescrito.
 */
export async function importarServicos(linhas) {
  try {
    // requireImportacao devolve o USUÁRIO da sessão (já validado) — é ele que
    // a auditoria precisa para gravar id/login/nome.
    const user = await requireImportacao(MODULOS.JUNTA, FUNCIONALIDADE);
    const { registros, resumo } = await classificar(linhas);
    const novos = registros.filter((r) => r.situacao === "NOVO");

    let servicosCriados = 0;
    let especialidadesCriadas = 0;

    // Uma transação: ou o arquivo inteiro entra, ou nada entra. O advisory
    // lock (chave fixa do catálogo) serializa importações simultâneas e evita
    // duas transações tentando criar o mesmo serviço ao mesmo tempo.
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(918273645)`;

        for (const r of novos) {
          // Serviço: cria se ainda não existir (nome único no catálogo).
          const servico = await criarServicoTx(r.servico, tx);
          if (servico.criado) servicosCriados += 1;

          // Especialidade: só quando a linha traz uma e ela ainda não existe.
          if (r.especialidade) {
            const especialidade = await criarEspecialidadeTx(
              servico.id,
              r.especialidade,
              tx,
            );
            if (especialidade.criado) especialidadesCriadas += 1;
          }
        }
      },
      { timeout: 60000, maxWait: 15000 },
    );

    await registrarAuditoria({
      user,
      acao: "CRIAR",
      modulo: "JUNTA",
      entidade: "Servico",
      entidadeId: "importacao",
      descricao:
        `Importação de Serviços e Especialidades por planilha: ` +
        `${servicosCriados} serviço(s) e ${especialidadesCriadas} especialidade(s) ` +
        `de ${resumo.total} linha(s)`,
      detalhes: {
        origem: "importacao_excel",
        servicosCriados,
        especialidadesCriadas,
        existentes: resumo.existentes,
        duplicados: resumo.duplicados,
        invalidos: resumo.invalidos,
      },
    });


    return {
      success: true,
      servicosCriados,
      especialidadesCriadas,
      resumo,
    };
  } catch (error) {
    console.error("Erro ao importar serviços e especialidades:", error);
    return { success: false, error: error.message };
  }
}
