// Remove os usuários de teste que ficaram sem pessoa vinculada.
// Transação única, backup JSON prévio. Uso: node scripts/limpar-usuarios-teste.mjs [--gravar]

import { config } from "dotenv";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import fs from "node:fs";

config({ path: ".env.local", quiet: true });
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const GRAVAR = process.argv.includes("--gravar");
const dir = `${process.env.TEMP}/limpeza-testes`;
fs.mkdirSync(dir, { recursive: true });

const CPFS = [
  "91000000961",
  "91000000962",
  "91000000965",
  "91000000966",
  "91000000967",
  "91000000968",
  "91000000969",
];
const L = CPFS.map((c) => `'${c}'`).join(",");

const PASSOS = [
  ["user_acessos", `user_cpf IN (${L})`],
  ["user_sessions", `user_id IN (${L})`],
  ["audit_logs", `user_cpf IN (${L})`],
  ["users", `cpf IN (${L})`],
];

const backup = {};
for (const [tabela, cond] of PASSOS) {
  backup[tabela] = await prisma.$queryRawUnsafe(`SELECT * FROM ${tabela} WHERE ${cond}`);
}
const arquivo = `${dir}/backup-usuarios-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
fs.writeFileSync(arquivo, JSON.stringify(backup, (k, v) => (typeof v === "bigint" ? Number(v) : v), 1));
console.log(`Backup: ${arquivo} (${fs.statSync(arquivo).size} bytes)`);
for (const [t, linhas] of Object.entries(backup)) console.log(`  ${t}: ${linhas.length}`);

if (!GRAVAR) {
  console.log("Simulação — nada foi apagado. Rode com --gravar para aplicar.");
  await prisma.$disconnect();
  process.exit(0);
}

const apagados = {};
let total = 0;
try {
  await prisma.$transaction(async (tx) => {
    for (const [tabela, cond] of PASSOS) {
      const n = await tx.$executeRawUnsafe(`DELETE FROM ${tabela} WHERE ${cond}`);
      if (n > 0) {
        apagados[tabela] = n;
        total += n;
      }
    }
  }, { timeout: 120000 });
  console.log(`Transação confirmada: ${total} linha(s) removida(s).`);
} catch (e) {
  console.error(`ROLLBACK — nada foi apagado: ${e.message.split("\n")[0]}`);
  await prisma.$disconnect();
  process.exit(1);
}
console.log(JSON.stringify(apagados, null, 1));
await prisma.$disconnect();
