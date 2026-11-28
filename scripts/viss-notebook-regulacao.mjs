// Validação de notebook (1366x768, 1280x720, 1440x900) nas telas do módulo Regulação.
import { chromium } from "playwright";
import { config } from "dotenv";
import { SignJWT } from "jose";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import fs from "fs";
import path from "path";

config({ path: ".env.local", quiet: true });
const OUT = path.join(process.env.TEMP || ".", "notebook-regulacao");
fs.mkdirSync(OUT, { recursive: true });
let falhas = 0;
const teste = (c, t) => { if (!c) falhas += 1; console.log(`${c ? "OK  " : "FALHA"} ${t}`); };

const RES = [[1366, 768], [1280, 720], [1440, 900]];
const TELAS = [
  ["dashboard", "/regulacao?tab=DASHBOARD"],
  ["fila", "/regulacao?tab=LISTA_ESPERA"],
  ["liberados", "/regulacao?tab=LIBERADOS"],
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

for (const [w, h] of RES) {
  for (const [nome, rota] of TELAS) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    await ctx.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
    const page = await ctx.newPage();
    await page.goto(`http://localhost:3000${rota}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(2200);
    const r = await page.evaluate(() => {
      const vw = document.documentElement.clientWidth;
      const main = document.querySelector("main");
      const mr = main.getBoundingClientRect();
      const fora = [];
      for (const el of document.querySelectorAll("main *")) {
        const s = getComputedStyle(el);
        if (s.display === "none" || s.visibility === "hidden") continue;
        if (["SCRIPT", "STYLE", "SVG", "PATH", "G", "TEXT", "TSPAN"].includes(el.tagName)) continue;
        const b = el.getBoundingClientRect();
        if (b.width === 0) continue;
        if (b.right > mr.right + 2) fora.push(el.tagName + "." + String(el.className).split(" ")[0]);
      }
      const datas = [...document.querySelectorAll('main input[type="date"]')].map((i) => Math.round(i.getBoundingClientRect().width));
      const selects = [...document.querySelectorAll("main select")].map((i) => Math.round(i.getBoundingClientRect().width));
      const tabelas = [...document.querySelectorAll("main table")].map((t) => {
        const c = t.parentElement;
        return { tabela: Math.round(t.scrollWidth), container: Math.round(c.clientWidth), overflowX: getComputedStyle(c).overflowX };
      });
      return {
        rolagemPagina: document.documentElement.scrollWidth - vw,
        fora: [...new Set(fora)].slice(0, 6),
        datasMin: datas.length ? Math.min(...datas) : null,
        selectsMin: selects.length ? Math.min(...selects) : null,
        tabelas,
      };
    });
    console.log(`\n[${nome} @ ${w}x${h}]`);
    teste(r.rolagemPagina <= 2, `Sem rolagem horizontal na página (${r.rolagemPagina}px)`);
    teste(r.fora.length === 0, `Nenhum elemento fora do container ${r.fora.length ? JSON.stringify(r.fora) : ""}`);
    if (r.datasMin !== null) teste(r.datasMin >= 118, `Campos de data com largura suficiente (mín. ${r.datasMin}px)`);
    if (r.selectsMin !== null) teste(r.selectsMin >= 90, `Selects sem compressão (mín. ${r.selectsMin}px)`);
    for (const t of r.tabelas) {
      teste(
        t.tabela <= t.container + 2 || ["auto", "scroll"].includes(t.overflowX),
        `Tabela ${t.tabela}px dentro do container ${t.container}px (overflow-x: ${t.overflowX})`,
      );
    }
    await page.screenshot({ path: path.join(OUT, `${nome}-${w}x${h}.png`), fullPage: false });
    await ctx.close();
  }
}

await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$disconnect();
await browser.close();
console.log(`\nRESULTADO: ${falhas} FALHA(S)`);
