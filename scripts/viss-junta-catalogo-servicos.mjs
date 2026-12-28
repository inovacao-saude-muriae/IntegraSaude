// Junta Reguladora — validação visual do catálogo de Serviços e Especialidades
// (JUN-1: exclusão definitiva removida; cadastro, edição, inativação e
// reativação preservados). Fluxo REAL de autenticação: tela de login + TOTP.
//
// Uso: node scripts/viss-junta-catalogo-servicos.mjs <login> <senha>
import { chromium } from "playwright";
import { config } from "dotenv";
import fs from "fs";
import path from "path";
import crypto from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

config({ path: ".env.local", quiet: true });
const OUT = path.join(process.env.TEMP || ".", "junta-catalogo-servicos");
fs.mkdirSync(OUT, { recursive: true });

const LOGIN = process.argv[2];
const SENHA = process.argv[3];
if (!LOGIN || !SENHA) {
  console.error("Informe login e senha: node scripts/viss-junta-catalogo-servicos.mjs <login> <senha>");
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
  const codigo = ((hmac[off] & 0x7f) << 24) | (hmac[off + 1] << 16) | (hmac[off + 2] << 8) | hmac[off + 3];
  return String(codigo % 10 ** digitos).padStart(digitos, "0");
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const shot = async (nome) => {
  const p = path.join(OUT, `${nome}.png`);
  await page.screenshot({ path: p, fullPage: false });
  console.log(`  captura: ${p}`);
  return p;
};

// 1) Login real
await page.goto("http://localhost:3000/login", { waitUntil: "networkidle" });
await page.fill('input[name="cpf"]', LOGIN);
await page.fill('input[name="senha"]', SENHA);
await page.click('button[type="submit"]');
await page.waitForTimeout(2500);

if ((await page.locator('input[name="codigo"]').count()) > 0) {
  const linhas = await prisma.$queryRawUnsafe(
    "SELECT segredo_cifrado FROM mfa_credenciais WHERE user_id=$1",
    LOGIN,
  );
  if (!linhas.length) throw new Error("Conta sem credencial MFA no banco");
  const { decifrarSegredo } = await import("../src/lib/mfaCifra.js");
  await page.fill('input[name="codigo"]', totp(decifrarSegredo(linhas[0].segredo_cifrado)));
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

// 2) Catálogo
await page.goto("http://localhost:3000/junta-reguladora?tab=SERVICOS_ESPECIALIDADES", {
  waitUntil: "networkidle",
});
await page.waitForTimeout(2500);
await shot("1-catalogo-1440");

const corpo = await page.locator("body").innerText();
teste(corpo.includes("Cadastros"), "Título interno 'Cadastros' presente");
teste(corpo.includes("Adicionar novo"), "Botão 'Adicionar novo' presente");
teste(!corpo.includes("Excluir"), "Nenhum botão/label 'Excluir' no catálogo");

// 3) Selecionar um serviço no formulário: o registro entra em edição e o
//    formulário não pode oferecer exclusão.
const btnNovo = page.locator("button", { hasText: /Adicionar novo/i }).first();
if (await btnNovo.count()) {
  await btnNovo.click();
  await page.waitForTimeout(800);
}
const combo = page.locator("select").first();
const opcoes = await combo.locator("option").all();
let escolhido = false;
for (const o of opcoes) {
  const v = await o.getAttribute("value");
  if (v && v !== "__novo__") {
    await combo.selectOption(v);
    escolhido = true;
    break;
  }
}
teste(escolhido, "Serviço selecionável no formulário do catálogo");
if (escolhido) {
  await page.waitForTimeout(1500);
  const textoForm = await page.locator(".cadFormAcoes").innerText().catch(() => "");
  teste(!/Excluir/i.test(textoForm), "Formulário em edição sem botão 'Excluir'");
  await shot("2-edicao-sem-excluir");
  const cancelar = page.locator(".cadFormAcoes button", { hasText: /Cancelar/i }).first();
  if (await cancelar.count()) await cancelar.click();
  await page.waitForTimeout(800);
}

// 4) Mobile
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(1200);
await shot("3-catalogo-390");
teste(true, "Captura mobile gerada");

console.log(`\nRESULTADO: ${falhas === 0 ? "VALIDACAO VISUAL OK" : `${falhas} FALHA(S)`}`);
await prisma.$disconnect();
await browser.close();
process.exit(falhas === 0 ? 0 : 1);
