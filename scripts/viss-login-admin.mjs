// Testa o login real do administrador pela tela, sem revelar credenciais.
// Uso: node scripts/viss-login-admin.mjs <senha>
import { chromium } from "playwright";
import fs from "node:fs";

const dir = `${process.env.TEMP}/login-admin`;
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
await page.fill('input[name="cpf"], input[placeholder*="CPF" i]', "00000000000");
await page.fill('input[type="password"]', SENHA);
await page.click('button[type="submit"]');
await page.waitForTimeout(4500);
const url = page.url();
check("login autentica", !url.includes("/login"), url.replace("http://localhost:3000", ""));
check("abre direto o Início", !url.includes("trocar-senha"), url.replace("http://localhost:3000", ""));
await page.screenshot({ path: `${dir}/1-inicio.png` });

// Logout e novo login.
await ctx.clearCookies();
await page.goto("http://localhost:3000/login", { waitUntil: "domcontentloaded" });
await page.fill('input[name="cpf"], input[placeholder*="CPF" i]', "00000000000");
await page.fill('input[type="password"]', SENHA);
await page.click('button[type="submit"]');
await page.waitForTimeout(4000);
check("novo login após logout", !page.url().includes("/login"), page.url().replace("http://localhost:3000", ""));
await page.screenshot({ path: `${dir}/2-relogin.png` });

await nav.close();
console.log(`\n${ok} OK / ${falha} FALHA(S)`);
process.exit(falha ? 1 : 0);
