// Testes da regra de segurança do JWT_SECRET (src/lib/env.js).
// Verifica o comportamento em produção (fail-closed) e em desenvolvimento
// (apenas aviso), sem depender de conexão com banco.
import { problemaNoSegredo, SEGREDOS_PUBLICOS, TAMANHO_MINIMO_SEGREDO } from "../../src/lib/env.js";

let ok = 0;
const falhas = [];
function check(nome, condicao, detalhe = "") {
  if (condicao) {
    ok += 1;
    console.log(`  OK   ${nome}`);
  } else {
    falhas.push(nome);
    console.log(`  FALHA ${nome} ${detalhe}`);
  }
}

console.log("\n1. Segredo aceitável");
const forte = "a3f9c2b7e1d84f605a2c9e7b3d1f8046a5b2c8e4f9d3a7b1c6e0f5d2a9b4c7e3";
check("hex de 64 caracteres é aceito", problemaNoSegredo(forte) === null, String(problemaNoSegredo(forte)));
check("base64 de 44 caracteres é aceito", problemaNoSegredo("q8Zr2LmXp4TvNc7YbW1sKd9JhFg3Aa5Ee6Ii0Oo2Uu=") === null);

console.log("\n2. Ausente ou vazio");
check("undefined é recusado", problemaNoSegredo(undefined) !== null);
check("string vazia é recusada", problemaNoSegredo("") !== null);
check("só espaços é recusado", problemaNoSegredo("      ") !== null);

console.log("\n3. Curto demais");
check(`${TAMANHO_MINIMO_SEGREDO - 1} caracteres é recusado`, problemaNoSegredo("a".repeat(TAMANHO_MINIMO_SEGREDO - 1)) !== null);
check(`${TAMANHO_MINIMO_SEGREDO} caracteres distintos é aceito`, problemaNoSegredo("abcdefghijklmnopqrstuvwxyz012345") === null);

console.log("\n4. Placeholders conhecidos");
for (const p of ["troque-por-um-segredo-aleatorio-com-pelo-menos-32-caracteres", "gere-um-segredo-exclusivo-dos-testes-com-48-bytes"]) {
  check(`recusa "${p.slice(0, 30)}…"`, problemaNoSegredo(p) !== null);
}
check("recusa 'changeme'", problemaNoSegredo("changeme") !== null);
check("recusa 'YOUR-SECRET' em maiúsculas", problemaNoSegredo("YOUR-SECRET") !== null);
check("a lista tem os dois placeholders dos exemplos", SEGREDOS_PUBLICOS.length >= 2);

console.log("\n5. Sem entropia");
check("caractere único repetido é recusado", problemaNoSegredo("a".repeat(64)) !== null);
check("sequência abcabcabc… é recusada", problemaNoSegredo("abcabcabcabcabcabcabcabcabcabcabcabc") !== null);

console.log("\n6. Não lê process.env (função pura)");
const original = process.env.JWT_SECRET;
process.env.JWT_SECRET = forte;
check("mudar process.env não altera o resultado", problemaNoSegredo("curto") !== null);
process.env.JWT_SECRET = original;

console.log(`\n${ok} OK / ${falhas.length} FALHA`);
if (falhas.length) {
  console.log("Falhas:", falhas.join(" | "));
  process.exitCode = 1;
}
