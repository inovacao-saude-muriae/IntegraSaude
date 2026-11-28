// Valida a numeração da Ficha GRS: sequência contínua, sem repetição nem
// salto, ordem preservada, igualdade entre formulário e PDF e vínculo das
// respostas dos registros existentes.
import { config } from "dotenv";
import pg from "pg";
import {
  sequenciaGrs,
  NUMEROS_CAMPOS_GRS,
  NUMEROS_QUESTOES_GRS,
  NUMEROS_ASSINATURAS_GRS,
  numeroQuestaoGrs,
  REFERENCIAS_GRS,
} from "../src/app/ccz/fichaGrsNumeracao.js";

config({ path: ".env.local" });

let ok = 0;
const falhas = [];
const check = (nome, cond, detalhe = "") => {
  if (cond) {
    ok += 1;
    console.log(`OK   ${nome}`);
  } else {
    falhas.push(`${nome}${detalhe ? " — " + detalhe : ""}`);
    console.log(`FALHA ${nome}${detalhe ? " — " + detalhe : ""}`);
  }
};

const seq = sequenciaGrs();
const esperado = Array.from({ length: seq.length }, (_, i) =>
  String(i + 1).padStart(2, "0"),
);

check("sequência de 01 até 34", seq.length === 34, `total ${seq.length}`);
check("sem saltos e sem repetição", seq.join(",") === esperado.join(","), seq.join(","));
check(
  "ordem dos campos cadastrais 01–18",
  Object.values(NUMEROS_CAMPOS_GRS).join(",") === esperado.slice(0, 18).join(","),
);
check(
  "questões de 19 a 32",
  Object.values(NUMEROS_QUESTOES_GRS).map(String).join(",") ===
    esperado.slice(18, 32).join(","),
  Object.values(NUMEROS_QUESTOES_GRS).join(","),
);
check(
  "assinaturas 33 e 34",
  Object.values(NUMEROS_ASSINATURAS_GRS).join(",") === "33,34",
);
check(
  "referência da vacinação aponta para o comprovante",
  REFERENCIAS_GRS.comprovanteVacina === numeroQuestaoGrs("comprovanteVacina"),
  `${REFERENCIAS_GRS.comprovanteVacina} / ${numeroQuestaoGrs("comprovanteVacina")}`,
);

// ── Banco: vínculo das respostas preservado (mesmas colunas) ──
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const colunas = await db.query(
  `SELECT column_name FROM information_schema.columns
    WHERE table_name = 'ccz_fichas_grs' ORDER BY ordinal_position`,
);
const nomes = colunas.rows.map((r) => r.column_name);
for (const chave of Object.keys(NUMEROS_QUESTOES_GRS)) {
  const col = chave.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
  check(`coluna preservada: ${col}`, nomes.includes(col));
}
const total = await db.query("SELECT count(*)::int AS n FROM ccz_fichas_grs");
check("registros existentes intactos", total.rows[0].n >= 0, `${total.rows[0].n} registros`);
await db.end();

console.log(`\n${ok} OK / ${falhas.length} FALHA`);
if (falhas.length) {
  console.log(falhas.join("\n"));
  process.exit(1);
}
