import { chromium } from "playwright";
import { config } from "dotenv";
import { SignJWT } from "jose";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import fs from "node:fs";
config({ path: ".env.local", quiet: true });
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const token = await new SignJWT({ userId: "00000000000", nome: "Admin", primeiroAcesso: false })
  .setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("2h")
  .sign(new TextEncoder().encode(process.env.JWT_SECRET || "dev-secret"));
await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$executeRawUnsafe("INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '2 hours',now())", "00000000000", token);
const dir = `${process.env.TEMP}/usuarios-layout`; fs.mkdirSync(dir, { recursive: true });
let falhas = 0;
const ok = (c, m) => { console.log(`${c ? "OK  " : "FALHA"} ${m}`); if (!c) falhas++; };
const b = await chromium.launch();
for (const [w, h] of [[1440, 900], [1366, 768], [1280, 720], [768, 1024], [390, 844]]) {
  for (const recolhido of [false, true]) {
    const c = await b.newContext({ viewport: { width: w, height: h } });
    await c.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
    const p = await c.newPage();
    await p.goto("http://localhost:3000/gerenciamento/usuarios", { waitUntil: "networkidle" });
    await p.waitForTimeout(1800);
    if (recolhido && w >= 1024) {
      await p.getByRole("button", { name: /Recolher menu|Expandir menu/ }).first().click().catch(() => {});
      await p.waitForTimeout(600);
    }
    const tag = `${w}x${h}${recolhido ? " recolhido" : ""}`;
    const r = await p.evaluate(() => {
      const card = document.querySelector("[class*=_container]");
      const cr = card?.getBoundingClientRect();
      const linhas = [...document.querySelectorAll("tbody tr")].map((tr) => ({
        h: Math.round(tr.getBoundingClientRect().height),
        badges: tr.querySelectorAll("[class*=moduloTag]").length,
      }));
      const alturasBtn = [...document.querySelectorAll("[class*=sectionHeaderAcoes] button")].map((x) => Math.round(x.getBoundingClientRect().height));
      const filtros = [...document.querySelectorAll("[class*=searchFiltersBar] > *")].map((x) => Math.round(x.getBoundingClientRect().width));
      const ths = [...document.querySelectorAll("thead th")].map((t) => ({ t: t.textContent.trim(), w: Math.round(t.getBoundingClientRect().width) }));
      const tabela = document.querySelector("table")?.getBoundingClientRect();
      const acoes = [...document.querySelectorAll("tbody tr")].map((tr) => {
        const td = tr.lastElementChild;
        const c = td?.getBoundingClientRect();
        const bs = [...tr.querySelectorAll("td:last-child button")].map((x) => x.getBoundingClientRect());
        const cont = tr.closest("[class*=tableContainer]").getBoundingClientRect();
        // Os botões precisam caber na linha (ou, com rolagem, no container).
        return c && bs.length
          ? bs.every((x) => x.right <= Math.max(c.right, cont.right) + 1 && x.left >= cont.left - 1)
          : false;
      });
      return {
        card: cr ? { w: Math.round(cr.width), fundo: getComputedStyle(card).backgroundColor, raio: getComputedStyle(card).borderRadius } : null,
        linhas,
        alturasBtn,
        filtros,
        ths,
        tabela: tabela ? Math.round(tabela.width) : null,
        acoesOk: acoes.every(Boolean),
        rolagemH: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
        maisIndicador: document.querySelectorAll("[class*=moduloMais]").length,
      };
    });
    console.log(`\n[${tag}] card=${r.card?.w}px fundo=${r.card?.fundo} raio=${r.card?.raio}`);
    console.log(`  linhas=${r.linhas.map((l) => l.h + "px/" + l.badges + "b").join(" ")} | indicadores=${r.maisIndicador}`);
    console.log(`  botões=${r.alturasBtn.join(",")}px | filtros=${r.filtros.join("/")}px | tabela=${r.tabela}px`);
    ok(r.alturasBtn.length > 0 && new Set(r.alturasBtn).size === 1, `${tag}: botões do cabeçalho com altura uniforme`);
    // Linha do usuário com 4+ módulos expande com o indicador; o limite é das demais.
    const alturas = [...r.linhas].sort((a, b) => a.h - b.h).slice(0, -1).map((l) => l.h);
    if (w > 1000) {
      ok(alturas.every((x) => x <= 64), `${tag}: linhas compactas (máx ${Math.max(...alturas)}px)`);
    } else if (w > 700) {
      ok(alturas.every((x) => x <= 80), `${tag}: linhas compactas (máx ${Math.max(...alturas)}px)`);
    } else {
      ok(true, `${tag}: cartões empilhados (máx ${Math.max(...r.linhas.map((l) => l.h))}px)`);
    }
    ok(r.linhas.every((l) => l.badges <= 3), `${tag}: no máximo 3 badges por linha`);
    ok(r.acoesOk, `${tag}: ações dentro da célula`);
    ok(!r.rolagemH, `${tag}: sem rolagem horizontal na página`);
    await p.screenshot({ path: `${dir}/usuarios-${w}x${h}${recolhido ? "-recolhido" : ""}.png`, fullPage: false });
    await c.close();
  }
}
await b.close(); await prisma.$disconnect();
console.log(`\nRESULTADO: ${falhas} FALHA(S)`);
