// Validação pós-limpeza: login administrativo e funcionamento dos módulos.
import { config } from "dotenv";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { SignJWT } from "jose";
import { chromium } from "playwright";
import fs from "node:fs";

config({ path: ".env.local", quiet: true });
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const dir = `${process.env.TEMP}/pos-limpeza`;
fs.mkdirSync(dir, { recursive: true });

const segredo = new TextEncoder().encode(process.env.JWT_SECRET);
const userId = "00000000000";
const token = await new SignJWT({ userId, nome: "Administrador IntegraSaúde", primeiroAcesso: false })
  .setProtectedHeader({ alg: "HS256" }).setExpirationTime("2h").sign(segredo);
await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$executeRawUnsafe(
  "INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '2 hours',now())",
  userId, token,
);

let ok = 0, falha = 0;
const check = (nome, cond, extra = "") => {
  if (cond) { ok++; console.log(`OK   ${nome}${extra ? " — " + extra : ""}`); }
  else { falha++; console.log(`FALHA ${nome}${extra ? " — " + extra : ""}`); }
};

const nav = await chromium.launch();
const ctx = await nav.newContext({ viewport: { width: 1366, height: 768 } });
await ctx.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
const page = await ctx.newPage();

const ROTAS = [
  ["Regulação", "/regulacao"],
  ["Farmácia Judicial", "/camara-tecnica/farmacia-judicial"],
  ["Processos Judiciais", "/camara-tecnica/processos"],
  ["Rota", "/camara-tecnica/processos-administrativos/rota"],
  ["Junta Reguladora", "/junta-reguladora"],
  ["CCZ Animais", "/ccz?tab=ANIMAIS"],
  ["CCZ Leishmaniose", "/ccz?tab=LEISHMANIOSE"],
  ["CCZ Esporotricose", "/ccz?tab=ESPOROTRICOSE"],
  ["CCZ Ficha GRS", "/ccz?tab=FICHA_GRS"],
  ["CCZ Denúncias", "/ccz?tab=DENUNCIAS"],
  ["Gerenciar Usuários", "/gerenciamento/usuarios"],
  ["Relatório Geral", "/gerenciamento/relatorios"],
  ["Medicamentos", "/gerenciamento/medicamentos"],
  ["Médicos", "/gerenciamento/medicos"],
  ["UBS", "/gerenciamento/ubs"],
];

for (const [nome, rota] of ROTAS) {
  const resp = await page.goto(`http://localhost:3000${rota}`, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForTimeout(1200);
  const url = page.url();
  const titulo = (await page.locator("h1, h2").first().textContent().catch(() => "")) || "";
  const erro = await page.locator("text=/Application error|Internal Server Error|Unhandled Runtime/i").count();
  const logado = !url.includes("/login");
  check(`${nome} responde`, resp?.status() === 200 && logado && erro === 0,
    `status ${resp?.status()} · ${url.replace("http://localhost:3000", "")} · "${titulo.trim().slice(0, 40)}"`);
  await page.screenshot({ path: `${dir}/${nome.replace(/[^\w]+/g, "-").toLowerCase()}-1366.png` });
}

// Login administrativo pela tela real (sem senha: valida só o formulário e o bloqueio).
await page.goto("http://localhost:3000/login", { waitUntil: "domcontentloaded" });
check("tela de login abre", (await page.locator('input[type="password"]').count()) === 1);
await page.screenshot({ path: `${dir}/login-1366.png` });

// API de sessão responde com o admin autenticado.
const me = await page.request.get("http://localhost:3000/api/me");
check("API /api/me autentica o admin", me.status() === 200, `status ${me.status()}`);

await nav.close();
await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$disconnect();
console.log(`\n${ok} OK / ${falha} FALHA(S)`);
process.exit(falha ? 1 : 0);
