// Testes do núcleo src/lib/datas/diaLocal.js — sem banco, sem navegador.
// Uso: node scripts/testes/lib-datas.mjs
import {
  FUSO_OFFSET_MS,
  UM_DIA_MS,
  normalizarDataIso,
  dataExiste,
  dataDeCalendario,
  inicioDoDiaLocal,
  fimDoDiaLocal,
  intervaloDePeriodo,
  exigirData,
  exigirPeriodo,
  intervaloDoAno,
  filtroDaJanela,
  dataLocalDeInstante,
  dataLocalBrDeInstante,
  dataBr,
  DataInvalidaError,
} from "../../src/lib/datas/diaLocal.js";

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

function confereErro(rotulo, fn, nomeEsperado = "DataInvalidaError") {
  try {
    fn();
    falhas += 1;
    console.log(`  FALHA ${rotulo} — não lançou erro`);
  } catch (e) {
    if (e.name === nomeEsperado) {
      ok += 1;
      console.log(`  OK    ${rotulo} (${e.message})`);
    } else {
      falhas += 1;
      console.log(`  FALHA ${rotulo} — erro inesperado: ${e.name}`);
    }
  }
}

console.log("constantes");
confere("FUSO_OFFSET_MS = 3h", FUSO_OFFSET_MS, 10800000);
confere("UM_DIA_MS = 24h", UM_DIA_MS, 86400000);

console.log("\nnormalizarDataIso");
confere("ISO", normalizarDataIso("2026-01-05"), "2026-01-05");
confere("BR", normalizarDataIso("05/01/2026"), "2026-01-05");
confere("com espaços", normalizarDataIso("  2026-01-05  "), "2026-01-05");
for (const [r, v] of [["vazio", ""], ["null", null], ["undefined", undefined], ["texto", "abc"], ["ISO completo", "2026-01-05T00:00:00Z"], ["sem dia", "2026-01"]]) {
  confere(`${r} → null`, normalizarDataIso(v), "null");
}

console.log("\ndataExiste");
confere("2026-01-05", dataExiste("2026-01-05"), true);
confere("2028-02-29 bissexto", dataExiste("2028-02-29"), true);
confere("2026-02-29 não bissexto", dataExiste("2026-02-29"), false);
confere("2026-02-31", dataExiste("2026-02-31"), false);
confere("2026-13-01", dataExiste("2026-13-01"), false);
confere("2026-00-10", dataExiste("2026-00-10"), false);
confere("2026-01-00", dataExiste("2026-01-00"), false);
confere("2026-04-31", dataExiste("2026-04-31"), false);

console.log("\ndataDeCalendario (coluna @db.Date)");
confere("2026-01-05", dataDeCalendario("2026-01-05"), "2026-01-05T00:00:00.000Z");
confere("BR 05/01/2026", dataDeCalendario("05/01/2026"), "2026-01-05T00:00:00.000Z");
confere("2026-12-31", dataDeCalendario("2026-12-31"), "2026-12-31T00:00:00.000Z");
confere("2028-02-29", dataDeCalendario("2028-02-29"), "2028-02-29T00:00:00.000Z");
confere("preserva o dia", dataDeCalendario("2026-01-05").toISOString().slice(0, 10), "2026-01-05");
for (const [r, v] of [["vazio", ""], ["null", null], ["texto", "abc"], ["2026-02-31", "2026-02-31"], ["2026-13-01", "2026-13-01"]]) {
  confere(`${r} → null`, dataDeCalendario(v), "null");
}

console.log("\ninicioDoDiaLocal / fimDoDiaLocal (coluna @db.Timestamptz)");
confere("2026-01-05 início = 00:00 local", inicioDoDiaLocal("2026-01-05"), "2026-01-05T03:00:00.000Z");
confere("2026-01-05 fim = 23:59:59.999 local", fimDoDiaLocal("2026-01-05"), "2026-01-06T02:59:59.999Z");
confere("virada de mês 2026-01-31 fim", fimDoDiaLocal("2026-01-31"), "2026-02-01T02:59:59.999Z");
confere("virada de ano 2025-12-31 fim", fimDoDiaLocal("2025-12-31"), "2026-01-01T02:59:59.999Z");
confere("início do dia = calendário + 3h", inicioDoDiaLocal("2026-01-05").getTime() - dataDeCalendario("2026-01-05").getTime(), FUSO_OFFSET_MS);
confere("não desloca o dia", dataLocalDeInstante(inicioDoDiaLocal("2026-01-05")), "2026-01-05");
confere("vazio → null", inicioDoDiaLocal(""), "null");

console.log("\nintervaloDePeriodo (início inclusivo, fim exclusivo)");
{
  const p = intervaloDePeriodo("2026-01-01", "2026-01-31");
  confere("de", p.de, "2026-01-01T03:00:00.000Z");
  confere("ate (exclusivo = 01/02 03:00Z)", p.ate, "2026-02-01T03:00:00.000Z");
  confere(
    "cobre o dia 31 inteiro: ate é 1 dia depois do início de 31/01",
    p.ate.getTime() - inicioDoDiaLocal("2026-01-31").getTime(),
    UM_DIA_MS,
  );
  // 23:59:59.999 local de 31/01 está DENTRO do intervalo; 00:00 de 01/02 está FORA
  confere("31/01 23:59 local dentro", new Date("2026-02-01T02:59:59.000Z").getTime() < p.ate.getTime(), true);
  confere("01/02 00:00 local fora", new Date("2026-02-01T03:00:00.000Z").getTime() < p.ate.getTime(), false);
}
{
  const p = intervaloDePeriodo("", "");
  confere("período vazio → sem limites", `${p.de}|${p.ate}`, "null|null");
}
{
  const p = intervaloDePeriodo("2026-03-10", "");
  confere("só início", p.de?.toISOString(), "2026-03-10T03:00:00.000Z");
  confere("só início — ate null", p.ate, "null");
}

console.log("\nexigirData / exigirPeriodo (data inválida é rejeitada)");
confere("exigirData válida", exigirData("2026-01-05"), "2026-01-05T00:00:00.000Z");
confereErro("exigirData 31/02", () => exigirData("2026-02-31", "Data do bloqueio inválida."));
confereErro("exigirData vazia", () => exigirData(""));
confere("exigirPeriodo válido", exigirPeriodo("2026-01-01", "2026-01-31").de, "2026-01-01T03:00:00.000Z");
confere("exigirPeriodo vazio é permitido", JSON.stringify(exigirPeriodo("", "")), '{"de":null,"ate":null}');
confereErro("exigirPeriodo data inexistente", () => exigirPeriodo("2026-02-31", ""));
confereErro("exigirPeriodo ordem invertida", () => exigirPeriodo("2026-02-10", "2026-02-01"));
{
  const e = (() => { try { exigirData("x", "Data inválida."); } catch (err) { return err; } })();
  confere("erro é DataInvalidaError", e instanceof DataInvalidaError, true);
  confere("erro carrega a mensagem", e.message, "Data inválida.");
}

console.log("\nintervaloDoAno / filtroDaJanela");
confere("ano 2026 de", intervaloDoAno(2026).de, "2026-01-01T03:00:00.000Z");
confere("ano 2026 ate", intervaloDoAno(2026).ate, "2027-01-01T03:00:00.000Z");
confere("'todos' → null", intervaloDoAno("todos"), "null");
confere("null → null", intervaloDoAno(null), "null");
confere("filtro vazio", String(filtroDaJanela(null)), "undefined");
confere("filtro gte", filtroDaJanela(intervaloDoAno(2026)).gte, "2026-01-01T03:00:00.000Z");
confere("filtro lt", filtroDaJanela(intervaloDoAno(2026)).lt, "2027-01-01T03:00:00.000Z");

console.log("\ndataLocalDeInstante / dataLocalBrDeInstante (timestamptz → dia local)");
confere("21:00Z de 05/01 = 18h local, mesmo dia", dataLocalDeInstante("2026-01-05T21:00:00.000Z"), "2026-01-05");
confere("02:00Z de 06/01 = 23h de 05/01 local", dataLocalDeInstante("2026-01-06T02:00:00.000Z"), "2026-01-05");
confere("03:00Z de 06/01 = 00h local de 06/01", dataLocalDeInstante("2026-01-06T03:00:00.000Z"), "2026-01-06");
confere("meia-noite UTC = 21h do dia anterior", dataLocalDeInstante("2026-01-05T00:00:00.000Z"), "2026-01-04");
confere("Date instant", dataLocalDeInstante(new Date("2026-07-04T15:30:00.000Z")), "2026-07-04");
confere("vazio → null", dataLocalDeInstante(""), "null");
confere("inválido → null", dataLocalDeInstante("abc"), "null");
confere("BR", dataLocalBrDeInstante("2026-01-06T02:00:00.000Z"), "05/01/2026");
confere("BR vazio", dataLocalBrDeInstante(""), "");

console.log("\ndataBr (texto → DD/MM/AAAA, sem Date)");
confere("ISO", dataBr("2026-01-05"), "05/01/2026");
confere("BR idempotente", dataBr("05/01/2026"), "05/01/2026");
confere("parte do dia de um ISO completo", dataBr("2026-01-05T23:30:00.000Z"), "05/01/2026");
confere("vazio → traço", dataBr(""), "—");
confere("vazio → texto customizado", dataBr(null, ""), "");
confere("inexistente → traço", dataBr("2026-02-31"), "—");
confere("virada de ano", dataBr("2025-12-31"), "31/12/2025");

console.log("\nrobustez: nunca usa o fuso do processo");
{
  const antes = process.env.TZ;
  process.env.TZ = "Pacific/Kiritimati";
  confere("TZ alterada — dataDeCalendario igual", dataDeCalendario("2026-01-05"), "2026-01-05T00:00:00.000Z");
  confere("TZ alterada — inicioDoDiaLocal igual", inicioDoDiaLocal("2026-01-05"), "2026-01-05T03:00:00.000Z");
  confere("TZ alterada — dataLocalDeInstante igual", dataLocalDeInstante("2026-01-06T02:00:00.000Z"), "2026-01-05");
  if (antes === undefined) delete process.env.TZ; else process.env.TZ = antes;
}

console.log(`\n${ok} OK / ${falhas} FALHA\n`);
process.exit(falhas === 0 ? 0 : 1);
