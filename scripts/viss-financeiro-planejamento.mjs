// Tabela "Planejamento Mensal por Cidade" (Regulação > Financeiro): 3 cidades,
// 12 meses e Total dentro do container, sem rolagem horizontal em notebook.
import { chromium } from "playwright";
import { config } from "dotenv";
import { SignJWT } from "jose";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import fs from "fs";
import path from "path";

config({ path: ".env.local", quiet: true });
const OUT = path.join(process.env.TEMP || ".", "financeiro-planejamento");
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
for (const [w, h] of [[1280, 720], [1366, 768], [1440, 900], [1920, 1080]]) {
  for (const recolhido of [false, true]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    await ctx.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
    const page = await ctx.newPage();
    await page.goto("http://localhost:3000/regulacao?tab=FINANCEIRO", { waitUntil: "networkidle" });
    await page.waitForTimeout(2000);
    if (recolhido) {
      const btn = page.locator("button", { hasText: "Recolher menu" });
      if (await btn.count()) { await btn.first().click(); await page.waitForTimeout(700); }
    }
    const r = await page.evaluate(() => {
      const titulo = [...document.querySelectorAll("h3")].find((x) => x.innerText.includes("Planejamento Mensal"));
      if (!titulo) return { semTabela: true };
      const card = titulo.closest("div").parentElement.parentElement;
      const t = card.querySelector("table");
      const wrap = t.parentElement;
      const ths = [...t.querySelectorAll("thead th")].map((th) => th.innerText.trim());
      const meses = ths.filter((x) => /^[A-Z][a-z]{2}$/.test(x));
      const inputs = [...t.querySelectorAll('tbody input[type="number"]')];
      const larguras = inputs.map((i) => Math.round(i.getBoundingClientRect().width));
      const estouro = inputs.filter((i) => i.scrollWidth > i.clientWidth + 1).length;
      const tdEstouro = [...t.querySelectorAll("tbody td, tfoot td")].filter((td) => td.scrollWidth > td.clientWidth + 1).length;
      const total = t.querySelector("tfoot tr td:last-child")?.innerText.trim();
      return {
        ths, meses: meses.length,
        cidades: [...t.querySelectorAll("tbody tr")].length,
        tabela: Math.round(t.getBoundingClientRect().width),
        container: Math.round(wrap.clientWidth),
        rolavel: t.scrollWidth > wrap.clientWidth + 1,
        overflowX: getComputedStyle(wrap).overflowX,
        rolagemPagina: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        inputMin: larguras.length ? Math.min(...larguras) : null,
        inputEstouro: estouro, tdEstouro, total,
        colunas: ths.length,
      };
    });
    const tag = `${w}x${h}${recolhido ? " (recolhido)" : ""}`;
    console.log(`\n[${tag}]`);
    if (r.semTabela) { teste(false, "Tabela não encontrada"); await ctx.close(); continue; }
    teste(r.meses === 12, `12 meses visíveis (${r.meses})`);
    teste(r.cidades === 3, `3 cidades (${r.cidades})`);
    teste(r.ths[r.ths.length - 1] === "TOTAL", `Coluna Total presente (${r.ths.slice(0, 2).join(",")} ... ${r.ths[r.ths.length - 1]})`);
    teste(!r.rolavel && r.tabela <= r.container + 2, `Sem rolagem horizontal (tabela ${r.tabela}px / container ${r.container}px)`);
    teste(r.rolagemPagina <= 2, `Sem rolagem na página (${r.rolagemPagina}px)`);
    teste(r.inputMin === null || r.inputMin >= 44, `Inputs editáveis cabem na coluna (mín. ${r.inputMin}px)`);
    teste(r.inputEstouro === 0 && r.tdEstouro === 0, `Nenhum valor cortado (inputs ${r.inputEstouro}, células ${r.tdEstouro})`);
    teste(/R\$/.test(r.total || ""), `Total do ano exibido (${r.total})`);
    const tb = await page.evaluate(() => {
      const titulo = [...document.querySelectorAll("h3")].find((x) => x.innerText.includes("Planejamento Mensal"));
      const card = titulo.closest("div").parentElement.parentElement;
      card.scrollIntoView({ block: "center" });
      const rc = card.getBoundingClientRect();
      return { x: Math.max(0, Math.round(rc.left)), y: Math.max(0, Math.round(rc.top)), width: Math.round(rc.width), height: Math.round(rc.height) };
    });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, `planejamento-${w}x${h}${recolhido ? "-recolhido" : ""}.png`), clip: tb });
    await ctx.close();
  }
}
await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$disconnect();
await browser.close();
console.log(`\nRESULTADO: ${falhas} FALHA(S)`);
