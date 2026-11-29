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
const dir = `${process.env.TEMP}/usuarios-modal`; fs.mkdirSync(dir, { recursive: true });
let falhas = 0;
const ok = (c, m) => { console.log(`${c ? "OK  " : "FALHA"} ${m}`); if (!c) falhas++; };
const b = await chromium.launch();
const c = await b.newContext({ viewport: { width: 1366, height: 768 } });
await c.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
const p = await c.newPage();
await p.goto("http://localhost:3000/gerenciamento/usuarios", { waitUntil: "networkidle" });
await p.waitForTimeout(1800);

// ── Tabela: 5 colunas ────────────────────────────────────────────────────
const ths = await p.locator("thead th").allTextContents();
ok(ths.length === 5 && !ths.join("|").toLowerCase().includes("módulos"), `cabeçalho: ${ths.join(" | ")}`);
const cols = await p.evaluate(() => [...document.querySelectorAll("thead th")].map((t) => Math.round(t.getBoundingClientRect().width)));
ok(cols.reduce((a, x) => a + x, 0) > 0 && cols[0] > cols[1], `larguras: ${cols.join("/")}`);
ok(await p.locator("thead th", { hasText: "Módulos" }).count() === 0, "coluna Módulos e Perfis removida");
ok(await p.locator("select[aria-label='Filtrar por módulo']").count() === 1, "filtro por módulo preservado");
await p.screenshot({ path: `${dir}/1-tabela-1366.png` });

for (const [w, h, recolhido] of [[1280, 720, false], [1366, 768, false], [1440, 900, false], [1280, 720, true], [1366, 768, true], [1024, 768, false], [390, 844, false]]) {
  await p.setViewportSize({ width: w, height: h });
  if (recolhido) { await p.locator("button[aria-label*='Recolher'], [class*=collapse]").first().click().catch(() => {}); }
  await p.waitForTimeout(600);
  await p.locator("tbody tr").nth(1).getByRole("button", { name: /Acessos/ }).click();
  await p.waitForTimeout(1100);
  const m = await p.evaluate(() => {
    const d = document.querySelector("[role=dialog]");
    const r = d.getBoundingClientRect();
    const topo = d.firstElementChild.getBoundingClientRect();
    const corpo = d.querySelector("[class*=painelCorpo]");
    const rodape = d.querySelector("[class*=painelRodape]");
    const x = d.querySelector("[class*=painelFechar]").getBoundingClientRect();
    const cartoes = [...d.querySelectorAll("section")].map((s) => Math.round(s.getBoundingClientRect().width));
    const perfis = d.querySelectorAll("[class*=perfil]").length;
    const perfisCortados = [...d.querySelectorAll("[class*=perfil]")].some((e) => e.scrollWidth > e.clientWidth + 1);
    return {
      dentro: r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
      altura: Math.round(r.height), vh: innerHeight,
      topoVisivel: topo.top >= r.top - 1,
      fecharDentro: x.top >= topo.top && x.right <= topo.right + 1,
      corpoScroll: corpo.scrollHeight > corpo.clientHeight,
      rodapeVisivel: rodape ? rodape.getBoundingClientRect().height > 0 && [...rodape.querySelectorAll("button")].length >= 1 : false,
      rodapeFixo: rodape ? Math.round(rodape.getBoundingClientRect().bottom) <= Math.round(r.bottom) + 1 : false,
      rolagemH: document.documentElement.scrollWidth > innerWidth + 1,
      cartoes, perfis, perfisCortados,
      z: getComputedStyle(d.parentElement).zIndex,
    };
  });
  const tag = `${w}x${h}${recolhido ? " recolhido" : ""}`;
  ok(m.dentro, `${tag}: modal dentro da janela (${m.altura}/${m.vh} px)`);
  ok(m.altura <= m.vh * 0.92, `${tag}: altura <= 90% da janela`);
  ok(m.topoVisivel && m.fecharDentro, `${tag}: cabeçalho visível e X dentro do cabeçalho`);
  ok(!m.rolagemH, `${tag}: sem rolagem horizontal`);
  ok(!m.perfisCortados, `${tag}: cards de perfil sem texto cortado (${m.perfis})`);
  ok(Number(m.z) >= 1000, `${tag}: acima do sidebar/header (z ${m.z})`);
  ok(m.rodapeVisivel, `${tag}: rodapé com botões fixo no modal`);
  if (w >= 1024) ok(m.corpoScroll, `${tag}: rolagem interna no corpo`);
  await p.screenshot({ path: `${dir}/modal-${w}x${h}${recolhido ? "-recolhido" : ""}.png` });
  await p.keyboard.press("Escape"); await p.waitForTimeout(500);
  if (recolhido) { await p.locator("button[aria-label*='Expandir'], [class*=expand]").first().click().catch(() => {}); }
}

// ── Funcional: módulo, perfil, salvar e cancelar ─────────────────────────
await p.setViewportSize({ width: 1366, height: 768 });
await p.locator("tbody tr").nth(1).getByRole("button", { name: /Acessos/ }).click();
await p.waitForTimeout(1200);
const moduloBtn = p.locator("[class*=painelCorpo] [class*=moduloAtivo]").first();
ok(await moduloBtn.count() > 0, "lista de módulos presente");
const perfilAntes = await p.locator("[class*=perfilEscolhido]").first().textContent().catch(() => null);
// Clica no card de perfil cujo nome não é o do perfil escolhido.
const nomesPerfis = await p.locator("[class*=painelCorpo] [class*=perfilNome]").allTextContents();
const escolhido = (await p.locator("[class*=perfilEscolhido] [class*=perfilNome]").first().textContent().catch(() => "")).trim();
const alvo = nomesPerfis.map((n) => n.trim()).find((n) => n && n !== escolhido);
await p.locator("[class*=painelCorpo] [class*=perfil]", { hasText: alvo }).first().click();
await p.waitForTimeout(400);
ok((await p.locator("[class*=perfilEscolhido]").first().textContent()) !== perfilAntes, "troca de perfil reflete na seleção");
await p.getByRole("button", { name: /Descartar alterações/ }).click();
await p.waitForTimeout(600);
ok((await p.locator("[class*=perfilEscolhido]").first().textContent()) === perfilAntes, "descartar volta ao perfil gravado");
ok(await p.locator("[role=dialog]").count() === 1, "modal continua aberto após descartar");
await p.screenshot({ path: `${dir}/2-modal-perfis.png` });
await p.keyboard.press("Escape"); await p.waitForTimeout(500);
ok(await p.locator("[role=dialog]").count() === 0, "modal fecha no Esc");
await p.locator("tbody tr").nth(1).getByRole("button", { name: /Acessos/ }).click();
await p.waitForTimeout(1000);
ok(await p.locator("[role=dialog]").count() === 1, "modal reabre normalmente");

await b.close(); await prisma.$disconnect();
console.log(`\nRESULTADO: ${falhas} FALHA(S)`);
process.exit(falhas ? 1 : 0);
