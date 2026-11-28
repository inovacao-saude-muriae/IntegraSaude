// Normaliza SOMENTE `nome` de regula_procedimentos e regula_tipo_exame para
// CAIXA ALTA (acentos preservados). Backup prévio obrigatório.
import pg from "pg";
import { config } from "dotenv";
import fs from "fs";
import path from "path";
import { normalizarNomeCaixaAlta } from "../src/lib/nomeCaixaAlta.js";
config({ path: ".env.local" });
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();

const dir = path.join(process.env.TEMP || ".", "backup-nomes");
fs.mkdirSync(dir, { recursive: true });
const med = await db.query("SELECT id, nome FROM regula_procedimentos ORDER BY id");
const tipos = await db.query("SELECT id, nome FROM regula_tipo_exame ORDER BY id");
const arquivo = path.join(dir, `backup-procedimentos-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
fs.writeFileSync(arquivo, JSON.stringify({ regula_procedimentos: med.rows, regula_tipo_exame: tipos.rows }, null, 2));
console.log("backup:", arquivo);

async function normalizar(tabela, rows) {
  let n = 0;
  await db.query("BEGIN");
  for (const r of rows) {
    const novo = normalizarNomeCaixaAlta(r.nome);
    if (novo !== r.nome) {
      await db.query(`UPDATE ${tabela} SET nome = $1 WHERE id = $2`, [novo, r.id]);
      n += 1;
    }
  }
  await db.query("COMMIT");
  console.log(`${tabela}: ${rows.length} registros, ${n} atualizados`);
  return n;
}
await normalizar("regula_procedimentos", med.rows);
await normalizar("regula_tipo_exame", tipos.rows);
const r = await db.query(`SELECT
  (SELECT count(*)::int FROM regula_procedimentos WHERE nome <> upper(nome)) AS proc,
  (SELECT count(*)::int FROM regula_tipo_exame WHERE nome <> upper(nome)) AS tipo`);
console.log("restantes:", JSON.stringify(r.rows[0]));
await db.end();
