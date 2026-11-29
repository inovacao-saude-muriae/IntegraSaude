// Provisiona o primeiro administrador após a zeragem do banco de desenvolvimento.
// Não executa nada sem --gravar. Gera senha temporária e exige troca no primeiro acesso.
// Uso: node scripts/provisionar-admin-inicial.mjs [--gravar] [--cpf 00000000000]

import { config } from "dotenv";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";

config({ path: ".env.local", quiet: true });
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const GRAVAR = process.argv.includes("--gravar");
const iCpf = process.argv.indexOf("--cpf");
const CPF = iCpf > -1 ? process.argv[iCpf + 1] : "00000000000";
const NOME = "Administrador IntegraSaúde";

const AMBIENTE_ESPERADO = "integrasaude";
const env = (await prisma.$queryRawUnsafe(`SELECT current_database() db`))[0];
if (env.db !== AMBIENTE_ESPERADO) {
  console.error(`ABORTADO: banco "${env.db}" não é o ambiente autorizado.`);
  await prisma.$disconnect();
  process.exit(1);
}

const existentes = (await prisma.$queryRawUnsafe(`SELECT count(*)::int n FROM users`))[0].n;
console.log(`Usuários existentes: ${existentes}`);
if (existentes > 0) {
  console.error("ABORTADO: já existem usuários. Este script provisiona apenas o primeiro.");
  await prisma.$disconnect();
  process.exit(1);
}

// 14 caracteres, sem ambíguos (0/O, 1/l/I) — mesmo padrão de src/lib/senhaTemporaria.js.
const ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789@#%&";
const senha = Array.from(crypto.randomBytes(14)).map((b) => ALFABETO[b % ALFABETO.length]).join("");
const hash = await bcrypt.hash(senha, 12);

console.log(`CPF: ${CPF}`);
console.log(`Nome: ${NOME}`);
console.log(`primeiro_acesso: true`);

if (!GRAVAR) {
  console.log("\nSimulação — nada foi gravado. Rode com --gravar para aplicar.");
  await prisma.$disconnect();
  process.exit(0);
}

try {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(
      `INSERT INTO users (cpf, nome, senha_hash, cargo, ativo, primeiro_acesso, created_at, updated_at)
       VALUES ($1,$2,$3,$4,true,true,now(),now())`,
      CPF, NOME, hash, "Administrador",
    );
    await tx.$executeRawUnsafe(
      `INSERT INTO user_acessos (user_cpf, modulo, nivel, perfil, escopo, ativo, created_at, atualizado_em)
       VALUES ($1,'GESTAO'::"ModuloAcesso",'ADMIN'::"NivelAcesso",'ADMINISTRADOR'::"PerfilModulo",'TODOS'::"EscopoServico",true,now(),now())`,
      CPF,
    );
  }, { timeout: 60000 });
  console.log("\nAdministrador provisionado.");
  console.log(`Senha temporária (exibida uma única vez): ${senha}`);
  console.log("A troca é obrigatória no primeiro login.");
} catch (e) {
  console.error("ROLLBACK — nada foi gravado:", e.message);
  await prisma.$disconnect();
  process.exit(1);
}
await prisma.$disconnect();
