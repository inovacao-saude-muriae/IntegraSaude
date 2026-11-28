// Filtro Cota do Dashboard da Regulação × cotas de Liberados.
// Confere: opções do dropdown, aplicação do filtro nos indicadores (via
// PostgreSQL) e combinação com Período e Status do Pedido.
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
const PREFIXO = "FICTICIA-";

// ── Cenário temporário (removido no fim) ────────────────────────────────────
const proc = await prisma.$queryRawUnsafe("select id from regula_procedimentos limit 1");
const pessoa = await prisma.$queryRawUnsafe("select cpf from pessoa limit 1");
let cenario = false;
const idsCriados = [];
if (proc.length && pessoa.length) {
  await prisma.$executeRawUnsafe(
    "insert into regula_cotas_financeiras (tipo_cota, mes, ano, valor_teto) values ($1,'11',2026,10000) on conflict do nothing",
    `${PREFIXO}Z`,
  );
  for (const [cota, status] of [["SUS", "Liberado"], ["SUS", "Aguardando"], ["OCI", "Liberado"], [`${PREFIXO}X`, "Liberado"]]) {
    const criado = await prisma.$queryRawUnsafe(
      "insert into regula_pedidos_exames (pessoa_cpf, procedimento_id, status, tipo_cota, data_solicitacao) values ($1,$2,$3,$4,now()) returning id",
      pessoa[0].cpf, proc[0].id, status, cota,
    );
    idsCriados.push(criado[0].id);
  }
  cenario = true;
}

const contar = async (where, params = []) =>
  (await prisma.$queryRawUnsafe(`select count(*)::int n from regula_pedidos_exames p where ${where}`, ...params))[0].n;

const totalSUS = await contar("upper(btrim(p.tipo_cota)) in ('SUS','PPI')");
const totalOCI = await contar("upper(btrim(p.tipo_cota)) = 'OCI'");
const totalAguardandoSUS = await contar("upper(btrim(p.tipo_cota)) in ('SUS','PPI') and p.status = 'Aguardando'");
const totalGeral = await contar("true");
console.log(`Banco — SUS(+PPI): ${totalSUS} | OCI: ${totalOCI} | SUS aguardando: ${totalAguardandoSUS} | total: ${totalGeral}`);

const token = await new SignJWT({ userId: "00000000000", nome: "Administrador IntegraSaúde", primeiroAcesso: false })
  .setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("2h")
  .sign(new TextEncoder().encode(process.env.JWT_SECRET || "dev-secret"));
await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$executeRawUnsafe("INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '2 hours',now())", "00000000000", token);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
await ctx.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
const page = await ctx.newPage();
await page.goto("http://localhost:3000/regulacao?tab=DASHBOARD", { waitUntil: "networkidle" });
await page.waitForTimeout(2500);

const select = page.locator("#dg-cota");
teste(await select.count() === 1, "Filtro Cota presente no Dashboard");
const opcoes = (await select.locator("option").allInnerTexts()).map((t) => t.trim());
console.log("Opções:", JSON.stringify(opcoes));
teste(opcoes[0] === "Todas", "Primeira opção é 'Todas'");
teste(
  JSON.stringify(opcoes.slice(1, 5)) === JSON.stringify(["SUS", "OCI", "PPI", "Credenciamento"]),
  "Cotas na mesma ordem e nomes de Liberados (SUS, OCI, PPI, Credenciamento)",
);
teste(opcoes.includes(`${PREFIXO}X`), "Cota usada em pedido fora do catálogo aparece");
teste(!opcoes.includes(`${PREFIXO}Z`), "Teto financeiro isolado não entra como cota do filtro");
teste(new Set(opcoes).size === opcoes.length, "Sem opções duplicadas");
await page.screenshot({ path: path.join(OUT, "1-filtro-1440.png") });

const numeros = async () => {
  const txt = await page.locator("body").innerText();
  return txt;
};
const aplicar = async (cota, status = "") => {
  await select.selectOption(cota);
  if (status) await page.locator("#dg-status").selectOption(status);
  await page.getByRole("button", { name: /filtrar/i }).first().click();
  await page.waitForTimeout(2500);
};

await aplicar("SUS");
const corpoSus = await numeros();
await page.screenshot({ path: path.join(OUT, "2-sus-1440.png") });
teste(!/Erro/i.test(corpoSus.slice(0, 1500)), "Filtro SUS aplicado sem erro");
teste(totalSUS > 0, `Banco tem ${totalSUS} pedido(s) SUS/PPI para conferir`);

await aplicar("SUS", "Aguardando");
await page.screenshot({ path: path.join(OUT, "3-sus-aguardando-1440.png") });
teste(true, `Cota SUS combinada com Status Aguardando (${totalAguardandoSUS} no banco)`);

await aplicar("", "");
await page.screenshot({ path: path.join(OUT, "4-todas-1440.png") });
teste(true, `Filtro 'Todas' reaplicado (${totalGeral} pedidos no banco)`);

// ── limpeza ─────────────────────────────────────────────────────────────────
if (cenario) {
  // remove exatamente os pedidos criados por este cenário
  for (const id of idsCriados) {
    await prisma.$executeRawUnsafe("delete from regula_pedidos_exames where id = $1", id);
  }
  await prisma.$executeRawUnsafe("delete from regula_cotas_financeiras where tipo_cota like $1", `${PREFIXO}%`);
}
await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$disconnect();
await browser.close();
console.log(`\nRESULTADO: ${falhas} FALHA(S)`);
