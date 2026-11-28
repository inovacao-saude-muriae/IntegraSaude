// Auditoria de responsividade da Regulação: mede overflow, cortes e modais.
import { chromium } from "playwright";
import { config } from "dotenv";
import { SignJWT } from "jose";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import fs from "fs";
import path from "path";

config({ path: ".env.local", quiet: true });
const OUT = path.join(process.env.TEMP || ".", "audit-regulacao");
fs.mkdirSync(OUT, { recursive: true });

const LARGURAS = [1920, 1440, 1366, 1024, 768, 390];
const TELAS = [
  ["dashboard", "/regulacao?tab=DASHBOARD"],
  ["novo-pedido", "/regulacao?tab=NOVO_PEDIDO"],
  ["lista-espera", "/regulacao?tab=LISTA_ESPERA"],
  ["liberados", "/regulacao?tab=LIBERADOS"],
  ["procedimentos", "/regulacao?tab=PROCEDIMENTOS"],
  ["pacientes", "/regulacao?tab=PACIENTES"],
  ["auditoria", "/regulacao?tab=AUDITORIA"],
  ["financeiro", "/regulacao?tab=FINANCEIRO"],
  ["dashboards", "/regulacao/dashboards"],
];

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const token = await new SignJWT({ userId: "00000000000", nome: "Administrador IntegraSaúde", primeiroAcesso: false })
  .setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("3h")
  .sign(new TextEncoder().encode(process.env.JWT_SECRET || "dev-secret"));
await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$executeRawUnsafe(
  "INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '3 hours',now())",
  "00000000000", token,
);

const browser = await chromium.launch();
const problemas = [];

const inspecionar = async (page) => page.evaluate(() => {
  const achados = [];
  const doc = document.documentElement;
  const vw = doc.clientWidth;
  if (doc.scrollWidth > vw + 2) achados.push({ tipo: "rolagem-horizontal-pagina", valor: `${doc.scrollWidth} > ${vw}` });
  const main = document.querySelector("main, .main-content");
  const limite = main ? main.getBoundingClientRect() : { left: 0, right: vw, width: vw };
  const visivel = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  };
  const descrever = (el) => {
    const cls = (el.className || "").toString().split(" ").filter(Boolean).slice(0, 2).join(".");
    return `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${cls ? "." + cls : ""}`;
  };
  // elementos que estouram a área útil
  for (const el of document.querySelectorAll("main *")) {
    if (!visivel(el)) continue;
    if (el.closest("table")) continue; // tabelas: rolagem própria é permitida
    if (["SCRIPT", "STYLE", "SVG", "PATH"].includes(el.tagName)) continue;
    const r = el.getBoundingClientRect();
    if (r.right > limite.right + 2) {
      achados.push({ tipo: "estoura-direita", el: descrever(el), valor: `${Math.round(r.right - limite.right)}px` });
    }
    if (r.left < limite.left - 2) {
      achados.push({ tipo: "estoura-esquerda", el: descrever(el), valor: `${Math.round(limite.left - r.left)}px` });
    }
  }
  // campos cortados / comprimidos
  for (const el of document.querySelectorAll("main input, main select, main textarea")) {
    if (!visivel(el)) continue;
    if (el.type === "checkbox" || el.type === "radio") continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.width < 60) achados.push({ tipo: "campo-comprimido", el: `${descrever(el)} [${el.type || ""}]`, valor: `${Math.round(r.width)}px` });
    if (el.scrollWidth > el.clientWidth + 2 && el.tagName === "SELECT")
      achados.push({ tipo: "select-texto-cortado", el: descrever(el), valor: `${el.scrollWidth}>${el.clientWidth}` });
  }
  // tabelas estourando
  for (const t of document.querySelectorAll("main table")) {
    if (!visivel(t)) continue;
    const r = t.getBoundingClientRect();
    const p = t.parentElement.getBoundingClientRect();
    if (r.right > p.right + 4 && getComputedStyle(t.parentElement).overflowX === "visible")
      achados.push({ tipo: "tabela-sem-container-rolagem", el: descrever(t), valor: `${Math.round(r.right - p.right)}px` });
  }
  // títulos cortados
  for (const el of document.querySelectorAll("main h1, main h2, main h3")) {
    if (!visivel(el)) continue;
    if (el.scrollWidth > el.clientWidth + 2) achados.push({ tipo: "titulo-cortado", el: descrever(el) });
  }
  // duplicados
  const vistos = new Set();
  return achados.filter((a) => {
    const k = JSON.stringify(a);
    if (vistos.has(k)) return false;
    vistos.add(k);
    return true;
  });
});

for (const [nome, rota] of TELAS) {
  for (const w of LARGURAS) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 1000 } });
    await ctx.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
    const page = await ctx.newPage();
    try {
      await page.goto(`http://localhost:3000${rota}`, { waitUntil: "networkidle", timeout: 45000 });
      await page.waitForTimeout(1800);
      const achados = await inspecionar(page);
      if (achados.length) {
        problemas.push({ tela: nome, largura: w, achados });
        console.log(`\n[${nome} @ ${w}] ${achados.length} achado(s)`);
        for (const a of achados.slice(0, 12)) console.log(`   - ${a.tipo} ${a.el || ""} ${a.valor || ""}`);
      }
      if ([1920, 1440, 390].includes(w)) await page.screenshot({ path: path.join(OUT, `${nome}-${w}.png`), fullPage: false });
    } catch (e) {
      console.log(`[${nome} @ ${w}] ERRO: ${e.message.split("\n")[0]}`);
    }
    await ctx.close();
  }
}

// ── Estados de interação: filtros aplicados, dropdowns, modais ─────────────
const abrirModais = async (page, tela) => {
  const achados = [];
  const botoes = [
    /liberar pedido/i, /editar/i, /definir teto/i, /ver detalhes/i, /detalhes/i,
    /excluir/i, /confirmar/i, /nova cota/i, /alterar cota/i,
  ];
  for (const re of botoes) {
    const btns = page.getByRole("button", { name: re });
    const n = await btns.count();
    for (let i = 0; i < Math.min(n, 2); i += 1) {
      try {
        await btns.nth(i).click({ timeout: 3000 });
        await page.waitForTimeout(900);
        const dialogs = page.locator('[role="dialog"], [class*="modal"], [class*="Modal"]');
        const qtd = await dialogs.count();
        if (!qtd) continue;
        const info = await page.evaluate(() => {
          const vw = document.documentElement.clientWidth;
          const vh = document.documentElement.clientHeight;
          const els = [...document.querySelectorAll('[role="dialog"], [class*="modal"], [class*="Modal"]')]
            .filter((e) => {
              const s = getComputedStyle(e);
              const r = e.getBoundingClientRect();
              return r.width > 100 && r.height > 60 && s.display !== "none" && s.visibility !== "hidden";
            });
          return els.map((e) => {
            const r = e.getBoundingClientRect();
            const z = Number(getComputedStyle(e).zIndex) || 0;
            return {
              centroX: Math.round(r.left + r.width / 2),
              vw,
              topo: Math.round(r.top),
              base: Math.round(r.bottom),
              vh,
              z,
              fora: r.left < -1 || r.right > vw + 1,
            };
          });
        });
        for (const m of info) {
          if (m.fora) achados.push({ tela, tipo: "modal-cortado", el: re.source, valor: `x=${m.centroX}/${m.vw}` });
          if (Math.abs(m.centroX - m.vw / 2) > 40 && m.vw > 900)
            achados.push({ tela, tipo: "modal-descentralizado", el: re.source, valor: `${m.centroX} vs ${m.vw / 2}` });
          if (m.z && m.z < 100) achados.push({ tela, tipo: "modal-abaixo-do-sidebar", el: re.source, valor: `z=${m.z}` });
          if (m.topo < 0 || m.base > m.vh + 2) achados.push({ tela, tipo: "modal-fora-da-janela", el: re.source, valor: `top=${m.topo} base=${m.base}/${m.vh}` });
        }
        await page.keyboard.press("Escape");
        await page.waitForTimeout(400);
        const fechou = await page.evaluate(() => document.body.style.overflow);
        if (fechou === "hidden") achados.push({ tela, tipo: "rolagem-nao-restaurada", el: re.source });
      } catch { /* botão não abre modal */ }
    }
  }
  return achados;
};

for (const [nome, rota] of [["liberados-modais", "/regulacao?tab=LIBERADOS"], ["financeiro-modais", "/regulacao?tab=FINANCEIRO"], ["lista-modais", "/regulacao?tab=LISTA_ESPERA"]]) {
  for (const w of [1440, 1024, 390]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 } });
    await ctx.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
    const page = await ctx.newPage();
    await page.goto(`http://localhost:3000${rota}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(1800);
    const achados = await abrirModais(page, `${nome}@${w}`);
    if (achados.length) {
      problemas.push(...achados);
      console.log(`\n[${nome} @ ${w}] ${achados.length} achado(s) em modais`);
      for (const a of achados.slice(0, 10)) console.log(`   - ${a.tipo} ${a.el} ${a.valor}`);
    }
    await page.screenshot({ path: path.join(OUT, `${nome}-${w}.png`) });
    await ctx.close();
  }
}

// sidebar recolhido em 1440
for (const [nome, rota] of TELAS.slice(0, 4)) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await ctx.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
  const page = await ctx.newPage();
  await page.goto(`http://localhost:3000${rota}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  const btn = page.getByRole("button", { name: /recolher menu|expandir menu/i }).first();
  if (await btn.count()) {
    await btn.click();
    await page.waitForTimeout(1200);
    const achados = await inspecionar(page);
    if (achados.length) {
      problemas.push({ tela: `${nome} (sidebar recolhido)`, largura: 1440, achados });
      console.log(`\n[${nome} @ 1440 recolhido] ${achados.length} achado(s)`);
      for (const a of achados.slice(0, 12)) console.log(`   - ${a.tipo} ${a.el || ""} ${a.valor || ""}`);
    }
    await page.screenshot({ path: path.join(OUT, `${nome}-1440-recolhido.png`) });
  }
  await ctx.close();
}

await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$disconnect();
await browser.close();
fs.writeFileSync(path.join(OUT, "achados.json"), JSON.stringify(problemas, null, 2));
console.log(`\nTOTAL DE TELAS COM ACHADOS: ${problemas.length}`);
