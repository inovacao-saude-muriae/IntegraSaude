// Valida o provisionamento do administrador inicial em banco NOVO (simulação de VPS),
// com a aplicação apontada para esse banco. Não revela credenciais.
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

// Todos os módulos do sistema precisam abrir para o administrador inicial.
for (const [nome, rota] of [
  ["Regulação", "/regulacao"],
  ["Farmácia Judicial", "/camara-tecnica/farmacia-judicial"],
  ["Processos Judiciais", "/camara-tecnica/processos"],
  ["Processos Administrativos > Rota", "/camara-tecnica/processos-administrativos/rota"],
  ["Junta Reguladora", "/junta-reguladora"],
  ["CCZ", "/ccz"],
  ["Gerenciar Usuários", "/gerenciamento/usuarios"],
  ["Relatório Geral", "/gerenciamento/relatorios"],
  ["Pessoas", "/gerenciamento/pessoas"],
  ["Médicos", "/gerenciamento/medicos"],
  ["UBS", "/gerenciamento/ubs"],
  ["Medicamentos", "/gerenciamento/medicamentos"],
  ["Serviços e Especialidades", "/gerenciamento/servicos-especialidades"],
  ["Tutores", "/gerenciamento/tutores"],
  ["Animais", "/gerenciamento/animais"],
  ["Termos", "/gerenciamento/termos"],
]) {
  const r = await page.goto(`${BASE}${rota}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(700);
  check(`${nome} → 200`, r?.status() === 200, `status ${r?.status()}`);
}
await page.screenshot({ path: `${dir}/2-modulos.png` });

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
