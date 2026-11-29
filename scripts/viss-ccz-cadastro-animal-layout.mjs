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
const dir = `${process.env.TEMP}/ccz-cadastro-animal`; fs.mkdirSync(dir, { recursive: true });
let falhas = 0;
const ok = (c, m) => { console.log(`${c ? "OK  " : "FALHA"} ${m}`); if (!c) falhas++; };
const b = await chromium.launch();
for (const [w, h] of [[1440, 900], [1366, 768], [1280, 720], [768, 1024], [390, 844]]) {
  for (const recolhido of [false, true]) {
    const c = await b.newContext({ viewport: { width: w, height: h } });
    await c.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
    const p = await c.newPage();
    await p.goto("http://localhost:3000/ccz?tab=ANIMAIS", { waitUntil: "networkidle" });
    await p.waitForTimeout(2200);
    if (recolhido && w >= 1024) {
      await p.getByRole("button", { name: /Recolher menu|Expandir menu/ }).first().click().catch(() => {});
      await p.waitForTimeout(700);
    }
    const r = await p.evaluate(() => {
      const q = (label) => {
        const l = [...document.querySelectorAll("label")].find((x) => x.textContent.trim() === label);
        return l ? l.parentElement.getBoundingClientRect() : null;
      };
      const campos = ["Id do animal *", "Nome do Animal", "Idade", "Espécie *", "Sexo *", "Porte *", "Raça/Pelagem", "Possui identificação?", "Situação"].map((n) => ({ n, r: q(n) }));
      const alturas = [...document.querySelectorAll("input[type=text], select")].map((e) => Math.round(e.getBoundingClientRect().height)).filter((x) => x > 0);
      const foto = document.querySelector("img[alt='Pré-visualização do animal'], div");
      const btn = [...document.querySelectorAll("label")].find((l) => l.textContent.trim() === "Escolher arquivo");
      const fileNativo = [...document.querySelectorAll("input[type=file]")].map((i) => Math.round(i.getBoundingClientRect().width));
      return {
        campos,
        alturas: [...new Set(alturas)],
        btn: btn ? btn.getBoundingClientRect() : null,
        fileNativo,
        rolagemH: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
        estouro: [...document.querySelectorAll("input, select")].some((e) => {
          const p = e.closest("div");
          return e.scrollWidth > e.clientWidth + 1 || (p && e.getBoundingClientRect().right > p.getBoundingClientRect().right + 1);
        }),
      };
    });
    const tag = `${w}x${h}${recolhido ? " recolhido" : ""}`;
    const rs = r.campos.map((c) => c.r).filter(Boolean);
    let sobreposicoes = [];
    for (let i = 0; i < rs.length; i++) {
      for (let j = i + 1; j < rs.length; j++) {
        const a = rs[i], bb = rs[j];
        if (a.left < bb.right - 1 && bb.left < a.right - 1 && a.top < bb.bottom - 1 && bb.top < a.bottom - 1) {
          sobreposicoes.push([i, j]);
        }
      }
    }
    const linha = (nomes) => nomes.map((n) => r.campos.find((x) => x.n === n)?.r).filter(Boolean);
    const mesmaLinha = (nomes) => {
      const rs = linha(nomes);
      return rs.length === nomes.length && rs.every((x) => Math.abs(x.top - rs[0].top) < 2);
    };
    const larguras = (nomes) => linha(nomes).map((x) => Math.round(x.width));
    console.log(`\n[${tag}] alturas ${r.alturas.join(",")}px`);
    if (w > 900) {
      ok(mesmaLinha(["Id do animal *", "Nome do Animal", "Idade"]), `${tag}: linha 1 alinhada`);
      const l1 = larguras(["Id do animal *", "Nome do Animal", "Idade"]);
      ok(l1.length === 3 && l1[1] > l1[0] && l1[1] > l1[2], `${tag}: Nome mais largo (${l1.join("/")})`);
      ok(mesmaLinha(["Espécie *", "Sexo *", "Porte *"]), `${tag}: linha 2 alinhada`);
      ok(mesmaLinha(["Raça/Pelagem", "Possui identificação?", "Situação"]), `${tag}: linha 3 alinhada`);
    } else if (w > 900) {
      ok(mesmaLinha(["Espécie *", "Sexo *", "Porte *"]), `${tag}: linha 2 alinhada`);
    } else if (w > 560) {
      // Tablet: duas colunas equilibradas, sem sobreposição
      const l2 = larguras(["Espécie *", "Sexo *"]);
      ok(l2.length === 2 && Math.abs(l2[0] - l2[1]) < 2, `${tag}: duas colunas equilibradas (${l2.join("/")})`);
      ok(sobreposicoes.length === 0, `${tag}: campos sem sobreposição`);
    } else {
      // Mobile: empilhado, porém sem sobreposição entre campos
      ok(sobreposicoes.length === 0, `${tag}: campos empilhados sem sobreposição`);
    }
    ok(r.alturas.every((a) => a === 40), `${tag}: campos com 40px`);
    ok(r.btn && Math.round(r.btn.height) === 40, `${tag}: botão Escolher arquivo 40px`);
    ok(r.fileNativo.every((x) => x <= 1), `${tag}: input de arquivo não nativo visível`);
    ok(!r.rolagemH, `${tag}: sem rolagem horizontal`);
    ok(!r.estouro, `${tag}: nenhum campo estourando o container`);
    await p.screenshot({ path: `${dir}/animais-${w}x${h}${recolhido ? "-recolhido" : ""}.png` });
    await c.close();
  }
}
await b.close(); await prisma.$disconnect();
console.log(`\nRESULTADO: ${falhas} FALHA(S)`);
