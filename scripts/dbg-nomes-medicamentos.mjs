// Normaliza SOMENTE `nome` de farmacia_medicamentos para CAIXA ALTA. Backup prévio.
import pg from "pg";
import { config } from "dotenv";
import fs from "fs";
import path from "path";
import { normalizarNomeCaixaAlta } from "../src/lib/nomeCaixaAlta.js";
config({ path: ".env.local" });
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const { rows } = await db.query("SELECT id, nome FROM farmacia_medicamentos ORDER BY id");
const dir = path.join(process.env.TEMP || ".", "backup-nomes");
fs.mkdirSync(dir, { recursive: true });
const arquivo = path.join(dir, `backup-medicamentos-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
fs.writeFileSync(arquivo, JSON.stringify({ farmacia_medicamentos: rows }, null, 2));
let n = 0;
await db.query("BEGIN");
for (const r of rows) {
  const novo = normalizarNomeCaixaAlta(r.nome);
  if (novo !== r.nome) {
    await db.query("UPDATE farmacia_medicamentos SET nome = $1 WHERE id = $2", [novo, r.id]);
    n += 1;
  }
}
await db.query("COMMIT");
const resto = await db.query("SELECT count(*)::int AS n FROM farmacia_medicamentos WHERE nome <> upper(nome)");
console.log("backup:", arquivo);
console.log(`farmacia_medicamentos: ${rows.length} registros, ${n} atualizados, restantes: ${resto.rows[0].n}`);
await db.end();
