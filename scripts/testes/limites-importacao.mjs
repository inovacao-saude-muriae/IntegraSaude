// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — TESTES DOS LIMITES DE IMPORTAÇÃO
// ─────────────────────────────────────────────────────────────────────────
// Cobre a barreira compartilhada de importação de planilhas:
// arquivo válido, inválido, malformado, grande demais e lento demais.
//
// Execução: node scripts/testes/limites-importacao.mjs
// Não precisa de banco, navegador nem rede.
// ═══════════════════════════════════════════════════════════════════════════

import {
  EXTENSOES_ACEITAS,
  LINHAS_MAXIMAS,
  TAMANHO_MAXIMO_BYTES,
  ErroImportacao,
  comTempoLimite,
  extensaoDe,
  validarArquivo,
  validarQuantidadeLinhas,
} from "../../src/lib/excel/limitesImportacao.js";

let ok = 0;
let falhou = 0;
const falhas = [];

function check(nome, cond, extra = "") {
  if (cond) {
    ok += 1;
    console.log(`  OK   ${nome}`);
  } else {
    falhou += 1;
    falhas.push(nome);
    console.log(`  FALHA ${nome} ${extra}`);
  }
}

/** Espera um ErroImportacao com a mensagem contendo `trecho`. */
function recusa(nome, executar, trecho) {
  try {
    executar();
    check(nome, false, "(não lançou erro)");
  } catch (erro) {
    const certo = erro instanceof ErroImportacao && String(erro.message).includes(trecho);
    check(nome, certo, `(mensagem: ${erro.message})`);
  }
}

// ── 1. Extensão ────────────────────────────────────────────────────────────
console.log("\n1. Extensão do arquivo");
{
  check("xlsx é aceito", EXTENSOES_ACEITAS.includes("xlsx"));
  check("xls é aceito", EXTENSOES_ACEITAS.includes("xls"));
  check("csv é aceito", EXTENSOES_ACEITAS.includes("csv"));
  check("extensão em maiúscula é normalizada", extensaoDe("PACIENTES.XLSX") === "xlsx");
  check("arquivo sem ponto devolve vazio", extensaoDe("planilha") === "");
  check("nome vazio devolve vazio", extensaoDe("") === "");
  check("nulo devolve vazio", extensaoDe(null) === "");
}

// ── 2. Arquivo válido ──────────────────────────────────────────────────────
console.log("\n2. Arquivo válido");
{
  const r = validarArquivo({ name: "pacientes.xlsx", size: 1024 });
  check("aceita xlsx pequeno", r.extensao === "xlsx");
  check("devolve o nome", r.nome === "pacientes.xlsx");
  check("devolve o tamanho", r.tamanho === 1024);
  check(
    "aceita exatamente o limite de tamanho",
    validarArquivo({ name: "a.csv", size: TAMANHO_MAXIMO_BYTES }).tamanho === TAMANHO_MAXIMO_BYTES,
  );
}

// ── 3. Arquivo inválido ────────────────────────────────────────────────────
console.log("\n3. Arquivo inválido");
{
  recusa("recusa ausência de arquivo", () => validarArquivo(null), "Selecione um arquivo");
  recusa("recusa extensão não permitida", () => validarArquivo({ name: "a.exe", size: 10 }), "Formato não aceito");
  recusa("recusa arquivo sem extensão", () => validarArquivo({ name: "planilha", size: 10 }), "Formato não aceito");
  recusa("recusa pdf", () => validarArquivo({ name: "doc.pdf", size: 10 }), "Formato não aceito");
  recusa("recusa arquivo vazio (size 0)", () => validarArquivo({ name: "a.csv", size: 0 }), "está vazio");
  recusa(
    "recusa arquivo sem tamanho",
    () => validarArquivo({ name: "a.csv" }),
    "está vazio",
  );
}

// ── 4. Arquivo grande demais ───────────────────────────────────────────────
console.log("\n4. Arquivo grande demais");
{
  recusa(
    "recusa 1 byte acima do limite",
    () => validarArquivo({ name: "a.xlsx", size: TAMANHO_MAXIMO_BYTES + 1 }),
    "o limite é",
  );
  recusa(
    "a mensagem mostra o tamanho recebido",
    () => validarArquivo({ name: "a.xlsx", size: 40 * 1024 * 1024 }),
    "40.0 MB",
  );
}

// ── 5. Quantidade de linhas ────────────────────────────────────────────────
console.log("\n5. Quantidade de linhas");
{
  check("aceita 0 linhas", validarQuantidadeLinhas(0) === 0);
  check("aceita exatamente o limite", validarQuantidadeLinhas(LINHAS_MAXIMAS) === LINHAS_MAXIMAS);
  recusa(
    "recusa uma linha acima do limite",
    () => validarQuantidadeLinhas(LINHAS_MAXIMAS + 1),
    "o limite é",
  );
  recusa("recusa nulo tratando como 0? não: aceita", () => {
    if (validarQuantidadeLinhas(null) !== 0) throw new Error("esperava 0");
    throw new ErroImportacao("controle: nulo vira 0");
  }, "controle");
}

// ── 6. Limite de tempo ─────────────────────────────────────────────────────
console.log("\n6. Limite de tempo");
{
  const rapido = await comTempoLimite(() => "resultado", 1000);
  check("leitura rápida devolve o valor", rapido === "resultado");

  let recusouLenta = false;
  let mensagem = "";
  try {
    await comTempoLimite(() => new Promise((r) => setTimeout(() => r("tarde"), 300)), 50);
  } catch (erro) {
    recusouLenta = erro instanceof ErroImportacao;
    mensagem = erro.message;
  }
  check("leitura lenta é recusada", recusouLenta);
  check("a mensagem explica o tempo", mensagem.includes("A leitura passou de"));
}

// ── 7. Erro é identificável pelo chamador ──────────────────────────────────
console.log("\n7. Erro identificável");
{
  try {
    validarArquivo({ name: "a.exe", size: 10 });
  } catch (erro) {
    check("é instância de ErroImportacao", erro instanceof ErroImportacao);
    check("é instância de Error", erro instanceof Error);
    check("tem name próprio", erro.name === "ErroImportacao");
    check("a mensagem é legível em português", /Formato não aceito/.test(erro.message));
  }
}

console.log(`\n${ok} OK / ${falhou} FALHA`);
if (falhou) {
  console.log(`Falhas: ${falhas.join(" | ")}`);
  process.exitCode = 1;
}
