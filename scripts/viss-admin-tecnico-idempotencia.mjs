// Valida idempotência do bootstrap e login por CPF de usuário comum.
import fs from "node:fs";
import bcrypt from "bcryptjs";
import { Client } from "pg";
import { chromium } from "playwright";

const envLocal = fs.readFileSync(".env.local", "utf8");
const dbUrl = (envLocal.match(/DATABASE_URL\s*=\s*"([^"]*)"/) || [])[1];
const BASE = "http://localhost:3000";

let ok = 0;
let falhas = 0;
function check(nome, cond, extra = "") {
  if (cond) { ok++; console.log(`  OK   ${nome}`); }
  else { falhas++; console.log(`  FALHA ${nome} ${extra}`); }
}

const db = new Client({ connectionString: dbUrl });
await db.connect();

// 1. Conta técnica intacta após reexecução do bootstrap
const antes = (await db.query("SELECT id, login, cpf, senha_hash, primeiro_acesso FROM users WHERE login=$1", ["admin.sistema"])).rows[0];
check("conta técnica existe", !!antes);
check("sem CPF", antes?.cpf === null, JSON.stringify(antes?.cpf));

// 2. Usuário comum de teste (CPF válido, senha conhecida)
const CPF = "52998224725";
const SENHA = "Teste@2026";
const hash = await bcrypt.hash(SENHA, 10);
await db.query("DELETE FROM user_sessions WHERE user_id=$1", [CPF]);
await db.query("DELETE FROM user_acessos WHERE user_cpf=$1", [CPF]);
await db.query("DELETE FROM users WHERE id=$1", [CPF]);
await db.query(
  `INSERT INTO users (id, cpf, login, tipo_conta, nome, senha_hash, cargo, ativo, primeiro_acesso, created_at, updated_at)
   VALUES ($1,$1,$1,'PESSOA',$2,$3,'Operador',true,false,now(),now())`,
  [CPF, "Usuário Comum Teste", hash],
);
await db.query(
  `INSERT INTO user_acessos (user_cpf, modulo, nivel, perfil, escopo, servicos, permissoes, removidas, ativo, created_at)
   VALUES ($1,'CCZ','OPERADOR','OPERADOR','TODOS','{}','{}','{}',true,now())`,
  [CPF],
);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });

// 3. Login por CPF
await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
await page.fill("#cpf", CPF);
await page.fill("#senha", SENHA);
await page.click('button[type="submit"]');
await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 }).catch(() => {});
check("login por CPF", !page.url().includes("/login"), page.url());

const me = await page.evaluate(async () => {
  const r = await fetch("/api/me", { cache: "no-store" });
  return { status: r.status, body: await r.json().catch(() => null) };
});
check("/api/me do usuário comum 200", me.status === 200, String(me.status));
check("id = CPF", me.body?.user?.id === CPF, JSON.stringify(me.body?.user?.id));
check("cpf preenchido", me.body?.user?.cpf === CPF, JSON.stringify(me.body?.user?.cpf));
check("tipoConta PESSOA", me.body?.user?.tipoConta === "PESSOA", String(me.body?.user?.tipoConta));

await browser.close();

// 4. Bootstrap reexecutado não altera a conta técnica
const { execSync } = await import("node:child_process");
let saida = "";
try {
  saida = execSync("npm run db:admin", { encoding: "utf8", stdio: "pipe" });
} catch (e) {
  saida = String(e.stdout || "") + String(e.stderr || "");
}
check("bootstrap reexecutado sem erro", !/ABORTADO|Erro/i.test(saida), saida.slice(0, 120));
check("bootstrap reconhece conta existente", /já existe|existente/i.test(saida), saida.slice(0, 160));

const depois = (await db.query("SELECT id, login, cpf, senha_hash, primeiro_acesso FROM users WHERE login=$1", ["admin.sistema"])).rows[0];
check("senha preservada", depois?.senha_hash === antes?.senha_hash);
check("primeiro_acesso preservado", depois?.primeiro_acesso === antes?.primeiro_acesso);
check("id preservado", depois?.id === antes?.id);

// limpeza do usuário de teste
await db.query("DELETE FROM user_sessions WHERE user_id=$1", [CPF]);
await db.query("DELETE FROM user_acessos WHERE user_cpf=$1", [CPF]);
await db.query("DELETE FROM users WHERE id=$1", [CPF]);
await db.end();

console.log(`\n${ok} OK / ${falhas} FALHA(S)`);
process.exit(falhas ? 1 : 0);
