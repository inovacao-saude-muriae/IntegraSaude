// Provisiona o administrador inicial usando a regra ÚNICA do sistema
// (prisma/bootstrapAdmin.js) — a mesma consumida por `npm run db:seed`.
// Não cria variáveis novas: lê GESTOR_CPF / GESTOR_NOME / GESTOR_SENHA.
// Idempotente: conta existente nunca é recriada, tem a senha redefinida nem
// tem permissões alteradas.
//
// Uso: node scripts/provisionar-admin-inicial.mjs [--gravar]

import { config } from "dotenv";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  configuracaoBootstrap,
  provisionarAdministradorInicial,
  avisoSenhaFraca,
} from "../prisma/bootstrapAdmin.js";

config({ path: ".env.local", quiet: true });
config({ quiet: true });

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const GRAVAR = process.argv.includes("--gravar");

const AMBIENTE_ESPERADO = "integrasaude";
const env = (await prisma.$queryRawUnsafe(`SELECT current_database() db`))[0];
if (env.db !== AMBIENTE_ESPERADO) {
  console.error(`ABORTADO: banco "${env.db}" não é o ambiente autorizado (${AMBIENTE_ESPERADO}).`);
  await prisma.$disconnect();
  process.exit(1);
}

const cfg = configuracaoBootstrap(process.env);
const aviso = avisoSenhaFraca(cfg);
if (aviso) console.warn(`AVISO: ${aviso}`);
const resultado = await provisionarAdministradorInicial({ prisma, cfg, simular: !GRAVAR });

if (resultado.acao === "abortado") {
  console.error(`ABORTADO: ${resultado.motivo}`);
  await prisma.$disconnect();
  process.exit(1);
}

if (resultado.acao === "existente") {
  console.log(resultado.motivo);
  console.log(`CPF: ${resultado.detalhes.cpf}`);
  console.log(`Username: ${resultado.detalhes.username}`);
  console.log(`Ativo: ${resultado.detalhes.ativo ? "sim" : "não"}`);
  console.log(`Primeiro acesso: ${resultado.detalhes.primeiroAcesso ? "pendente" : "concluído"}`);
  await prisma.$disconnect();
  process.exit(0);
}

const d = resultado.detalhes;
console.log(`CPF: ${d.cpf}`);
console.log(`Username: ${d.username}`);
console.log(`Nome: ${d.nome}`);
console.log(`Cargo: ${d.cargo}`);
console.log(`Vínculo: ${d.vinculo.modulo}/${d.vinculo.nivel}/${d.vinculo.perfil}/${d.vinculo.escopo}`);
console.log(`Permissões do pacote: ${d.permissoes}`);
console.log(`Primeiro acesso: ${d.primeiroAcesso ? "troca obrigatória" : "concluído (abre direto o Início)"}`);

if (resultado.acao === "simulado") {
  console.log("\nSimulação — nada foi gravado. Rode com --gravar para aplicar.");
} else {
  console.log("\nAdministrador inicial provisionado. A senha não é exibida.");
}
await prisma.$disconnect();
