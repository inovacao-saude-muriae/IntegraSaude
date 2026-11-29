// Valida a instalação do administrador inicial em banco NOVO (simulação de VPS),
// com a aplicação apontada para esse banco.
// Uso: node scripts/viss-bootstrap-admin.mjs <baseUrl> <cpf> <senha>
import { chromium } from "playwright";
import fs from "node:fs";

const [BASE, CPF, SENHA] = process.argv.slice(2);
const dir = `${process.env.TEMP}/bootstrap-admin`;
fs.mkdirSync(dir, { recursive: true });
let ok = 0, falha = 0;
const check = (n, c, e = "") => {
  if (c) { ok++; console.log(`OK   ${n}${e ? " — " + e : ""}`); }
  else { falha++; console.log(`FALHA ${n}${e ? " — " + e : ""}`); }
};

const nav = await chromium.launch();
const ctx = await nav.newContext({ viewport: { width: 1366, height: 768 } });
const page = await ctx.newPage();

await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
await page.fill('input[name="cpf"], input[placeholder*="CPF" i]', CPF);
await page.fill('input[type="password"]', SENHA);
await page.click('button[type="submit"]');
await page.waitForTimeout(5000);
check("login inicial autentica", !page.url().includes("/login"), page.url().replace(BASE, ""));
check("abre direto o Início (sem troca obrigatória)", !page.url().includes("trocar-senha"), page.url().replace(BASE, ""));
await page.screenshot({ path: `${dir}/1-inicio.png` });

for (const [nome, rota, esperado] of [
  ["Gerenciar Usuários", "/gerenciamento/usuarios", 200],
  ["Relatório Geral", "/gerenciamento/relatorios", 200],
  ["Módulo operacional sem vínculo", "/regulacao", 403],
]) {
  const r = await page.goto(`${BASE}${rota}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(800);
  check(`${nome} → ${esperado}`, r?.status() === esperado, `status ${r?.status()}`);
}
await page.screenshot({ path: `${dir}/2-admin.png` });

// Logout e novo login.
await ctx.clearCookies();
await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
await page.fill('input[name="cpf"], input[placeholder*="CPF" i]', CPF);
await page.fill('input[type="password"]', SENHA);
await page.click('button[type="submit"]');
await page.waitForTimeout(4500);
check("novo login após logout", !page.url().includes("/login"), page.url().replace(BASE, ""));

await nav.close();
console.log(`\n${ok} OK / ${falha} FALHA(S)`);
process.exit(falha ? 1 : 0);
