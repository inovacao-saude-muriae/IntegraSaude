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
const dir = `${process.env.TEMP}/ccz-dashboard-filtros`; fs.mkdirSync(dir, { recursive: true });
let falhas = 0;
const ok = (c, m) => { console.log(`${c ? "OK  " : "FALHA"} ${m}`); if (!c) falhas++; };
const b = await chromium.launch();
for (const [w, h] of [[1920, 1080], [1440, 900], [1366, 768], [1280, 720], [768, 1024], [390, 844]]) {
  for (const recolhido of [false, true]) {
    const c = await b.newContext({ viewport: { width: w, height: h } });
    await c.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
    const p = await c.newPage();
    await p.goto("http://localhost:3000/ccz?tab=DASHBOARD", { waitUntil: "networkidle" });
    await p.waitForTimeout(2500);
    if (recolhido && w >= 1024) {
      await p.getByRole("button", { name: /Recolher menu|Expandir menu/ }).first().click().catch(() => {});
      await p.waitForTimeout(800);
    }
    const r = await p.evaluate(() => {
      const rect = (el) => (el ? el.getBoundingClientRect() : null);
      const ini = document.querySelector('input[aria-label="Data inicial do cadastro"]');
      const fim = document.querySelector('input[aria-label="Data final do cadastro"]');
      const bairro = document.querySelector("#dc-bairro");
      const ate = [...document.querySelectorAll("span")].find((s) => s.textContent.trim() === "até");
      const card = document.querySelector("form");
      const btn = (t) => [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === t);
      const ri = rect(ini), rf = rect(fim), rb = rect(bairro), ra = rect(ate), rc = rect(card);
      const doc = document.documentElement;
      return {
        ri, rf, rb, ra, rc,
        sobrepoeBairro: rf && rb
          ? rf.right > rb.left + 0.5 && rf.left < rb.right && rf.top < rb.bottom && rf.bottom > rb.top
          : false,
        datasInteiras: ri && rf ? ri.width >= 120 && rf.width >= 120 : false,
        ateCentralizado: ra ? Math.abs((ra.left + ra.right) / 2 - (ri.right + rf.left) / 2) < 3 : false,
        larguraCard: rc ? Math.round(rc.width) : 0,
        rolagemH: doc.scrollWidth > doc.clientWidth + 1,
        btnFiltrar: rect(btn("Filtrar")),
        btnLimpar: rect(btn("Limpar filtros")),
        estouros: [...document.querySelectorAll("form select, form input")].filter((e) => e.scrollWidth > e.clientWidth + 1).length,
        alturas: [...document.querySelectorAll("form select, form input[type=date]")].map((e) => Math.round(e.getBoundingClientRect().height)),
      };
    });
    const tag = `${w}x${h}${recolhido ? " recolhido" : ""}`;
    console.log(`\n[${tag}] card ${r.larguraCard}px | datas ${Math.round(r.ri?.width ?? 0)}px / ${Math.round(r.rf?.width ?? 0)}px`);
    ok(!r.sobrepoeBairro, `${tag}: período não invade Bairro`);
    ok(r.datasInteiras, `${tag}: dd/mm/aaaa e ícone visíveis`);
    ok(r.ateCentralizado, `${tag}: "até" centralizado`);
    ok(!r.rolagemH, `${tag}: sem rolagem horizontal na página`);
    ok(r.estouros === 0, `${tag}: nenhum campo com texto cortado`);
    ok(r.alturas.every((a) => a >= 38 && a <= 44), `${tag}: altura dos campos ~40px (${[...new Set(r.alturas)].join(",")})`);
    if (r.btnFiltrar && r.btnLimpar) {
      if (w > 700) ok(Math.abs(r.btnFiltrar.top - r.btnLimpar.top) < 2, `${tag}: botões alinhados`);
      if (w > 700) ok(r.btnFiltrar.left < r.btnLimpar.left, `${tag}: ordem Filtrar | Limpar filtros`);
      else ok(r.btnFiltrar.top < r.btnLimpar.top, `${tag}: Filtrar acima de Limpar (empilhados)`);
      ok(Math.abs(r.btnLimpar.right - (r.rc.right - 20)) < 30, `${tag}: botões à direita do card`);
    }
    await p.screenshot({ path: `${dir}/dashboard-${w}x${h}${recolhido ? "-recolhido" : ""}.png` });
    await c.close();
  }
}
await b.close(); await prisma.$disconnect();
console.log(`\nRESULTADO: ${falhas} FALHA(S)`);
