// Normalização dos nomes cadastrados em Médicos e UBS (Regulação).
//
// Regra única: CAIXA ALTA, acentos e caracteres especiais preservados, espaços
// extras removidos (início, fim e duplicados entre palavras). Módulo PURO —
// usado pelo backend, pelo formulário e pelos importadores de planilha.

/** "  joão   da silva " → "JOÃO DA SILVA" */
export function normalizarNomeCaixaAlta(valor) {
  return String(valor ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleUpperCase("pt-BR");
}
