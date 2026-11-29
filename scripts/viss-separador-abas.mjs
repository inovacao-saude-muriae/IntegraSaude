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
const dir = `${process.env.TEMP}/separador-abas`; fs.mkdirSync(dir, { recursive: true });
let falhas = 0;
const ok = (c, m) => { console.log(`${c ? "OK  " : "FALHA"} ${m}`); if (!c) falhas++; };
const PAGINAS = [
  ["/camara-tecnica/processos-administrativos/rota", "Rota"],
  ["/camara-tecnica/farmacia-judicial?tab=PACIENTES", "Farmacia Novo Processo"],
  ["/camara-tecnica/processos", "Processos Judiciais"],
  ["/junta-reguladora?tab=CADASTRO", "Junta Novo Pedido"],
  ["/junta-reguladora?tab=SERVICOS", "Junta Servicos"],
  ["/ccz?tab=ANIMAIS", "CCZ Animais"],
  ["/ccz?tab=ZOONOSES&subTab=LEISHMANIOSE", "CCZ Leishmaniose"],
  ["/gerenciamento/relatorios", "Relatórios Gerais"],
];
const b = await chromium.launch();
for (const [w, h] of [[1366, 768], [1280, 720], [390, 844]]) {
  const c = await b.newContext({ viewport: { width: w, height: h } });
  await c.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
  const p = await c.newPage();
  for (const [rota, nome] of PAGINAS) {
    await p.goto(`http://localhost:3000${rota}`, { waitUntil: "networkidle" });
    await p.waitForTimeout(1500);
    const r = await p.evaluate(() => {
      const abas = [...document.querySelectorAll(".paginaAbas")];
      const titulo = (document.querySelector("header")?.innerText || "")
        .split("\n").map((t) => t.trim())[1] || "";
      return {
        titulo,
        qtd: abas.length,
        infos: abas.map((a) => {
          const cs = getComputedStyle(a);
          const pai = a.parentElement.getBoundingClientRect();
          return {
            borda: cs.borderBottomWidth + " " + cs.borderBottomStyle + " " + cs.borderBottomColor,
            padding: cs.paddingBottom,
            largura: Math.round(a.getBoundingClientRect().width),
            paiLargura: Math.round(pai.width),
            estoura: a.getBoundingClientRect().right > pai.right + 1 || a.scrollWidth > a.clientWidth + 1,
            margin: cs.marginBottom,
          };
        }),
      };
    });
    const tag = `${nome} ${w}x${h}`;
    if (r.qtd === 0) { console.log(`--   ${tag}: sem abas`); continue; }
    console.log(`\n[${tag}] título "${r.titulo}" | abas: ${r.qtd}`);
    ok(r.infos.every((i) => i.borda === "1px solid rgb(226, 232, 240)"), `${tag}: separador 1px #e2e8f0`);
    ok(r.infos.every((i) => i.padding === "16px"), `${tag}: padding inferior 16px`);
    ok(r.infos.every((i) => !i.estoura), `${tag}: separador não ultrapassa a borda`);
    if (rota.includes("processos-administrativos")) {
      ok(r.titulo === "Processos Administrativos", `${tag}: título correto ("${r.titulo}")`);
    }
    if (rota.includes("farmacia-judicial")) {
      ok(r.titulo === "Farmácia Judicial", `${tag}: título da Farmácia preservado ("${r.titulo}")`);
    }
    await p.screenshot({ path: `${dir}/${nome.replace(/[^\w]+/g, "-")}-${w}x${h}.png` });
  }
  await c.close();
}
await b.close(); await prisma.$disconnect();
console.log(`\nRESULTADO: ${falhas} FALHA(S)`);
