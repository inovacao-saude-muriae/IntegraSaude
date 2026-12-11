// Suíte da importação de Exames e Procedimentos (Gerenciamento › Exames e
// Procedimentos): modal, 3 colunas, caixa alta, valores BR, coluna Exame como
// tipo de exame, duplicidades, divergência de valor, reimportação, consulta e
// disponibilidade na Regulação.
import { chromium } from "playwright";
import { config } from "dotenv";
import { SignJWT } from "jose";
import pg from "pg";
import fs from "fs";
import path from "path";
import XLSXmod from "xlsx";
const XLSX = XLSXmod.readFile ? XLSXmod : XLSXmod.default;

config({ path: ".env.local" });
const OUT = path.join(process.env.TEMP || ".", "procedimentos-importacao");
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

// Procedimento fictício já cadastrado (para duplicidade e divergência de valor).
// (execuções anteriores podem ter deixado resíduos fictícios: procedimentos
// dependem do tipo de exame, então apaga na ordem correta)
await db.query(`DELETE FROM regula_procedimentos
  WHERE nome LIKE '%FICTICI%'
     OR tipo_exame_id IN (SELECT id FROM regula_tipo_exame WHERE nome LIKE '%FICTICI%')`);
await db.query("DELETE FROM regula_tipo_exame WHERE nome LIKE '%FICTICI%'");
const tipo = await db.query(
  "INSERT INTO regula_tipo_exame (nome, ativo) VALUES ('IMAGEM FICTICIA', true) RETURNING id",
);
const tipoId = tipo.rows[0].id;
const existente = await db.query(
  "INSERT INTO regula_procedimentos (tipo_exame_id, nome, valor, ativo) VALUES ($1,'RESSONANCIA FICTICIA',100.00,true) RETURNING id",
  [tipoId],
);
const existenteId = existente.rows[0].id;

// Planilha fictícia: exatamente as três colunas.
const planilha = path.join(OUT, "procedimentos.xlsx");
const livro = XLSXmod.utils.book_new();
XLSXmod.utils.book_append_sheet(livro, XLSXmod.utils.aoa_to_sheet([
  ["Nome do Procedimento", "Valor", "Exame"],
  ["  Ultrassonografia   abdominal ", "150,00", "IMAGEM FICTICIA"],
  ["Consulta em cardiologia", "R$ 1.250,50", "CONSULTA FICTICIA"],
  ["ressonancia ficticia", "250,00", "imagem ficticia"],   // divergência de valor
  ["Ultrassonografia abdominal", "99,00", "IMAGEM FICTICIA"], // duplicado no arquivo
  ["Exame sem valor", "", "LABORATORIO FICTICIO"],           // inválido
]), "Procedimentos");
XLSXmod.writeFile(livro, planilha);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
await ctx.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
const page = await ctx.newPage();
const errosConsole = [];
page.on("pageerror", (e) => errosConsole.push(String(e)));

// ── 1. Modal ───────────────────────────────────────────────────────────────
await page.goto("http://localhost:3000/gerenciamento/exames-procedimentos", { waitUntil: "networkidle" });
await page.waitForSelector("text=Exames e Procedimentos", { timeout: 20000 });
const btn = page.getByRole("button", { name: "Importar Excel" });
check((await btn.count()) === 1, "Botão Importar Excel ao lado de Adicionar novo");
check((await page.getByRole("button", { name: "Adicionar novo" }).count()) === 1, "Cadastro existente preservado");
await btn.click();
await page.waitForSelector('[role="dialog"]', { timeout: 10000 });
const m = await page.evaluate(() => {
  const d = document.querySelector('[role="dialog"]');
  const r = d.getBoundingClientRect();
  return {
    pai: d.parentElement.parentElement.tagName,
    z: getComputedStyle(d.parentElement).zIndex,
    w: Math.round(r.width),
    dentro: r.left >= 0 && r.right <= innerWidth && r.top >= 0,
    central: Math.abs(r.left + r.width / 2 - innerWidth / 2) < 2,
  };
});
check(m.pai === "BODY" && m.z === "10050" && m.dentro && m.central && m.w <= 700, "Modal em portal, centralizado e sem corte", JSON.stringify(m));

// ── 2. Prévia ──────────────────────────────────────────────────────────────
await page.setInputFiles('input[type="file"]', planilha);
await page.waitForSelector("text=Linhas", { timeout: 15000 });
const resumo = (rotulo) => page.evaluate((r) => {
  const c = Array.from(document.querySelectorAll("div")).find(
    (d) => d.children.length === 2 && d.firstElementChild?.textContent.trim() === r && d.lastElementChild.tagName === "STRONG");
  return c ? Number(c.lastElementChild.textContent.trim()) : NaN;
}, rotulo);
check((await resumo("Linhas")) === 5, "Total de linhas = 5");
check((await resumo("Novos")) === 2, "Novos = 2", String(await resumo("Novos")));
check((await resumo("Divergência de valor")) === 1, "Divergência de valor = 1", String(await resumo("Divergência de valor")));
check((await resumo("Duplicados")) === 1, "Duplicados no arquivo = 1", String(await resumo("Duplicados")));
check((await resumo("Inválidos")) === 1, "Inválidos = 1", String(await resumo("Inválidos")));

const texto = await page.locator('[role="dialog"] table').textContent();
check(texto.includes("ULTRASSONOGRAFIA ABDOMINAL"), "Nome em caixa alta na prévia");
check(texto.includes("R$ 1.250,50"), "Valor brasileiro lido corretamente", texto.match(/R\$ [\d.,]+/g)?.join(" | "));
check(texto.includes("R$ 150,00"), "Valor simples lido corretamente");
check(texto.includes("CONSULTA FICTICIA"), "Coluna Exame interpretada como tipo de exame");
check(texto.includes("DIVERGENTE"), "Divergência sinalizada para revisão");
check(texto.includes("repetido no arquivo"), "Duplicidade no arquivo sinalizada");
check(texto.includes("Valor inválido"), "Registro inválido sinalizado");
await page.screenshot({ path: path.join(OUT, "1-previa-1440.png") });

const download = await Promise.all([
  page.waitForEvent("download"),
  page.getByRole("button", { name: /Baixar relatório/ }).click(),
]).then(([d]) => d);
check(download.suggestedFilename() === "Exames_Procedimentos_inconsistencias.csv", "Relatório de inconsistências disponível");

// ── 3. Importação sem atualizar divergentes ────────────────────────────────
await page.getByRole("button", { name: /Confirmar Importação/ }).click();
await page.waitForSelector("text=Importação concluída", { timeout: 20000 });
await page.screenshot({ path: path.join(OUT, "2-resultado-1440.png") });

const novos = await db.query(
  "SELECT p.nome, p.valor::text AS valor, t.nome AS tipo FROM regula_procedimentos p JOIN regula_tipo_exame t ON t.id=p.tipo_exame_id WHERE p.nome IN ('ULTRASSONOGRAFIA ABDOMINAL','CONSULTA EM CARDIOLOGIA') ORDER BY p.nome",
);
check(novos.rows.length === 2, "Dois procedimentos gravados", `obtido ${novos.rows.length}`);
check(novos.rows.some((r) => r.nome === "ULTRASSONOGRAFIA ABDOMINAL" && r.valor === "150.00"), "Nome em caixa alta e valor 150.00 no banco", JSON.stringify(novos.rows));
check(novos.rows.some((r) => r.valor === "1250.50"), "Valor R$ 1.250,50 gravado como 1250.50");
const tipoCriado = await db.query("SELECT nome FROM regula_tipo_exame WHERE nome = 'CONSULTA FICTICIA'");
check(tipoCriado.rows.length === 1, "Tipo de exame novo criado a partir da coluna Exame");
const divergente = await db.query("SELECT valor::text AS valor FROM regula_procedimentos WHERE id=$1", [existenteId]);
check(divergente.rows[0].valor === "100.00", "Valor existente preservado sem confirmação explícita", divergente.rows[0].valor);
check((await db.query("SELECT 1 FROM regula_procedimentos WHERE nome = 'EXAME SEM VALOR'")).rows.length === 0, "Registro inválido não gravado");
const audit = await db.query("SELECT detalhes FROM audit_logs WHERE entidade='Procedimento' AND entidade_id='importacao' ORDER BY created_at DESC LIMIT 1");
check(audit.rows[0]?.detalhes?.inseridos === 2, "Auditoria registrada", JSON.stringify(audit.rows[0]?.detalhes || {}));

// ── 4. Reimportação: idempotente ───────────────────────────────────────────
await page.getByRole("button", { name: "Fechar" }).last().click();
await page.waitForTimeout(500);
await page.getByRole("button", { name: "Importar Excel" }).click();
await page.waitForSelector('[role="dialog"]');
await page.setInputFiles('input[type="file"]', planilha);
await page.waitForSelector("text=Linhas", { timeout: 15000 });
check((await resumo("Novos")) === 0, "Reimportação não gera novos", String(await resumo("Novos")));
check((await resumo("Já cadastrados")) === 2, "Reimportação reconhece os 2 já cadastrados", String(await resumo("Já cadastrados")));
check((await page.getByRole("button", { name: /Confirmar Importação/ }).isDisabled()), "Confirmar desabilitado sem novos");

// ── 5. Atualização explícita de valor divergente ───────────────────────────
await page.locator('input[type="checkbox"]').check();
const textoReimport = await page.locator('[role="dialog"]').textContent();
check(textoReimport.includes("Atualizar o valor"), "Opção explícita de atualizar valores divergentes");
await page.getByRole("button", { name: "Cancelar" }).click();
await page.waitForTimeout(400);

// ── 6. Consulta e disponibilidade na Regulação ─────────────────────────────
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector("text=Exames e Procedimentos", { timeout: 20000 });
const lista = await page.locator("table").first().textContent();
check(lista.includes("ULTRASSONOGRAFIA ABDOMINAL"), "Procedimento importado aparece na consulta");
check(lista.includes("CONSULTA EM CARDIOLOGIA"), "Segundo procedimento aparece na consulta");
await page.screenshot({ path: path.join(OUT, "3-consulta-1440.png") });

// A seleção da Regulação é montada em runtime: examina os procedimentos
// disponíveis (ativo e tipo de exame ativo) no navegador.
await page.goto("http://localhost:3000/regulacao?tab=NOVO_PEDIDO", { waitUntil: "networkidle" });
await page.waitForTimeout(1500);
// Seleciona o tipo de exame importado: o dropdown de procedimento passa a
// listar só os procedimentos disponíveis (ativo + tipo ativo) dele.
const selectExame = page.locator("select").filter({ hasText: "CONSULTA FICTICIA" }).first();
await selectExame.selectOption({ label: "CONSULTA FICTICIA" });
await page.waitForTimeout(800);
const naRegulacao = await page.evaluate(() => {
  const selects = Array.from(document.querySelectorAll("select"));
  const opcoes = selects.flatMap((s) => Array.from(s.options).map((o) => o.textContent.trim()));
  return {
    opcoes,
    temProcedimento: opcoes.some((t) => t.includes("CONSULTA EM CARDIOLOGIA")),
  };
});
check(naRegulacao.temProcedimento, "Procedimento importado disponível na seleção da Regulação", JSON.stringify(naRegulacao.opcoes));
await page.screenshot({ path: path.join(OUT, "4-regulacao-1440.png") });

check(errosConsole.length === 0, "Console sem erros", errosConsole.join(" | "));

// Limpeza dos dados fictícios.
await db.query(`DELETE FROM regula_procedimentos
  WHERE nome LIKE '%FICTICI%'
     OR tipo_exame_id IN (SELECT id FROM regula_tipo_exame WHERE nome LIKE '%FICTICI%')`);
await db.query("DELETE FROM regula_tipo_exame WHERE nome LIKE '%FICTICI%'");
await db.query("DELETE FROM audit_logs WHERE entidade='Procedimento' AND entidade_id='importacao'");
await db.query("DELETE FROM user_sessions WHERE token=$1", [token]);
await db.end(); await browser.close();

console.log(`\n${ok} OK / ${falhas.length} FALHA — capturas em ${OUT}`);
if (falhas.length) process.exit(1);
