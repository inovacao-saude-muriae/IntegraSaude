// Suíte da importação de médicos (Gerenciamento › Médicos):
// botão, leitura das 3 colunas, prévia, importação em lote, CRM duplicado,
// preservação dos existentes, inválidos, consulta, vínculo com a Regulação
// e reimportação idempotente.
import { chromium } from "playwright";
import { config } from "dotenv";
import { SignJWT } from "jose";
import pg from "pg";
import fs from "fs";
import path from "path";
import XLSXmod from "xlsx";
const XLSX = XLSXmod.readFile ? XLSXmod : XLSXmod.default;

config({ path: ".env.local" });
const OUT = path.join(process.env.TEMP || ".", "medicos-importacao");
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
await db.query(
  "INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '2 hours',now())",
  ["00000000000", token],
);

// Médico pré-existente (fictício) que NÃO pode ser sobrescrito.
const CRM_EXISTENTE = "999001";
await db.query("DELETE FROM regula_medicos WHERE crm IN ('999001','770011','770012','770013')");
await db.query("DELETE FROM user_sessions WHERE token=$1", [token]);
await db.query(
  "INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '2 hours',now())",
  ["00000000000", token],
);
await db.query(
  `INSERT INTO regula_medicos (nome, crm, uf_crm, especialidade, tipo, ativo)
   VALUES ('MEDICO JA CADASTRADO','999001','MG','Clínica Médica','Solicitante',true)`,
);

// Planilha fictícia: títulos com variação de caixa/espaços + 3 novos,
// 1 já cadastrado, 1 duplicado no arquivo e 1 inválido (sem CRM).
const planilha = path.join(OUT, "medicos-teste.xlsx");
const dados = [
  ["  nome do profissional ", "crm-mg", "Especialidade / Observação Cadastral"],
  ["DRA. ANA BEATRIZ FICTÍCIA", "770011", "Cardiologia"],
  ["DR. CARLOS EDUARDO FICTÍCIO", "770012/MG", "Ortopedia"],
  ["DRA. FERNANDA LOPES FICTÍCIA", "770013", "Pediatria"],
  ["MEDICO JA CADASTRADO", "999001", "Tentativa de sobrescrever"],
  ["DUPLICADO NO ARQUIVO", "770011", "Repetido"],
  ["SEM CRM FICTÍCIO", "", "Clínica Geral"],
];
const livro = XLSXmod.utils.book_new();
XLSXmod.utils.book_append_sheet(livro, XLSXmod.utils.aoa_to_sheet(dados), "Medicos");
XLSXmod.writeFile(livro, planilha);

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  acceptDownloads: true,
});
await ctx.addCookies([
  { name: "session_token", value: token, domain: "localhost", path: "/" },
]);
const page = await ctx.newPage();
const errosConsole = [];
page.on("pageerror", (e) => errosConsole.push(String(e)));

// ── 1. Botão na tela existente ──────────────────────────────────────────────
await page.goto("http://localhost:3000/gerenciamento/medicos", {
  waitUntil: "networkidle",
});
await page.waitForSelector("text=Médicos", { timeout: 15000 });
const btnImportar = page.getByRole("button", { name: "Importar Excel" });
check((await btnImportar.count()) > 0, "Botão Importar Excel na tela de médicos");
check(
  (await page.getByRole("button", { name: "Cadastrar novo" }).count()) > 0,
  "Cadastro manual preservado",
);

// ── 2. Modal + leitura das 3 colunas + prévia ───────────────────────────────
await btnImportar.click();
await page.waitForSelector("text=Importar Excel, Médicos", { timeout: 10000 });
check(true, "Modal de importação abre");
await page.setInputFiles('input[type="file"]', planilha);
await page.waitForSelector("text=Encontrados", { timeout: 15000 });

const resumo = (rotulo) => page.evaluate((r) => {
  const celula = Array.from(document.querySelectorAll("div")).find(
    (d) => d.children.length === 2 && d.firstElementChild && d.firstElementChild.textContent.trim() === r && d.lastElementChild.tagName === "STRONG",
  );
  return celula ? Number(celula.lastElementChild.textContent.trim()) : NaN;
}, rotulo);
const total = await resumo("Encontrados");

const novos = await resumo("Novos");
const existentes = await resumo("Já cadastrados");
const invalidos = await resumo("Inválidos");

check(total === 6, "Total de profissionais encontrados = 6", `obtido ${total}`);
check(novos === 3, "Novos cadastros = 3", `obtido ${novos}`);
check(existentes === 1, "Já cadastrados = 1", `obtido ${existentes}`);
const textoModal = await page.locator('[role="dialog"]').innerText();
const duplicados = (textoModal.match(/(\d+) registro\(s\) com CRM repetido/) || [])[1];
check(Number(duplicados) === 1, "Duplicidade no arquivo = 1", `obtido ${duplicados}`);
check(invalidos === 1, "Inválidos = 1", `obtido ${invalidos}`);

const tabela = page.locator("table").last();
check(
  (await tabela.locator("tbody tr").count()) === 6,
  "Tabela de conferência com 6 linhas",
);
const textoPrevia = await tabela.textContent();
check(textoPrevia.includes("Cardiologia"), "Especialidade lida da planilha");
check(textoPrevia.includes("770011/MG"), "CRM normalizado para número/UF");
check(textoPrevia.includes("Já cadastrado"), "Existente sinalizado na prévia");
check(textoPrevia.includes("CRM não informado"), "Inválido sinalizado para revisão");
await page.screenshot({ path: path.join(OUT, "1-previa-1440.png"), fullPage: false });


// ── 3. Confirmar importação ─────────────────────────────────────────────────
await page.getByRole("button", { name: /Confirmar Importação/ }).click();
await page.waitForSelector("text=Importação concluída", { timeout: 15000 });
await page.screenshot({ path: path.join(OUT, "2-resultado-1440.png") });

const inseridos = await db.query(
  "SELECT nome, crm, uf_crm, especialidade FROM regula_medicos WHERE crm IN ('770011','770012','770013') ORDER BY crm",
);
check(inseridos.rows.length === 3, "Três médicos novos gravados", `obtido ${inseridos.rows.length}`);
check(
  inseridos.rows.some((m) => m.nome === "DRA. ANA BEATRIZ FICTÍCIA" && m.especialidade === "Cardiologia"),
  "Nome e especialidade gravados",
);
check(
  inseridos.rows.every((m) => m.uf_crm === "MG"),
  "UF normalizada para MG",
);

const preservado = await db.query(
  "SELECT nome, especialidade FROM regula_medicos WHERE crm = '999001'",
);
check(
  preservado.rows.length === 1 &&
    preservado.rows[0].nome === "MEDICO JA CADASTRADO" &&
    preservado.rows[0].especialidade === "Clínica Médica",
  "Médico existente preservado (não sobrescrito)",
);
check(
  (await db.query("SELECT 1 FROM regula_medicos WHERE crm = '' OR crm IS NULL")).rows.length === 0,
  "Registro inválido não gravado",
);

const auditoria = await db.query(
  `SELECT detalhes FROM audit_logs WHERE entidade = 'Medico' AND entidade_id = 'importacao' ORDER BY created_at DESC LIMIT 1`,
);
check(
  auditoria.rows.length === 1 && auditoria.rows[0].detalhes?.inseridos === 3,
  "Auditoria da importação registrada",
  JSON.stringify(auditoria.rows[0]?.detalhes || {}),
);

// ── 4. Consulta dos importados + vínculo com a Regulação ────────────────────
await page.locator('[aria-label="Fechar"]').click();
await page.reload({ waitUntil: "networkidle" });
const campoBusca = page.locator('input[placeholder*="buscar"]').first();
await campoBusca.click();
await campoBusca.fill("770011");
await page.waitForTimeout(800);
check(
  (await page.locator("text=DRA. ANA BEATRIZ FICTÍCIA").count()) > 0,
  "Médico importado aparece na busca da tela existente",
);

const aux = await page.evaluate(async () => {
  const r = await fetch("/api/me");
  return r.ok;
});
check(aux, "Sessão válida na tela de médicos");

const vinculo = await db.query(
  `SELECT 1 FROM regula_medicos WHERE crm = '770011' AND ativo = true AND tipo = 'Solicitante'`,
);
check(vinculo.rows.length === 1, "Importado nasce ativo e como Solicitante (usável na Regulação)");

// ── 5. Reimportação idempotente ─────────────────────────────────────────────
await page.getByRole("button", { name: "Importar Excel" }).click();
await page.waitForSelector("text=Importar Excel, Médicos", { timeout: 10000 });
await page.setInputFiles('input[type="file"]', planilha);
await page.waitForSelector("text=Encontrados", { timeout: 15000 });
const novos2 = await resumo("Novos");
const existentes2 = await resumo("Já cadastrados");
check(novos2 === 0, "Reimportação não gera novos", `obtido ${novos2}`);
check(existentes2 === 4, "Reimportação reconhece os 4 já cadastrados", `obtido ${existentes2}`);
const totalDb = await db.query(
  "SELECT count(*)::int AS n FROM regula_medicos WHERE crm IN ('770011','770012','770013','999001')",
);
check(totalDb.rows[0].n === 4, "Nenhuma duplicação no banco", `obtido ${totalDb.rows[0].n}`);
await page.screenshot({ path: path.join(OUT, "3-reimportacao-1440.png") });

check(errosConsole.length === 0, "Console sem erros", errosConsole.join(" | "));

// Limpeza dos dados fictícios.
await db.query("DELETE FROM regula_medicos WHERE crm IN ('999001','770011','770012','770013')");
await db.query("DELETE FROM audit_logs WHERE entidade = 'Medico' AND entidade_id = 'importacao'");
await db.query("DELETE FROM user_sessions WHERE token=$1", [token]);
await db.end();
await browser.close();

console.log(`\n${ok} OK / ${falhas.length} FALHA — capturas em ${OUT}`);
if (falhas.length) process.exit(1);
