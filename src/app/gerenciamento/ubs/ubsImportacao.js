"use server";

// ═══════════════════════════════════════════════════════════════════════════
// UBS — Importação de planilha (Gerenciamento › Unidades / UBS)
//
// Reutiliza a MESMA tabela e as MESMAS regras do cadastro manual
// (`regula_ubs`, CNES único). O arquivo é lido no cliente e aqui só chegam as
// linhas já normalizadas — nada é enviado a serviços externos.
//
// Fluxo: `analisarImportacaoUbs` (prévia, não grava) →
//        `importarUbs` (grava só as novas, em lotes, idempotente).
// ═══════════════════════════════════════════════════════════════════════════

import { prisma } from "@/lib/prisma";
import { MODULOS } from "@/lib/permissions";
import { requirePermissao } from "@/lib/auth";
import { registrarAuditoria } from "@/lib/audit";
import { revalidatePath } from "next/cache";
import { normalizarNomeCaixaAlta } from "@/lib/nomeCaixaAlta";

const FUNCIONALIDADE = "ubs";
const LOTE = 100;

/** CNES: só dígitos, com os zeros à esquerda preservados. */
function normalizarCnes(valor) {
  return String(valor ?? "").replace(/\D/g, "");
}

function normalizarNome(valor) {
  return normalizarNomeCaixaAlta(valor);
}

/**
 * Valida e classifica as linhas recebidas do cliente.
 * CNES repetido NÃO é impedimento: a mesma unidade pode ser cadastrada mais
 * de uma vez. A comparação com o que já existe é feita por CNES + nome — a
 * combinação idêntica é marcada como já cadastrada (reimportação do mesmo
 * arquivo não duplica), e um CNES igual com nome diferente entra como nova.
 */
async function classificar(linhas) {
  const registros = Array.isArray(linhas) ? linhas : [];
  const existentes = await prisma.ubs.findMany({ select: { id: true, cnes: true, nome: true } });
  const chave = (cnes, nome) => `${normalizarCnes(cnes)}|${String(nome ?? "").trim().toUpperCase()}`;
  const mapaExistentes = new Map(
    existentes.map((u) => [chave(u.cnes, u.nome), u]),
  );

  const vistos = new Map();
  const classificados = registros.map((linha, indice) => {
    const numeroLinha = Number(linha?.linha) || indice + 2;
    const cnes = normalizarCnes(linha?.cnes);
    const nome = normalizarNome(linha?.nome);
    const problemas = [];

    if (!cnes) problemas.push("CNES não informado.");
    else if (cnes.length !== 7) problemas.push("CNES deve ter 7 dígitos.");
    if (!nome) problemas.push("Nome da unidade não informado.");
    else if (nome.length < 3) problemas.push("Nome da unidade incompleto.");
    else if (nome.length > 150) problemas.push("Nome acima de 150 caracteres.");

    let situacao = problemas.length ? "INVALIDO" : "NOVO";
    let detalhe = problemas.join(" ");

    if (situacao === "NOVO") {
      const k = chave(cnes, nome);
      const anterior = vistos.get(k);
      if (anterior) {
        situacao = "DUPLICADO";
        detalhe = `Mesma unidade (CNES ${cnes} e nome) repetida no arquivo (linha ${anterior}).`;
      } else {
        vistos.set(k, numeroLinha);
        const existente = mapaExistentes.get(k);
        if (existente) {
          situacao = "EXISTENTE";
          detalhe = `Já cadastrada: ${existente.nome}.`;
        }
      }
    }

    return { linha: numeroLinha, cnes, nome, situacao, detalhe };
  });

  const resumo = {
    total: classificados.length,
    novos: classificados.filter((r) => r.situacao === "NOVO").length,
    existentes: classificados.filter((r) => r.situacao === "EXISTENTE").length,
    duplicados: classificados.filter((r) => r.situacao === "DUPLICADO").length,
    invalidos: classificados.filter((r) => r.situacao === "INVALIDO").length,
  };

  return { registros: classificados, resumo };
}

/** Prévia: classifica sem gravar nada. */
export async function analisarImportacaoUbs(linhas) {
  try {
    await requirePermissao(MODULOS.REGULACAO, FUNCIONALIDADE, "importar");
    const { registros, resumo } = await classificar(linhas);
    return { success: true, registros, resumo };
  } catch (error) {
    console.error("Erro ao analisar importação de UBS:", error);
    return { success: false, error: error.message };
  }
}

/**
 * Grava somente as unidades NOVAS e válidas, em lotes. Idempotente pela
 * combinação CNES + nome: reimportar o mesmo arquivo não duplica e nunca
 * sobrescreve o nome de uma unidade já cadastrada. CNES repetido é aceito —
 * duas linhas com o mesmo CNES e nomes diferentes entram como duas unidades.
 */
export async function importarUbs(linhas) {
  try {
    const user = await requirePermissao(MODULOS.REGULACAO, FUNCIONALIDADE, "importar");
    const { registros, resumo } = await classificar(linhas);
    const novos = registros.filter((r) => r.situacao === "NOVO");

    let inseridos = 0;
    let ignorados = 0;

    for (let i = 0; i < novos.length; i += LOTE) {
      const lote = novos.slice(i, i + LOTE);
      const resultado = await prisma.ubs.createMany({
        data: lote.map((r) => ({ cnes: r.cnes, nome: r.nome })),
      });
      inseridos += resultado.count;
      ignorados += lote.length - resultado.count;
    }

    await registrarAuditoria({
      user,
      acao: "CRIAR",
      modulo: "REGULACAO",
      entidade: "Ubs",
      entidadeId: "importacao",
      descricao: `Importação de UBS por planilha: ${inseridos} nova(s) de ${resumo.total} linha(s)`,
      detalhes: {
        origem: "importacao_excel",
        total: resumo.total,
        inseridos,
        ignorados,
        existentes: resumo.existentes,
        duplicados: resumo.duplicados,
        invalidos: resumo.invalidos,
      },
    });

    revalidatePath("/gerenciamento/ubs");
    revalidatePath("/regulacao");
    return { success: true, inseridos, ignorados, resumo };
  } catch (error) {
    console.error("Erro ao importar UBS:", error);
    return { success: false, error: error.message };
  }
}
