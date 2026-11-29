// Provisiona o administrador inicial do IntegraSaúde reutilizando o mecanismo
// existente no código (prisma/seed.js + src/lib/senhaTemporaria.js +
// src/lib/permissoesCatalogo.js). Idempotente: nunca recria nem redefine senha.
//
// Uso: node scripts/provisionar-admin-inicial.mjs [--gravar] [--cpf 00000000000]

import { config } from "dotenv";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import bcrypt from "bcryptjs";
import { gerarSenhaTemporaria } from "../src/lib/senhaTemporaria.js";
import { permissoesPadrao } from "../src/lib/permissoesCatalogo.js";

config({ path: ".env.local", quiet: true });
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const GRAVAR = process.argv.includes("--gravar");
const iCpf = process.argv.indexOf("--cpf");
const CPF = iCpf > -1 ? process.argv[iCpf + 1] : "00000000000";

// Mesmos valores do seed (prisma/seed.js).
const USERNAME = process.env.GESTOR_USERNAME || "admin_integra";
const NOME = process.env.GESTOR_NOME || "Administrador do Sistema";
const CARGO = "Administrador do Sistema";

const AMBIENTE_ESPERADO = "integrasaude";
const env = (await prisma.$queryRawUnsafe(`SELECT current_database() db`))[0];
if (env.db !== AMBIENTE_ESPERADO) {
  console.error(`ABORTADO: banco "${env.db}" não é o ambiente autorizado (${AMBIENTE_ESPERADO}).`);
  await prisma.$disconnect();
  process.exit(1);
}

// Mesma guarda do seed: existe gestor ativo → não cria, não altera senha.
const gestoresAtivos = (await prisma.$queryRawUnsafe(
  `SELECT count(*)::int n FROM users u
   WHERE u.ativo AND EXISTS (
     SELECT 1 FROM user_acessos a
     WHERE a.user_cpf = u.cpf AND a.modulo = 'GESTAO' AND a.ativo
   )`,
))[0].n;
if (gestoresAtivos > 0) {
  console.log(`Já existe ${gestoresAtivos} gestor ativo. Nada foi criado ou alterado.`);
  await prisma.$disconnect();
  process.exit(0);
}

const colisao = await prisma.$queryRawUnsafe(
  `SELECT cpf, username FROM users WHERE cpf = $1 OR username = $2`,
  CPF, USERNAME,
);
if (colisao.length > 0) {
  console.error("ABORTADO: já existe usuário com o mesmo CPF ou username do gestor inicial.");
  console.error(JSON.stringify(colisao));
  await prisma.$disconnect();
  process.exit(1);
}

const senha = gerarSenhaTemporaria();
const hash = await bcrypt.hash(senha, 12);
const permissoes = permissoesPadrao("GESTAO", "ADMINISTRADOR");

console.log(`CPF: ${CPF}`);
console.log(`Username: ${USERNAME}`);
console.log(`Nome: ${NOME}`);
console.log(`Cargo: ${CARGO}`);
console.log(`Perfil: GESTAO/ADMIN/ADMINISTRADOR/TODOS`);
console.log(`Permissões do pacote: ${permissoes.length}`);
console.log(`primeiro_acesso: false (dispensa só desta conta de bootstrap)`);

if (!GRAVAR) {
  console.log("\nSimulação — nada foi gravado. Rode com --gravar para aplicar.");
  await prisma.$disconnect();
  process.exit(0);
}

try {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(
      `INSERT INTO users (cpf, nome, senha_hash, cargo, ativo, primeiro_acesso, username, created_at, updated_at)
       VALUES ($1,$2,$3,$4,true,false,$5,now(),now())`,
      CPF, NOME, hash, CARGO, USERNAME,
    );
    await tx.$executeRawUnsafe(
      `INSERT INTO user_acessos (user_cpf, modulo, nivel, perfil, escopo, servicos, permissoes, removidas, ativo, created_at, atualizado_em)
       VALUES ($1,'GESTAO'::"ModuloAcesso",'ADMIN'::"NivelAcesso",'ADMINISTRADOR'::"PerfilModulo",
               'TODOS'::"EscopoServico",ARRAY[]::text[],$2::text[],ARRAY[]::text[],true,now(),now())`,
      CPF, permissoes,
    );
  }, { timeout: 60000 });
  console.log("\nAdministrador inicial provisionado.");
  console.log(`Senha inicial (exibida uma única vez): ${senha}`);
  console.log("Login abre direto a página Início; a troca permanece opcional em Configurações.");
} catch (e) {
  console.error("ROLLBACK — nada foi gravado:", e.message);
  await prisma.$disconnect();
  process.exit(1);
}
await prisma.$disconnect();
