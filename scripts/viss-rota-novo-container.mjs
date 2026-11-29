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
const dir = `${process.env.TEMP}/rota-novo-container`; fs.mkdirSync(dir, { recursive: true });
let falhas = 0;
const ok = (c, m) => { console.log(`${c ? "OK  " : "FALHA"} ${m}`); if (!c) falhas++; };
const b = await chromium.launch();
for (const [w, h] of [[1280, 720], [1366, 768], [1440, 900], [390, 844]]) {
  const c = await b.newContext({ viewport: { width: w, height: h } });
  await c.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
  const p = await c.newPage();
  await p.goto("http://localhost:3000/camara-tecnica/processos-administrativos/rota", { waitUntil: "networkidle" });
  await p.waitForTimeout(1800);
  const r = await p.evaluate(() => {
    const abas = document.querySelector(".paginaAbas");
    const form = document.querySelector("form");
    const card = form?.firstElementChild;
    const cs = getComputedStyle(card);
    const ar = abas.getBoundingClientRect(), cr = card.getBoundingClientRect();
    const secoes = [...card.querySelectorAll("h3, h2, h4")].map((x) => x.innerText.trim()).filter((t) => /^\d\./.test(t));
    const temPaciente = /identifica[çc][ãa]o do paciente/i.test(card.innerText);
    const chaves = [...card.querySelectorAll("*")].filter((x) => x.children.length === 0 && /^\d\./.test(x.textContent.trim())).map((x) => x.tagName + ":" + x.textContent.trim());
    const botoes = [...card.querySelectorAll("button")].map((bt) => bt.innerText.trim()).filter((t) => /Limpar|Salvar/.test(t));
    return {
      abasForaDoCard: !card.contains(abas),
      fundo: cs.backgroundColor, borda: cs.borderTopWidth + " " + cs.borderTopColor,
      raio: cs.borderTopLeftRadius, sombra: cs.boxShadow !== "none", padding: cs.paddingTop,
      gapAbasCard: Math.round(cr.top - ar.bottom),
      larguraIgual: Math.abs(cr.width - ar.width) < 2,
      secoes, temPaciente, botoes, chaves,
      estoura: card.scrollWidth > card.clientWidth + 1,
    };
  });
  const tag = `${w}x${h}`;
  console.log(`\n[${tag}] abas→card ${r.gapAbasCard}px | seções: ${r.secoes.join(" / ")} | paciente: ${r.temPaciente}`);
  ok(r.abasForaDoCard, `${tag}: abas fora do container`);
  ok(r.fundo === "rgb(255, 255, 255)", `${tag}: fundo branco (${r.fundo})`);
  ok(r.raio !== "0px", `${tag}: cantos arredondados (${r.raio})`);
  ok(r.sombra, `${tag}: sombra discreta`);
  ok(parseFloat(r.padding) >= (w <= 640 ? 14 : 20), `${tag}: padding interno ${r.padding}`);
  ok(r.gapAbasCard >= 16, `${tag}: respiro entre abas e container (${r.gapAbasCard}px)`);
  ok(r.larguraIgual, `${tag}: largura alinhada às abas`);
  ok(r.secoes.length === 4 && r.temPaciente, `${tag}: 4 blocos dentro do card (${r.secoes.length})`);
  ok(r.botoes.join("|") === "Limpar|Salvar Registro", `${tag}: botões finais dentro do card`);
  ok(!r.estoura, `${tag}: conteúdo não estoura o container`);
  await p.screenshot({ path: `${dir}/rota-novo-${w}x${h}.png` });
  await c.close();
}
await b.close(); await prisma.$disconnect();
console.log(`\nRESULTADO: ${falhas} FALHA(S)`);
