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

// Seleção ativa = a própria classe do CSS Module, identificada pela cor de
// fundo do estado ativo (#204e59). Assim o teste não depende do hash do módulo.
// O Sidebar é client-side: espera o pathname da URL bater com a rota do caso.
const esperarHidratar = async (rota) => {
  for (let i = 0; i < 25; i += 1) {
    const ok = await page.evaluate((r) => {
      const a = [...document.querySelectorAll("nav a")].find((x) => /Dashboard/.test(x.innerText) && /processos\/dashboard/.test(x.getAttribute("href") || ""));
      return Boolean(a) && window.location.pathname === r;
    }, rota);
    if (ok) { await page.waitForTimeout(300); return; }
    await page.waitForTimeout(400);
  }
};

const estado = () => page.evaluate(() => {
  const ativos = [];
  document.querySelectorAll("nav a, nav button").forEach((el) => {
    if (getComputedStyle(el).backgroundColor === "rgb(32, 78, 89)") {
      ativos.push(el.innerText.replace(/\s+/g, " ").trim());
    }
  });
  // Os cabeçalhos de grupo ("Câmara Técnica", "Processos Judiciais") usam outro
  // tom; o estilo de SELEÇÃO é o do link do subitem (#204e59).
  const subitens = [...document.querySelectorAll("nav a")].filter((el) => {
    const bg = getComputedStyle(el).backgroundColor;
    return bg === "rgb(32, 78, 89)";
  }).map((el) => el.innerText.replace(/\s+/g, " ").trim());
  // Estado do cabeçalho do grupo: fundo escuro (#2b5c69) OU a classe de aberto.
  const grupoAberto = [...document.querySelectorAll("nav button")].filter((el) => {
    const bg = getComputedStyle(el).backgroundColor;
    return bg === "rgb(43, 92, 105)" || /nestedBtnOpen/.test(el.className);
  }).map((el) => el.innerText.replace(/\s+/g, " ").trim());
  const cabecalhos = [...document.querySelectorAll("nav button")].filter((el) => {
    const bg = getComputedStyle(el).backgroundColor;
    return bg === "rgb(32, 78, 89)";
  }).map((el) => el.innerText.replace(/\s+/g, " ").trim());
  return { todos: [...subitens, ...cabecalhos, ...grupoAberto], subitens, cabecalhos, grupoAberto };
});

// A expansão é só por clique e persiste em sessionStorage: abre Câmara Técnica
// e Processos Judiciais uma vez, clicando no cabeçalho do grupo.
const abrirGrupo = async () => {
  const nav = page.locator("nav");
  // sessionStorage guarda a expansão por aba: cada goto é um contexto novo.
  await page.evaluate(() => {
    const k = "integra:sidebar:grupos-abertos";
    const atual = JSON.parse(sessionStorage.getItem(k) || "{}");
    atual["/camara-tecnica"] = true;
    atual["CAMARA"] = true;
    sessionStorage.setItem(k, JSON.stringify(atual));
  });
  const camara = nav.locator('button:has-text("Câmara Técnica")').first();
  if ((await camara.getAttribute("aria-expanded")) !== "true") {
    await camara.click();
    await page.waitForTimeout(600);
  }
  const alvo = page.url().includes("processos-administrativos")
    ? 'button:has-text("Processos Administrativos")'
    : 'button:has-text("Processos Judiciais")';
  const pj = nav.locator(alvo).first();
  if ((await pj.getAttribute("aria-expanded")) !== "true") {
    await pj.click();
    await page.waitForTimeout(600);
  }
  if ((await pj.getAttribute("aria-expanded")) !== "true") {
    // segunda tentativa: o primeiro clique pode ter só re-renderizado
    await pj.click();
    await page.waitForTimeout(700);
  }
  await page.waitForTimeout(400);
};

const casos = [
  { rota: "/camara-tecnica/processos/dashboard", esperado: "Dashboard", modulo: "Processos Judiciais" },
  { rota: "/camara-tecnica/processos", esperado: "Novo Processo", modulo: "Processos Judiciais" },
  { rota: "/camara-tecnica/processos/bloqueio", esperado: "Realizar Bloqueio", modulo: "Processos Judiciais" },
  { rota: "/camara-tecnica/processos-administrativos/rota", esperado: "Rota", modulo: "Processos Administrativos" },
];

for (const c of casos) {
  await page.goto(`http://localhost:3000${c.rota}`, { waitUntil: "networkidle" });
  await esperarHidratar(c.rota);
  await abrirGrupo();
  const { todos, subitens, cabecalhos, grupoAberto } = await estado();
  console.log(`\n[${c.rota}] destacados: ${JSON.stringify(todos)}`);
  const pj = todos.filter((x) => ["Dashboard", "Novo Processo", "Realizar Bloqueio"].includes(x));
  if (c.esperado === "Rota") {
    teste(pj.length === 0, `Rota não marca nenhum subitem de Processos Judiciais (${pj.length})`);
  } else {
    teste(pj.length === 1, `Apenas 1 subitem de Processos Judiciais ativo (${pj.length})`);
  }
  teste(subitens.includes(c.esperado) && subitens.length === 1, `Subitem ativo é "${c.esperado}" (${JSON.stringify(subitens)})`);
  teste(cabecalhos.includes(c.modulo) || grupoAberto.includes(c.modulo), `Cabeçalho "${c.modulo}" destacado (${JSON.stringify(cabecalhos)} / aberto: ${JSON.stringify(grupoAberto)})`);
  const altura = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.screenshot({ path: path.join(OUT, `${c.rota.replace(/\//g, "_")}.png`), clip: { x: 0, y: 0, width: 300, height: Math.min(altura, 900) } });

  // navegar entre os subitens pelo sidebar
  for (const alvo of ["Dashboard", "Novo Processo", "Realizar Bloqueio"]) {
    const link = page.locator(`nav a:has-text("${alvo}")`).first();
    if (await link.count()) {
      await link.click();
      await page.waitForTimeout(1200);
      const a = await estado();
      teste(a.subitens.length === 1 && a.subitens[0] === alvo, `Navegar para "${alvo}" -> ativo único (${JSON.stringify(a.subitens)})`);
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
teste(finais.subitens.length === 1 && finais.subitens[0] === "Novo Processo",
  `Após recolher/expandir: 1 subitem ativo (${JSON.stringify(finais.subitens)})`);

await browser.close();
await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$disconnect();
console.log(`\nRESULTADO: ${falhas} FALHA(S)`);
