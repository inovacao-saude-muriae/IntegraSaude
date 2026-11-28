// Atualiza SOMENTE os campos de nome (regula_medicos, regula_ubs) para CAIXA ALTA,
// preservando acentos, ids, CRM, CNES e relacionamentos. Reversível pelo backup.
import pg from "pg";
import { config } from "dotenv";
import { normalizarNomeCaixaAlta } from "../src/lib/nomeCaixaAlta.js";
config({ path: ".env.local" });
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();

async function normalizar(tabela, pk = "id") {
  const { rows } = await db.query(`SELECT ${pk} AS id, nome FROM ${tabela}`);
  let alterados = 0;
  await db.query("BEGIN");
  for (const r of rows) {
    const novo = normalizarNomeCaixaAlta(r.nome);
    if (novo !== r.nome) {
      await db.query(`UPDATE ${tabela} SET nome = $1 WHERE ${pk} = $2`, [novo, r.id]);
      alterados += 1;
    }
  }
  await db.query("COMMIT");
  console.log(`${tabela}: ${rows.length} registros, ${alterados} atualizados`);
  return alterados;
}

const m = await normalizar("regula_medicos");
const u = await normalizar("regula_ubs");

const restantes = await db.query(`
  SELECT
    (SELECT count(*)::int FROM regula_medicos WHERE nome <> upper(nome)) AS medicos,
    (SELECT count(*)::int FROM regula_ubs WHERE nome <> upper(nome)) AS ubs,
    (SELECT count(*)::int FROM regula_medicos WHERE nome <> btrim(nome) OR nome ~ '\\s{2,}') AS medicos_espacos,
    (SELECT count(*)::int FROM regula_ubs WHERE nome <> btrim(nome) OR nome ~ '\\s{2,}') AS ubs_espacos
`);
console.log("restantes:", JSON.stringify(restantes.rows[0]));
console.log("total atualizado:", m + u);
await db.end();
