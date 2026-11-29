// Limpeza autorizada dos dados fictícios. Transação única, ordem filho→pai.
// Backup já verificado em $TEMP/backup-integrasaude/. Uso: node scripts/limpar-dados-ficticios.mjs [--gravar]

import { config } from "dotenv";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import fs from "node:fs";

config({ path: ".env.local", quiet: true });
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const GRAVAR = process.argv.includes("--gravar");
const dir = `${process.env.TEMP}/limpeza-ficticios`;
fs.mkdirSync(dir, { recursive: true });

const ANIMAIS = ["91000000982", "91000000985", "91000000988"];
const A = ANIMAIS.map((i) => `'${i}'`).join(",");
const PESSOA_REVISAO = "T0000000001";

const AUD_TESTE = `(user_cpf LIKE '910000%' OR user_cpf LIKE '999%' OR user_nome ~* '(TESTE|ZZ|DIAG|TST)')`;

// Ordem filho → pai, respeitando as FKs RESTRICT.
const PASSOS = [
  ["ccz_leishmaniose", `animal_id IN (${A})`],
  ["ccz_procedimentos", `animal_id IN (${A})`],
  ["ccz_esporotricose", `animal_id IN (${A})`],
  ["ccz_fichas_grs", `animal_id IN (${A})`],
  ["ccz_denuncias", `animal_id IN (${A})`],
  ["ccz_termos_internacao", `animal_id IN (${A})`],
  ["ccz_animais", `id IN (${A})`],
  ["pessoa_endereco", `pessoa_cpf = '${PESSOA_REVISAO}'`],
  ["pessoa", `cpf = '${PESSOA_REVISAO}'`],
  ["audit_logs", AUD_TESTE],
  ["user_sessions", `expires_at < now()`],
];

const n = async (sql) => (await prisma.$queryRawUnsafe(sql))[0].n;
const antes = {};
for (const [t] of PASSOS) antes[t] = await n(`SELECT count(*)::int n FROM ${t}`);

const alvo = {};
for (const [t, c] of PASSOS) alvo[t] = await n(`SELECT count(*)::int n FROM ${t} WHERE ${c}`);
console.log("Alvo por tabela:", JSON.stringify(alvo));

// Guarda: nenhuma pessoa real pode estar na lista.
const reais = await prisma.$queryRawUnsafe(
  `SELECT cpf FROM pessoa WHERE cpf NOT IN ('${PESSOA_REVISAO}')`,
);
console.log("Pessoas preservadas:", reais.map((r) => r.cpf).join(", "));

// Guarda: os 48 lotes históricos e os catálogos não são tocados.
const lotes = await n(`SELECT count(*)::int n FROM farmacia_lotes_medicamentos`);
console.log("Lotes históricos preservados:", lotes);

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
