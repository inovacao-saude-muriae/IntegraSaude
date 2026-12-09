// ═══════════════════════════════════════════════════════════════════════════
// DATAS E FUSO — convenção oficial do IntegraSaúde.
//
// Fuso de referência: America/Sao_Paulo (UTC-3, sem horário de verão desde
// 2019). Toda a aplicação trata o dia como o dia de Brasília, e cada campo do
// PostgreSQL é usado de acordo com o seu tipo:
//
//   @db.Date          → dia de calendário, sem fuso. Nunca desloque.
//   @db.Timestamptz   → instante real. Converta o dia local para UTC.
//
// Regras (ver AGENTS.md, seção "Datas e fuso"):
//
//   • Dia de calendário preserva o dia informado — `dataDeCalendario`.
//   • Instante real de um dia local — `inicioDoDiaLocal` / `fimDoDiaLocal`.
//   • Filtro por período — `intervaloDePeriodo`, com início inclusivo e fim
//     EXCLUSIVO (nunca `23:59:59.999`).
//   • Data inválida é rejeitada com mensagem: `exigirData`, `exigirPeriodo`.
//   • Campo opcional vazio vira `null`: a mesma função, sem exigir.
//
// Nada aqui usa o fuso do processo Node. O offset é explícito, o que torna o
// resultado idêntico em qualquer servidor, em qualquer TZ.
// ═══════════════════════════════════════════════════════════════════════════

/** Deslocamento fixo de Brasília (UTC-3). */
export const FUSO_OFFSET_MS = 3 * 60 * 60 * 1000;

/** Duração de um dia em milissegundos. */
export const UM_DIA_MS = 24 * 60 * 60 * 1000;

/** Aceita apenas AAAA-MM-DD. Grupos: ano, mês, dia. */
const ISO_YM = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Aceita DD/MM/AAAA (formato brasileiro usado nos formulários). */
const BR_DMY = /^(\d{2})\/(\d{2})\/(\d{4})$/;

/**
 * Normaliza para o formato AAAA-MM-DD quando o texto é uma data reconhecível.
 * Aceita AAAA-MM-DD e DD/MM/AAAA. Devolve `null` para vazio ou desconhecido.
 *
 * @param {unknown} valor
 * @returns {string|null}
 */
export function normalizarDataIso(valor) {
  const texto = String(valor ?? "").trim();
  if (!texto) return null;
  const iso = ISO_YM.exec(texto);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const br = BR_DMY.exec(texto);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return null;
}

/**
 * Confere se um AAAA-MM-DD existe no calendário (rejeita 31/02, 13º mês etc.).
 *
 * @param {string} iso
 * @returns {boolean}
 */
export function dataExiste(iso) {
  const m = ISO_YM.exec(String(iso ?? "").trim());
  if (!m) return false;
  const ano = Number(m[1]);
  const mes = Number(m[2]);
  const dia = Number(m[3]);
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return false;
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  return (
    d.getUTCFullYear() === ano &&
    d.getUTCMonth() + 1 === mes &&
    d.getUTCDate() === dia
  );
}

/**
 * Dia de calendário → meia-noite UTC do MESMO dia.
 *
 * Use SEMPRE para colunas `@db.Date` (data de nascimento, data de
 * fiscalização, data de entrada de lote, data de bloqueio, data de visita).
 * O dia informado é o dia gravado e o dia exibido, sem deslocamento.
 *
 * @param {unknown} valor AAAA-MM-DD ou DD/MM/AAAA
 * @returns {Date|null} `null` para vazio ou inválido
 */
export function dataDeCalendario(valor) {
  const iso = normalizarDataIso(valor);
  if (!iso || !dataExiste(iso)) return null;
  const [ano, mes, dia] = iso.split("-").map(Number);
  return new Date(Date.UTC(ano, mes - 1, dia));
}

/**
 * Início de um dia local (00:00 em Brasília) como instante UTC.
 *
 * Use para colunas `@db.Timestamptz`: `2026-01-05` → `2026-01-05T03:00:00Z`.
 *
 * @param {unknown} valor AAAA-MM-DD ou DD/MM/AAAA
 * @returns {Date|null}
 */
export function inicioDoDiaLocal(valor) {
  const dia = dataDeCalendario(valor);
  return dia ? new Date(dia.getTime() + FUSO_OFFSET_MS) : null;
}

/**
 * Último instante do dia local (23:59:59.999 em Brasília).
 *
 * Prefira `intervaloDePeriodo`, que devolve o fim EXCLUSIVO — mais simples de
 * comparar (`<`) e sem depender de milissegundos.
 *
 * @param {unknown} valor AAAA-MM-DD ou DD/MM/AAAA
 * @returns {Date|null}
 */
export function fimDoDiaLocal(valor) {
  const inicio = inicioDoDiaLocal(valor);
  return inicio ? new Date(inicio.getTime() + UM_DIA_MS - 1) : null;
}

/**
 * Período de filtro: início inclusivo e fim EXCLUSIVO.
 *
 * `2026-01-01` a `2026-01-31` produz de = 2026-01-01T03:00Z e
 * ate = 2026-02-01T03:00Z, cobrindo o dia 31 inteiro em Brasília sem
 * depender de milissegundos. Compare com `>= de` e `< ate`.
 *
 * @param {unknown} inicio AAAA-MM-DD ou DD/MM/AAAA (vazio = sem limite)
 * @param {unknown} fim AAAA-MM-DD ou DD/MM/AAAA (vazio = sem limite)
 * @returns {{ de: Date|null, ate: Date|null }}
 */
export function intervaloDePeriodo(inicio, fim) {
  const de = inicioDoDiaLocal(inicio);
  const fimDia = inicioDoDiaLocal(fim);
  return { de, ate: fimDia ? new Date(fimDia.getTime() + UM_DIA_MS) : null };
}

/**
 * Variação de erro usada pelas funções `exigir*`. O código da chamada decide a
 * mensagem final; aqui só marcamos que a entrada é inválida.
 */
export class DataInvalidaError extends Error {
  constructor(mensagem) {
    super(mensagem);
    this.name = "DataInvalidaError";
  }
}

/**
 * Como `dataDeCalendario`, mas rejeita entrada inválida.
 *
 * @param {unknown} valor
 * @param {string} mensagem Mensagem exibida ao usuário
 * @returns {Date}
 * @throws {DataInvalidaError}
 */
export function exigirData(valor, mensagem = "Data inválida.") {
  const dia = dataDeCalendario(valor);
  if (!dia) throw new DataInvalidaError(mensagem);
  return dia;
}

/**
 * Como `intervaloDePeriodo`, mas rejeita um período preenchido com data
 * inexistente e confere a ordem inicial ≤ final.
 *
 * @param {unknown} inicio
 * @param {unknown} fim
 * @param {{ mensagemData?: string, mensagemOrdem?: string }} [mensagens]
 * @returns {{ de: Date|null, ate: Date|null }}
 * @throws {DataInvalidaError}
 */
export function exigirPeriodo(inicio, fim, mensagens = {}) {
  const preenchido = (v) => String(v ?? "").trim() !== "";
  if (preenchido(inicio) && !dataDeCalendario(inicio)) {
    throw new DataInvalidaError(mensagens.mensagemData || "Data inicial inválida.");
  }
  if (preenchido(fim) && !dataDeCalendario(fim)) {
    throw new DataInvalidaError(mensagens.mensagemData || "Data final inválida.");
  }
  const intervalo = intervaloDePeriodo(inicio, fim);
  if (intervalo.de && intervalo.ate && intervalo.de.getTime() >= intervalo.ate.getTime()) {
    throw new DataInvalidaError(
      mensagens.mensagemOrdem || "A data inicial não pode ser posterior à data final.",
    );
  }
  return intervalo;
}

/**
 * Janela de um ano (para dashboards): 1º de janeiro até 1º de janeiro do ano
 * seguinte, ambos como instantes locais. `ate` é EXCLUSIVO.
 *
 * `ano` ausente, `null` ou `"todos"` devolve `null` (sem filtro). Um valor
 * numérico inválido cai no ano corrente, como as telas já faziam.
 *
 * @param {unknown} ano
 * @returns {{ de: Date, ate: Date }|null}
 */
export function intervaloDoAno(ano) {
  if (ano === null || ano === undefined || ano === "todos") return null;
  const y = Number(ano) || new Date().getFullYear();
  return {
    de: inicioDoDiaLocal(`${y}-01-01`),
    ate: inicioDoDiaLocal(`${y + 1}-01-01`),
  };
}

/**
 * Filtro Prisma `{ gte, lt }` a partir de uma janela — `undefined` = sem filtro.
 *
 * @param {{ de: Date, ate: Date }|null} janela
 * @returns {{ gte: Date, lt: Date }|undefined}
 */
export function filtroDaJanela(janela) {
  return janela ? { gte: janela.de, lt: janela.ate } : undefined;
}

/**
 * Instante → AAAA-MM-DD **no fuso de Brasília**.
 *
 * Use para exibir um `@db.Timestamptz` como o dia que o usuário viveu. Nunca
 * use `toISOString().slice(0,10)`: ele troca de dia depois das 21h locais.
 *
 * @param {unknown} valor Date, ISO ou serial
 * @returns {string|null}
 */
export function dataLocalDeInstante(valor) {
  if (valor === null || valor === undefined || valor === "") return null;
  const d = valor instanceof Date ? valor : new Date(valor);
  if (Number.isNaN(d.getTime())) return null;
  const local = new Date(d.getTime() - FUSO_OFFSET_MS);
  return local.toISOString().slice(0, 10);
}

/**
 * Instante → data brasileira DD/MM/AAAA no fuso de Brasília.
 *
 * @param {unknown} valor
 * @returns {string} `""` quando vazio ou inválido
 */
export function dataLocalBrDeInstante(valor) {
  const iso = dataLocalDeInstante(valor);
  if (!iso) return "";
  const [ano, mes, dia] = iso.split("-");
  return `${dia}/${mes}/${ano}`;
}

/**
 * AAAA-MM-DD → DD/MM/AAAA (só texto, sem Date: o dia nunca muda).
 *
 * Aceita também um instante ISO completo, usando a parte do dia — para quem
 * já recebeu a data normalizada pelo banco.
 *
 * @param {unknown} valor
 * @param {string} [vazio] Texto devolvido quando não há data
 * @returns {string}
 */
export function dataBr(valor, vazio = "—") {
  const iso = normalizarDataIso(valor) || normalizarDataIso(String(valor ?? "").slice(0, 10));
  if (!iso || !dataExiste(iso)) return vazio;
  const [ano, mes, dia] = iso.split("-");
  return `${dia}/${mes}/${ano}`;
}

// ───────────────────────────────────────────────────────────────────────────
// Ponte de migração — NÃO USAR EM CÓDIGO NOVO.
//
// Alguns módulos ainda chamam `diaLocalParaUtc`. A função abaixo reproduz o
// que esses módulos fazem hoje, para que o núcleo possa ser corrigido sem
// misturar com a migração dos consumidores. Cada grupo migra para
// `intervaloDePeriodo` / `inicioDoDiaLocal` e esta ponte desaparece ao fim da
// Etapa 2B.
// ───────────────────────────────────────────────────────────────────────────

/**
 * @deprecated Migração. Use `intervaloDePeriodo` (coluna timestamptz) ou
 * `dataDeCalendario` (coluna date).
 *
 * Reproduz a aritmética antiga: meia-noite UTC do dia MENOS o offset, e
 * `limite: "fim"` = 24h − 1ms.
 *
 * @param {unknown} valor
 * @param {"inicio"|"fim"} [limite]
 * @returns {Date|null}
 */
export function diaLocalParaUtc(valor, limite) {
  const m = ISO_YM.exec(String(valor || "").trim());
  if (!m) return null;
  const base = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00.000Z`);
  if (Number.isNaN(base.getTime())) return null;
  return new Date(
    base.getTime() - FUSO_OFFSET_MS + (limite === "fim" ? UM_DIA_MS - 1 : 0),
  );
}
