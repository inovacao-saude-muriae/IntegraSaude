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
const dir = `${process.env.TEMP}/rota-container-principal`; fs.mkdirSync(dir, { recursive: true });
let falhas = 0;
const ok = (c, m) => { console.log(`${c ? "OK  " : "FALHA"} ${m}`); if (!c) falhas++; };
const b = await chromium.launch();
for (const [w, h] of [[1280, 720], [1366, 768], [1440, 900], [390, 844]]) {
  for (const recolhido of [false, true]) {
    if (w === 390 && recolhido) continue;
    const c = await b.newContext({ viewport: { width: w, height: h } });
    await c.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
    const p = await c.newPage();
    await p.goto("http://localhost:3000/camara-tecnica/processos-administrativos/rota", { waitUntil: "networkidle" });
    await p.waitForTimeout(1600);
    if (recolhido) { await p.locator('button:has-text("Recolher menu")').click(); await p.waitForTimeout(800); }
    const medir = () => p.evaluate(() => {
      const abas = document.querySelector(".paginaAbas");
      const card = abas?.parentElement;
      const cs = getComputedStyle(card);
      const form = card.querySelector("form");
      const filtros = [...card.querySelectorAll("h4")].find((x) => /filtros da consulta/i.test(x.innerText));
      return {
        abasDentro: card.contains(abas),
        umContainer: card.tagName + "." + card.className,
        fundo: cs.backgroundColor, raio: cs.borderTopLeftRadius, sombra: cs.boxShadow !== "none",
        padding: cs.paddingTop, gap: cs.rowGap,
        gapAbasConteudo: form ? Math.round(form.getBoundingClientRect().top - abas.getBoundingClientRect().bottom) : null,
        formDentro: form ? card.contains(form) : null,
        filtrosDentro: filtros ? card.contains(filtros) : null,
        estoura: card.scrollWidth > card.clientWidth + 1,
        largura: Math.round(card.getBoundingClientRect().width),
        filhosDiretos: card.children.length,
      };
    });
    const tag = `${w}x${h}${recolhido ? " recolhido" : ""}`;
    let r = await medir();
    console.log(`\n[${tag}] ${r.umContainer} ${r.largura}px | filhos diretos ${r.filhosDiretos}`);
    ok(r.abasDentro, `${tag}: abas dentro do container`);
    ok(r.fundo === "rgb(255, 255, 255)" && r.raio !== "0px" && r.sombra, `${tag}: fundo branco, cantos e sombra`);
    ok(parseFloat(r.padding) >= (w <= 640 ? 14 : 20), `${tag}: padding ${r.padding}`);
    ok(r.formDentro === true, `${tag}: formulário de Novo Registro dentro do container`);
    ok(r.gapAbasConteudo >= 16, `${tag}: respiro abas→conteúdo (${r.gapAbasConteudo}px)`);
    ok(!r.estoura, `${tag}: nada ultrapassa as bordas`);
    await p.screenshot({ path: `${dir}/novo-${w}x${h}${recolhido ? "-recolhido" : ""}.png` });
    // Troca de aba
    await p.getByRole("button", { name: "Consultar Registros", exact: true }).click();
    await p.waitForTimeout(1200);
    r = await medir();
    ok(r.filtrosDentro === true, `${tag}: painel de filtros dentro do container`);
    ok(r.abasDentro && !r.estoura, `${tag}: troca de aba mantém tudo no container`);
    await p.screenshot({ path: `${dir}/consultar-${w}x${h}${recolhido ? "-recolhido" : ""}.png` });
    await p.getByRole("button", { name: "Novo Registro", exact: true }).click();
    await p.waitForTimeout(900);
    const voltou = await p.evaluate(() => !!document.querySelector("form"));
    ok(voltou, `${tag}: volta para Novo Registro`);
    await c.close();
  }
}
await b.close(); await prisma.$disconnect();
console.log(`\nRESULTADO: ${falhas} FALHA(S)`);
