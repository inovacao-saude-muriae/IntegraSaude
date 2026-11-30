// Converte a conta técnica legada (CPF 00000000000) para login institucional.
// Preserva: identificador interno quando possível, senha, vínculos RBAC,
// auditoria e situação. Não cria duplicata. Simulação por padrão; --gravar aplica.
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import fs from "node:fs";

const envLocal = fs.readFileSync(".env.local", "utf8");
const dbUrl = (envLocal.match(/DATABASE_URL\s*=\s*"([^"]*)"/) || [])[1];
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: dbUrl }) });

const GRAVAR = process.argv.includes("--gravar");
const LOGIN = process.env.GESTOR_LOGIN || "admin.sistema";
const CPF_LEGADO = "00000000000";

async function main() {
  const atual = await prisma.user.findFirst({
    where: { OR: [{ cpf: CPF_LEGADO }, { id: CPF_LEGADO }] },
    select: { id: true, cpf: true, login: true, tipoConta: true, nome: true, ativo: true, primeiroAcesso: true },
  });
  if (!atual) {
    console.log("Nada a converter: conta legada não existe.");
    return;
  }
  console.log("Conta legada:", JSON.stringify(atual));

  const colisao = await prisma.user.findFirst({
    where: { login: LOGIN, NOT: { id: atual.id } },
    select: { id: true, login: true },
  });
  if (colisao) {
    console.error(`ABORTADO: já existe conta com o login ${LOGIN} (id ${colisao.id}).`);
    process.exitCode = 1;
    return;
  }

  const vinculos = await prisma.userAcesso.count({ where: { userCpf: atual.id } });
  const sessoes = await prisma.session.count({ where: { userId: atual.id } });
  const auditoria = await prisma.auditLog.count({ where: { userCpf: atual.id } });
  console.log(`Vínculos: ${vinculos} | Sessões: ${sessoes} | Auditoria: ${auditoria}`);
  console.log(`Plano: id ${atual.id} → ${LOGIN} | cpf NULL | tipo TECNICA | login ${LOGIN}`);

  if (!GRAVAR) {
    console.log("SIMULAÇÃO. Use --gravar para aplicar.");
    return;
  }

  await prisma.$transaction(async (tx) => {
    // ON UPDATE CASCADE propaga o novo id para as FKs dependentes.
    await tx.user.update({
      where: { id: atual.id },
      data: {
        id: LOGIN,
        login: LOGIN,
        cpf: null,
        tipoConta: "TECNICA",
        username: LOGIN,
      },
    });
  }, { timeout: 60000 });

  const depois = await prisma.user.findUnique({
    where: { login: LOGIN },
    select: { id: true, cpf: true, login: true, tipoConta: true, nome: true, ativo: true, primeiroAcesso: true },
  });
  const vinculosDepois = await prisma.userAcesso.count({ where: { userCpf: depois.id } });
  console.log("Convertida:", JSON.stringify(depois));
  console.log(`Vínculos preservados: ${vinculosDepois}`);
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
