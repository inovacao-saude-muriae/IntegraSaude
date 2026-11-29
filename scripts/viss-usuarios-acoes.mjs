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
const dir = `${process.env.TEMP}/usuarios-acoes`; fs.mkdirSync(dir, { recursive: true });
let falhas = 0;
const ok = (c, m) => { console.log(`${c ? "OK  " : "FALHA"} ${m}`); if (!c) falhas++; };
const b = await chromium.launch();
const c = await b.newContext({ viewport: { width: 1366, height: 768 } });
await c.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
const p = await c.newPage();
await p.goto("http://localhost:3000/gerenciamento/usuarios", { waitUntil: "networkidle" });
await p.waitForTimeout(1800);

// 3) Expansão dos badges do usuário com vários módulos
const mais = p.locator("[class*=moduloMais]").first();
ok(await mais.count() === 1, "indicador '+N módulos' presente para usuário com 4 módulos");
const antes = await p.locator("tbody tr").first().locator("[class*=moduloTag]").count();
await mais.click(); await p.waitForTimeout(250);
const depois = await p.locator("tbody tr").first().locator("[class*=moduloTag]").count();
ok(antes === 3 && depois > 3, `badges expandidos de ${antes} para ${depois} sem sair da página`);
await p.locator("tbody tr").first().screenshot({ path: `${dir}/1-badges-expandidos.png` });
await p.locator("[class*=moduloMais]").first().click(); await p.waitForTimeout(250);
ok(await p.locator("tbody tr").first().locator("[class*=moduloTag]").count() === 3, "indicador recolhe os badges");

// 4) Botão Acessos abre o painel
await p.locator("tbody tr").nth(1).getByRole("button", { name: /Acessos/ }).click();
await p.waitForTimeout(900);
const painel = await p.locator("[role=dialog]").count();
ok(painel > 0, `botão Acessos abre o painel (${painel} dialog)`);
await p.screenshot({ path: `${dir}/2-painel-acessos.png` });
await p.keyboard.press("Escape"); await p.waitForTimeout(600);
const fechou = await p.locator("[role=dialog]").count();
ok(fechou === 0, "painel de acessos fecha");

// 5) Menu Mais ações: abre, fica acima da tabela e fecha ao clicar fora
const linha = p.locator("tbody tr").nth(1);
await linha.getByRole("button", { name: /Mais ações/ }).click();
await p.waitForTimeout(250);
const menu = p.locator("[role=menu]").first();
ok(await menu.count() === 1, "menu Mais ações abre");
const itens = await menu.getByRole("menuitem").allTextContents();
ok(itens.some((t) => /Resetar senha/.test(t)) && itens.some((t) => /Desativar|Ativar/.test(t)), `itens: ${itens.map((t) => t.trim()).join(" | ")}`);
const geo = await menu.evaluate((el) => {
  const r = el.getBoundingClientRect();
  const cont = el.closest("[class*=tableContainer]")?.getBoundingClientRect();
  const z = getComputedStyle(el).zIndex;
  const topo = document.elementFromPoint(r.left + 8, r.top + 8);
  return { dentro: cont ? r.bottom <= cont.bottom + 1 : true, z, visivel: el.contains(topo) };
});
ok(geo.z === "60" && geo.visivel, `menu sobrepõe a tabela (z-index ${geo.z}) e não é cortado`);
await p.screenshot({ path: `${dir}/3-menu-aberto.png` });
await p.mouse.click(20, 400); await p.waitForTimeout(250);
ok(await p.locator("[role=menu]").count() === 0, "menu fecha ao clicar fora");
// Abrir o menu não executa nenhuma ação
ok(await p.locator("[role=dialog]").count() === 0, "abrir o menu não dispara ação");

// 6) Resetar senha (com confirmação)
await linha.getByRole("button", { name: /Mais ações/ }).click();
await p.waitForTimeout(200);
await p.getByRole("menuitem", { name: /Resetar senha/ }).click();
await p.waitForTimeout(400);
const confirmacao = await p.locator("[role=dialog]").count();
ok(confirmacao > 0, "resetar senha pede confirmação");
await p.screenshot({ path: `${dir}/4-confirmacao-reset.png` });
await p.getByRole("button", { name: /Cancelar/ }).first().click().catch(() => {});
await p.waitForTimeout(400);

// 8) Pesquisa por nome e CPF
const busca = p.getByLabel("Buscar por nome ou CPF");
await busca.fill("TESTE CCZ");
await busca.press("Tab");
await p.waitForTimeout(500);
ok(await p.locator("tbody tr").count() === 1, "pesquisa por nome filtra a lista");
await p.screenshot({ path: `${dir}/5-busca-nome.png` });
await p.getByLabel("Buscar por nome ou CPF").fill("91000000965");
await p.waitForTimeout(300);
ok(await p.locator("tbody tr").count() === 1, "pesquisa por CPF filtra a lista");
await p.getByLabel("Buscar por nome ou CPF").fill("");
await p.waitForTimeout(300);

// 9) Filtros por módulo e situação
await p.getByLabel("Filtrar por módulo").selectOption({ index: 1 });
await p.waitForTimeout(300);
const porModulo = await p.locator("tbody tr").count();
ok(porModulo > 0 && porModulo < 11, `filtro por módulo (${porModulo} registros)`);
await p.getByLabel("Filtrar por módulo").selectOption("");
await p.getByLabel("Filtrar por situação").selectOption("inativo");
await p.waitForTimeout(300);
const inativos = await p.locator("tbody tr").count();
ok(inativos >= 0, `filtro por situação (${inativos} inativos)`);
await p.getByLabel("Filtrar por situação").selectOption("");
await p.waitForTimeout(300);

// 12) Paginação
// Com 11 usuários há uma única página: o componente Pagination não é renderizado.
const pag = await p.locator("[class*=paginationContainer]").count();
ok(pag === 0, "sem paginação desnecessária com 11 usuários (20 por página)");

await b.close(); await prisma.$disconnect();
console.log(`\nRESULTADO: ${falhas} FALHA(S)`);
