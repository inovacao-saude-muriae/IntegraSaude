// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — LIMITES DE ARQUIVO EM IMPORTACOES
// ─────────────────────────────────────────────────────────────────────────
// Proteção compartilhada para toda planilha lida pelo sistema.
//
// O problema: a leitura de planilha é a única entrada externa de arquivo do
// IntegraSaúde, e `lerPlanilha` (src/lib/excel/planilha.js) lê o arquivo
// inteiro na memória sem nenhum limite. Um arquivo grande ou malformado
// enviado pelo navegador consome memória e CPU do processo.
//
// A biblioteca `xlsx` 0.18.5 não pode ser atualizada (sem correção disponível
// no npm), então a proteção fica aqui, na borda: tamanho, quantidade de linhas
// e tempo de processamento.
//
// Este módulo é puro: recebe números e devolve decisão. Nada de DOM.
// ═══════════════════════════════════════════════════════════════════════════

/** Tamanho máximo do arquivo enviado: 20 MB. */
export const TAMANHO_MAXIMO_BYTES = 20 * 1024 * 1024;

/** Linhas de dados máximas por importação (sem contar o cabeçalho). */
export const LINHAS_MAXIMAS = 50_000;

/** Extensões aceitas. A extensão é só a primeira barreira, nunca a única. */
export const EXTENSOES_ACEITAS = Object.freeze(["xlsx", "xls", "csv"]);

/** Tempo máximo de leitura de uma planilha: 30 s. */
export const TEMPO_MAXIMO_MS = 30_000;

export class ErroImportacao extends Error {
  constructor(mensagem) {
    super(mensagem);
    this.name = "ErroImportacao";
  }
}

/** "arquivo.XLSX" → "xlsx". Sem extensão → "". */
export function extensaoDe(nome) {
  const texto = String(nome ?? "");
  const ponto = texto.lastIndexOf(".");
  return ponto < 0 ? "" : texto.slice(ponto + 1).toLowerCase();
}

/**
 * Confere o arquivo antes de lê-lo.
 *
 * @param {{ name?: string, size?: number } | null | undefined} arquivo
 * @throws {ErroImportacao} quando o arquivo não pode ser processado
 */
export function validarArquivo(arquivo) {
  if (!arquivo) {
    throw new ErroImportacao("Selecione um arquivo para importar.");
  }

  const nome = arquivo.name ?? "";
  const extensao = extensaoDe(nome);
  if (!EXTENSOES_ACEITAS.includes(extensao)) {
    throw new ErroImportacao(
      `Formato não aceito${extensao ? ` (.${extensao})` : ""}. Use ${EXTENSOES_ACEITAS.map((e) => `.${e}`).join(", ")}.`,
    );
  }

  const tamanho = Number(arquivo.size ?? 0);
  if (!Number.isFinite(tamanho) || tamanho <= 0) {
    throw new ErroImportacao("O arquivo está vazio.");
  }
  if (tamanho > TAMANHO_MAXIMO_BYTES) {
    const mb = (TAMANHO_MAXIMO_BYTES / 1024 / 1024).toFixed(0);
    const recebido = (tamanho / 1024 / 1024).toFixed(1);
    throw new ErroImportacao(
      `O arquivo tem ${recebido} MB e o limite é ${mb} MB. Divida a planilha em partes.`,
    );
  }

  return { nome, extensao, tamanho };
}

/**
 * Confere a quantidade de linhas lidas. Chamado depois da leitura, porque só
 * então o número é conhecido.
 *
 * @param {number} quantidade
 * @throws {ErroImportacao}
 */
export function validarQuantidadeLinhas(quantidade) {
  const n = Number(quantidade ?? 0);
  if (n > LINHAS_MAXIMAS) {
    throw new ErroImportacao(
      `A planilha tem ${n.toLocaleString("pt-BR")} linhas e o limite é ${LINHAS_MAXIMAS.toLocaleString("pt-BR")}. Divida em partes.`,
    );
  }
  return n;
}

/**
 * Executa a leitura com limite de tempo.
 *
 * Não cancela a leitura em andamento (o `xlsx` é síncrono); interrompe a
 * espera e informa o usuário, em vez de deixar a interface travada sem
 * resposta.
 *
 * @template T
 * @param {() => Promise<T> | T} leitura
 * @param {number} [limiteMs]
 * @returns {Promise<T>}
 */
export async function comTempoLimite(leitura, limiteMs = TEMPO_MAXIMO_MS) {
  let temporizador;
  const limite = new Promise((_, rejeitar) => {
    temporizador = setTimeout(() => {
      rejeitar(
        new ErroImportacao(
          `A leitura passou de ${Math.round(limiteMs / 1000)} s. A planilha pode estar malformada ou ser grande demais.`,
        ),
      );
    }, limiteMs);
  });
  try {
    return await Promise.race([Promise.resolve().then(leitura), limite]);
  } finally {
    clearTimeout(temporizador);
  }
}
