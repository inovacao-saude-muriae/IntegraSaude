// Estoque da Farmácia Judicial: paginação de 20 medicamentos por página.
import { chromium } from "playwright";
import { config } from "dotenv";
import { SignJWT } from "jose";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import fs from "fs";
import path from "path";

config({ path: ".env.local", quiet: true });
const OUT = path.join(process.env.TEMP || ".", "farmacia-estoque-paginacao");
fs.mkdirSync(OUT, { recursive: true });
let falhas = 0;
const teste = (c, t) => { if (!c) falhas += 1; console.log(`${c ? "OK  " : "FALHA"} ${t}`); };

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const token = await new SignJWT({ userId: "00000000000", nome: "Administrador IntegraSaúde", primeiroAcesso: false })
  .setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("3h")
  .sign(new TextEncoder().encode(process.env.JWT_SECRET || "dev-secret"));
await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$executeRawUnsafe("INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '3 hours',now())", "00000000000", token);

// total consolidado no PostgreSQL (mesma regra da tela: medicamentos ativos)
const [{ total }] = await prisma.$queryRawUnsafe(
  "SELECT count(*)::int AS total FROM public.farmacia_medicamentos WHERE ativo = true",
);
const totalPaginas = Math.ceil(total / 20);
console.log(`Banco: ${total} medicamentos ativos -> ${totalPaginas} páginas`);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
await ctx.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
const page = await ctx.newPage();
await page.goto("http://localhost:3000/camara-tecnica/farmacia-judicial?tab=ESTOQUE", { waitUntil: "networkidle" });
await page.waitForTimeout(2500);

const linhas = () => page.evaluate(() => {
  const t = [...document.querySelectorAll("table")].find((x) => x.innerText.includes("Qtd. em estoque"));
  if (!t) return null;
  // o nome se repete com concentrações diferentes: a chave do registro é nome + concentração
  return [...t.querySelectorAll("tbody tr")].map((tr) =>
    `${tr.children[0]?.innerText.trim()} | ${tr.children[1]?.innerText.trim()}`,
  );
});
const info = () => page.evaluate(() => {
  const el = document.querySelector('[class*="paginationInfo"]');
  return el ? el.innerText.replace(/\s+/g, " ").trim() : null;
});

const p1 = await linhas();
teste(p1 && p1.length === 20, `Página 1 com 20 medicamentos (${p1 ? p1.length : "sem tabela"})`);
teste(new Set(p1).size === p1.length, "Sem medicamentos repetidos na página 1");
const info1 = await info();
teste(/Exibindo\s*1\s*a\s*20\s*de\s*102/.test(info1 || ""), `Info da página 1: ${info1}`);

// Próxima
await page.locator('button:has-text("Próximo")').click();
await page.waitForTimeout(600);
const p2 = await linhas();
teste(p2 && p2.length === 20, `Página 2 com 20 medicamentos (${p2 ? p2.length : 0})`);
teste(!p2.some((x) => p1.includes(x)), "Nenhum medicamento repetido entre as páginas 1 e 2");

// Última página
const botoes = await page.locator('[class*="pageBtn"]').allInnerTexts();
const ultima = botoes.map((b) => Number(b)).filter((n) => !Number.isNaN(n)).pop();
await page.locator(`[class*="pageBtn"]:text-is("${ultima}")`).click();
await page.waitForTimeout(600);
const pUltima = await linhas();
const esperadoUltima = total - (totalPaginas - 1) * 20;
teste(pUltima.length === esperadoUltima, `Última página com ${esperadoUltima} medicamentos (${pUltima.length})`);
const infoUltima = await info();
teste(new RegExp(`Página ${totalPaginas} de ${totalPaginas}`).test(infoUltima || "") || /de 102/.test(infoUltima || ""), `Info da última página: ${infoUltima}`);

// Anterior
await page.locator('button:has-text("Anterior")').click();
await page.waitForTimeout(600);
const pAnt = await linhas();
teste(pAnt.length === 20, `Anterior volta para 20 registros (${pAnt.length})`);

// Todas as páginas: união sem duplicatas = total
const vistos = new Set();
for (let i = 1; i <= totalPaginas; i += 1) {
  const b = page.locator(`[class*="pageBtn"]:text-is("${i}")`);
  if (await b.count()) { await b.first().click(); } else { await page.locator('button:has-text("Próximo")').click(); }
  await page.waitForTimeout(400);
  const ls = await linhas();
  ls.forEach((x) => vistos.add(x));
}
teste(vistos.size === total, `União das ${totalPaginas} páginas = ${vistos.size} medicamentos únicos (esperado ${total})`);

// Saldo confere com o PostgreSQL
await page.locator('[class*="pageBtn"]:text-is("1")').first().click();
await page.waitForTimeout(600);
const amostra = await page.evaluate(() => {
  const t = [...document.querySelectorAll("table")].find((x) => x.innerText.includes("Qtd. em estoque"));
  return [...t.querySelectorAll("tbody tr")].slice(0, 3).map((tr) => ({
    nome: tr.children[0].innerText.trim(),
    concentracao: tr.children[1].innerText.trim(),
    qtd: Number(tr.children[3].innerText.replace(/\D/g, "")),
  }));
});
for (const a of amostra) {
  const [{ qtd }] = await prisma.$queryRawUnsafe(
    `SELECT (COALESCE((SELECT SUM(lm.qtd_inicial - COALESCE(e.total,0)) FROM public.farmacia_lotes_medicamentos lm
       LEFT JOIN (SELECT lote_medicamento_id, SUM(qtd_entregue) AS total FROM public.farmacia_dispensacoes_medicamentos GROUP BY lote_medicamento_id) e
       ON e.lote_medicamento_id = lm.id WHERE lm.medicamento_id = m.id),0)
      + COALESCE((SELECT SUM(a.delta) FROM public.farmacia_ajustes_estoque a WHERE a.medicamento_id = m.id),0))::int AS qtd
     FROM public.farmacia_medicamentos m
     WHERE m.nome = $1 AND COALESCE(NULLIF(BTRIM(m.dosagem), ''), '—') = $2 AND m.ativo = true LIMIT 1`, a.nome, a.concentracao);
  teste(Number(qtd) === a.qtd, `Saldo de ${a.nome} ${a.concentracao}: tela ${a.qtd} / banco ${qtd}`);
}

for (const [w, h] of [[1280, 720], [1366, 768], [1440, 900]]) {
  await page.setViewportSize({ width: w, height: h });
  await page.waitForTimeout(700);
  const r = await page.evaluate(() => {
    const t = [...document.querySelectorAll("table")].find((x) => x.innerText.includes("Qtd. em estoque"));
    const wrap = t.parentElement;
    const pag = document.querySelector('[class*="paginationContainer"]');
    return {
      tabela: Math.round(t.getBoundingClientRect().width),
      container: Math.round(wrap.clientWidth),
      rolavel: t.scrollWidth > wrap.clientWidth + 1,
      paginacaoVisivel: !!pag,
      paginacaoDentro: pag ? pag.getBoundingClientRect().right <= document.documentElement.clientWidth + 1 : null,
      rolagemPagina: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  teste(!r.rolavel && r.tabela <= r.container + 2, `${w}x${h}: tabela ${r.tabela}px / container ${r.container}px sem rolagem`);
  teste(r.rolagemPagina <= 2, `${w}x${h}: sem rolagem na página (${r.rolagemPagina}px)`);
  teste(r.paginacaoVisivel && r.paginacaoDentro, `${w}x${h}: paginação visível e dentro da tela`);
  await page.evaluate(() => {
    const pag = document.querySelector('[class*="paginationContainer"]');
    pag.scrollIntoView({ block: "end" });
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, `estoque-paginacao-${w}x${h}.png`) });
}
await page.setViewportSize({ width: 1366, height: 900 });
await page.waitForTimeout(500);
await page.evaluate(() => {
  const pag = document.querySelector('[class*="paginationContainer"]');
  pag.scrollIntoView({ block: "end" });
});
await page.waitForTimeout(300);
await page.screenshot({ path: path.join(OUT, "estoque-1366x900.png") });
await browser.close();
await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$disconnect();
console.log(`\nRESULTADO: ${falhas} FALHA(S)`);
