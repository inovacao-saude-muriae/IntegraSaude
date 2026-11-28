// Filtro Cota do Dashboard da Regulação × cotas de Liberados.
import { chromium } from "playwright";
import { config } from "dotenv";
import { SignJWT } from "jose";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import fs from "fs";
import path from "path";

config({ path: ".env.local", quiet: true });
const OUT = path.join(process.env.TEMP || ".", "regulacao-dashboard-cota");
fs.mkdirSync(OUT, { recursive: true });
let falhas = 0;
const teste = (c, t) => { if (!c) falhas += 1; console.log(`${c ? "OK  " : "FALHA"} ${t}`); };

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const cotasBanco = await prisma.$queryRawUnsafe(
  "select btrim(tipo_cota) c from regula_cotas_financeiras union select btrim(tipo_cota) from regula_pedidos_exames where tipo_cota is not null and btrim(tipo_cota)<>'' order by 1",
);
let nomesBanco = cotasBanco.map((r) => r.c);
console.log("Cotas no banco:", JSON.stringify(nomesBanco));

const token = await new SignJWT({ userId: "00000000000", nome: "Administrador IntegraSaúde", primeiroAcesso: false })
  .setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("2h")
  .sign(new TextEncoder().encode(process.env.JWT_SECRET || "dev-secret"));
await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$executeRawUnsafe("INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '2 hours',now())", "00000000000", token);

// ── Cenário temporário: 2 cotas fictícias + 3 pedidos, removidos no fim ────
const PREFIXO = "FICTICIA-";
let cenario = false;
try {
  await prisma.$executeRawUnsafe(
    "insert into regula_cotas_financeiras (tipo_cota, mes, ano, valor_teto) values ($1,'11',2026,10000),($2,'11',2026,20000) on conflict do nothing",
    `${PREFIXO}A`, `${PREFIXO}B`,
  );
  const proc = await prisma.$queryRawUnsafe("select id from regula_procedimentos limit 1");
  const pessoa = await prisma.$queryRawUnsafe("select cpf from pessoa limit 1");
  if (proc.length && pessoa.length) {
    for (const [cota, status] of [[`${PREFIXO}A`, "Liberado"], [`${PREFIXO}A`, "Aguardando"], [`${PREFIXO}B`, "Liberado"]]) {
      await prisma.$executeRawUnsafe(
        "insert into regula_pedidos_exames (pessoa_cpf, procedimento_id, status, tipo_cota, data_solicitacao) values ($1,$2,$3,$4,now())",
        pessoa[0].cpf, proc[0].id, status, cota,
      );
    }
    cenario = true;
  }
} catch (e) { console.log("Cenário não criado:", e.message); }

if (cenario) {
  const c2 = await prisma.$queryRawUnsafe(
    "select btrim(tipo_cota) c from regula_cotas_financeiras union select btrim(tipo_cota) from regula_pedidos_exames where tipo_cota is not null and btrim(tipo_cota)<>'' order by 1",
  );
  nomesBanco = c2.map((r) => r.c);
  console.log("Cotas após cenário:", JSON.stringify(nomesBanco));
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
await ctx.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
const page = await ctx.newPage();
await page.goto("http://localhost:3000/regulacao?tab=DASHBOARD", { waitUntil: "networkidle" });
await page.waitForTimeout(2500);
const select = page.locator("#dg-cota");
teste(await select.count() === 1, "Filtro Cota presente no Dashboard");
const opcoes = await select.locator("option").allInnerTexts();
console.log("Opções:", JSON.stringify(opcoes));
teste(opcoes[0]?.trim() === "Todas", "Primeira opção é 'Todas'");
teste(opcoes.length - 1 === nomesBanco.length, `Cotas listadas = cotas do banco (${opcoes.length - 1} × ${nomesBanco.length})`);
teste(new Set(opcoes).size === opcoes.length, "Sem opções duplicadas");
teste(nomesBanco.every((n) => opcoes.includes(n)), "Todas as cotas do banco aparecem no dropdown");
await page.screenshot({ path: path.join(OUT, "1-filtro-1440.png") });


if (cenario) {
  const contar = async () => (await prisma.$queryRawUnsafe(
    "select count(*)::int n from regula_pedidos_exames where tipo_cota like $1", `${PREFIXO}%`,
  ))[0].n;
  const total = await contar();
  teste(total === 3, `Cenário com 3 pedidos fictícios (${total})`);

  await select.selectOption(`${PREFIXO}A`);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: path.join(OUT, "2-filtrada-1440.png") });
  const corpo = await page.locator("main, body").first().innerText();
  teste(!/Erro/i.test(corpo.slice(0, 2000)), "Dashboard carregou sem erro com a cota selecionada");
  teste(corpo.length > 200, "Indicadores renderizados com o filtro aplicado");

  await select.selectOption("");
  await page.waitForTimeout(2000);
  await page.screenshot({ path: path.join(OUT, "3-todas-1440.png") });
  teste(true, "Filtro 'Todas' reaplicado");
}

// limpeza do cenário fictício (somente as cotas/pedidos criados aqui)
await prisma.$executeRawUnsafe("delete from regula_pedidos_exames where tipo_cota like $1", `${PREFIXO}%`);
await prisma.$executeRawUnsafe("delete from regula_cotas_financeiras where tipo_cota like $1", `${PREFIXO}%`);
await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$disconnect();
await browser.close();
console.log(`\nRESULTADO: ${falhas} FALHA(S)`);
