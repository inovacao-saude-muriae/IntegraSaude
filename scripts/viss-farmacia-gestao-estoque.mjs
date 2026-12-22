// Farmácia Judicial — validação visual da gestão de estoque pelo FLUXO REAL
// de autenticação (tela de login + segundo fator TOTP gerado pelo segredo da
// conta de teste; nada de sessão fabricada, nada de MFA contornado).
//
// Gera capturas em %TEMP%/farmacia-gestao-estoque (desktop 1440 e mobile 390).
//
// Uso: node scripts/viss-farmacia-gestao-estoque.mjs <login> <senha>
import { chromium } from "playwright";
import { config } from "dotenv";
import fs from "fs";
import path from "path";
import crypto from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

config({ path: ".env.local", quiet: true });
const OUT = path.join(process.env.TEMP || ".", "farmacia-gestao-estoque");
fs.mkdirSync(OUT, { recursive: true });

const LOGIN = process.argv[2];
const SENHA = process.argv[3];
if (!LOGIN || !SENHA) {
  console.error("Informe login e senha: node scripts/viss-farmacia-gestao-estoque.mjs <login> <senha>");
  process.exit(1);
}

let falhas = 0;
const teste = (c, t) => {
  if (!c) falhas += 1;
  console.log(`${c ? "OK  " : "FALHA"} ${t}`);
};

// ── TOTP (RFC 6238) — o mesmo código que o aplicativo autenticador mostra ──
function base32Decode(s) {
  const alfabeto = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const limpo = s.replace(/=+$/, "").toUpperCase().replace(/\s/g, "");
  let bits = "";
  for (const ch of limpo) {
    const idx = alfabeto.indexOf(ch);
    if (idx < 0) throw new Error(`Base32 inválido: ${ch}`);
    bits += idx.toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

function totp(segredoBase32, passo = 30, digitos = 6) {
  const chave = base32Decode(segredoBase32);
  const contador = Math.floor(Date.now() / 1000 / passo);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(contador / 0x100000000), 0);
  buf.writeUInt32BE(contador >>> 0, 4);
  const hmac = crypto.createHmac("sha1", chave).update(buf).digest();
  const off = hmac[hmac.length - 1] & 0x0f;
  const codigo =
    ((hmac[off] & 0x7f) << 24) |
    (hmac[off + 1] << 16) |
    (hmac[off + 2] << 8) |
    hmac[off + 3];
  return String(codigo % 10 ** digitos).padStart(digitos, "0");
}

// ── Segredo TOTP da conta, lido do banco e decifrado com MFA_CHAVE_CIFRA ──
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

async function segredoDaConta(userId) {
  const linhas = await prisma.$queryRawUnsafe(
    "SELECT segredo_cifrado, chave_versao, ativo FROM mfa_credenciais WHERE user_id=$1",
    userId,
  );
  if (!linhas.length) return null;
  return linhas[0];
}

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});
const page = await ctx.newPage();
const shot = async (nome) => {
  const p = path.join(OUT, `${nome}.png`);
  await page.screenshot({ path: p, fullPage: false });
  console.log(`  captura: ${p}`);
  return p;
};

// ── 1) Login real pela tela ────────────────────────────────────────────────
await page.goto("http://localhost:3000/login", { waitUntil: "networkidle" });
await page.fill('input[name="cpf"]', LOGIN);
await page.fill('input[name="senha"]', SENHA);
await page.click('button[type="submit"]');
await page.waitForTimeout(2500);

// ── 2) Segundo fator, se pedido ────────────────────────────────────────────
const pediuCodigo = await page.locator('input[name="codigo"]').count();
if (pediuCodigo > 0) {
  console.log("  segundo fator solicitado pela tela de login");
  const cred = await segredoDaConta(LOGIN);
  if (!cred) throw new Error("Conta sem credencial MFA no banco");
  const { decifrarSegredo } = await import("../src/lib/mfaCifra.js");
  const segredo = decifrarSegredo(cred.segredo_cifrado);
  const codigo = totp(segredo);
  await page.fill('input[name="codigo"]', codigo);
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2500);
} else {
  console.log("  login direto (conta sem segundo fator)");
}

const urlAtual = page.url();
console.log("  URL após login:", urlAtual);
teste(!urlAtual.includes("/login"), "Login pela tela real concluído (fora de /login)");
if (urlAtual.includes("/login")) {
  await shot("0-login-falhou");
  await browser.close();
  await prisma.$disconnect();
  process.exit(1);
}

// ── 3) Página de estoque ───────────────────────────────────────────────────
await page.goto("http://localhost:3000/camara-tecnica/farmacia-judicial?tab=ESTOQUE", {
  waitUntil: "networkidle",
});
await page.waitForTimeout(2500);

const indicadores = await page.evaluate(() => {
  const cards = [...document.querySelectorAll('[class*="indicadorCard"]')];
  return cards.map((c) => c.innerText.replace(/\s+/g, " ").trim());
});
console.log("Indicadores:", JSON.stringify(indicadores));
teste(indicadores.length === 3, `Três indicadores na página (${indicadores.length})`);
await shot("1-estoque-indicadores");

// ── 4) Popup de alertas ────────────────────────────────────────────────────
// O popup é decidido na MONTAGEM (sessionStorage) — para vê-lo como numa
// primeira visita da sessão, abre-se uma aba nova no mesmo contexto.
const paginaAlerta = await ctx.newPage();
await paginaAlerta.goto(
  "http://localhost:3000/camara-tecnica/farmacia-judicial?tab=ESTOQUE",
  { waitUntil: "networkidle" },
);
await paginaAlerta.waitForTimeout(2500);
await paginaAlerta.screenshot({
  path: path.join(OUT, "2-popup-alertas.png"),
});
console.log(`  captura: ${path.join(OUT, "2-popup-alertas.png")}`);
const temPopup = await paginaAlerta.locator("h3:has-text('Atenção ao estoque')").count();
teste(temPopup > 0, "Popup de alertas abre na primeira visita da sessão");
if (temPopup > 0) {
  const texto = await paginaAlerta.locator('[class*="popupLista"]').innerText();
  console.log("Popup:", texto.replace(/\s+/g, " "));
  await paginaAlerta.locator('button:has-text("Ver registros")').click();
  await paginaAlerta.waitForTimeout(900);
  const filtroAtivo = await paginaAlerta.evaluate(() =>
    [...document.querySelectorAll('[class*="indicadorCard"]')].some((c) =>
      String(c.className).includes("indicadorAtivo"),
    ),
  );
  teste(filtroAtivo, "Botão 'Ver registros' aplica o filtro do primeiro alerta");
  await paginaAlerta.screenshot({
    path: path.join(OUT, "2b-ver-registros-filtro.png"),
  });
  console.log(`  captura: ${path.join(OUT, "2b-ver-registros-filtro.png")}`);
  // "Ver registros" fecha o popup; se o overlay persistir, o clique no
  // indicador abaixo seria bloqueado — fecha pela própria ação do botão.
  await paginaAlerta.close();
} else {
  await paginaAlerta.close();
}

// A aba principal ainda tem o popup aberto (ela é a primeira visita da
// sessão): fecha antes de continuar, como o usuário faria.
const popupNaPrincipal = page.locator('[class*="modalOverlay"]');
if ((await popupNaPrincipal.count()) > 0) {
  await page.locator('button:has-text("Ver registros")').click();
  await page.waitForTimeout(900);
  await page.locator('button:has-text("Limpar filtro")').click();
  await page.waitForTimeout(700);
}
// ── 5) Filtro de medicamentos vencidos ────────────────────────────────────
await page.locator('[class*="indicadorCard"]').nth(0).click();
await page.waitForTimeout(900);
const linhasVencidos = await page.evaluate(() => {
  const t = [...document.querySelectorAll("table")].find((x) =>
    x.innerText.includes("Disponível"),
  );
  return t ? [...t.querySelectorAll("tbody tr")].length : -1;
});
teste(linhasVencidos >= 0, `Filtro de vencidos exibido (linhas: ${linhasVencidos})`);
await shot("3-filtro-vencidos");
await page.locator('button:has-text("Limpar filtro")').click();
await page.waitForTimeout(700);

// ── 6) Filtro de próximos do vencimento ───────────────────────────────────
await page.locator('[class*="indicadorCard"]').nth(1).click();
await page.waitForTimeout(900);
const linhasProximos = await page.evaluate(() => {
  const t = [...document.querySelectorAll("table")].find((x) =>
    x.innerText.includes("Disponível"),
  );
  return t ? [...t.querySelectorAll("tbody tr")].length : -1;
});
teste(linhasProximos >= 0, `Filtro de próximos do vencimento exibido (linhas: ${linhasProximos})`);
await shot("4-filtro-proximos-vencimento");
await page.locator('button:has-text("Limpar filtro")').click();
await page.waitForTimeout(700);

// ── 7) Filtro de estoque baixo ────────────────────────────────────────────
await page.locator('[class*="indicadorCard"]').nth(2).click();
await page.waitForTimeout(900);
const linhasBaixo = await page.evaluate(() => {
  const t = [...document.querySelectorAll("table")].find((x) =>
    x.innerText.includes("Disponível"),
  );
  return t ? [...t.querySelectorAll("tbody tr")].length : -1;
});
teste(linhasBaixo >= 0, `Filtro de estoque baixo/zerado exibido (linhas: ${linhasBaixo})`);
await shot("5-filtro-estoque-baixo");
await page.locator('button:has-text("Limpar filtro")').click();
await page.waitForTimeout(700);

// ── 8) Modal de baixa de medicamentos ─────────────────────────────────────
await page.locator('button:has-text("Histórico")').first().click();
await page.waitForTimeout(900);
const btnBaixa = page.locator('button:has-text("Dar baixa")').first();
const temBaixa = await btnBaixa.count();
teste(temBaixa > 0, "Botão 'Dar baixa' presente na linha do lote");
if (temBaixa > 0) {
  await btnBaixa.click();
  await page.waitForTimeout(700);
  const modalBaixa = await page.locator("h3:has-text('Dar baixa no lote')").count();
  teste(modalBaixa > 0, "Modal de baixa abre");
  await shot("6-modal-baixa");
  await page.locator('button:has-text("Cancelar")').last().click();
  await page.waitForTimeout(500);
}

// ── 9) Configuração do estoque mínimo ─────────────────────────────────────
// Fecha o modal de histórico antes de abrir o próximo.
await page.locator('[class*="modalOverlay"]').first().click({ position: { x: 8, y: 8 } });
await page.waitForTimeout(700);
const btnMin = page.locator('button[title="Configurar estoque mínimo"]').first();
const temMin = await btnMin.count();
teste(temMin > 0, "Botão de configurar estoque mínimo presente");
if (temMin > 0) {
  await btnMin.click();
  await page.waitForTimeout(700);
  const modalMin = await page.locator("h3:has-text('Estoque mínimo')").count();
  teste(modalMin > 0, "Modal de estoque mínimo abre");
  await shot("7-modal-estoque-minimo");
  await page.locator('button:has-text("Cancelar")').last().click();
  await page.waitForTimeout(500);
}

// ── 10) Histórico das baixas realizadas ───────────────────────────────────
const baixasNoBanco = await prisma.$queryRawUnsafe(
  "SELECT count(*)::int AS total FROM farmacia_baixas_estoque",
);
console.log("Baixas registradas no banco:", baixasNoBanco[0].total);
const btnHist = page.locator('button:has-text("Ver lotes"), button:has-text("Histórico")').first();
if ((await btnHist.count()) > 0) {
  await btnHist.click();
  await page.waitForTimeout(800);
  const modalHist = await page.locator("h3:has-text('Histórico')").count();
  teste(modalHist > 0, "Modal de histórico do medicamento abre");
  await shot("8-historico");
  await page.locator('[class*="modalOverlay"]').first().click({ position: { x: 8, y: 8 } });
  await page.waitForTimeout(500);
}

// ── 11) Mobile (390x844) ──────────────────────────────────────────────────
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(900);
await shot("9-mobile-estoque");
await page.locator('[class*="indicadorCard"]').nth(0).click();
await page.waitForTimeout(900);
await shot("10-mobile-filtro-vencidos");
await page.locator('button:has-text("Limpar filtro")').click();
await page.waitForTimeout(600);
const btnBaixaMob = page.locator('button:has-text("Baixa")').first();
if ((await btnBaixaMob.count()) > 0) {
  await btnBaixaMob.click();
  await page.waitForTimeout(700);
  await shot("11-mobile-modal-baixa");
}

await browser.close();
await prisma.$disconnect();
console.log(falhas === 0 ? "RESULTADO: VALIDACAO VISUAL OK" : `RESULTADO: ${falhas} FALHA(S)`);
process.exitCode = falhas === 0 ? 0 : 1;
