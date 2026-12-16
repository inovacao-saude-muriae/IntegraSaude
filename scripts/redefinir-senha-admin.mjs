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

// ── Identificação EXPLÍCITA do banco de destino ────────────────────────────
// O operador precisa dizer QUAL banco está alterando: --confirmar-banco=<nome>.
// Assim não há recuperação acidental no banco errado, e o banco de teste
// (integrasaude_test) pode ser exercitado com segurança.
const argBanco = process.argv.find((a) => a.startsWith("--confirmar-banco="));
const BANCO_CONFIRMADO = argBanco ? argBanco.slice("--confirmar-banco=".length) : "";
const env = (await prisma.$queryRawUnsafe(`SELECT current_database() db, inet_server_addr()::text host, inet_server_port() porta`))[0];
console.log(`Banco de destino: ${env.db} em ${env.host || "local"}:${env.porta}`);
if (!BANCO_CONFIRMADO || BANCO_CONFIRMADO !== env.db) {
  console.error(
    `ABORTADO: confirme o banco de destino com --confirmar-banco=${env.db}\n` +
    `   (informado: ${BANCO_CONFIRMADO || "nada"})`,
  );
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

const hash = await bcrypt.hash(senha, 10); // mesmo custo do login (src/app/actions/auth.js)
const confere = await bcrypt.compare(senha, hash);
if (!confere) {
  console.error("ABORTADO: hash gerado não confere com a senha informada.");
  await prisma.$disconnect();
  process.exit(1);
}

console.log(`Conta: ${user.login} (${user.username}) — ativa`);
console.log(`Vínculo: ${acessos.modulo}/${acessos.nivel}/${acessos.perfil}/${acessos.escopo} — ${acessos.p} permissões`);
console.log("Hash: bcrypt custo 10, verificado antes de gravar");
console.log("primeiro_acesso: true (a senha de recuperação é TEMPORÁRIA: troca obrigatória no próximo acesso)");

if (!GRAVAR) {
  console.log("\nSimulação — nada foi gravado. Rode com --gravar para aplicar.");
  await prisma.$disconnect();
  process.exit(0);
}

try {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(
      // primeiro_acesso = true: a senha de recuperação é TEMPORÁRIA, mesmo
      // que seja forte. Quem a definiu é quem executou o script, não o dono
      // da conta.
      `UPDATE users SET senha_hash=$1, primeiro_acesso=true, updated_at=now() WHERE id=$2`,
      hash, user.id,
    );
    // Sessões anteriores revogadas: o cookie copiado antes para de valer.
    await tx.$executeRawUnsafe(`DELETE FROM user_sessions WHERE user_id=$1`, user.id);
    // Auditoria persistente, na MESMA transação. Origem = terminal: não há
    // usuário executor e nenhum é inventado. Sem senha, hash ou token.
    await tx.auditLog.create({
      data: {
        userCpf: "sistema:redefinir-senha-admin",
        userLogin: null,
        userNome: "Operação de terminal (redefinir-senha-admin)",
        acao: "RECUPERACAO_SENHA",
        modulo: "GESTAO",
        entidade: "Usuario",
        entidadeId: user.id,
        descricao: "Senha redefinida pelo terminal; sessões anteriores revogadas; troca obrigatória no próximo acesso.",
        detalhes: {
          origem: "terminal",
          script: "redefinir-senha-admin",
          banco: env.db,
          sessoesRevogadas: true,
          primeiroAcesso: true,
          vinculosPreservados: true,
        },
        ip: null,
      },
    });
  }, { timeout: 60000 });
  console.log("\nSenha redefinida (temporária). Sessões encerradas. Conta, vínculos e permissões preservados. Auditoria gravada.");
} catch (e) {
  console.error("ROLLBACK — nada foi gravado:", e.message);
  await prisma.$disconnect();
  process.exit(1);
}
await prisma.$disconnect();
