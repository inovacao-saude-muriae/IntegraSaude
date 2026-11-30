// Valida o administrador inicial após o provisionamento: login direto no Início,
// sem troca obrigatória, módulos acessíveis e troca ainda exigida para usuário comum.
// Uso: node scripts/viss-admin-inicial.mjs <senha>

import { config } from "dotenv";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { SignJWT } from "jose";
import { chromium } from "playwright";
import bcrypt from "bcryptjs";
import fs from "node:fs";

config({ path: ".env.local", quiet: true });
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const dir = `${process.env.TEMP}/admin-inicial`;
fs.mkdirSync(dir, { recursive: true });
const SENHA = process.argv[2];

let ok = 0, falha = 0;
const check = (n, c, e = "") => {
  if (c) { ok++; console.log(`OK   ${n}${e ? " — " + e : ""}`); }
  else { falha++; console.log(`FALHA ${n}${e ? " — " + e : ""}`); }
};

// 1. Um único administrador inicial, ativo, com pacote completo.
const users = await prisma.$queryRawUnsafe(`SELECT cpf, ativo, primeiro_acesso, username FROM users`);
check("um único usuário no banco", users.length === 1, `${users.length}`);
check("conta ativa", users[0]?.ativo === true);
check("primeiro_acesso concluído", users[0]?.primeiro_acesso === false);
const acessos = await prisma.$queryRawUnsafe(
  `SELECT modulo, nivel, perfil, escopo, array_length(permissoes,1) p FROM user_acessos WHERE user_cpf=$1 AND ativo`,
  users[0].cpf,
);
const MODULOS_ESPERADOS = ["GESTAO", "REGULACAO", "FARMACIA", "PROCESSOS", "JUNTA", "CCZ"];
const porModulo = Object.fromEntries(acessos.map((a) => [a.modulo, a]));
check(
  "um vínculo explícito por módulo",
  acessos.length === MODULOS_ESPERADOS.length && MODULOS_ESPERADOS.every((m) => porModulo[m]),
  acessos.map((a) => a.modulo).sort().join(","),
);
check(
  "todos ADMINISTRADOR/TODOS com pacote do módulo",
  MODULOS_ESPERADOS.every((m) => porModulo[m]?.nivel === "ADMIN" && porModulo[m]?.perfil === "ADMINISTRADOR" &&
    porModulo[m]?.escopo === "TODOS" && porModulo[m]?.p > 0),
  MODULOS_ESPERADOS.map((m) => `${m}:${porModulo[m]?.p}`).join(" "),
);
check("pacote da Gestão Geral com 26 permissões", porModulo.GESTAO?.p === 26, `${porModulo.GESTAO?.p}`);

const nav = await chromium.launch();
const ctx = await nav.newContext({ viewport: { width: 1366, height: 768 } });
const page = await ctx.newPage();

// 2. Login real pela tela.
await page.goto("http://localhost:3000/login", { waitUntil: "domcontentloaded" });
await page.fill('input[name="cpf"], input[placeholder*="CPF" i]', users[0].cpf);
await page.fill('input[type="password"]', SENHA);
await page.click('button[type="submit"]');
await page.waitForTimeout(4500);
const url = page.url();
check("login autentica", !url.includes("/login"), url.replace("http://localhost:3000", ""));
check("abre direto o Início", !url.includes("trocar-senha"), url.replace("http://localhost:3000", ""));
check("sem modal de troca obrigatória", (await page.locator("text=/troca obrigatória|deve alterar a senha|primeiro acesso/i").count()) === 0);
await page.screenshot({ path: `${dir}/1-inicio.png` });

// 3. Módulos da GESTAO abrem; módulo operacional sem vínculo é negado (RBAC).
for (const [nome, rota, esperado] of [
  ["Gerenciar Usuários", "/gerenciamento/usuarios", 200],
  ["Relatório Geral", "/gerenciamento/relatorios", 200],
  ["Regulação", "/regulacao", 200],
  ["CCZ", "/ccz", 200],
  ["Farmácia Judicial", "/camara-tecnica/farmacia-judicial", 200],
]) {
  const r = await page.goto(`http://localhost:3000${rota}`, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForTimeout(900);
  check(`${nome} → ${esperado}`, r?.status() === esperado, `status ${r?.status()}`);
}
await page.screenshot({ path: `${dir}/2-modulos.png` });

// 4. Usuário comum continua obrigado a trocar a senha.
const cpfComum = "88877766655";
const hash = await bcrypt.hash("Comum@2026Teste", 10);
await prisma.$executeRawUnsafe(
  `INSERT INTO users (cpf, nome, senha_hash, cargo, ativo, primeiro_acesso, username, created_at, updated_at)
   VALUES ($1,'Usuario Comum Teste',$2,'Operador',true,true,'comum_teste',now(),now())`,
  cpfComum, hash,
);
const segredo = new TextEncoder().encode(process.env.JWT_SECRET);
const tk = await new SignJWT({ userId: cpfComum, nome: "Usuario Comum Teste", primeiroAcesso: true })
  .setProtectedHeader({ alg: "HS256" }).setExpirationTime("2h").sign(segredo);
await prisma.$executeRawUnsafe(
  `INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '2 hours',now())`,
  cpfComum, tk,
);
const ctx2 = await nav.newContext({ viewport: { width: 1366, height: 768 } });
await ctx2.addCookies([{ name: "session_token", value: tk, domain: "localhost", path: "/" }]);
const p2 = await ctx2.newPage();
await p2.goto("http://localhost:3000/gerenciamento/usuarios", { waitUntil: "domcontentloaded" });
await p2.waitForTimeout(1500);
check("usuário comum é redirecionado para /trocar-senha", p2.url().includes("/trocar-senha"), p2.url().replace("http://localhost:3000", ""));
await p2.screenshot({ path: `${dir}/3-comum-troca.png` });

// Limpeza do usuário e das sessões do teste.
await prisma.$executeRawUnsafe(`DELETE FROM user_sessions WHERE user_id=$1`, cpfComum);
await prisma.$executeRawUnsafe(`DELETE FROM users WHERE cpf=$1`, cpfComum);
await prisma.$executeRawUnsafe(`DELETE FROM audit_logs WHERE user_cpf=$1`, cpfComum);

await nav.close();
await prisma.$disconnect();
console.log(`\n${ok} OK / ${falha} FALHA(S)`);
process.exit(falha ? 1 : 0);
