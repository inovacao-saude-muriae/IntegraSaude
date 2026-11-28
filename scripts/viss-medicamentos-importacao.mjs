// Suíte de Medicamentos: campo Volume do Frasco (condicional), caixa alta,
// importação por planilha (4 colunas + volume opcional) e pendência de volume.
import { chromium } from "playwright";
import { config } from "dotenv";
import { SignJWT } from "jose";
import pg from "pg";
import fs from "fs";
import path from "path";
import XLSXmod from "xlsx";
const XLSX = XLSXmod.readFile ? XLSXmod : XLSXmod.default;

config({ path: ".env.local" });
const OUT = path.join(process.env.TEMP || ".", "medicamentos-importacao");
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

// Limpeza de execuções anteriores + medicamento existente fictício (duplicidade).
// Limpeza tolerante: registros fictícios podem ter vínculos (estoque/dispensação).
const limparFicticios = async () => {
  for (const nome of [
    "DIPIRONA GOTAS FICTICIA", "AMOXICILINA FICTÍCIA", "SORO FISIOLÓGICO FICTÍCIO",
    "IBUPROFENO FICTÍCIO", "ALPRAZOLAM FICTÍCIO", "LORATADINA FICTÍCIA",
    "DIPIRONA FICTICIA", "SEMCONCENTRACAO FICTICIA", "TIPO FICTICIO",
  ]) {
    try {
      await db.query("DELETE FROM farmacia_medicamentos WHERE nome = $1", [nome]);
    } catch (e) {
      console.log("AVISO: registro fictício com vínculo preservado:", nome);
    }
  }
};
await limparFicticios();
await db.query("INSERT INTO farmacia_medicamentos (nome, tipo, dosagem, ativo) VALUES ('DIPIRONA FICTICIA','Comprimido','500 mg',true)");
// Frasco já cadastrado e sem volume: entra na prévia como frasco pendente.
await db.query("INSERT INTO farmacia_medicamentos (nome, tipo, dosagem, volume_frasco_ml, ativo) VALUES ('IBUPROFENO FICTÍCIO','Frasco','50 mg',NULL,true) ON CONFLICT DO NOTHING");

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
await ctx.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
const page = await ctx.newPage();
const errosConsole = [];
page.on("pageerror", (e) => errosConsole.push(String(e)));

await page.goto("http://localhost:3000/gerenciamento/medicamentos", { waitUntil: "networkidle" });
await page.waitForSelector("text=Medicamentos do Catálogo", { timeout: 20000 });

// ── 1. Campo condicional Volume do Frasco ─────────────────────────────────
await page.getByRole("button", { name: "Cadastrar medicamento" }).click();
await page.waitForSelector("text=Novo medicamento", { timeout: 10000 });
const modal = page.locator("form").last();
const campoVolume = page.locator("#volumeFrasco");
check((await campoVolume.count()) === 0, "Volume oculto com tipo Comprimido");

const selectTipo = modal.locator("select").last();
await selectTipo.selectOption("Frasco");
await page.waitForTimeout(300);
check((await campoVolume.count()) === 1, "Selecionar Frasco exibe o campo Volume do Frasco (mL)");
check((await page.locator("text=Volume do Frasco (mL)").count()) > 0, "Rótulo 'Volume do Frasco (mL)'");
check((await campoVolume.getAttribute("placeholder")) === "Ex.: 100", "Placeholder 'Ex.: 100'");
await campoVolume.fill("-12a3.4");
check((await campoVolume.inputValue()) === "1234", "Aceita apenas dígitos (bloqueia letras, sinais e símbolos)", await campoVolume.inputValue());
await page.screenshot({ path: path.join(OUT, "1-form-frasco-1440.png") });

// Obrigatoriedade: sem volume o navegador bloqueia o envio.
await campoVolume.fill("");
const nomeInput = modal.locator("input").first();
await nomeInput.fill("dipirona gotas ficticia");
check((await nomeInput.inputValue()) === "DIPIRONA GOTAS FICTICIA", "Nome convertido para caixa alta ao digitar");
await modal.locator('input[type="number"]').first().fill("500");
await page.getByRole("button", { name: "Salvar" }).click();
await page.waitForTimeout(600);
const bloqueou = await page.evaluate(() => {
  const i = document.querySelector("#volumeFrasco");
  return Boolean(i) && !i.validity.valid;
});
check(bloqueou, "Volume obrigatório quando o tipo é Frasco");
check((await db.query("SELECT 1 FROM farmacia_medicamentos WHERE nome LIKE '%GOTAS FICTICIA%'")).rows.length === 0, "Não gravou sem volume");

await campoVolume.fill("100");
await page.getByRole("button", { name: "Salvar" }).click();
await page.waitForTimeout(500);
await page.getByRole("button", { name: "Salvar" }).last().click();
await page.waitForSelector("text=Medicamentos do Catálogo", { timeout: 15000 });
await page.waitForTimeout(2000);
const gravado = await db.query("SELECT nome, tipo, dosagem, volume_frasco_ml FROM farmacia_medicamentos WHERE nome = 'DIPIRONA GOTAS FICTICIA'");
check(gravado.rows.length === 1, "Medicamento Frasco gravado");
check(gravado.rows[0]?.volume_frasco_ml === 100, "Volume gravado no PostgreSQL (100)", JSON.stringify(gravado.rows[0]));
check(gravado.rows[0]?.dosagem === "500 mg", "Concentração permanece separada do volume", gravado.rows[0]?.dosagem);
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector("text=Medicamentos do Catálogo", { timeout: 15000 });
await page.waitForTimeout(1500);
check((await page.locator("text=100 mL").count()) > 0, "Consulta exibe o volume do frasco",
  await page.locator("table").innerText().then((t) => t.slice(0, 400)));

// ── 2. Edição carrega o volume salvo ──────────────────────────────────────
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector("text=Medicamentos do Catálogo", { timeout: 15000 });
await page.waitForTimeout(1500);
const linha = page.locator("tr", { hasText: "DIPIRONA GOTAS FICTICIA" });
await linha.getByRole("button", { name: "Editar" }).click();
await page.waitForSelector("text=Editar medicamento");
await page.waitForSelector("#volumeFrasco", { timeout: 10000 });
check((await page.locator("#volumeFrasco").inputValue()) === "100", "Edição carrega o volume salvo", await page.locator("#volumeFrasco").inputValue());
await page.locator("#volumeFrasco").fill("200");
await page.getByRole("button", { name: "Atualizar" }).click();
await page.waitForTimeout(500);
await page.getByRole("button", { name: "Salvar" }).last().click();
await page.waitForTimeout(2500);
check((await db.query("SELECT volume_frasco_ml FROM farmacia_medicamentos WHERE nome='DIPIRONA GOTAS FICTICIA'")).rows[0].volume_frasco_ml === 200, "Edição do volume grava no banco");

// Tipo diferente de Frasco não permite volume
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector("text=Medicamentos do Catálogo", { timeout: 15000 });
await page.waitForTimeout(1500);
await page.locator("tr", { hasText: "DIPIRONA GOTAS FICTICIA" }).getByRole("button", { name: "Editar" }).click();
await page.waitForSelector("text=Editar medicamento");
await page.waitForSelector("#volumeFrasco", { timeout: 10000 });
await page.locator("form").last().locator("select").last().selectOption("Ampola");
await page.waitForTimeout(300);
check((await page.locator("#volumeFrasco").count()) === 0, "Trocar o tipo oculta o campo Volume");
await page.getByRole("button", { name: "Atualizar" }).click();
await page.waitForTimeout(500);
await page.getByRole("button", { name: "Salvar" }).last().click();
await page.waitForTimeout(2500);
const semVolume = await db.query("SELECT tipo, volume_frasco_ml FROM farmacia_medicamentos WHERE nome='DIPIRONA GOTAS FICTICIA'");
check(semVolume.rows[0].volume_frasco_ml === null, "Volume incompatível não é enviado (NULL no banco)", JSON.stringify(semVolume.rows[0]));
await db.query("UPDATE farmacia_medicamentos SET tipo='Frasco', volume_frasco_ml=200 WHERE nome='DIPIRONA GOTAS FICTICIA'");

// ── 3. Importação por planilha ────────────────────────────────────────────
const planilha = path.join(OUT, "medicamentos.xlsx");
const livro = XLSXmod.utils.book_new();
XLSXmod.utils.book_append_sheet(livro, XLSXmod.utils.aoa_to_sheet([
  ["Medicamento", "Concentração", "Tipo", "Data do cadastro"],
  ["  dipirona   ficticia ", "500 mg", "Comprimido", "10/01/2026"],   // já existente
  ["Amoxicilina Fictícia", "500 mg", "Cápsula", "12/02/2026"],        // tipo inválido
  ["Soro Fisiológico Fictício", "0,9%", "Frasco", "15/03/2026"],      // frasco sem volume
  ["Ibuprofeno Fictício", "50 mg", "Frasco", "20/04/2026"],           // já cadastrado, frasco sem volume
  ["Ibuprofeno Fictício", "50 mg", "Comprimido", "20/04/2026"],       // duplicado no arquivo (nome+concentração)
  ["Alprazolam Fictício", "1 mg", "Comprimido", "21/04/2026"],        // novo
  ["Alprazolam Fictício", "2 mg", "Comprimido", "21/04/2026"],        // novo (concentração diferente)
  ["Loratadina Fictícia", "", "Comprimido", "22/04/2026"],            // concentração vazia
  ["Loratadina Fictícia", "", "Frasco", "22/04/2026"],                // duplicado (vazia = vazia)
]), "Medicamentos");
XLSXmod.writeFile(livro, planilha);

await page.getByRole("button", { name: "Importar Excel" }).click();
await page.waitForSelector('[role="dialog"]', { timeout: 10000 });
const m = await page.evaluate(() => {
  const d = document.querySelector('[role="dialog"]');
  const r = d.getBoundingClientRect();
  return { pai: d.parentElement.parentElement.tagName, z: getComputedStyle(d.parentElement).zIndex,
    w: Math.round(r.width), dentro: r.left >= 0 && r.right <= innerWidth,
    central: Math.abs(r.left + r.width / 2 - innerWidth / 2) < 2 };
});
check(m.pai === "BODY" && m.z === "10050" && m.dentro && m.central && m.w <= 700, "Modal em portal, centralizado e sem corte", JSON.stringify(m));

await page.setInputFiles('input[type="file"]', planilha);
await page.waitForSelector("text=Baixar relatório de inconsistências", { timeout: 20000 });
await page.waitForTimeout(1500);
const resumo = (rotulo) => page.evaluate((r) => {
  const c = Array.from(document.querySelectorAll("div")).find(
    (d) => d.children.length === 2 && d.firstElementChild?.tagName === "SPAN" &&
      d.firstElementChild.textContent.trim() === r && d.lastElementChild.tagName === "STRONG");
  return c ? Number(c.lastElementChild.textContent.trim()) : NaN;
}, rotulo);
check((await resumo("Medicamentos")) === 9, "Total identificado = 9", String(await resumo("Medicamentos")));
check((await resumo("Novos")) === 4, "Novos = 4", String(await resumo("Novos")));
check((await resumo("Já existentes")) === 2, "Já existentes = 2", String(await resumo("Já existentes")));
check((await resumo("Duplicados")) === 2, "Duplicados = 2 (tipo/volume não abrem exceção)", String(await resumo("Duplicados")));
check((await resumo("Inválidos")) === 1, "Inválidos = 1", String(await resumo("Inválidos")));
check((await resumo("Frascos sem volume")) === 2, "Frascos sem volume = 2", String(await resumo("Frascos sem volume")));
const cabecalho = (await page.locator('[role="dialog"] table thead').innerText()).toUpperCase();
const texto = await page.locator('[role="dialog"] table').innerText();
check(texto.includes("SORO FISIOLÓGICO FICTÍCIO"), "Nome em caixa alta na prévia");
check(cabecalho.includes("DATA") && !cabecalho.includes("DATA DO CADASTRO"), "Coluna 'Data' da prévia não colide com o rótulo 'Data do cadastro'", cabecalho.replace(/\n/g, " | "));
check(texto.includes("PENDENTE VOLUME"), "Frasco sem volume indicado como pendente", texto.slice(0, 300));
check(texto.includes("15/03/2026"), "Data do cadastro lida da planilha");
await page.screenshot({ path: path.join(OUT, "2-previa-1440.png") });

await page.getByRole("button", { name: /Confirmar Importação/ }).click();
await page.waitForSelector("text=Importação concluída", { timeout: 20000 });
await page.screenshot({ path: path.join(OUT, "3-resultado-1440.png") });

const importados = await db.query(
  "SELECT nome, dosagem, tipo, volume_frasco_ml, created_at FROM farmacia_medicamentos WHERE nome IN ('SORO FISIOLÓGICO FICTÍCIO','IBUPROFENO FICTÍCIO') ORDER BY nome",
);
check(importados.rows.length === 2, "Dois medicamentos novos gravados", `obtido ${importados.rows.length}`);
check(importados.rows.every((r) => r.volume_frasco_ml === null), "Frascos importados sem volume ficam pendentes (NULL)");
check(importados.rows.some((r) => r.dosagem === "0.9 %" || r.dosagem === "0,9%"), "Concentração preservada", JSON.stringify(importados.rows.map(r => r.dosagem)));
const dataGravada = importados.rows.find((r) => r.nome === "SORO FISIOLÓGICO FICTÍCIO").created_at;
check(new Date(dataGravada).toISOString().slice(0, 10) === "2026-03-15", "Data do cadastro da planilha preservada em created_at", String(dataGravada));
check((await db.query("SELECT 1 FROM farmacia_medicamentos WHERE nome LIKE 'AMOXICILINA%'")).rows.length === 0, "Tipo inválido não gravado");
check((await db.query("SELECT count(*)::int AS n FROM farmacia_medicamentos WHERE nome='IBUPROFENO FICTÍCIO'")).rows[0].n === 1, "Duplicado no arquivo gravado uma vez");
check((await db.query("SELECT count(*)::int AS n FROM farmacia_medicamentos WHERE nome='ALPRAZOLAM FICTÍCIO'")).rows[0].n === 2, "Concentrações diferentes permitidas (ALPRAZOLAM 1 mg e 2 mg)");
check((await db.query("SELECT count(*)::int AS n FROM farmacia_medicamentos WHERE nome='LORATADINA FICTÍCIA'")).rows[0].n === 1, "Concentração vazia repetida é duplicidade (gravado uma vez)");
const audit = await db.query("SELECT detalhes FROM audit_logs WHERE entidade='Medicamento' AND entidade_id='importacao' ORDER BY created_at DESC LIMIT 1");
check(audit.rows[0]?.detalhes?.inseridos === 4, "Auditoria registrada", JSON.stringify(audit.rows[0]?.detalhes || {}));

// ── 4. Reimportação idempotente + consulta ────────────────────────────────
await page.getByRole("button", { name: "Fechar" }).last().click();
await page.waitForTimeout(500);
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector("text=Medicamentos do Catálogo");
check((await page.locator("text=SORO FISIOLÓGICO FICTÍCIO").count()) > 0, "Medicamento importado aparece na consulta");
check((await page.locator("text=Pendente").count()) > 0, "Consulta indica frasco pendente de volume");
await page.screenshot({ path: path.join(OUT, "4-consulta-1440.png") });

await page.getByRole("button", { name: "Importar Excel" }).click();
await page.waitForSelector('[role="dialog"]');
await page.setInputFiles('input[type="file"]', planilha);
await page.waitForSelector("text=Baixar relatório de inconsistências", { timeout: 20000 });
await page.waitForTimeout(1200);
check((await resumo("Novos")) === 0, "Reimportação não gera novos", String(await resumo("Novos")));
const ficticiosAntes = (await db.query("SELECT count(*)::int AS n FROM farmacia_medicamentos WHERE nome LIKE '%FICTÍCIO%' OR nome LIKE '%FICTÍCIA%'")).rows[0].n;
check((await resumo("Já existentes")) === 6, "Reimportação reconhece os já existentes", String(await resumo("Já existentes")));
const ficticiosDepois = (await db.query("SELECT count(*)::int AS n FROM farmacia_medicamentos WHERE nome LIKE '%FICTÍCIO%' OR nome LIKE '%FICTÍCIA%'")).rows[0].n;
check(ficticiosDepois === ficticiosAntes, "Nenhuma duplicação no banco após reimportação", `${ficticiosAntes} → ${ficticiosDepois}`);
check(errosConsole.length === 0, "Console sem erros", errosConsole.join(" | "));


// ── 5. Unicidade NOME + CONCENTRAÇÃO ─────────────────────────────────────
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector("text=Medicamentos do Catálogo", { timeout: 15000 });
await page.waitForTimeout(1500);

const capturarAlerta = () => page.once("dialog", (d) => { alerta = d.message(); d.accept().catch(() => {}); });
const abrirNovo = async (nome, conc, tipo, volume) => {
  await page.getByRole("button", { name: "Cadastrar medicamento" }).click();
  await page.waitForSelector("text=Novo medicamento");
  const f = page.locator("form").last();
  await f.locator("input").first().fill(nome);
  if (conc) await f.locator('input[type="number"]').first().fill(conc);
  if (tipo) await f.locator("select").last().selectOption(tipo);
  if (volume) { await page.waitForSelector("#volumeFrasco"); await page.locator("#volumeFrasco").fill(volume); }
};
const salvarEConfirmar = async () => {
  capturarAlerta();
  await page.getByRole("button", { name: "Salvar" }).click();
  await page.waitForTimeout(800);
  const confirmar = page.getByRole("button", { name: "Salvar" }).last();
  if (await confirmar.isVisible().catch(() => false)) await confirmar.click();
  await page.waitForTimeout(2500);
};

// 1. Mesmo nome e mesma concentração → bloqueado
let alerta = "";
await abrirNovo("dipirona ficticia", "500", "Comprimido", "");
await salvarEConfirmar();
check(alerta === "Já existe um medicamento cadastrado com este nome e concentração.", "Mesmo nome e concentração: bloqueado no formulário", alerta);
await page.getByRole("button", { name: "Cancelar" }).click().catch(() => {});
await page.waitForTimeout(400);

// 2. Mesmo nome e concentração diferente → permitido
alerta = "";
await abrirNovo("dipirona ficticia", "1000", "Comprimido", "");
await salvarEConfirmar();
check(alerta === "", "Mesmo nome com concentração diferente: permitido", alerta);
check((await db.query("SELECT count(*)::int AS n FROM farmacia_medicamentos WHERE nome='DIPIRONA FICTICIA'")).rows[0].n === 2, "Concentrações diferentes gravadas (500 mg e 1000 mg)");

// 3. Concentração vazia repetida → bloqueado
await db.query("DELETE FROM farmacia_medicamentos WHERE nome='SEMCONCENTRACAO FICTICIA'");
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector("text=Medicamentos do Catálogo", { timeout: 15000 });
await page.waitForTimeout(1200);
alerta = "";
await abrirNovo("semconcentracao ficticia", "", "Comprimido", "");
await salvarEConfirmar();
check(alerta === "", "Primeiro registro com concentração vazia é aceito", alerta);
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector("text=Medicamentos do Catálogo", { timeout: 15000 });
await page.waitForTimeout(1200);
alerta = "";
await abrirNovo("semconcentracao ficticia", "", "Ampola", "");
await salvarEConfirmar();
check(alerta === "Já existe um medicamento cadastrado com este nome e concentração.", "Concentração vazia repetida: bloqueado", alerta);
await page.getByRole("button", { name: "Cancelar" }).click().catch(() => {});
await page.waitForTimeout(400);

// 4 e 5. Tipo e volume diferentes NÃO abrem exceção
await db.query("DELETE FROM farmacia_medicamentos WHERE nome='TIPO FICTICIO'");
await db.query("INSERT INTO farmacia_medicamentos (nome, tipo, dosagem, volume_frasco_ml, ativo) VALUES ('TIPO FICTICIO','Comprimido','250 mg',NULL,true)");
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector("text=Medicamentos do Catálogo", { timeout: 15000 });
await page.waitForTimeout(1200);
alerta = "";
await abrirNovo("tipo ficticio", "250", "Frasco", "100");
await salvarEConfirmar();
check(alerta === "Já existe um medicamento cadastrado com este nome e concentração.", "Mesmo nome+concentração com tipo e volume diferentes: bloqueado", alerta);
await page.getByRole("button", { name: "Cancelar" }).click().catch(() => {});
await page.waitForTimeout(400);
check((await db.query("SELECT count(*)::int AS n FROM farmacia_medicamentos WHERE nome='TIPO FICTICIO'")).rows[0].n === 1, "Nenhuma duplicidade gravada no banco");

// 6. PostgreSQL bloqueia chamadas diretas (importações simultâneas / API)
let barrado = false;
try {
  await db.query("INSERT INTO farmacia_medicamentos (nome, tipo, dosagem, ativo) VALUES ('  tipo   ficticio ','Ampola',' 250  MG ',true)");
} catch (e) { barrado = /uq_farmacia_medicamentos_nome_concentracao|duplicat|unique/i.test(String(e.message)); }
check(barrado, "Índice único do PostgreSQL bloqueia inserção direta duplicada");

// 7. Edição do próprio registro salva sem conflito
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector("text=Medicamentos do Catálogo", { timeout: 15000 });
await page.waitForTimeout(1200);
alerta = "";
await page.locator("tr", { hasText: "TIPO FICTICIO" }).getByRole("button", { name: "Editar" }).click();
await page.waitForSelector("text=Editar medicamento");
await page.locator("form").last().locator("input").first().fill("TIPO FICTICIO");
await page.getByRole("button", { name: "Atualizar" }).click();
await page.waitForTimeout(500);
await page.getByRole("button", { name: "Salvar" }).last().click();
await page.waitForTimeout(2500);
check(alerta === "", "Edição do próprio registro salva sem conflito", alerta);
check((await db.query("SELECT count(*)::int AS n FROM farmacia_medicamentos WHERE nome='TIPO FICTICIO'")).rows[0].n === 1, "Edição não duplica o registro");

// Limpeza dos dados fictícios.
await limparFicticios();
await db.query("DELETE FROM audit_logs WHERE entidade='Medicamento' AND entidade_id='importacao'");
await db.query("DELETE FROM user_sessions WHERE token=$1", [token]);
await db.end(); await browser.close();

console.log(`\n${ok} OK / ${falhas.length} FALHA — capturas em ${OUT}`);
if (falhas.length) process.exit(1);
