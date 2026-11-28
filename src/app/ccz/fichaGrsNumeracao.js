// ═══════════════════════════════════════════════════════════════════════════
// NUMERAÇÃO — FICHA GRS (Questionário/Roteiro Investigativo de Leishmaniose)
//
// Fonte ÚNICA da numeração exibida ao usuário. O formulário
// (CadastroFichaGrs.js) e o PDF (fichaGrsPdf.js) importam daqui, para que a
// sequência nunca divirja entre as telas.
//
// A ordem segue exatamente o documento oficial; apenas a numeração é contínua
// de 01 a 37 (o modelo original salta de 18 para 22 e repete/mistura a ordem
// de Fone/CEP/Endereço). Nenhuma pergunta é criada, removida ou reordenada.
//
// Os identificadores dos campos no banco NÃO mudam: este arquivo trata
// exclusivamente do número apresentado.
// ═══════════════════════════════════════════════════════════════════════════

const dois = (n) => String(n).padStart(2, "0");

// Campos cadastrais (blocos de identificação, proprietário e animal).
export const NUMEROS_CAMPOS_GRS = Object.freeze({
  srsGrs: "01",
  municipio: "02",
  dataInvestigacao: "03",
  propNome: "04",
  propNaturalidade: "05",
  propRg: "06",
  propCpf: "07",
  propProfissao: "08",
  propTelefone: "09",
  propEndereco: "10",
  propCep: "11",
  propMunicipio: "12",
  animalNome: "13",
  animalSexo: "14",
  animalPelagem: "15",
  animalPorte: "16",
  animalIdade: "17",
  animalRaca: "18",
});

// Questões do questionário investigativo, na ordem do formulário.
// A chave é o campo do registro (não muda); o valor é o número exibido.
export const NUMEROS_QUESTOES_GRS = Object.freeze({
  municipioOrigem: 19,
  qtdCaes: 20,
  deslocouOutraArea: 21,
  vacinado: 22,
  comprovanteVacina: 23,
  sinaisClinicos: 24,
  emTratamento: 25,
  laudoExames: 26,
  contatoOutros: 27,
  viajouFora: 28,
  pessoaDoenca: 29,
  condicoesSanitarias: 30,
  testeTrDpp: 31,
  coleiraRepelente: 32,
});

// Blocos de assinatura: continuam a sequência (33 e 34).
export const NUMEROS_ASSINATURAS_GRS = Object.freeze({
  autoridades: 33,
  testemunhas: 34,
});

/** Número exibido de um campo cadastral (ex.: "10"). */
export function numeroCampoGrs(chave) {
  return NUMEROS_CAMPOS_GRS[chave] || "";
}

/** Número exibido de uma questão do questionário (ex.: 19). */
export function numeroQuestaoGrs(chave) {
  return NUMEROS_QUESTOES_GRS[chave] || "";
}

/** Texto com o número da questão já formatado ("19"). */
export function numeroQuestaoTextoGrs(chave) {
  return dois(numeroQuestaoGrs(chave));
}

/** Número exibido de um bloco de assinaturas (ex.: "33"). */
export function numeroAssinaturaGrs(chave) {
  const n = NUMEROS_ASSINATURAS_GRS[chave];
  return n ? dois(n) : "";
}

/**
 * Referências numéricas citadas no texto das perguntas.
 * Mantém o texto alinhado à numeração exibida sem duplicar números soltos.
 */
export const REFERENCIAS_GRS = Object.freeze({
  comprovanteVacina: numeroQuestaoGrs("comprovanteVacina"), // "23"
});

/** Sequência completa exibida (01 a 34) — usada nas validações. */
export function sequenciaGrs() {
  const campos = Object.values(NUMEROS_CAMPOS_GRS);
  const questoes = Object.values(NUMEROS_QUESTOES_GRS).map(dois);
  const assinaturas = Object.values(NUMEROS_ASSINATURAS_GRS).map(dois);
  return [...campos, ...questoes, ...assinaturas];
}
