// Suíte da padronização de nomes em CAIXA ALTA (Médicos e UBS):
// banco já normalizado, cadastro manual, edição, importação e consulta.
import { chromium } from "playwright";
import { config } from "dotenv";
import { SignJWT } from "jose";
import pg from "pg";
import fs from "fs";
import path from "path";
import XLSXmod from "xlsx";
const XLSX = XLSXmod.readFile ? XLSXmod : XLSXmod.default;

config({ path: ".env.local" });
const OUT = path.join(process.env.TEMP || ".", "nomes-caixa-alta");
fs.mkdirSync(OUT, { recursive: true });

let ok = 0;
const falhas = [];
const check = (cond, nome, detalhe = "") => {
  if (cond) { ok += 1; console.log(`OK   ${nome}`); }
  else { falhas.push(`${nome}${detalhe ? " — " + detalhe : ""}`); console.log(`FALHA ${nome}${detalhe ? " — " + detalhe : ""}`); }
};

const token = await new SignJWT({ userId: "00000000000", nome: "Administrador IntegraSaúde", primeiroAcesso: false })
  .setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("2h")
  .sign(new TextEncoder().encode(process.env.JWT_SECRET || "dev-secret"));
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
await db.query("DELETE FROM user_sessions WHERE token=$1", [token]);
await db.query("INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '2 hours',now())", ["00000000000", token]);

// ── 1. Banco já normalizado ────────────────────────────────────────────────
const base = await db.query(`SELECT
  (SELECT count(*)::int FROM regula_medicos WHERE nome <> upper(nome)) AS m,
  (SELECT count(*)::int FROM regula_ubs WHERE nome <> upper(nome)) AS u,
  (SELECT count(*)::int FROM regula_medicos WHERE nome <> btrim(nome) OR nome ~ '\\s{2,}') AS me,
  (SELECT count(*)::int FROM regula_ubs WHERE nome <> btrim(nome) OR nome ~ '\\s{2,}') AS ue`);
check(base.rows[0].m === 0 && base.rows[0].u === 0, "Registros existentes em caixa alta no PostgreSQL", JSON.stringify(base.rows[0]));
check(base.rows[0].me === 0 && base.rows[0].ue === 0, "Sem espaços extras nos nomes");
const acento = await db.query("SELECT nome FROM regula_medicos WHERE nome ~ '[ÁÀÂÃÉÊÍÓÔÕÚÇ]' LIMIT 1");
check(acento.rows.length === 1, "Acentos preservados nos registros existentes", acento.rows[0]?.nome);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 }, acceptDownloads: true });
await ctx.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
const page = await ctx.newPage();
const errosConsole = [];
page.on("pageerror", (e) => errosConsole.push(String(e)));

// ── 2. Cadastro manual de médico ───────────────────────────────────────────
await page.goto("http://localhost:3000/gerenciamento/medicos", { waitUntil: "networkidle" });
await page.getByRole("button", { name: "Cadastrar novo" }).click();
await page.waitForTimeout(400);
const formMed = page.locator("form").first();
await formMed.locator('input').nth(0).fill("joão   da silva ção");
const valorNoCampo = await formMed.locator("input").nth(0).inputValue();
check(valorNoCampo === "JOÃO DA SILVA ÇÃO", "Campo converte para caixa alta ao digitar", valorNoCampo);
await formMed.locator("input").nth(1).fill("880001");
await page.getByRole("button", { name: "Salvar" }).click();
await page.waitForTimeout(600);
await page.getByRole("button", { name: "Cadastrar" }).last().click();
await page.waitForTimeout(2500);
const medGravado = await db.query("SELECT nome, crm FROM regula_medicos WHERE crm = '880001'");
check(medGravado.rows.length === 1 && medGravado.rows[0].nome === "JOÃO DA SILVA ÇÃO", "Médico gravado em caixa alta no banco", JSON.stringify(medGravado.rows[0]));

// ── 3. Edição de médico existente ─────────────────────────────────────────
await page.reload({ waitUntil: "networkidle" });
const buscaMed = page.locator('input[placeholder*="buscar"]').first();
await buscaMed.click();
await buscaMed.fill("880001");
await page.waitForTimeout(800);
await page.locator("tbody tr").first().click();
await page.waitForTimeout(600);
await page.getByRole("button", { name: "Editar" }).click();
await page.waitForTimeout(400);
await formMed.locator("input").nth(0).fill("joão da silva ção editado");
await page.getByRole("button", { name: "Atualizar" }).click();
await page.waitForTimeout(600);
await page.getByRole("button", { name: "Atualizar" }).last().click();
await page.waitForTimeout(2500);
const medEditado = await db.query("SELECT nome FROM regula_medicos WHERE crm = '880001'");
check(medEditado.rows[0]?.nome === "JOÃO DA SILVA ÇÃO EDITADO", "Edição também grava em caixa alta", medEditado.rows[0]?.nome);

// ── 4. Cadastro manual de UBS ─────────────────────────────────────────────
await page.goto("http://localhost:3000/gerenciamento/ubs", { waitUntil: "networkidle" });
await page.getByRole("button", { name: "Cadastrar novo" }).click();
await page.waitForTimeout(400);
const formUbs = page.locator("form").first();
await formUbs.locator('input').nth(0).fill("ubs são cristóvão");
await formUbs.locator('input').nth(1).fill("8800020");
await page.getByRole("button", { name: "Salvar" }).click();
await page.waitForTimeout(600);
await page.getByRole("button", { name: "Cadastrar" }).last().click();
await page.waitForTimeout(2500);
const ubsGravada = await db.query("SELECT nome, cnes FROM regula_ubs WHERE cnes = '8800020'");
check(ubsGravada.rows.length === 1 && ubsGravada.rows[0].nome === "UBS SÃO CRISTÓVÃO", "UBS gravada em caixa alta no banco", JSON.stringify(ubsGravada.rows[0]));

// ── 5. Importações por Excel ──────────────────────────────────────────────
const planMed = path.join(OUT, "medicos.xlsx");
const l1 = XLSXmod.utils.book_new();
XLSXmod.utils.book_append_sheet(l1, XLSXmod.utils.aoa_to_sheet([
  ["Nome do Profissional", "CRM-MG", "Especialidade / Observação Cadastral"],
  ["  maria   josé de souza ", "880003", "Cardiologia"],
]), "Medicos");
XLSXmod.writeFile(l1, planMed);
await page.goto("http://localhost:3000/gerenciamento/medicos", { waitUntil: "networkidle" });
await page.getByRole("button", { name: "Importar Excel" }).click();
await page.waitForSelector('[role="dialog"]');
await page.setInputFiles('input[type="file"]', planMed);
await page.waitForSelector("text=Encontrados", { timeout: 15000 });
await page.getByRole("button", { name: /Confirmar Importação/ }).click();
await page.waitForSelector("text=Importação concluída", { timeout: 15000 });
const medImportado = await db.query("SELECT nome FROM regula_medicos WHERE crm = '880003'");
check(medImportado.rows[0]?.nome === "MARIA JOSÉ DE SOUZA", "Importação de médicos grava caixa alta sem espaços extras", medImportado.rows[0]?.nome);

const planUbs = path.join(OUT, "ubs.xlsx");
const l2 = XLSXmod.utils.book_new();
XLSXmod.utils.book_append_sheet(l2, XLSXmod.utils.aoa_to_sheet([
  ["CNES", "Nome"],
  ["8800040", "  unidade   são josé  "],
]), "UBS");
XLSXmod.writeFile(l2, planUbs);
await page.goto("http://localhost:3000/gerenciamento/ubs", { waitUntil: "networkidle" });
await page.getByRole("button", { name: "Importar Excel" }).click();
await page.waitForSelector('[role="dialog"]');
await page.setInputFiles('input[type="file"]', planUbs);
await page.waitForSelector("text=Encontradas", { timeout: 15000 });
await page.getByRole("button", { name: /Confirmar Importação/ }).click();
await page.waitForSelector("text=Importação concluída", { timeout: 15000 });
const ubsImportada = await db.query("SELECT nome, cnes FROM regula_ubs WHERE cnes = '8800040'");
check(ubsImportada.rows[0]?.nome === "UNIDADE SÃO JOSÉ", "Importação de UBS grava caixa alta sem espaços extras", ubsImportada.rows[0]?.nome);
check(ubsImportada.rows[0]?.cnes === "8800040", "CNES preservado na importação");

// ── 6. Consulta e seleção exibem o valor do banco ─────────────────────────
await page.reload({ waitUntil: "networkidle" });
const buscaUbs = page.locator('input[placeholder*="buscar"]').first();
await buscaUbs.click();
await buscaUbs.fill("são josé");
await page.waitForTimeout(800);
check((await page.locator("text=UNIDADE SÃO JOSÉ").count()) > 0, "Busca sem diferenciar acento/caixa encontra a UBS");
await page.screenshot({ path: path.join(OUT, "consulta-ubs-1440.png") });

await page.goto("http://localhost:3000/gerenciamento/medicos", { waitUntil: "networkidle" });
const buscaMed2 = page.locator('input[placeholder*="buscar"]').first();
await buscaMed2.click();
await buscaMed2.fill("maria josé");
await page.waitForTimeout(800);
check((await page.locator("text=MARIA JOSÉ DE SOUZA").count()) > 0, "Busca sem diferenciar acento/caixa encontra o médico");
await page.screenshot({ path: path.join(OUT, "consulta-medicos-1440.png") });

check(errosConsole.length === 0, "Console sem erros", errosConsole.join(" | "));

// Limpeza dos registros fictícios.
await db.query("DELETE FROM regula_medicos WHERE crm IN ('880001','880003')");
await db.query("DELETE FROM regula_ubs WHERE cnes IN ('8800020','8800040')");
await db.query("DELETE FROM user_sessions WHERE token=$1", [token]);
await db.end(); await browser.close();

console.log(`\n${ok} OK / ${falhas.length} FALHA — capturas em ${OUT}`);
if (falhas.length) process.exit(1);
