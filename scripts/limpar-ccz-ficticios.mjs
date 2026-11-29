// Limpeza dos registros fictícios do CCZ. Transação única, ordem filho→pai.
// Backup verificado: $TEMP/backup-integrasaude/integrasaude-pre-limpeza-ccz.dump
// Uso: node scripts/limpar-ccz-ficticios.mjs [--gravar]

import { config } from "dotenv";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import fs from "node:fs";

config({ path: ".env.local", quiet: true });
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const GRAVAR = process.argv.includes("--gravar");
const dir = `${process.env.TEMP}/limpeza-ccz`;
fs.mkdirSync(dir, { recursive: true });

const n = async (sql) => (await prisma.$queryRawUnsafe(sql))[0].n;

// Animais fictícios: prefixo ANM-ZZ, sem tutor (pessoa_cpf NULL) e criados em lote.
const ANIMAIS = `SELECT id FROM ccz_animais WHERE id LIKE 'ANM-ZZ-%' AND pessoa_cpf IS NULL`;

const PASSOS = [
  ["ccz_leishmaniose", `animal_id IN (${ANIMAIS}) OR id LIKE 'LEI-COL-%' OR id LIKE 'LEISH-ZZ-%'`],
  ["ccz_esporotricose", `animal_id IN (${ANIMAIS}) OR id LIKE 'ESP-COL-%' OR id LIKE 'ESP-ZZ-%' OR id = 'ESP-MWV5ACBY'`],
  ["ccz_fichas_grs", `animal_id IN (${ANIMAIS})`],
  ["ccz_fiscalizacoes", `animal_id IN (${ANIMAIS})`],
  ["ccz_procedimentos", `animal_id IN (${ANIMAIS})`],
  ["ccz_denuncias", `animal_id IN (${ANIMAIS}) OR id IN ('DEN-02','DEN-MVU7JYIK','DEN-MVU7Z12F')`],
  ["ccz_termos_internacao", `animal_id IN (${ANIMAIS})`],
  ["ccz_animais", `id IN (${ANIMAIS})`],
];

const antes = {};
for (const [t] of PASSOS) antes[t] = await n(`SELECT count(*)::int n FROM ${t}`);

const alvo = {};
for (const [t, c] of PASSOS) alvo[t] = await n(`SELECT count(*)::int n FROM ${t} WHERE ${c}`);
console.log("Alvo por tabela:", JSON.stringify(alvo));

const animais = await prisma.$queryRawUnsafe(`SELECT id, nome FROM ccz_animais WHERE id IN (${ANIMAIS}) ORDER BY id`);
console.log(`Animais fictícios (${animais.length}):`, animais.map((a) => a.id).join(", "));

const preservar = await prisma.$queryRawUnsafe(
  `SELECT id, nome, pessoa_cpf FROM ccz_animais WHERE id NOT IN (${ANIMAIS}) ORDER BY id`,
);
console.log("Animais preservados:", preservar.map((a) => `${a.id}/${a.nome}`).join(", "));
console.log("Lotes históricos:", await n(`SELECT count(*)::int n FROM farmacia_lotes_medicamentos`));
console.log("Medicamentos:", await n(`SELECT count(*)::int n FROM farmacia_medicamentos`));

if (!GRAVAR) {
  console.log("Simulação — nada foi apagado. Rode com --gravar para aplicar.");
  await prisma.$disconnect();
  process.exit(0);
}

const backup = {};
for (const [t, c] of PASSOS) backup[t] = await prisma.$queryRawUnsafe(`SELECT * FROM ${t} WHERE ${c}`);
const arq = `${dir}/backup-linhas-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
fs.writeFileSync(arq, JSON.stringify(backup, (k, v) => (typeof v === "bigint" ? Number(v) : v), 1));
console.log(`Backup das linhas: ${arq} (${fs.statSync(arq).size} bytes)`);

const apagados = {};
let total = 0;
try {
  await prisma.$transaction(async (tx) => {
    for (const [t, c] of PASSOS) {
      const k = await tx.$executeRawUnsafe(`DELETE FROM ${t} WHERE ${c}`);
      if (k > 0) { apagados[t] = k; total += k; }
    }
  }, { timeout: 180000 });
  console.log(`Transação confirmada: ${total} linha(s) removida(s).`);
} catch (e) {
  console.error(`ROLLBACK — nada foi apagado: ${e.message.split("\n")[0]}`);
  await prisma.$disconnect();
  process.exit(1);
}

const depois = {};
for (const [t] of PASSOS) depois[t] = await n(`SELECT count(*)::int n FROM ${t}`);
console.log("\nTabela | antes | removidos | depois");
for (const [t] of PASSOS) console.log(`${t} | ${antes[t]} | ${apagados[t] ?? 0} | ${depois[t]}`);
console.log("\nRemovidos:", JSON.stringify(apagados, null, 1));
await prisma.$disconnect();
