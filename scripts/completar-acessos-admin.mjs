// Completa os vínculos administrativos AUSENTES do administrador inicial já
// cadastrado, sem tocar no que existe.
//
// Uso: node scripts/completar-acessos-admin.mjs [--gravar] [--login admin.sistema]
//
// Regras:
//   • só ADICIONA vínculo de módulo que o usuário ainda não tem;
//   • vínculo existente nunca é alterado, desativado ou sobrescrito;
//   • senha, nome, username, situação da conta e auditoria não são tocados;
//   • simulação por padrão (--gravar aplica);
//   • guarda de ambiente: banco conectado tem de ser o da DATABASE_URL.
//
// Não roda junto com o provisionamento: este é um passo EXPLÍCITO, para não
// sobrescrever automaticamente os acessos de administradores já cadastrados.

import { config } from "dotenv";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { permissoesPadrao } from "../src/lib/permissoesCatalogo.js";
import { MODULOS_DO_ADMIN_INICIAL, NIVEL_ADMIN, PERFIL_ADMIN, ESCOPO_ADMIN } from "../prisma/bootstrapAdmin.js";

config({ path: ".env.local", quiet: true });
config({ quiet: true });

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const GRAVAR = process.argv.includes("--gravar");
const iLogin = process.argv.indexOf("--login");
const LOGIN = iLogin > -1 ? process.argv[iLogin + 1] : "admin.sistema";

const bancoDeclarado = (() => {
  try { return new URL(process.env.DATABASE_URL).pathname.replace(/^\//, ""); } catch { return ""; }
})();
const bancoConectado = (await prisma.$queryRawUnsafe(`SELECT current_database() db`))[0].db;
if (!bancoDeclarado || bancoDeclarado !== bancoConectado) {
  console.error(`ABORTADO: conectado em "${bancoConectado}", mas a DATABASE_URL declara "${bancoDeclarado || "?"}".`);
  await prisma.$disconnect();
  process.exit(1);
}

const user = (await prisma.$queryRawUnsafe(
  `SELECT id, login, cpf, nome, username, ativo FROM users WHERE login = $1`,
  LOGIN,
))[0];
if (!user) {
  console.error(`ABORTADO: usuário ${LOGIN} não existe. Use o provisionamento inicial (npm run db:admin).`);
  await prisma.$disconnect();
  process.exit(1);
}

const atuais = await prisma.$queryRawUnsafe(
  `SELECT modulo FROM user_acessos WHERE user_cpf = $1`,
  user.id,
);
const temModulo = new Set(atuais.map((a) => a.modulo));
const faltantes = MODULOS_DO_ADMIN_INICIAL.filter((m) => !temModulo.has(m));

console.log(`Conta: ${user.login} (${user.username}) — ${user.ativo ? "ativa" : "INATIVA"}`);
console.log(`Vínculos atuais: ${atuais.length ? [...temModulo].join(", ") : "nenhum"}`);
console.log(`Vínculos a adicionar: ${faltantes.length ? faltantes.join(", ") : "nenhum"}`);

if (faltantes.length === 0) {
  console.log("\nNada a fazer — nenhum vínculo ausente. Nenhum dado foi alterado.");
  await prisma.$disconnect();
  process.exit(0);
}

if (!GRAVAR) {
  console.log("\nSimulação — nada foi gravado. Rode com --gravar para aplicar.");
  await prisma.$disconnect();
  process.exit(0);
}

try {
  await prisma.$transaction(async (tx) => {
    for (const modulo of faltantes) {
      await tx.userAcesso.create({
        data: {
          userCpf: user.id,
          modulo,
          nivel: NIVEL_ADMIN,
          perfil: PERFIL_ADMIN,
          escopo: ESCOPO_ADMIN,
          servicos: [],
          permissoes: permissoesPadrao(modulo, PERFIL_ADMIN),
          removidas: [],
          ativo: true,
        },
      });
    }
  }, { timeout: 60000 });
  console.log(`\n${faltantes.length} vínculo(s) adicionado(s). Vínculos existentes, senha e auditoria preservados.`);
} catch (e) {
  console.error("ROLLBACK — nada foi gravado:", e.message);
  await prisma.$disconnect();
  process.exit(1);
}
await prisma.$disconnect();
