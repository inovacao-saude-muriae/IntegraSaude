// Suíte da importação de UBS (Gerenciamento › Unidades / UBS):
// modal em portal, leitura das 2 colunas, validação do CNES, duplicidade,
// prévia, cadastro em lote, reimportação idempotente, disponibilidade na
// Regulação e preservação dos registros existentes.
import { chromium } from "playwright";
import { config } from "dotenv";
import { SignJWT } from "jose";
import pg from "pg";
import fs from "fs";
import path from "path";
import XLSXmod from "xlsx";
const XLSX = XLSXmod.readFile ? XLSXmod : XLSXmod.default;

config({ path: ".env.local" });
const OUT = path.join(process.env.TEMP || ".", "ubs-importacao");
fs.mkdirSync(OUT, { recursive: true });

let ok = 0;
const falhas = [];
const check = (cond, nome, detalhe = "") => {
  if (cond) {
    ok += 1;
    console.log(`OK   ${nome}`);
  } else {
    falhas.push(`${nome}${detalhe ? " — " + detalhe : ""}`);
    console.log(`FALHA ${nome}${detalhe ? " — " + detalhe : ""}`);
  }
};

const token = await new SignJWT({
  userId: "00000000000",
  nome: "Administrador IntegraSaúde",
  primeiroAcesso: false,
})
  .setProtectedHeader({ alg: "HS256" })
  .setIssuedAt()
  .setExpirationTime("2h")
  .sign(new TextEncoder().encode(process.env.JWT_SECRET || "dev-secret"));
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
await db.query("DELETE FROM user_sessions WHERE token=$1", [token]);
await db.query(
  "INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '2 hours',now())",
  ["00000000000", token],
);

// UBS pré-existente (fictícia) que NÃO pode ser sobrescrita.
await db.query("DELETE FROM regula_ubs WHERE cnes IN ('9999001','7700101','7700102','0070010')");
await db.query(
  "INSERT INTO regula_ubs (cnes, nome, ativo) VALUES ('9999001','UBS JA CADASTRADA',true)",
);

// Planilha fictícia: títulos com variação de caixa/espaços, 3 novas (uma com
// zero à esquerda), 1 já cadastrada, 1 CNES repetido e 1 inválida (sem CNES).
const planilha = path.join(OUT, "ubs-teste.xlsx");
const dados = [
  [" cnes ", "  NOME "],
  ["7700101", "UBS NOVA UM FICTÍCIA"],
  ["7700102", "UBS NOVA DOIS FICTÍCIA"],
  ["0070010", "UBS ZERO A ESQUERDA FICTÍCIA"],
  ["9999001", "Tentativa de sobrescrever"],
  ["7700101", "CNES repetido no arquivo"],
  ["", "UBS SEM CNES FICTÍCIA"],
];
const livro = XLSXmod.utils.book_new();
XLSXmod.utils.book_append_sheet(livro, XLSXmod.utils.aoa_to_sheet(dados), "UBS");
XLSXmod.writeFile(livro, planilha);

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  acceptDownloads: true,
});
await ctx.addCookies([
  { name: "session_token", value: token, domain: "localhost", path: "/" },
]);
const page = await ctx.newPage();
const errosConsole = [];
page.on("pageerror", (e) => errosConsole.push(String(e)));

// ── 1. Botão e modal ────────────────────────────────────────────────────────
await page.goto("http://localhost:3000/gerenciamento/ubs", { waitUntil: "networkidle" });
await page.waitForSelector("text=Unidades / UBS", { timeout: 15000 });
const btnImportar = page.getByRole("button", { name: "Importar Excel" });
check((await btnImportar.count()) > 0, "Botão Importar Excel na tela de UBS");
check(
  (await page.getByRole("button", { name: "Cadastrar novo" }).count()) > 0,
  "Cadastro manual preservado",
);

await btnImportar.click();
await page.waitForSelector('[role="dialog"]', { timeout: 10000 });
const medidas = await page.evaluate(() => {
  const m = document.querySelector('[role="dialog"]');
  const r = m.getBoundingClientRect();
  return {
    pai: m.parentElement.parentElement.tagName,
    z: getComputedStyle(m.parentElement).zIndex,
    x: Math.round(r.x),
    w: Math.round(r.width),
    vw: innerWidth,
    dentro: r.left >= 0 && r.right <= innerWidth,
    centralizado: Math.abs(r.left + r.width / 2 - innerWidth / 2) < 2,
  };
});
check(medidas.pai === "BODY" && medidas.z === "10050", "Modal em portal acima do sidebar", JSON.stringify(medidas));
check(medidas.dentro && medidas.centralizado, "Modal centralizado e sem corte lateral", JSON.stringify(medidas));
check(medidas.w <= 700, "Largura máxima de 700px", `obtido ${medidas.w}`);
await page.screenshot({ path: path.join(OUT, "1-modal-1440.png") });

// ── 2. Leitura das colunas + prévia ─────────────────────────────────────────
await page.setInputFiles('input[type="file"]', planilha);
await page.waitForSelector("text=Encontradas", { timeout: 15000 });

const resumo = (rotulo) =>
  page.evaluate((r) => {
    const celula = Array.from(document.querySelectorAll("div")).find(
      (d) =>
        d.children.length === 2 &&
        d.firstElementChild &&
        d.firstElementChild.textContent.trim() === r &&
        d.lastElementChild.tagName === "STRONG",
    );
    return celula ? Number(celula.lastElementChild.textContent.trim()) : NaN;
  }, rotulo);

const total = await resumo("Encontradas");
const novas = await resumo("Novas");
const existentes = await resumo("Já cadastradas");
const duplicadas = await resumo("Duplicadas");
const invalidas = await resumo("Inválidas");
check(total === 6, "Total de unidades encontradas = 6", `obtido ${total}`);
check(novas === 3, "Novas unidades = 3", `obtido ${novas}`);
check(existentes === 1, "Já cadastradas = 1", `obtido ${existentes}`);
check(duplicadas === 1, "Duplicadas no arquivo = 1", `obtido ${duplicadas}`);
check(invalidas === 1, "Inválidas = 1", `obtido ${invalidas}`);

const tabela = page.locator('[role="dialog"] table');
check((await tabela.locator("tbody tr").count()) === 6, "Tabela de conferência com 6 linhas");
const textoPrevia = await tabela.textContent();
check(textoPrevia.includes("0070010"), "CNES com zero à esquerda preservado");
check(textoPrevia.includes("CNES repetido no arquivo"), "Duplicidade sinalizada");
check(textoPrevia.includes("CNES não informado"), "Inválido sinalizado para revisão");
check(textoPrevia.includes("Já cadastrada"), "Existente sinalizada");
await page.screenshot({ path: path.join(OUT, "2-previa-1440.png") });

// Relatório de inconsistências
const download = await Promise.all([
  page.waitForEvent("download"),
  page.getByRole("button", { name: /Baixar relatório/ }).click(),
]).then(([d]) => d);
const relatorio = path.join(OUT, download.suggestedFilename());
await download.saveAs(relatorio);
check(
  path.basename(relatorio) === "UBS_inconsistencias.csv" &&
    fs.readFileSync(relatorio, "utf8").includes("7700101"),
  "Relatório de inconsistências baixado",
);

// ── 3. Confirmar importação ─────────────────────────────────────────────────
await page.getByRole("button", { name: /Confirmar Importação/ }).click();
await page.waitForSelector("text=Importação concluída", { timeout: 15000 });
await page.screenshot({ path: path.join(OUT, "3-resultado-1440.png") });

const inseridas = await db.query(
  "SELECT cnes, nome FROM regula_ubs WHERE cnes IN ('7700101','7700102','0070010') ORDER BY cnes",
);
check(inseridas.rows.length === 3, "Três UBS novas gravadas", `obtido ${inseridas.rows.length}`);
check(
  inseridas.rows.some((u) => u.cnes === "0070010"),
  "CNES gravado como texto, com zero à esquerda",
);
const preservada = await db.query("SELECT nome FROM regula_ubs WHERE cnes = '9999001'");
check(
  preservada.rows.length === 1 && preservada.rows[0].nome === "UBS JA CADASTRADA",
  "Unidade existente preservada (nome não sobrescrito)",
);
check(
  (await db.query("SELECT 1 FROM regula_ubs WHERE nome = 'UBS SEM CNES FICTÍCIA'")).rows.length === 0,
  "Registro inválido não gravado",
);
const auditoria = await db.query(
  "SELECT detalhes FROM audit_logs WHERE entidade = 'Ubs' AND entidade_id = 'importacao' ORDER BY created_at DESC LIMIT 1",
);
check(
  auditoria.rows.length === 1 && auditoria.rows[0].detalhes?.inseridos === 3,
  "Auditoria da importação registrada",
  JSON.stringify(auditoria.rows[0]?.detalhes || {}),
);

// ── 4. Consulta + disponibilidade na Regulação ──────────────────────────────
await page.getByRole("button", { name: "Fechar" }).last().click();
await page.waitForTimeout(600);
await page.reload({ waitUntil: "networkidle" });
const campoBusca = page.locator('input[placeholder*="buscar"]').first();
await campoBusca.click();
await campoBusca.fill("7700102");
await page.waitForTimeout(800);
check(
  (await page.locator("text=UBS NOVA DOIS FICTÍCIA").count()) > 0,
  "UBS importada aparece na busca da tela existente",
);

const regulacao = await page.evaluate(async () => {
  const r = await fetch("/regulacao");
  return r.status;
});
check(regulacao === 200 || regulacao === 307, "Módulo de Regulação responde", `status ${regulacao}`);
const naRegulacao = await db.query(
  "SELECT 1 FROM regula_ubs WHERE cnes = '7700101' AND ativo = true",
);
check(naRegulacao.rows.length === 1, "UBS importada ativa e disponível na seleção da Regulação");

// ── 5. Reimportação idempotente ─────────────────────────────────────────────
await page.getByRole("button", { name: "Importar Excel" }).click();
await page.waitForSelector('[role="dialog"]', { timeout: 10000 });
await page.setInputFiles('input[type="file"]', planilha);
await page.waitForSelector("text=Encontradas", { timeout: 15000 });
const novas2 = await resumo("Novas");
const existentes2 = await resumo("Já cadastradas");
check(novas2 === 0, "Reimportação não gera novas unidades", `obtido ${novas2}`);
check(existentes2 === 4, "Reimportação reconhece as 4 já cadastradas", `obtido ${existentes2}`);
const totalDb = await db.query(
  "SELECT count(*)::int AS n FROM regula_ubs WHERE cnes IN ('9999001','7700101','7700102','0070010')",
);
check(totalDb.rows[0].n === 4, "Nenhuma duplicação no banco", `obtido ${totalDb.rows[0].n}`);

check(errosConsole.length === 0, "Console sem erros", errosConsole.join(" | "));

// Limpeza dos dados fictícios.
await db.query("DELETE FROM regula_ubs WHERE cnes IN ('9999001','7700101','7700102','0070010')");
await db.query("DELETE FROM audit_logs WHERE entidade = 'Ubs' AND entidade_id = 'importacao'");
await db.query("DELETE FROM user_sessions WHERE token=$1", [token]);
await db.end();
await browser.close();

console.log(`\n${ok} OK / ${falhas.length} FALHA — capturas em ${OUT}`);
if (falhas.length) process.exit(1);
