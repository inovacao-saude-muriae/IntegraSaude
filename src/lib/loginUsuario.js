// Login do usuário (autenticação).
//
// `users.login` é a ÚNICA fonte de autenticação: o CPF nas contas pessoais e o
// login institucional `nome.sobrenome` na conta técnica. A coluna `username`
// nasceu como espelho do login e ficou só como histórico de dados antigos —
// nenhuma rotina grava nela, e a autenticação NÃO a consulta: aceitar dois
// identificadores para a mesma conta dobra a superfície de ataque e permite
// divergência silenciosa entre `login` e `username`.
//
// Este módulo centraliza a regra para que qualquer ponto de entrada (formulário
// de login, rotinas, testes) use exatamente o mesmo identificador.

/** true quando o valor digitado tem a forma de um CPF (11 dígitos). */
export function pareceCpf(valor) {
  const digitos = String(valor ?? "").replace(/\D/g, "");
  return digitos.length === 11 && /^\d+$/.test(digitos);
}

/**
 * Normaliza o identificador de login para consultar `users.login`.
 * CPF → somente dígitos; login institucional → minúsculas e sem espaços.
 * @returns {string} chave de busca ("" quando vazio)
 */
export function normalizarLogin(valor) {
  const bruto = String(valor ?? "").trim();
  if (!bruto) return "";
  if (pareceCpf(bruto)) return bruto.replace(/\D/g, "");
  return bruto.toLowerCase();
}
