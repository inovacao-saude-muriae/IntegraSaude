// Inserção em lote da lista de medicamentos em farmacia_medicamentos.
// Idempotente: chave = nome (CAIXA ALTA, espaços normalizados) + concentração.
// Não altera registros existentes, vínculos, estoque ou dispensações.
import pg from "pg";
import fs from "fs";
import path from "path";
import { config } from "dotenv";
import { normalizarNomeCaixaAlta } from "../src/lib/nomeCaixaAlta.js";
config({ path: ".env.local", quiet: true });

const ARQUIVO = process.argv[2] || path.join(process.env.TEMP, "lista_medicamentos.txt");
const normalizarDosagem = (v) => String(v ?? "").replace(/\s+/g, " ").trim();

const linhas = fs
  .readFileSync(ARQUIVO, "utf8")
  .replace(/^\uFEFF/, "")
  .split(/\r?\n/)
  .filter((l) => l.trim() !== "");

const itens = linhas.map((l, i) => {
  const [nome, conc] = l.split("\t");
  return {
    linha: i + 1,
    nome: normalizarNomeCaixaAlta(nome),
    dosagem: normalizarDosagem(conc),
  };
});

// Duplicidades dentro da própria lista
const chave = (r) => `${r.nome}|${r.dosagem.toUpperCase()}`;
const vistos = new Map();
const repetidosNaLista = [];
for (const it of itens) {
  if (vistos.has(chave(it))) repetidosNaLista.push(it);
  else vistos.set(chave(it), it);
}
const unicos = [...vistos.values()];

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const norm = (col) => `upper(regexp_replace(btrim(coalesce(${col}, '')), '\\s+', ' ', 'g'))`;

const jaExistem = [];
const novos = [];
for (const it of unicos) {
  const { rows } = await db.query(
    `SELECT id FROM farmacia_medicamentos
      WHERE ${norm("nome")} = $1 AND ${norm("dosagem")} = $2 LIMIT 1`,
    [it.nome, it.dosagem.toUpperCase()],
  );
  if (rows.length) jaExistem.push(it);
  else novos.push(it);
}

let inseridos = 0;
const rejeitados = [];
await db.query("BEGIN");
try {
  for (const it of novos) {
    try {
      await db.query(
        `INSERT INTO farmacia_medicamentos (nome, tipo, dosagem, volume_frasco_ml, ativo)
         VALUES ($1, '', $2, NULL, true)`,
        [it.nome, it.dosagem],
      );
      inseridos += 1;
    } catch (e) {
      rejeitados.push({ ...it, motivo: e.code === "23505" ? "Já existe (índice único)" : e.message });
    }
  }
  await db.query("COMMIT");
} catch (e) {
  await db.query("ROLLBACK");
  throw e;
}

const total = (await db.query("SELECT count(*)::int AS n FROM farmacia_medicamentos")).rows[0].n;
const semTipo = (await db.query("SELECT count(*)::int AS n FROM farmacia_medicamentos WHERE tipo = ''")).rows[0].n;
console.log(JSON.stringify({
  linhasLista: itens.length,
  duplicadasNaLista: repetidosNaLista.length,
  unicas: unicos.length,
  jaExistiam: jaExistem.length,
  inseridos,
  rejeitados,
  totalAgora: total,
  semTipo,
}, null, 2));
await db.end();
