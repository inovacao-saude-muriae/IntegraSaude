// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — identificação visual do ambiente
// ─────────────────────────────────────────────────────────────────────────
// Módulo PURO: recebe o objeto de ambiente do SERVIDOR e devolve o rótulo e o
// tom visual. O ambiente nunca vem da URL, de cookie, de localStorage ou de
// qualquer valor escolhido pelo navegador — só de `INTEGRASAUDE_AMBIENTE` /
// `NODE_ENV` lidos no servidor (mesma regra do autenticador: `ambienteAtual`).
//
// PROD não recebe identificação: o sistema em produção é o padrão.
// ═══════════════════════════════════════════════════════════════════════════

import { ambienteAtual } from "./mfaRegra";

/** Rótulo e tom de cada ambiente. `tom` casa com as classes do componente. */
export const IDENTIFICACAO_AMBIENTE = Object.freeze({
  DEV: Object.freeze({ rotulo: "DESENVOLVIMENTO", tom: "azul" }),
  TEST: Object.freeze({ rotulo: "TESTES", tom: "vermelho" }),
  HOMOLOG: Object.freeze({ rotulo: "HOMOLOGAÇÃO", tom: "amarelo" }),
  PROD: null,
});

/**
 * Identificação do ambiente para exibir no cabeçalho.
 * @param {Record<string,string|undefined>} env ambiente do servidor
 * @returns {{ambiente: string, rotulo: string, tom: string}|null}
 */
export function identificacaoAmbiente(env = process.env) {
  const ambiente = ambienteAtual(env);
  const def = IDENTIFICACAO_AMBIENTE[ambiente];
  if (!def) return null;
  return { ambiente, rotulo: def.rotulo, tom: def.tom };
}
