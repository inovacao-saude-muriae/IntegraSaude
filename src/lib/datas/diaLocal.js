// ═══════════════════════════════════════════════════════════════════════════
// Dia local (UTC-3) ↔ instante UTC.
//
// O filtro de período das telas chega como texto "AAAA-MM-DD" — o dia que o
// usuário escolheu no fuso de São Paulo. Para comparar com colunas de data do
// banco é preciso transformar esse dia em um instante UTC.
//
// NÃO converte fuso de horário de verão, NÃO aceita outros formatos e NÃO
// valida calendário (31/02 vira 03/03, como sempre foi). O comportamento é o
// mesmo que os módulos já tinham; este arquivo apenas o reúne em um lugar.
// ═══════════════════════════════════════════════════════════════════════════

/** Deslocamento fixo de Brasília (UTC-3). */
export const FUSO_OFFSET_MS = 3 * 60 * 60 * 1000;

/** Duração de um dia em milissegundos. */
export const UM_DIA_MS = 24 * 60 * 60 * 1000;

/**
 * "AAAA-MM-DD" (dia local) → instante UTC.
 *
 * - `limite` ausente ou `"inicio"`: começo do dia local.
 * - `limite: "fim"`: último milissegundo do dia local.
 * - Texto vazio, em outro formato ou data inválida: `null`.
 *
 * @param {string} valor
 * @param {"inicio"|"fim"} [limite]
 * @returns {Date|null}
 */
export function diaLocalParaUtc(valor, limite) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(valor || "").trim());
  if (!m) return null;
  const base = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00.000Z`);
  if (Number.isNaN(base.getTime())) return null;
  return new Date(
    base.getTime() - FUSO_OFFSET_MS + (limite === "fim" ? UM_DIA_MS - 1 : 0),
  );
}

/**
 * "AAAA-MM-DD" → meia-noite UTC do próprio dia (sem ajuste de fuso).
 *
 * É o formato que os formulários enviam. Diferente de `diaLocalParaUtc`, NÃO
 * aplica o deslocamento de Brasília: serve para datas que representam apenas
 * um dia de calendário (data de fiscalização, retorno, início de tratamento),
 * não um intervalo de filtro. Vazio, em outro formato ou inválido: `null`.
 *
 * @param {string} valor
 * @returns {Date|null}
 */
export function dataDeCalendario(valor) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(valor ?? "").trim());
  if (!m) return null;
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}
