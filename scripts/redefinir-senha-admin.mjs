// Redefine a senha do administrador existente, preservando a conta e os vínculos.
// A nova senha entra por STDIN (nunca por argumento, código ou log) e é gravada
// com o MESMO algoritmo do login (bcrypt, src/app/actions/auth.js).
//
// Uso: echo "NovaSenha" | node scripts/redefinir-senha-admin.mjs [--gravar] [--login admin.sistema]

import { config } from "dotenv";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import bcrypt from "bcryptjs";
import fs from "node:fs";

config({ path: ".env.local", quiet: true });
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const GRAVAR = process.argv.includes("--gravar");
const iLogin = process.argv.indexOf("--login");
const LOGIN = iLogin > -1 ? process.argv[iLogin + 1] : "admin.sistema";

const AMBIENTE_ESPERADO = "integrasaude";
const env = (await prisma.$queryRawUnsafe(`SELECT current_database() db`))[0];
if (env.db !== AMBIENTE_ESPERADO) {
  console.error(`ABORTADO: banco "${env.db}" não é o ambiente autorizado.`);
  await prisma.$disconnect();
  process.exit(1);
}

const senha = (fs.readFileSync(0, "utf8") || "").replace(/\r?\n$/, "");
if (senha.length < 8 || !/[A-Z]/.test(senha) || !/[a-z]/.test(senha) || !/[0-9]/.test(senha) || !/[^A-Za-z0-9]/.test(senha)) {
  console.error("ABORTADO: a senha precisa de 8+ caracteres, com maiúscula, minúscula, número e especial.");
  await prisma.$disconnect();
  process.exit(1);
}

const user = (await prisma.$queryRawUnsafe(
  `SELECT id, login, cpf, nome, username, ativo, primeiro_acesso FROM users WHERE login = $1`,
  LOGIN,
))[0];
if (!user) {
  console.error(`ABORTADO: usuário ${LOGIN} não existe. Use o provisionamento inicial.`);
  await prisma.$disconnect();
  process.exit(1);
}
if (!user.ativo) {
  console.error("ABORTADO: conta inativa.");
  await prisma.$disconnect();
  process.exit(1);
}

const acessos = (await prisma.$queryRawUnsafe(
  `SELECT modulo, nivel, perfil, escopo, array_length(permissoes,1) p FROM user_acessos WHERE user_cpf=$1 AND ativo`,
  user.id,
))[0];
if (!acessos) {
  console.error("ABORTADO: conta sem vínculo RBAC ativo.");
  await prisma.$disconnect();
  process.exit(1);
}

const hash = await bcrypt.hash(senha, 12);
const confere = await bcrypt.compare(senha, hash);
if (!confere) {
  console.error("ABORTADO: hash gerado não confere com a senha informada.");
  await prisma.$disconnect();
  process.exit(1);
}

console.log(`Conta: ${user.login} (${user.username}) — ativa`);
console.log(`Vínculo: ${acessos.modulo}/${acessos.nivel}/${acessos.perfil}/${acessos.escopo} — ${acessos.p} permissões`);
console.log("Hash: bcrypt custo 12, verificado antes de gravar");
console.log("primeiro_acesso: false (conta de bootstrap com credencial individual)");

if (!GRAVAR) {
  console.log("\nSimulação — nada foi gravado. Rode com --gravar para aplicar.");
  await prisma.$disconnect();
  process.exit(0);
}

try {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(
      `UPDATE users SET senha_hash=$1, primeiro_acesso=false, updated_at=now() WHERE id=$2`,
      hash, user.id,
    );
    await tx.$executeRawUnsafe(`DELETE FROM user_sessions WHERE user_id=$1`, user.id);
  }, { timeout: 60000 });
  console.log("\nSenha redefinida. Sessões encerradas. Conta, vínculos e auditoria preservados.");
} catch (e) {
  console.error("ROLLBACK — nada foi gravado:", e.message);
  await prisma.$disconnect();
  process.exit(1);
}
await prisma.$disconnect();
