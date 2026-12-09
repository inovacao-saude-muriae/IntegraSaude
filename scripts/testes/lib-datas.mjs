// Testes do núcleo src/lib/datas/diaLocal.js — sem banco, sem navegador.
// Uso: node scripts/testes/lib-datas.mjs
import { diaLocalParaUtc, dataDeCalendario, FUSO_OFFSET_MS, UM_DIA_MS } from "../../src/lib/datas/diaLocal.js";

let ok = 0;
let falhas = 0;

function confere(rotulo, obtido, esperado) {
  const a = obtido instanceof Date ? obtido.toISOString() : String(obtido);
  const b = esperado instanceof Date ? esperado.toISOString() : String(esperado);
  if (a === b) {
    ok += 1;
    console.log(`  OK    ${rotulo}`);
  } else {
    falhas += 1;
    console.log(`  FALHA ${rotulo} — esperado ${b}, obtido ${a}`);
  }
}

console.log("diaLocalParaUtc");

// Constantes
confere("FUSO_OFFSET_MS = 3h", FUSO_OFFSET_MS, 10800000);
confere("UM_DIA_MS = 24h", UM_DIA_MS, 86400000);

// Início do dia local: meia-noite UTC do dia MENOS o offset de 3h
// (ou seja, 21:00Z do dia anterior). Não é o instante UTC de 00:00 local.
confere("2026-01-05 inicio", diaLocalParaUtc("2026-01-05"), "2026-01-04T21:00:00.000Z");
confere("2026-01-05 limite inicio", diaLocalParaUtc("2026-01-05", "inicio"), "2026-01-04T21:00:00.000Z");

// Fim: 24h - 1ms depois do início
confere("2026-01-05 fim", diaLocalParaUtc("2026-01-05", "fim"), "2026-01-05T20:59:59.999Z");

// Virada de mês e de ano
confere("2026-01-31 fim", diaLocalParaUtc("2026-01-31", "fim"), "2026-01-31T20:59:59.999Z");
confere("2025-12-31 fim", diaLocalParaUtc("2025-12-31", "fim"), "2025-12-31T20:59:59.999Z");
confere("2026-03-01 inicio", diaLocalParaUtc("2026-03-01"), "2026-02-28T21:00:00.000Z");

// Ano bissexto
confere("2028-02-29 inicio", diaLocalParaUtc("2028-02-29"), "2028-02-28T21:00:00.000Z");
confere("2028-02-29 fim", diaLocalParaUtc("2028-02-29", "fim"), "2028-02-29T20:59:59.999Z");

// Diferença exata entre inicio e fim: um dia menos 1ms
{
  const i = diaLocalParaUtc("2026-05-10");
  const f = diaLocalParaUtc("2026-05-10", "fim");
  confere("distancia inicio→fim", f.getTime() - i.getTime(), UM_DIA_MS - 1);
}

// Espaços em volta do texto
confere("texto com espaços", diaLocalParaUtc("  2026-01-05  "), "2026-01-04T21:00:00.000Z");

// Vazios e inválidos → null
for (const [rotulo, valor] of [
  ["vazio", ""],
  ["null", null],
  ["undefined", undefined],
  ["só espaços", "   "],
  ["formato BR", "05/01/2026"],
  ["ISO completo", "2026-01-05T10:00:00Z"],
  ["texto qualquer", "abc"],
  ["ano com 2 dígitos", "26-01-05"],
  ["sem dia", "2026-01"],
]) {
  confere(`${rotulo} → null`, diaLocalParaUtc(valor), "null");
  confere(`${rotulo} (fim) → null`, diaLocalParaUtc(valor, "fim"), "null");
}

// Data de calendário inexistente NÃO é validada (comportamento herdado)
confere("2026-02-31 normaliza para março", diaLocalParaUtc("2026-02-31"), "2026-03-02T21:00:00.000Z");

// Limite desconhecido se comporta como início
confere("limite 'outro' = início", diaLocalParaUtc("2026-01-05", "outro"), "2026-01-04T21:00:00.000Z");

// Retorno é sempre Date ou null
confere("retorno é Date", diaLocalParaUtc("2026-01-05") instanceof Date, true);
confere("retorno inválido não é Date", diaLocalParaUtc("x") instanceof Date, false);

console.log("\ndataDeCalendario");

// Meia-noite UTC do próprio dia — sem ajuste de fuso
confere("2026-01-05", dataDeCalendario("2026-01-05"), "2026-01-05T00:00:00.000Z");
confere("2026-12-31", dataDeCalendario("2026-12-31"), "2026-12-31T00:00:00.000Z");
confere("2028-02-29 bissexto", dataDeCalendario("2028-02-29"), "2028-02-29T00:00:00.000Z");
confere("texto com espaços", dataDeCalendario("  2026-01-05  "), "2026-01-05T00:00:00.000Z");

// Diferença exata para diaLocalParaUtc: 3h (o offset NÃO é aplicado aqui)
confere(
  "diferença para diaLocalParaUtc = offset",
  dataDeCalendario("2026-01-05").getTime() - diaLocalParaUtc("2026-01-05").getTime(),
  FUSO_OFFSET_MS,
);

// Vazios e inválidos → null
for (const [rotulo, valor] of [
  ["vazio", ""],
  ["null", null],
  ["undefined", undefined],
  ["só espaços", "   "],
  ["formato BR", "05/01/2026"],
  ["ISO completo", "2026-01-05T00:00:00Z"],
  ["texto", "abc"],
  ["sem dia", "2026-01"],
]) {
  confere(`${rotulo} → null`, dataDeCalendario(valor), "null");
}

// Não valida calendário (comportamento herdado)
confere("2026-02-31 normaliza", dataDeCalendario("2026-02-31"), "2026-03-03T00:00:00.000Z");

console.log(`\n${ok} OK / ${falhas} FALHA\n`);
process.exit(falhas === 0 ? 0 : 1);
