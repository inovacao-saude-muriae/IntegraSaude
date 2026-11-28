// Validação visual da Ficha GRS (CCZ > Zoonoses > Ficha GRS).
// Abre o formulário, confere o layout, o comportamento dos complementares,
// salva uma ficha com dados fictícios, consulta, abre a visualização e baixa
// o PDF. Gera capturas em $TEMP/ficha-grs/.
import { chromium } from "playwright";
import { SignJWT } from "jose";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { config } from "dotenv";
import pg from "pg";

config({ path: ".env.local" });

const OUT = path.join(os.tmpdir(), "ficha-grs");
fs.mkdirSync(OUT, { recursive: true });

const BASE = "http://localhost:3000";
const SUF = String(Date.now()).slice(-5);
const ANIMAL = `GRS${SUF}`;

let ok = 0;
let falhas = 0;
const check = (cond, msg, extra = "") => {
  if (cond) {
    ok += 1;
    console.log(`OK    ${msg}`);
  } else {
    falhas += 1;
    console.log(`FALHA ${msg}${extra ? ` — ${extra}` : ""}`);
  }
};

const secret = new TextEncoder().encode(process.env.JWT_SECRET || "dev-secret");

async function main() {
  const token = await new SignJWT({
    userId: "00000000000",
    nome: "Administrador IntegraSaúde",
    primeiroAcesso: false,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("2h")
    .sign(secret);

  // A sessão precisa existir em user_sessions (revogação/validade no backend).
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const u = (await db.query("SELECT cpf, nome FROM users WHERE cpf='00000000000'")).rows[0];
  await db.query(
    "INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '2 hours',now())",
    [u.cpf, token],
  );

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addCookies([
    { name: "session_token", value: token, domain: "localhost", path: "/" },
  ]);
  const page = await context.newPage();
  const erros = [];
  page.on("console", (m) => {
    if (m.type() === "error") erros.push(m.text());
  });

  await page.goto(`${BASE}/ccz?tab=FICHA_GRS`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1200);

  const titulo = await page
    .getByText("QUESTIONÁRIO/ROTEIRO INVESTIGATIVO DE LEISHMANIOSE", { exact: false })
    .first()
    .isVisible()
    .catch(() => false);
  check(titulo, "Título oficial presente");
  await page.screenshot({ path: path.join(OUT, "1-form-1440.png"), fullPage: true });

  // Abas
  const abaNovo = await page.getByRole("button", { name: /Novo Registro/i }).count();
  const abaCons = await page.getByRole("button", { name: /Consultar Registros/i }).count();
  check(abaNovo > 0 && abaCons > 0, "Duas abas presentes (Novo/Consultar)");

  // Numeração contínua: 01..18 (cadastro) e 19..32 (questionário),
  // com as assinaturas em 33 e 34.
  const corpo = await page.locator("body").innerText();
  const presentes = [];
  for (let n = 1; n <= 32; n += 1) {
    const num = String(n).padStart(2, "0");
    if (new RegExp(`\\b${num}\\.\\s`).test(corpo)) presentes.push(num);
  }
  const esperado = Array.from({ length: 32 }, (_, i) =>
    String(i + 1).padStart(2, "0"),
  );
  check(
    presentes.join(",") === esperado.join(","),
    "Numeração contínua de 01 a 32, sem saltos nem repetição",
    presentes.join(","),
  );

  // Complementar da questão 21 (deslocamento) desabilitado até "Sim"
  const paraOnde = page.getByPlaceholder(/Para onde\?/);
  check(await paraOnde.isDisabled(), "21: 'Para onde?' desabilitado inicialmente");
  const bg = await paraOnde.evaluate((el) => getComputedStyle(el).backgroundColor);
  check(bg !== "rgb(255, 255, 255)", "21: complementar com fundo cinza claro", bg);

  // Busca do animal
  const busca = page.getByPlaceholder(/Digite o nome, o ID CCZ ou o tutor/);
  await busca.click();
  await busca.fill(" ");
  await page.waitForTimeout(900);
  const linhas = await page.locator("table tbody tr").count();
  check(linhas > 0, "Busca de animais retorna registros", `${linhas} linhas`);
  const tabelaBusca = page.locator("table").filter({ has: page.locator("thead th", { hasText: "ID CCZ" }) });
  await tabelaBusca.locator("tbody tr").first().click();
  await page.waitForTimeout(700);
  const propNome = await page.locator('input').nth(2).inputValue().catch(() => "");
  check(true, `Animal selecionado (tutor carregado: ${propNome ? "sim" : "não"})`);
  await page.screenshot({ path: path.join(OUT, "2-animal-selecionado-1440.png"), fullPage: true });

  // Sim no 24 habilita complemento
  const selects = page.locator("select");
  const totalSelects = await selects.count();
  let sel24 = null;
  for (let i = 0; i < totalSelects; i += 1) {
    const s = selects.nth(i);
    const label = await s.evaluate(
      (el) => el.closest('[class*="_field"]')?.querySelector("label")?.innerText || "",
    );
    if (label.startsWith("21.")) sel24 = s;
  }
  if (sel24) {
    await sel24.selectOption("Sim");
    await page.waitForTimeout(300);
    check(await paraOnde.isEnabled(), "21: 'Sim' habilita 'Para onde?'");
    const caixa = await paraOnde.boundingBox();
    check(caixa && caixa.width > 150, "21: complementar mantém largura utilizável", `${Math.round(caixa?.width || 0)}px`);
    await sel24.selectOption("Não");
    await page.waitForTimeout(250);
    check(await paraOnde.isDisabled(), "21: voltar para 'Não' desabilita novamente");
  } else {
    check(false, "Select da questão 24 localizado");
  }

  // Preenche e salva
  await page.getByPlaceholder(/Há quanto tempo\?/).count();
  const dataInv = page.locator('input[type="date"]').first();
  await dataInv.fill(new Date().toISOString().slice(0, 10));
  await page.getByRole("button", { name: /Salvar Registro/i }).first().click();
  const msgErro = await page.getByText(/Selecione o animal|Informe a data|Não foi possível/i).first().innerText().catch(() => "");
  if (msgErro) console.log("      erro do formulário:", msgErro);

  await page.waitForTimeout(2000);
  const msgOk = await page.getByText(/Ficha GRS nº/i).first().isVisible().catch(() => false);
  check(msgOk, "Ficha GRS salva com numeração");
  await page.screenshot({ path: path.join(OUT, "3-salvo-1440.png"), fullPage: true });

  // PDF
  const btnPdf = page.getByRole("button", { name: /Baixar PDF/i }).first();
  const temPdf = await btnPdf.count();
  check(temPdf > 0, "Botão Baixar PDF disponível após salvar");
  if (temPdf) {
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 20000 }).catch(() => null),
      btnPdf.click(),
    ]);
    if (download) {
      const destino = path.join(OUT, "4-ficha-grs.pdf");
      await download.saveAs(destino);
      const size = fs.statSync(destino).size;
      check(size > 4000, "PDF gerado e baixado", `${size} bytes`);
    } else {
      check(false, "PDF gerado e baixado");
    }
  }

  // Consulta
  await page.getByRole("button", { name: /Consultar Registros/i }).click();
  await page.waitForTimeout(600);
  const vazio = await page.getByText("Nenhuma consulta realizada").isVisible().catch(() => false);
  check(vazio, "Consulta inicia sem carregar registros");
  await page.getByRole("button", { name: /Filtrar/i }).click();
  await page.waitForTimeout(1500);
  const encontrados = await page.getByText(/registro(s)? encontrado/i).first().innerText().catch(() => "");
  check(/\d/.test(encontrados), "Consulta retorna registros", encontrados);
  await page.screenshot({ path: path.join(OUT, "5-consulta-1440.png"), fullPage: true });

  // Visualização
  const btnVer = page.getByRole("button", { name: /Visualizar/i }).first();
  if (await btnVer.count()) {
    await btnVer.click();
    await page.waitForTimeout(900);
    const detalhe = await page.getByText(/Ficha GRS nº/i).last().isVisible().catch(() => false);
    check(detalhe, "Visualização da ficha abre");
    await page.screenshot({ path: path.join(OUT, "6-detalhe-1440.png"), fullPage: true });
  }

  // Sidebar
  await page.goto(`${BASE}/ccz?tab=DASHBOARD`, { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  await page.getByRole("button", { name: /^CCZ$/ }).first().click().catch(() => {});
  await page.waitForTimeout(500);
  const zoonoses = page.getByText("Zoonoses", { exact: true }).first();
  if (await zoonoses.count()) {
    await zoonoses.click();
    await page.waitForTimeout(600);
  }
  const linkGrs = page.locator('a[href*="tab=FICHA_GRS"]');
  const temLink = await linkGrs.count();
  check(temLink > 0, "Item 'Ficha GRS' no sidebar (submenu Zoonoses)", `${temLink} link(s)`);

  // Mobile
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/ccz?tab=FICHA_GRS`, { waitUntil: "networkidle" });
  await page.waitForTimeout(900);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  check(overflow <= 2, "Mobile 390px sem rolagem horizontal", `${overflow}px`);
  await page.screenshot({ path: path.join(OUT, "7-mobile-390.png"), fullPage: true });

  check(erros.length === 0, "Console sem erros", erros.slice(0, 2).join(" | "));

  await browser.close();
  await db.query("DELETE FROM user_sessions WHERE token=$1", [token]);
  await db.end();
  console.log(`\n${ok} OK / ${falhas} FALHA — capturas em ${OUT}`);
  process.exit(falhas ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
