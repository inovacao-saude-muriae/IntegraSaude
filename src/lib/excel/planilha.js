// ═══════════════════════════════════════════════════════════════════════════
// Núcleo compartilhado de leitura de planilhas.
//
// Faz APENAS quatro coisas: lê o arquivo, normaliza os cabeçalhos, descobre a
// coluna de cada campo e converte o valor da célula em texto/número/data.
//
// NÃO classifica linha, NÃO decide o que é obrigatório, NÃO detecta duplicado
// e NÃO conhece regra de módulo. Cada importação continua dona da sua regra.
// ═══════════════════════════════════════════════════════════════════════════

import * as XLSX from "xlsx";
import {
  comTempoLimite,
  validarArquivo,
  validarQuantidadeLinhas,
} from "./limitesImportacao.js";

/** Texto sem acento, minúsculo e sem pontuação — a chave de comparação. */
export function chaveCabecalho(valor) {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/**
 * Célula → texto, preservando zeros à esquerda de CPF/CNS/número.
 * Date vira "AAAA-MM-DD" em UTC (mesma regra usada pelos modais hoje).
 */
export function texto(valor) {
  if (valor === null || valor === undefined) return "";
  if (valor instanceof Date) {
    return Number.isNaN(valor.getTime()) ? "" : valor.toISOString().slice(0, 10);
  }
  return String(valor).trim();
}

/** Célula → número. Aceita ponto e vírgula como decimal; vazio/inválido → NaN. */
export function numero(valor) {
  const t = texto(valor);
  if (!t) return Number.NaN;
  const limpo = t.replace(/\s/g, "").replace(",", ".");
  const n = Number(limpo);
  return Number.isFinite(n) ? n : Number.NaN;
}

/**
 * Opções de leitura do arquivo. O padrão reproduz o comportamento da maioria
 * dos modais; quem precisa de data convertida passa `cellDates` e `dateNF`.
 */
export const OPCOES_LEITURA = Object.freeze({ raw: false, blankrows: false });

/**
 * Lê o primeiro cabeçalho e as linhas de dados da primeira aba.
 *
 * @param {File|Blob|ArrayBuffer|Uint8Array} arquivo
 * @param {{ cellDates?: boolean, dateNF?: string, blankrows?: boolean, raw?: boolean, defval?: any }} [opcoes]
 * @returns {Promise<{ cabecalho: any[], linhas: any[][] }>}
 *   `cabecalho` é a primeira linha; `linhas` são as seguintes, já sem as vazias.
 *   Arquivo sem nenhuma linha devolve `{ cabecalho: [], linhas: [] }`.
 */
export async function lerPlanilha(arquivo, opcoes = {}) {
  const { cellDates = false, dateNF, blankrows = false, raw = false, defval } = opcoes;

  // Barreira de entrada: formato, tamanho e vazio. Vale para TODA importação,
  // porque todas passam por aqui. Um arquivo recusado nem chega a ser lido.
  // `validar: false` só existe para o próprio teste do núcleo, que monta
  // buffers em memória sem nome nem tamanho de arquivo real.
  if (opcoes.validar !== false) validarArquivo(arquivo);

  let buffer;
  if (arquivo instanceof ArrayBuffer) buffer = arquivo;
  else if (ArrayBuffer.isView(arquivo)) buffer = arquivo.buffer;
  else if (typeof arquivo.arrayBuffer === "function") buffer = await arquivo.arrayBuffer();
  else buffer = arquivo;

  const livro = await comTempoLimite(() => XLSX.read(buffer, { type: "array", cellDates }));
  const folha = livro.Sheets[livro.SheetNames[0]];
  const config = { header: 1, blankrows, raw };
  if (dateNF) config.dateNF = dateNF;
  if (defval !== undefined) config.defval = defval;

  const todas = await comTempoLimite(() => XLSX.utils.sheet_to_json(folha, config));
  if (!todas.length) return { cabecalho: [], linhas: [] };
  const [cabecalho, ...linhas] = todas;

  // Barreira de volume: depois de ler, o número de linhas é conhecido.
  if (opcoes.validar !== false) validarQuantidadeLinhas(linhas.length);

  return { cabecalho, linhas };
}

/**
 * Descobre a coluna de cada campo.
 *
 * Primeiro procura o apelido exato (já normalizado). Se não achar e
 * `buscaParcial` estiver ligada, aceita o primeiro cabeçalho que contenha o
 * apelido. Campo ausente fica com índice -1.
 *
 * `buscaParcial` vale para a chamada inteira (é assim que os modais se
 * comportavam): quem não quer a busca parcial simplesmente não a liga.
 *
 * `modoParcial: "prefixo"` aceita cabeçalho que **comece** com o apelido — é o
 * critério usado pela Farmácia Judicial.
 *
 * @param {any[]} cabecalho
 * @param {{ campo: string, apelidos: string[] }[]} campos
 * @param {{ buscaParcial?: boolean, modoParcial?: "contem"|"prefixo" }} [opcoes]
 * @returns {Record<string, number>}
 */
export function mapearColunas(cabecalho, campos, opcoes = {}) {
  const { buscaParcial = false, modoParcial = "contem" } = opcoes;
  const chaves = (cabecalho || []).map(chaveCabecalho);
  const casa = (c, a) => (modoParcial === "prefixo" ? c.startsWith(a) : c.includes(a));
  const mapa = {};
  for (const { campo, apelidos } of campos) {
    const normalizados = apelidos.map(chaveCabecalho);
    let indice = chaves.findIndex((c) => normalizados.includes(c));
    if (indice < 0 && buscaParcial) {
      indice = chaves.findIndex((c) => normalizados.some((a) => casa(c, a)));
    }
    mapa[campo] = indice;
  }
  return mapa;
}

/**
 * Devolve uma função `ler(campo)` que já resolve a coluna e devolve texto.
 * Campo ausente na planilha → "".
 */
export function leitorDeLinha(linha, mapa, opcoes = {}) {
  const { linhaInteira = false } = opcoes;
  const dados = linha || [];
  return (campo) => {
    const indice = mapa?.[campo];
    if (!(indice >= 0)) return "";
    const valor = dados[indice];
    if (linhaInteira) return valor === null || valor === undefined ? "" : valor;
    return texto(valor);
  };
}

/** Primeira coluna obrigatória que falta, ou null. */
export function primeiraColunaAusente(mapa, camposObrigatorios) {
  for (const campo of camposObrigatorios) {
    if (!(mapa?.[campo] >= 0)) return campo;
  }
  return null;
}
