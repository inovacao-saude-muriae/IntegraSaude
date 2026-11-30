// Mesma precedência do Next.js: o que já está no ambiente vence; depois
// .env.local e por fim .env. Assim as credenciais do administrador inicial
// configuradas em qualquer um dos dois arquivos são encontradas.
const dotenv = require("dotenv");
dotenv.config({ path: ".env.local", quiet: true });
dotenv.config({ quiet: true });
const { PrismaClient } = require("@prisma/client");
const { PrismaPg } = require("@prisma/adapter-pg");
const { Pool } = require("pg");

if (!process.env.DATABASE_URL) {
  console.error("❌ ERRO: A variável DATABASE_URL não foi encontrada no arquivo .env");
  process.exit(1);
}

// 1. Criar o Pool de conexões do driver nativo pg
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const adapter = new PrismaPg(pool);

// 2. Instanciar o Prisma Client passando o adapter
const prisma = new PrismaClient({ adapter });

// Seed do banco. O administrador inicial é provisionado pela regra ÚNICA do
// sistema (prisma/bootstrapAdmin.js), a mesma usada por
// scripts/provisionar-admin-inicial.mjs. Nada aqui sobrescreve conta existente.
async function main() {
  console.log("🌱 Iniciando seed do banco de dados...\n");

  const { configuracaoBootstrap, provisionarAdministradorInicial, avisoSenhaFraca } =
    await import("./bootstrapAdmin.js");

  const cfg = configuracaoBootstrap(process.env);
  const aviso = avisoSenhaFraca(cfg);
  if (aviso) console.warn(`⚠️  ${aviso}\n`);
  const resultado = await provisionarAdministradorInicial({ prisma, cfg });

  if (resultado.acao === "abortado") {
    console.error(`❌ ERRO: ${resultado.motivo}`);
    process.exit(1);
  }

  if (resultado.acao === "existente") {
    console.log("ℹ️  Administrador inicial já existe. Nada foi criado ou alterado.");
    console.log(`👤 Login: ${resultado.detalhes.login}`);
    console.log(`🆔 Username/Login: ${resultado.detalhes.username}`);
    console.log(`✅ Conta ativa: ${resultado.detalhes.ativo ? "sim" : "não"}`);
    console.log("🎉 Seed concluído — nenhuma credencial foi redefinida.");
    return;
  }

  const d = resultado.detalhes;
  console.log("✅ Administrador inicial criado com sucesso!");
  console.log(`👤 Nome: ${d.nome}`);
  console.log(`🆔 Login: ${d.login}`);
  console.log(`🆔 Username/Login: ${d.username}`);
  console.log(`🔐 Senha: definida por GESTOR_SENHA no ambiente (não é exibida nem gravada em log)`);
  console.log(
    d.primeiroAcesso
      ? "🔁 Primeiro acesso: troca de senha obrigatória."
      : "➡️  Primeiro acesso: concluído — o login abre direto a página Início."
  );
  console.log(
    `🎯 Acessos: ${d.vinculos.length} vínculos explícitos (Administrador de cada módulo):`
  );
  for (const v of d.vinculos) {
    console.log(`   • ${v.modulo}/${v.nivel}/${v.perfil}/${v.escopo} — ${v.permissoes} permissões`);
  }
  console.log("🎉 Seed concluído com sucesso!");
}

// Remove credenciais de URLs de conexão antes de imprimir erros.
function logErroSeguro(err) {
  const msg = (err?.message || String(err)).replace(/postgresql:\/\/[^\s"')]+/gi, "postgresql://***");
  console.error("❌ Erro:", msg);
}

main()
  .catch((e) => { logErroSeguro(e); process.exit(1); })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end(); // Fecha a pilha de conexões do driver pg
  });
