// ═══════════════════════════════════════════════════════════════════════════
// ROTA (Processos Administrativos) — pasta por pessoa (PastaRota)
// ─────────────────────────────────────────────────────────────────────────
// Valida com dados FICTÍCIOS no banco de desenvolvimento:
//   Pessoa Central → pasta do módulo → registros administrativos.
// Nada é apagado fora do próprio resíduo (prefixo TSTRT).
// ═══════════════════════════════════════════════════════════════════════════
import fs from "node:fs";
import { Client } from "pg";
import { SignJWT } from "jose";

const BASE = process.env.BASE_URL || "http://localhost:3000";
const ADMIN = "91000000960";
const CPF_A = "91000000961";
const CPF_B = "91000000962";
const PFX = "TSTRT";

const env = {};
for (const l of fs.readFileSync(".env.local", "utf8").split(/\r?\n/)) {
  const m = l.match(/^([A-Za-z_]+)="?([^"]*)"?$/);
  if (m) env[m[1]] = m[2];
}
const db = new Client({ connectionString: env.DATABASE_URL });
await db.connect();
const segredo = new TextEncoder().encode(env.JWT_SECRET);

let ok = 0;
let falhas = 0;
function check(nome, condicao, extra = "") {
  if (condicao) { ok += 1; console.log(`  OK    ${nome}`); }
  else { falhas += 1; console.log(`  FALHA ${nome} ${extra}`); }
}

const ROUTER_STATE = encodeURIComponent(JSON.stringify([
  "", { children: ["camara-tecnica", { children: ["processos-administrativos", { children: ["rota", { children: ["__PAGE__", {}] }] }] }] }, null, null, true,
]));

let manifest = null;
function actionId(nome) {
  if (!manifest) {
    const arquivo = ".next/dev/server/app/camara-tecnica/processos-administrativos/rota/page/server-reference-manifest.json";
    if (!fs.existsSync(arquivo)) throw new Error("manifest da Rota não encontrado — abra a página no dev server");
    manifest = JSON.parse(fs.readFileSync(arquivo, "utf8"));
  }
  for (const [id, info] of Object.entries(manifest.node || {})) {
    if (info?.exportedName === nome) return id;
  }
  return null;
}

let token = null;
async function tokenDe(cpf) {
  if (token) return token;
  token = await new SignJWT({ userId: cpf }).setProtectedHeader({ alg: "HS256" })
    .setIssuedAt().setExpirationTime("1h").sign(segredo);
  await db.query("DELETE FROM user_sessions WHERE user_id = $1", [cpf]);
  await db.query(
    `INSERT INTO user_sessions (id,user_id,token,expires_at,created_at)
     VALUES (gen_random_uuid(),$1,$2,now()+interval '1 hour',now())`, [cpf, token]);
  return token;
}

async function chamar(nome, ...args) {
  const t = await tokenDe(ADMIN);
  const id = actionId(nome);
  if (!id) throw new Error(`server action "${nome}" não encontrada`);
  const form = new FormData();
  form.append("0", JSON.stringify(args));
  const r = await fetch(`${BASE}/camara-tecnica/processos-administrativos/rota`, {
    method: "POST",
    headers: {
      cookie: `session_token=${t}`,
      "Next-Action": id,
      "Next-Router-State-Tree": ROUTER_STATE,
      accept: "text/x-component",
    },
    body: form,
  });
  const texto = await r.text();
  if (r.status >= 500) {
    const erro = texto.split("\n").find((l) => l.startsWith("1:E"));
    return { success: false, error: `erro interno (${r.status}) ${erro ? erro.slice(0, 200) : ""}` };
  }
  let resposta = null;
  for (const linha of texto.split("\n")) {
    if (!linha.startsWith("1:")) continue;
    try {
      const v = JSON.parse(linha.slice(2));
      if (v && typeof v === "object" && "success" in v) resposta = v;
    } catch {}
  }
  return resposta ?? { success: false, error: `sem resposta interpretável (status ${r.status})` };
}

const pasta = (s) => `${PFX}-${s}`;
const processo = (s) => `800000${s}-11.2026.8.13.0439`;
const dados = (cpf, numeroPasta, numeroProcesso) => ({
  pessoaCpf: cpf,
  numeroPasta,
  numeroProcesso,
  demanda: "ADMINISTRATIVO",
  diagnostico: "Diagnóstico de teste automatizado",
  entregaDias: 5,
  rota: "A",
  bairro: "Centro",
  insumos: [{ nome: "Insumo de teste", quantidade: 2 }],
});

async function pastaDoCpf(cpf) {
  const r = await db.query("SELECT id, numero FROM rota_pastas WHERE pessoa_cpf = $1", [cpf]);
  return r.rows[0] ?? null;
}
async function donoDaPasta(numero) {
  const r = await db.query("SELECT pessoa_cpf FROM rota_pastas WHERE numero = $1", [numero]);
  return r.rows[0]?.pessoa_cpf ?? null;
}

async function limpar() {
  await db.query(
    `DELETE FROM rota_insumos WHERE rota_id IN
       (SELECT id FROM rota_processos WHERE pessoa_cpf = ANY($1))`, [[CPF_A, CPF_B]]);
  await db.query("DELETE FROM rota_processos WHERE pessoa_cpf = ANY($1)", [[CPF_A, CPF_B]]);
  await db.query("DELETE FROM rota_pastas WHERE numero LIKE $1", [`${PFX}%`]);
  await db.query("DELETE FROM pessoa WHERE cpf = ANY($1)", [[CPF_A, CPF_B]]);
  await db.query("DELETE FROM audit_logs WHERE user_cpf = $1", [ADMIN]);
  await db.query("DELETE FROM user_sessions WHERE user_id = $1", [ADMIN]);
  await db.query("DELETE FROM user_acessos WHERE user_cpf = $1", [ADMIN]);
  await db.query("DELETE FROM users WHERE cpf = $1", [ADMIN]);
}

console.log("\n0. Preparação");
await limpar();
await db.query(
  `INSERT INTO users (id,cpf,login,nome,senha_hash,ativo,primeiro_acesso,updated_at)
   VALUES ($1,$1,$1,'TESTE Rota Pasta','x',true,false,now())`, [ADMIN]);
await db.query(
  `INSERT INTO user_acessos (user_cpf,modulo,perfil,nivel,escopo,servicos,permissoes,removidas,ativo)
   VALUES ($1,'PROCESSOS','ADMINISTRADOR','ADMIN','TODOS','{}','{}','{}',true)`, [ADMIN]);
for (const [cpf, nome] of [[CPF_A, "TESTE Rota Alfa"], [CPF_B, "TESTE Rota Beta"]]) {
  await db.query(
    `INSERT INTO pessoa (cpf,nome_completo,sexo,data_nascimento,nome_mae,telefone,situacao,ativo)
     VALUES ($1,$2,'Feminino','1990-01-01','Mae Teste','32999990000','ATIVO',true)`, [cpf, nome]);
}
check("preparação criada (usuário admin, 2 pessoas)", true);

console.log("\n1. Pessoa SEM pasta criando a primeira pasta");
const novo = await chamar("salvarRota", dados(CPF_A, pasta("001"), processo("01")));
check("primeiro registro é criado", novo.success === true, JSON.stringify(novo.error || ""));
const pastaA = await pastaDoCpf(CPF_A);
check("pasta criada para o CPF A", pastaA?.numero === pasta("001"));
check("registro vinculado à pasta por FK", (await db.query(
  "SELECT pasta_id FROM rota_processos WHERE numero_processo = $1", [processo("01")])).rows[0]?.pasta_id === pastaA?.id);

console.log("\n2. Reutilização pela MESMA pessoa");
const segundo = await chamar("salvarRota", dados(CPF_A, pasta("001"), processo("02")));
check("segundo registro é aceito", segundo.success === true, JSON.stringify(segundo.error || ""));
check("a pessoa continua com UMA pasta", (await db.query(
  "SELECT count(*)::int c FROM rota_pastas WHERE pessoa_cpf = $1", [CPF_A])).rows[0].c === 1);
check("registros apontam para a mesma pasta", (await db.query(
  "SELECT count(DISTINCT pasta_id)::int c FROM rota_processos WHERE pessoa_cpf = $1", [CPF_A])).rows[0].c === 1);

console.log("\n3. Conflito de titularidade (pasta de A usada por B)");
const roubo = await chamar("salvarRota", dados(CPF_B, pasta("001"), processo("03")));
check("conflito é recusado", roubo.success === false);
check("mensagem fala em outro paciente", /outro paciente/i.test(roubo.error || ""), roubo.error);
check("titular da pasta continua sendo A", (await donoDaPasta(pasta("001"))) === CPF_A);
check("CPF B não ficou com pasta", (await pastaDoCpf(CPF_B)) === null);

console.log("\n4. Segunda pasta para o mesmo CPF");
const segunda = await chamar("salvarRota", dados(CPF_A, pasta("999"), processo("04")));
check("segunda pasta é recusada", segunda.success === false);
check("mensagem aponta a pasta existente", /TSTRT-001/.test(segunda.error || ""), segunda.error);
check("pasta nova não foi criada", (await donoDaPasta(pasta("999"))) === null);

console.log("\n5. Consulta e edição");
const lista = await chamar("listarRotas", { paciente: "TESTE Rota Alfa" });
check("consulta devolve os registros do CPF A", lista.success === true && lista.registros?.length === 2, JSON.stringify(lista.error || lista.registros?.length));
check("consulta informa a pasta do módulo", lista.registros?.every((r) => r.numeroPasta === pasta("001")));
const alvo = lista.registros?.find((r) => r.numeroProcesso === processo("01"));
const detalhe = await chamar("obterRota", alvo?.id);
check("detalhe do registro abre", detalhe.success === true, JSON.stringify(detalhe.error || ""));
check("detalhe traz a pasta do módulo", detalhe.registro?.numeroPasta === pasta("001"));
const editado = await chamar("salvarRota", {
  id: alvo?.id,
  ...dados(CPF_A, pasta("001"), processo("01")),
  rota: "B",
});
check("edição é aceita", editado.success === true, JSON.stringify(editado.error || ""));
check("edição preserva a pasta", (await db.query(
  "SELECT numero_pasta FROM rota_processos WHERE id = $1", [alvo?.id])).rows[0]?.numero_pasta === pasta("001"));
const pastaCpf = await chamar("obterPastaRota", CPF_A);
check("consulta da pasta por CPF devolve a pasta do módulo", pastaCpf.numeroPasta === pasta("001"));
check("CPF sem pasta devolve vazio", (await chamar("obterPastaRota", CPF_B)).numeroPasta === "");

console.log("\n6. Concorrência: dois registros simultâneos com a MESMA pasta");
const [c1, c2] = await Promise.all([
  chamar("salvarRota", dados(CPF_B, pasta("777"), processo("05"))),
  chamar("salvarRota", dados(CPF_B, pasta("777"), processo("06"))),
]);
check("pelo menos um cadastro é aceito", c1.success === true || c2.success === true, JSON.stringify([c1.error, c2.error]));
check("CPF B termina com UMA única pasta", (await db.query(
  "SELECT count(*)::int c FROM rota_pastas WHERE pessoa_cpf = $1", [CPF_B])).rows[0].c === 1);

console.log(`\n${ok} OK · ${falhas} FALHA(S)`);
await db.end();
process.exit(falhas === 0 ? 0 : 1);
