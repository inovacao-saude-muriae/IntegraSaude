// Helpers PUROS da importação de pedidos da Regulação (cliente e servidor).
// Nada aqui toca banco, sessão ou rede: só normalização e chaves.
//
// Regra de competência: as colunas "Mes" e "Ano" do arquivo definem de qual
// competência a cota é debitada. As datas de solicitação/liberação NUNCA
// substituem essa competência.

/** Chave de comparação de nomes: sem acento, sem caixa, sem espaços. */
export function chaveNome(valor) {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .trim();
}

/** Somente dígitos (CNS, CNS com máscara, etc.). */
export function apenasDigitos(valor) {
  return String(valor ?? "").replace(/\D/g, "");
}

/**
 * Data → "AAAA-MM-DD" (ou null).
 * Aceita Date do Excel, número de série do Excel, "DD/MM/AAAA", "AAAA-MM-DD",
 * "DD-MM-AAAA" e "DD/MM/AA". Nunca inventa data para campo vazio.
 */
export function normalizarData(valor) {
  if (valor === null || valor === undefined || valor === "") return null;

  if (valor instanceof Date) {
    if (Number.isNaN(valor.getTime())) return null;
    const y = valor.getFullYear();
    const m = String(valor.getMonth() + 1).padStart(2, "0");
    const d = String(valor.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  if (typeof valor === "number" && Number.isFinite(valor)) {
    // Serial do Excel (1899-12-30 = 0).
    const ms = Math.round((valor - 25569) * 86400000);
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return null;
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, "0");
    const dia = String(d.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${dia}`;
  }

  const s = String(valor).trim();
  if (!s) return null;

  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;

  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) {
    const ano = m[3].length === 2 ? `20${m[3]}` : m[3];
    const mm = m[2].padStart(2, "0");
    const dd = m[1].padStart(2, "0");
    if (Number(dd) < 1 || Number(dd) > 31 || Number(mm) < 1 || Number(mm) > 12) {
      return null;
    }
    return `${ano}-${mm}-${dd}`;
  }

  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;
}

/**
 * Valor monetário → centavos (BigInt). Aceita "1.250,50", "R$ 150,00",
 * "150", "1250.50". Retorna null quando não é número.
 */
export function valorParaCentavos(entrada) {
  let texto = String(entrada ?? "").replace(/[^\d.,-]/g, "").trim();
  if (!texto) return null;

  const temVirgula = texto.includes(",");
  const temPonto = texto.includes(".");

  if (temVirgula && temPonto) {
    if (texto.lastIndexOf(",") > texto.lastIndexOf(".")) {
      texto = texto.replace(/\./g, "").replace(",", ".");
    } else {
      texto = texto.replace(/,/g, "");
    }
  } else if (temVirgula) {
    texto = texto.replace(",", ".");
  } else if (temPonto) {
    const partes = texto.split(".");
    const ultima = partes[partes.length - 1];
    if (partes.length > 2 || ultima.length === 3) texto = texto.replace(/\./g, "");
  }

  const negativo = texto.startsWith("-");
  texto = texto.replace(/-/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(texto)) return null;

  const [inteiro, decimal = ""] = texto.split(".");
  const centavos = BigInt(inteiro) * 100n + BigInt((decimal + "00").slice(0, 2));
  return negativo ? -centavos : centavos;
}

/** Centavos → "1234.56" (string decimal exata para o Prisma). */
export function centavosParaDecimal(centavos) {
  const abs = centavos < 0n ? -centavos : centavos;
  return `${centavos < 0n ? "-" : ""}${abs / 100n}.${String(abs % 100n).padStart(2, "0")}`;
}

/** Centavos → "1.250,50" (exibição). */
export function centavosParaTexto(centavos) {
  if (centavos === null || centavos === undefined) return "";
  const abs = centavos < 0n ? -centavos : centavos;
  const inteiro = String(abs / 100n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${centavos < 0n ? "-" : ""}${inteiro},${String(abs % 100n).padStart(2, "0")}`;
}

const MESES = [
  "janeiro",
  "fevereiro",
  "marco",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];

/**
 * Mês → "01".."12" (ou null). Aceita 1..12, "03", "março", "marco", "mar".
 */
export function mesParaNumero(valor) {
  const s = String(valor ?? "").trim();
  if (!s) return null;

  const numerico = Number(s.replace(",", "."));
  if (Number.isFinite(numerico) && /^\d{1,2}([.,]0+)?$/.test(s)) {
    const n = Math.trunc(numerico);
    return n >= 1 && n <= 12 ? String(n).padStart(2, "0") : null;
  }

  const chave = chaveNome(s);
  if (!chave) return null;
  const idx = MESES.findIndex((m) => chaveNome(m) === chave);
  if (idx >= 0) return String(idx + 1).padStart(2, "0");
  const idx3 = MESES.findIndex((m) => chaveNome(m).slice(0, 3) === chave.slice(0, 3));
  return idx3 >= 0 && chave.length >= 3 ? String(idx3 + 1).padStart(2, "0") : null;
}

/** Ano do exercício → "AAAA" (ou null). Aceita 2026, "2026", "2026.0". */
export function anoParaTexto(valor) {
  const s = String(valor ?? "").trim();
  if (!s) return null;
  const n = Number(s.replace(",", "."));
  if (!Number.isFinite(n)) return null;
  const ano = Math.trunc(n);
  return ano >= 1900 && ano <= 2999 ? String(ano) : null;
}

/** Competência "AAAA-MM" a partir das colunas Mes e Ano (nunca das datas). */
export function competenciaDe(mes, ano) {
  const m = mesParaNumero(mes);
  const a = anoParaTexto(ano);
  return m && a ? `${a}-${m}` : null;
}

/**
 * Chave de duplicidade de um pedido. Não usa apenas paciente + procedimento:
 * a mesma pessoa pode pedir o mesmo procedimento em datas diferentes.
 * Critério: pessoa + procedimento + dia da solicitação + competência da cota.
 */
export function chaveDuplicidade({ pessoaCpf, procedimentoId, dataSolicitacao, competencia }) {
  return [
    String(pessoaCpf ?? "").trim().toUpperCase(),
    String(procedimentoId ?? ""),
    String(dataSolicitacao ?? ""),
    String(competencia ?? ""),
  ].join("|");
}
