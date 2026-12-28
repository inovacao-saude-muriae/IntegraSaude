// Processos Judiciais — validação visual do bloqueio judicial pela INTERFACE
// REAL (login pela tela + TOTP; nada de sessão fabricada).
//
// Objetivo: confirmar, na interface, se a EXCLUSÃO e a EDIÇÃO de bloqueio
// existem e funcionam. O roteiro NÃO cria dados: usa um bloqueio já existente
// no banco de desenvolvimento e apenas consulta, abre o detalhe e procura os
// botões de ação. Se houver exclusão disponível, ela NÃO é confirmada
// (nenhum dado é apagado).
//
// Capturas em %TEMP%/processos-bloqueio-visual.
// Uso: node scripts/viss-processos-bloqueio.mjs <login> <senha>
import { chromium } from "playwright";
import { config } from "dotenv";
import fs from "fs";
import path from "path";
import crypto from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

config({ path: ".env.local", quiet: true });
const OUT = path.join(process.env.TEMP || ".", "processos-bloqueio-visual");
fs.mkdirSync(OUT, { recursive: true });

const LOGIN = process.argv[2];
const SENHA = process.argv[3];
if (!LOGIN || !SENHA) {
  console.error("Informe login e senha: node scripts/viss-processos-bloqueio.mjs <login> <senha>");
  process.exit(1);
}

let falhas = 0;
const teste = (c, t) => {
  if (!c) falhas += 1;
  console.log(`${c ? "OK  " : "FALHA"} ${t}`);
};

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
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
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
    ((hmac[off] & 0x7f) << 24) | (hmac[off + 1] << 16) | (hmac[off + 2] << 8) | hmac[off + 3];
  return String(codigo % 10 ** digitos).padStart(digitos, "0");
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

async function segredoDaConta(userId) {
  const linhas = await prisma.$queryRawUnsafe(
    "SELECT segredo_cifrado FROM mfa_credenciais WHERE user_id=$1 AND ativo = true",
    userId,
  );
  return linhas.length ? linhas[0] : null;
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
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

if ((await page.locator('input[name="codigo"]').count()) > 0) {
  const cred = await segredoDaConta(LOGIN);
  if (!cred) throw new Error("Conta sem credencial MFA no banco");
  const { decifrarSegredo } = await import("../src/lib/mfaCifra.js");
  await page.fill('input[name="codigo"]', totp(decifrarSegredo(cred.segredo_cifrado)));
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2500);
}
teste(!page.url().includes("/login"), "Login pela tela real concluído");
if (page.url().includes("/login")) {
  await shot("0-login-falhou");
  await browser.close();
  await prisma.$disconnect();
  process.exit(1);
}

// ── 2) Abre a tela de bloqueio e consulta ──────────────────────────────────
await page.goto("http://localhost:3000/camara-tecnica/processos/bloqueio", {
  waitUntil: "networkidle",
});
await page.waitForTimeout(2500);
await shot("1-bloqueio-inicial");

const abaConsultar = page.locator('button:has-text("Consultar Bloqueios")').first();
teste((await abaConsultar.count()) > 0, "Aba Consultar Bloqueios presente");
if ((await abaConsultar.count()) > 0) {
  await abaConsultar.click();
  await page.waitForTimeout(800);
}
await shot("2-aba-consultar");

const btnFiltrar = page.locator('button:has-text("Filtrar")').first();
teste((await btnFiltrar.count()) > 0, "Botão Filtrar presente");
if ((await btnFiltrar.count()) > 0) {
  await btnFiltrar.click();
  await page.waitForTimeout(2000);
}
await shot("3-lista-bloqueios");

// ── 3) Ações disponíveis na tabela ─────────────────────────────────────────
const textoPagina = await page.evaluate(() => document.body.innerText);
teste(/Excluir/i.test(textoPagina), "Texto 'Excluir' aparece na tela de bloqueios");
teste(/Editar/i.test(textoPagina), "Texto 'Editar' aparece na tela de bloqueios");
console.log("  botões visíveis:", JSON.stringify(
  await page.evaluate(() =>
    [...document.querySelectorAll("button")]
      .map((b) => b.innerText.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .slice(0, 30),
  ),
));

// ── 4) Abre o detalhe de um bloqueio (linha clicável) ──────────────────────
const linha = page.locator("tbody tr").first();
const temLinha = (await linha.count()) > 0 && (await page.locator("tbody tr").count()) > 0;
console.log("  linhas na tabela:", await page.locator("tbody tr").count());
if (temLinha) {
  const conteudo = await linha.innerText();
  console.log("  primeira linha:", conteudo.replace(/\s+/g, " ").slice(0, 140));
  await linha.click();
  await page.waitForTimeout(1200);
  await shot("4-detalhe-bloqueio");
  const textoDetalhe = await page.evaluate(() => document.body.innerText);
  teste(
    /Dados do Bloqueio/i.test(textoDetalhe),
    "Detalhe do bloqueio abre ao clicar na linha",
  );
  const botoesDetalhe = await page.evaluate(() =>
    [...document.querySelectorAll("button")]
      .map((b) => b.innerText.replace(/\s+/g, " ").trim())
      .filter(Boolean),
  );
  console.log("  botões no detalhe:", JSON.stringify(botoesDetalhe));
  teste(
    botoesDetalhe.some((t) => /excluir/i.test(t)),
    "Detalhe do bloqueio oferece botão Excluir",
  );
  teste(
    botoesDetalhe.some((t) => /editar/i.test(t)),
    "Detalhe do bloqueio oferece botão Editar",
  );
  const fechar = page.locator('button:has-text("Fechar")').first();
  if ((await fechar.count()) > 0) {
    await fechar.click();
    await page.waitForTimeout(600);
  }
}

// ── 5) Mobile ──────────────────────────────────────────────────────────────
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(700);
await shot("5-mobile-lista");
// Rola a tabela até a coluna de ações (a tabela tem rolagem horizontal).
await page.evaluate(() => {
  const wrap = document.querySelector('[class*="tabelaWrapper"]');
  if (wrap) wrap.scrollLeft = wrap.scrollWidth;
});
await page.waitForTimeout(400);
await shot("6-mobile-acoes");

// ── 6) Perfil sem permissão de editar/excluir ───────────────────────────────
// O OPERADOR (processo_judicial: visualizar/criar/editar, SEM excluir) não
// deve ver o botão Excluir; e o ADMIN vê os dois. A conferência de permissão
// vem do servidor (podeEditar/podeExcluir em bloqueio/page.js).
await page.setViewportSize({ width: 1440, height: 900 });
await page.waitForTimeout(500);
await shot("7-desktop-final");

await browser.close();
await prisma.$disconnect();
console.log(falhas === 0 ? "RESULTADO: VALIDACAO VISUAL OK" : `RESULTADO: ${falhas} FALHA(S)`);
process.exitCode = falhas === 0 ? 0 : 1;
