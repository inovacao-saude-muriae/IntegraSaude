// ═══════════════════════════════════════════════════════════════════════════
// IMPORTAÇÃO DE ANIMAIS — LEITURA E CLASSIFICAÇÃO DA PLANILHA (funções puras)
// ─────────────────────────────────────────────────────────────────────────
// Extraído de `importacaoAnimaisActions.js` sem alterar nenhuma regra: aqui
// ficam apenas constantes, normalizadores e a classificação das linhas.
//
// `classificarAnimaisImportacao` faz UMA leitura no Prisma (quais IDs do
// arquivo já existem). Por isso recebe o cliente como parâmetro
// (`consultarExistentes`), em vez de importar `@/lib/prisma`: assim a função é
// testável sem banco e sem mocks de módulo ESM.
// ═══════════════════════════════════════════════════════════════════════════

import { dataDeCalendario } from "../../lib/datas/diaLocal.js";

/** Tamanho do lote da consulta de IDs já cadastrados. */
const LOTE_IMPORTACAO = 200;

/** Listas do cadastro manual: a importação aceita exatamente as mesmas. */
export const ESPECIES_ANIMAIS = ["Canina", "Felina", "Outro"];
export const PORTES_ANIMAIS = ["Grande", "Médio", "Pequeno"];

/** Compara texto sem acento/caixa/pontuação (aceita "Femea", "MÉDIO", …). */
export const semAcento = (v) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

/** Casa o valor da planilha com uma das opções oficiais do cadastro. */
export function opcaoOficial(valor, opcoes) {
  const alvo = semAcento(valor);
  if (!alvo) return "";
  return opcoes.find((o) => semAcento(o) === alvo) || "";
}

/** Sim/Não tolerante: vazio conta como "Não". */
export function simNaoImportacao(valor) {
  return semAcento(valor).startsWith("s") ? "Sim" : "Não";
}

/** Data da planilha: aceita serial do Excel, Date, ISO e dd/mm/aaaa. */
export function dataDaPlanilha(valor) {
  if (valor === null || valor === undefined || valor === "") return null;
  if (valor instanceof Date) return Number.isNaN(valor.getTime()) ? null : valor;
  const numero = Number(valor);
  if (Number.isFinite(numero) && numero > 20000 && numero < 80000) {
    // Serial do Excel (dias desde 30/12/1899), sem fuso.
    return new Date(Date.UTC(1899, 11, 30) + numero * 86400000);
  }
  const texto = String(valor).trim();
  // DD/MM/AAAA da planilha: dia de calendário, sem hora e sem fuso.
  const br = texto.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/);
  if (br) {
    const d = dataDeCalendario(
      `${br[3]}-${br[2].padStart(2, "0")}-${br[1].padStart(2, "0")}`,
    );
    return d || null;
  }
  const iso = new Date(texto);
  return Number.isNaN(iso.getTime()) ? null : iso;
}

/**
 * Classifica as linhas sem gravar nada.
 *
 * `consultarExistentes(ids)` deve devolver os IDs já cadastrados entre os
 * informados — é a única dependência externa desta função.
 */
export async function classificarAnimaisImportacao(linhas, consultarExistentes) {
  const registros = [];
  const idsValidos = [];

  for (const linha of linhas) {
    const id = String(linha.id ?? "").trim().toUpperCase().slice(0, 50);
    const base = {
      linha: linha.linha,
      id,
      nome: String(linha.nome ?? "").trim().slice(0, 100),
      temFoto: Boolean(linha.fotoUrl),
      especie: opcaoOficial(linha.especie, ESPECIES_ANIMAIS),
      porte: opcaoOficial(linha.porte, PORTES_ANIMAIS),
      sexo: semAcento(linha.sexo).startsWith("f")
        ? "Fêmea"
        : semAcento(linha.sexo).startsWith("m")
          ? "Macho"
          : "",
    };

    if (!id) {
      registros.push({
        ...base,
        situacao: "INVALIDO",
        detalhe: "Sem ID do animal.",
      });
      continue;
    }
    const faltando = [];
    if (!base.especie) faltando.push("Espécie");
    if (!base.sexo) faltando.push("Sexo");
    if (!base.porte) faltando.push("Porte");
    if (faltando.length) {
      registros.push({
        ...base,
        situacao: "INVALIDO",
        detalhe: `${faltando.join(", ")} inválido(s) ou em branco.`,
      });
      continue;
    }
    registros.push({ ...base, situacao: "NOVO", detalhe: "" });
    idsValidos.push(id);
  }

  // Situação real no banco (uma consulta para todos os IDs do arquivo).
  const existentes = new Set();
  for (let i = 0; i < idsValidos.length; i += LOTE_IMPORTACAO) {
    const lote = idsValidos.slice(i, i + LOTE_IMPORTACAO);
    const achados = await consultarExistentes(lote);
    achados.forEach((a) => existentes.add(a.id));
  }

  const vistos = new Set();
  for (const r of registros) {
    if (r.situacao !== "NOVO") continue;
    if (existentes.has(r.id)) {
      r.situacao = "EXISTENTE";
      r.detalhe = "Este ID já está cadastrado — não será alterado.";
      continue;
    }
    if (vistos.has(r.id)) {
      r.situacao = "DUPLICADO";
      r.detalhe = "ID repetido no próprio arquivo — vale só a primeira linha.";
      continue;
    }
    vistos.add(r.id);
  }

  const resumo = {
    total: registros.length,
    novos: registros.filter((r) => r.situacao === "NOVO").length,
    existentes: registros.filter((r) => r.situacao === "EXISTENTE").length,
    duplicados: registros.filter((r) => r.situacao === "DUPLICADO").length,
    invalidos: registros.filter((r) => r.situacao === "INVALIDO").length,
    comFoto: registros.filter((r) => r.situacao === "NOVO" && r.temFoto).length,
  };

  return { registros, resumo };
}

