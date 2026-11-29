// Sidebar: apenas UM subitem ativo em Processos Judiciais.
import { chromium } from "playwright";
import { config } from "dotenv";
import { SignJWT } from "jose";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import fs from "fs";
import path from "path";

config({ path: ".env.local", quiet: true });
const OUT = path.join(process.env.TEMP || ".", "sidebar-processos");
fs.mkdirSync(OUT, { recursive: true });
let falhas = 0;
const teste = (c, t) => { if (!c) falhas += 1; console.log(`${c ? "OK  " : "FALHA"} ${t}`); };

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const token = await new SignJWT({ userId: "00000000000", nome: "Administrador IntegraSaúde", primeiroAcesso: false })
  .setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("3h")
  .sign(new TextEncoder().encode(process.env.JWT_SECRET || "dev-secret"));
await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$executeRawUnsafe("INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '3 hours',now())", "00000000000", token);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
const page = await ctx.newPage();

const estado = () => page.evaluate(() => {
  const nav = document.querySelector("nav");
  const ativos = [...nav.querySelectorAll('[class*="activeLink"]')].map((el) => el.innerText.replace(/\s+/g, " ").trim());
  return ativos;
});

// A expansão é só por clique e persiste em sessionStorage: abre Câmara Técnica
// e Processos Judiciais uma vez, clicando no cabeçalho do grupo.
const abrirGrupo = async () => {
  const nav = page.locator("nav");
  const camara = nav.locator('button:has-text("Câmara Técnica")').first();
  if ((await camara.getAttribute("aria-expanded")) !== "true") {
    await camara.click();
    await page.waitForTimeout(600);
  }
  const pj = nav.locator('button:has-text("Processos Judiciais")').first();
  if ((await pj.getAttribute("aria-expanded")) !== "true") {
    await pj.click();
    await page.waitForTimeout(600);
  }
};

const casos = [
  { rota: "/camara-tecnica/processos/dashboard", esperado: "Dashboard", modulo: "Processos Judiciais" },
  { rota: "/camara-tecnica/processos", esperado: "Novo Processo", modulo: "Processos Judiciais" },
  { rota: "/camara-tecnica/processos/bloqueio", esperado: "Realizar Bloqueio", modulo: "Processos Judiciais" },
  { rota: "/camara-tecnica/processos-administrativos/rota", esperado: "Rota", modulo: "Processos Administrativos" },
];

for (const c of casos) {
  await page.goto(`http://localhost:3000${c.rota}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  await abrirGrupo();
  let ativos = await estado();
  console.log(`\n[${c.rota}] ativos: ${JSON.stringify(ativos)}`);
  teste(ativos.filter((x) => ["Dashboard", "Novo Processo", "Realizar Bloqueio"].includes(x)).length === 1,
    `Apenas 1 subitem de Processos Judiciais ativo (${ativos.filter((x) => ["Dashboard", "Novo Processo", "Realizar Bloqueio"].includes(x)).length})`);
  teste(ativos.includes(c.esperado), `Subitem ativo é "${c.esperado}"`);
  teste(ativos.includes(c.modulo), `Módulo "${c.modulo}" destacado`);
  const altura = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.screenshot({ path: path.join(OUT, `${c.rota.replace(/\//g, "_")}.png`), clip: { x: 0, y: 0, width: 300, height: Math.min(altura, 900) } });

  // navegar entre os subitens pelo sidebar
  for (const alvo of ["Dashboard", "Novo Processo", "Realizar Bloqueio"]) {
    const link = page.locator(`nav a:has-text("${alvo}")`).first();
    if (await link.count()) {
      await link.click();
      await page.waitForTimeout(1200);
      const a = await estado();
      const sub = a.filter((x) => ["Dashboard", "Novo Processo", "Realizar Bloqueio"].includes(x));
      teste(sub.length === 1 && sub[0] === alvo, `Navegar para "${alvo}" -> ativo único (${JSON.stringify(sub)})`);
    }
  }
}

// recolher e expandir mantendo apenas um subitem
await page.goto("http://localhost:3000/camara-tecnica/processos", { waitUntil: "networkidle" });
await page.waitForTimeout(1500);
await abrirGrupo();
const recolher = page.locator('button[aria-label="Recolher menu"]');
if (await recolher.count()) { await recolher.click(); await page.waitForTimeout(600); }
const expandir = page.locator('button[aria-label="Expandir menu"]');
if (await expandir.count()) { await expandir.click(); await page.waitForTimeout(600); }
await abrirGrupo();
const finais = await estado();
teste(finais.filter((x) => ["Dashboard", "Novo Processo", "Realizar Bloqueio"].includes(x)).length === 1,
  `Após recolher/expandir: 1 subitem ativo (${JSON.stringify(finais)})`);

await browser.close();
await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$disconnect();
console.log(`\nRESULTADO: ${falhas} FALHA(S)`);
