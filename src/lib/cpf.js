// Helpers de CPF provisório (EMPI).
//
// Pessoas que chegam sem documento recebem um CPF PROVISÓRIO: letra "T" + 10
// dígitos (ex.: T0000000001). Cabe em VarChar(11) e nunca se confunde com um CPF
// real (11 dígitos numéricos). Arquivo neutro (cliente e servidor).

export const CPF_PROVISORIO_REGEX = /^T\d{10}$/;
export const ROTULO_CPF_PROVISORIO = "CPF não informado";

// CPF provisório é gerado NO BANCO: a sequência `seq_cpf_provisorio` e a
// função `gerar_cpf_provisorio()` (migração `20261108120000_empi_…`) emitem
// 'T' + 10 dígitos. A geração é central, atômica e não depende de memória da
// aplicação — nada aqui pode inventar esse número no cliente.

/**
 * Gera um CPF provisório novo usando o cliente Prisma recebido (ou `tx`,
 * dentro de transação). O valor sai da função do banco; a aplicação só lê.
 * @returns {Promise<string>} ex.: "T0000000001"
 */
export async function gerarCpfProvisorio(db) {
  // `$queryRaw` é uma TAG de template no Prisma: chamada como função comum ela
  // devolve um objeto de template e a consulta nunca chega ao banco.
  if (!db?.$queryRaw) {
    throw new Error("Gerador de CPF provisório exige um cliente Prisma.");
  }
  const linhas = await db.$queryRaw`SELECT gerar_cpf_provisorio() AS cpf`;
  const cpf = linhas?.[0]?.cpf;
  if (!cpf || !CPF_PROVISORIO_REGEX.test(String(cpf))) {
    throw new Error("Não foi possível gerar o CPF provisório.");
  }
  return String(cpf);
}
// Data de nascimento neutra usada em cadastros importados sem data.
export const DATA_NASC_PLACEHOLDER = "1900-01-01";

const apenasDigitos = (valor) => (valor ? String(valor).replace(/\D/g, "") : "");

/** true se o valor é um CPF provisório (T + 10 dígitos). */
export function isCpfProvisorio(cpf) {
  if (!cpf) return false;
  return CPF_PROVISORIO_REGEX.test(String(cpf).trim().toUpperCase());
}

/**
 * Normaliza o valor usado como CHAVE de pessoa: provisório → maiúsculo,
 * senão somente dígitos.
 */
export function normalizarCpfChave(valor) {
  if (!valor) return "";
  const texto = String(valor).trim().toUpperCase();
  return CPF_PROVISORIO_REGEX.test(texto) ? texto : apenasDigitos(texto);
}

/** Texto para exibição: provisório → rótulo; 11 dígitos → 000.000.000-00. */
export function formatarCpfExibicao(cpf) {
  if (!cpf) return "";
  if (isCpfProvisorio(cpf)) return ROTULO_CPF_PROVISORIO;
  const d = apenasDigitos(cpf);
  if (d.length === 11) {
    return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  }
  return String(cpf);
}
