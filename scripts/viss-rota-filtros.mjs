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
const dir = `${process.env.TEMP}/rota-filtros`; fs.mkdirSync(dir, { recursive: true });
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
    await p.waitForTimeout(1500);
    await p.getByRole("button", { name: "Consultar Registros", exact: true }).click();
    await p.waitForTimeout(1500);
    if (recolhido) {
      await p.locator('button:has-text("Recolher menu")').click();
      await p.waitForTimeout(900);
    }
    const r = await p.evaluate(() => {
      const h4 = [...document.querySelectorAll("h4")].find((x) => x.innerText.trim().toLowerCase() === "filtros da consulta");
      const card = h4?.parentElement?.parentElement;
      const linhas = [...card.querySelectorAll("div")].filter((d) => d.querySelectorAll(":scope > div").length >= 4 && d.querySelector("label"));
      const campos = [...card.querySelectorAll("div")].filter((g) => g.querySelector(":scope > label") && g.querySelector(":scope > input, :scope > select")).map((g) => {
        const lab = g.querySelector("label");
        const inp = g.querySelector("input, select");
        const lr = lab.getBoundingClientRect(), ir = inp.getBoundingClientRect();
        return {
          rotulo: lab.innerText.trim(),
          rotuloCortado: lab.scrollWidth > lab.clientWidth + 1 || lr.height > 26,
          campo: Math.round(ir.width), altura: Math.round(ir.height),
          estoura: ir.right > card.getBoundingClientRect().right + 0.5 || ir.left < card.getBoundingClientRect().left - 0.5,
          gap: Math.round(ir.top - lr.bottom),
        };
      });
      const datas = [...card.querySelectorAll('input[type="date"]')].map((i) => ({
        w: Math.round(i.getBoundingClientRect().width),
        cortado: i.scrollWidth > i.clientWidth + 1,
      }));
      const botoes = [...card.querySelectorAll("button")].map((bt) => ({
        t: bt.innerText.trim(), w: Math.round(bt.getBoundingClientRect().width), h: Math.round(bt.getBoundingClientRect().height),
      }));
      return {
        cardW: Math.round(card.getBoundingClientRect().width),
        rolagem: card.scrollWidth > card.clientWidth + 1,
        linhasQtd: linhas.map((l) => l.querySelectorAll(":scope > div").length),
        campos, datas, botoes,
      };
    });
    const tag = `${w}x${h}${recolhido ? " recolhido" : ""}`;
    console.log(`\n[${tag}] card ${r.cardW}px | linhas ${JSON.stringify(r.linhasQtd)}`);
    ok(r.linhasQtd.includes(4) && r.linhasQtd.includes(5), `${tag}: linhas com 4 e 5 colunas`);
    ok(!r.rolagem, `${tag}: sem rolagem horizontal no painel`);
    ok(r.campos.every((c) => !c.rotuloCortado), `${tag}: nenhum rótulo cortado (${r.campos.filter((c) => c.rotuloCortado).map((c) => c.rotulo).join(",") || "-"})`);
    ok(r.campos.every((c) => !c.estoura), `${tag}: nenhum campo fora do container`);
    ok(r.campos.every((c) => c.altura >= 38 && c.altura <= 42), `${tag}: altura uniforme ~40px (${[...new Set(r.campos.map((c) => c.altura))]})`);
    ok(r.campos.every((c) => c.gap >= 4 && c.gap <= 8), `${tag}: gap rótulo/campo ~6px (${[...new Set(r.campos.map((c) => c.gap))]})`);
    if (w >= 1280) {
      const pac = r.campos.find((c) => c.rotulo === "Paciente").campo;
      const diag = r.campos.find((c) => c.rotulo === "Diagnóstico").campo;
      ok(pac > r.campos.find((c) => c.rotulo === "Demanda").campo, `${tag}: Paciente mais largo que Demanda (${pac} vs ${r.campos.find((c) => c.rotulo === "Demanda").campo})`);
      ok(diag >= r.campos.find((c) => c.rotulo === "Entrega").campo, `${tag}: Diagnóstico >= Entrega`);
      ok(r.datas.every((d) => !d.cortado && d.w >= 120), `${tag}: datas completas (${r.datas.map((d) => d.w)})`);
      ok(r.botoes.map((b) => b.t).join("|") === "Filtrar|Limpar filtros|Exportar Excel", `${tag}: ordem dos botões`);
      ok(r.botoes.every((b) => b.h === r.botoes[0].h), `${tag}: altura uniforme dos botões`);
    }
    await p.screenshot({ path: `${dir}/rota-filtros-${w}x${h}${recolhido ? "-recolhido" : ""}.png`, fullPage: false });
    await c.close();
  }
}
await b.close(); await prisma.$disconnect();
console.log(`\nRESULTADO: ${falhas} FALHA(S)`);
