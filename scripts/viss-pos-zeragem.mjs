// Valida o login do administrador provisionado após a zeragem do banco.
import { config } from "dotenv";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { chromium } from "playwright";
import fs from "node:fs";

config({ path: ".env.local", quiet: true });
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const dir = `${process.env.TEMP}/pos-zeragem`;
fs.mkdirSync(dir, { recursive: true });
const SENHA = process.argv[2];

let ok = 0, falha = 0;
const check = (n, c, e = "") => {
  if (c) { ok++; console.log(`OK   ${n}${e ? " — " + e : ""}`); }
  else { falha++; console.log(`FALHA ${n}${e ? " — " + e : ""}`); }
};

const nav = await chromium.launch();
const ctx = await nav.newContext({ viewport: { width: 1366, height: 768 } });
const page = await ctx.newPage();

await page.goto("http://localhost:3000/login", { waitUntil: "domcontentloaded" });
check("tela de login abre", (await page.locator('input[type="password"]').count()) === 1);
await page.screenshot({ path: `${dir}/1-login.png` });

await page.fill('input[name="cpf"], input[placeholder*="CPF" i]', "00000000000");
await page.fill('input[type="password"]', SENHA);
await page.click('button[type="submit"]');
await page.waitForTimeout(4000);
const url = page.url();
check("login autentica", !url.includes("/login"), url.replace("http://localhost:3000", ""));
await page.screenshot({ path: `${dir}/2-pos-login.png` });

const troca = await page.locator("text=/trocar|nova senha|primeiro acesso/i").count();
check("primeiro acesso exige troca de senha", troca > 0 || url.includes("trocar"), `url ${url.replace("http://localhost:3000", "")}`);

const sess = await prisma.$queryRawUnsafe("SELECT count(*)::int n FROM user_sessions");
check("sessão registrada no banco", sess[0].n >= 1, `${sess[0].n} sessão(ões)`);

await nav.close();
await prisma.$disconnect();
console.log(`\n${ok} OK / ${falha} FALHA(S)`);
process.exit(falha ? 1 : 0);
