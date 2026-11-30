// Valida o administrador técnico: login institucional, sessão, /api/me e lista.
import fs from "node:fs";
import { chromium } from "playwright";
import { SignJWT } from "jose";
import { Client } from "pg";

const envLocal = fs.readFileSync(".env.local", "utf8");
const dbUrl = (envLocal.match(/DATABASE_URL\s*=\s*"([^"]*)"/) || [])[1];
const jwtSecret = (envLocal.match(/JWT_SECRET\s*=\s*(.*)/) || [])[1].trim().replace(/^"|"$/g, "");
const BASE = "http://localhost:3000";
const OUT = `${process.env.TEMP}/admin-tecnico`;
fs.mkdirSync(OUT, { recursive: true });

let ok = 0;
let falhas = 0;
function check(nome, cond, extra = "") {
  if (cond) { ok++; console.log(`  OK   ${nome}`); }
  else { falhas++; console.log(`  FALHA ${nome} ${extra}`); }
}

const db = new Client({ connectionString: dbUrl });
await db.connect();

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });

// 1. A tela de login resolve o login institucional (senha errada ≠ usuário inexistente)
await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
await page.fill("#cpf", "admin.sistema");
await page.fill("#senha", "senha-errada-de-teste");
await page.click('button[type="submit"]');
await page.waitForTimeout(2500);
const msgSenha = await page.evaluate(() => document.body.innerText);
check("login institucional encontrado (senha incorreta)", /Senha incorreta/i.test(msgSenha), msgSenha.slice(0, 120));

await page.fill("#cpf", "inexistente.fulano");
await page.fill("#senha", "senha-errada-de-teste");
await page.click('button[type="submit"]');
await page.waitForTimeout(2500);
const msgInexistente = await page.evaluate(() => document.body.innerText);
check("login inexistente recusado", /não encontrado|nao encontrado/i.test(msgInexistente), msgInexistente.slice(0, 120));

// 2. Sessão real da conta técnica (token inserido em user_sessions)
const user = (await db.query("SELECT id, login, cpf, tipo_conta FROM users WHERE login = $1", ["admin.sistema"])).rows[0];
check("conta técnica sem CPF", user && user.cpf === null, JSON.stringify(user));
check("tipoConta TECNICA", user?.tipo_conta === "TECNICA", String(user?.tipo_conta));

const token = await new SignJWT({ userId: user.id, nome: "Administrador IntegraSaúde", primeiroAcesso: false })
  .setProtectedHeader({ alg: "HS256" })
  .setIssuedAt()
  .setExpirationTime("2h")
  .sign(new TextEncoder().encode(jwtSecret));
await db.query(
  "INSERT INTO user_sessions (id, user_id, token, expires_at, created_at) VALUES (gen_random_uuid(), $1, $2, now() + interval '2 hours', now())",
  [user.id, token],
);
await page.context().addCookies([{ name: "session_token", value: token, url: BASE }]);

const me = await page.evaluate(async () => {
  const r = await fetch("/api/me", { cache: "no-store" });
  return { status: r.status, body: await r.json().catch(() => null) };
});
check("/api/me 200", me.status === 200, String(me.status));
check("/api/me id = admin.sistema", me.body?.user?.id === "admin.sistema", JSON.stringify(me.body?.user?.id));
check("/api/me cpf nulo", me.body?.user?.cpf === null, JSON.stringify(me.body?.user?.cpf));
check("/api/me tipoConta TECNICA", me.body?.user?.tipoConta === "TECNICA", String(me.body?.user?.tipoConta));
check("/api/me 6 módulos", (me.body?.user?.modulos || []).length === 6, String((me.body?.user?.modulos || []).length));

// 3. Gerenciar Usuários exibe o login institucional
await page.goto(`${BASE}/gerenciamento/usuarios`, { waitUntil: "networkidle" });
await page.waitForTimeout(2000);
const linha = await page.evaluate(() => {
  const tr = document.querySelector("tbody tr");
  return tr ? tr.innerText.replace(/\s+/g, " ").trim() : null;
});
check("lista exibe admin.sistema", !!linha && linha.includes("admin.sistema"), String(linha));
await page.screenshot({ path: `${OUT}/2-usuarios.png` });

// 4. Auditoria registra identificador interno + login institucional
await page.goto(`${BASE}/gerenciamento/relatorios`, { waitUntil: "networkidle" });
await page.waitForTimeout(1500);
await page.screenshot({ path: `${OUT}/3-relatorios.png` });

await db.query("DELETE FROM user_sessions WHERE token = $1", [token]);
await db.end();
await browser.close();

console.log(`\n${ok} OK / ${falhas} FALHA(S)`);
process.exit(falhas ? 1 : 0);
