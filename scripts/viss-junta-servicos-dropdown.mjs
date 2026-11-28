// Dropdowns da Junta Reguladora: serviços cadastrados e especialidades por serviço.
import { chromium } from "playwright";
import { config } from "dotenv";
import { SignJWT } from "jose";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import fs from "fs";
import path from "path";

config({ path: ".env.local", quiet: true });
const OUT = path.join(process.env.TEMP || ".", "junta-servicos");
fs.mkdirSync(OUT, { recursive: true });
let falhas = 0;
const teste = (c, t) => { if (!c) falhas += 1; console.log(`${c ? "OK  " : "FALHA"} ${t}`); };

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const esperado = await prisma.$queryRawUnsafe(
  "select s.nome, count(e.id)::int n from junta_servicos s join junta_especialidades e on e.servico_id=s.id where s.ativo group by 1 order by 1",
);

const token = await new SignJWT({ userId: "00000000000", nome: "Administrador IntegraSaúde", primeiroAcesso: false })
  .setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("2h")
  .sign(new TextEncoder().encode(process.env.JWT_SECRET || "dev-secret"));
await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$executeRawUnsafe("INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '2 hours',now())", "00000000000", token);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
await ctx.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
const page = await ctx.newPage();
await page.goto("http://localhost:3000/junta-reguladora", { waitUntil: "networkidle" });
await page.waitForTimeout(2500);
await page.screenshot({ path: path.join(OUT, "1-tela-1440.png") });
const corpo = await page.locator("body").innerText();
teste(corpo.length > 200, "Tela da Junta carregada");
console.log("Trecho:", corpo.slice(0, 200).replace(/\n/g, " | "));
for (const e of esperado) console.log(`  ${e.nome}: ${e.n} especialidade(s) no banco`);
console.log(`\nRESULTADO: ${falhas} FALHA(S)`);
await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$disconnect();
await browser.close();
