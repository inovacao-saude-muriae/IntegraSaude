// Zeragem de TODAS as tabelas de dados do banco de desenvolvimento, preservando
// estrutura, constraints, índices, enums e _prisma_migrations.
// Backup verificado: $TEMP/backup-integrasaude/integrasaude-pre-zeragem.dump
// Uso: node scripts/zerar-banco-desenvolvimento.mjs [--gravar]

import { config } from "dotenv";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import fs from "node:fs";

config({ path: ".env.local", quiet: true });
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const GRAVAR = process.argv.includes("--gravar");
const dir = `${process.env.TEMP}/zeragem-banco`;
fs.mkdirSync(dir, { recursive: true });

const AMBIENTE_ESPERADO = "integrasaude_dev";
const PROTEGIDAS = new Set(["_prisma_migrations"]);

const env = (await prisma.$queryRawUnsafe(
  `SELECT current_database() db, inet_server_addr()::text host, inet_server_port() port, current_user usr`,
))[0];
console.log("Ambiente:", JSON.stringify(env));
if (env.db !== AMBIENTE_ESPERADO) {
  console.error(`ABORTADO: banco "${env.db}" não é o ambiente autorizado (${AMBIENTE_ESPERADO}).`);
  await prisma.$disconnect();
  process.exit(1);
}

const tabelas = (await prisma.$queryRawUnsafe(
  `SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename`,
)).map((r) => r.tablename);

// Ordem topológica pelas FKs: filho antes do pai.
const fks = await prisma.$queryRawUnsafe(`
  SELECT tc.table_name filho, ccu.table_name pai
  FROM information_schema.table_constraints tc
  JOIN information_schema.constraint_column_usage ccu
    ON ccu.constraint_name = tc.constraint_name AND ccu.constraint_schema = tc.constraint_schema
  WHERE tc.constraint_type='FOREIGN KEY' AND tc.table_schema='public'
    AND tc.table_name <> ccu.table_name
`);
const filhos = new Map(tabelas.map((t) => [t, new Set()]));
for (const { filho, pai } of fks) if (filhos.has(filho) && filhos.has(pai)) filhos.get(filho).add(pai);

const ordem = [];
const vistos = new Set();
const visitar = (t, pilha = new Set()) => {
  if (vistos.has(t) || pilha.has(t)) return;
  pilha.add(t);
  for (const p of filhos.get(t) ?? []) visitar(p, pilha);
  pilha.delete(t);
  vistos.add(t);
  ordem.push(t);
};
for (const t of tabelas) visitar(t);
const ordemFinal = ordem.filter((t) => !PROTEGIDAS.has(t)).reverse();

const contagens = {};
for (const t of tabelas) {
  contagens[t] = (await prisma.$queryRawUnsafe(`SELECT count(*)::int n FROM "${t}"`))[0].n;
}
const total = Object.values(contagens).reduce((a, b) => a + b, 0);
console.log(`Tabelas: ${tabelas.length} · linhas: ${total}`);
console.log("Protegidas:", [...PROTEGIDAS].join(", "));
console.log("Ordem de exclusão:", ordemFinal.join(" → "));

if (!GRAVAR) {
  console.log("\nSimulação — nada foi apagado. Rode com --gravar para aplicar.");
  await prisma.$disconnect();
  process.exit(0);
}

const arq = `${dir}/contagens-antes-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
fs.writeFileSync(arq, JSON.stringify({ ambiente: env, contagens, total }, null, 1));
console.log(`Contagens antes: ${arq}`);

const apagados = {};
let removidas = 0;
try {
  await prisma.$transaction(async (tx) => {
    for (const t of ordemFinal) {
      const k = await tx.$executeRawUnsafe(`DELETE FROM "${t}"`);
      apagados[t] = k;
      removidas += k;
    }
  }, { timeout: 300000 });
  console.log(`Transação confirmada: ${removidas} linha(s) removida(s).`);
} catch (e) {
  console.error(`ROLLBACK — nada foi apagado: ${e.message.split("\n")[0]}`);
  await prisma.$disconnect();
  process.exit(1);
}

console.log("\nTabela | antes | removidos | depois");
for (const t of tabelas) {
  const depois = (await prisma.$queryRawUnsafe(`SELECT count(*)::int n FROM "${t}"`))[0].n;
  console.log(`${t} | ${contagens[t]} | ${apagados[t] ?? 0} | ${depois}`);
}
await prisma.$disconnect();
