// ═══════════════════════════════════════════════════════════════════════════
// PROCESSOS JUDICIAIS — pasta por pessoa (PastaProcessoJudicial)
// ─────────────────────────────────────────────────────────────────────────
// Valida, com dados FICTÍCIOS no banco de desenvolvimento, a regra:
//   Pessoa Central → pasta do módulo → processos → procedimentos.
// Nada é apagado fora do próprio resíduo (prefixo TSTPJ).
// ═══════════════════════════════════════════════════════════════════════════
import fs from "node:fs";
import { Client } from "pg";
import { SignJWT } from "jose";

const BASE = process.env.BASE_URL || "http://localhost:3000";
const ADMIN = "91000000970";
const CPF_A = "91000000971";
const CPF_B = "91000000972";
const PFX = "TSTPJ";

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
  "", { children: ["camara-tecnica", { children: ["processos", { children: ["__PAGE__", {}] }] }] }, null, null, true,
]));

// Cada rota tem o seu manifest no dev; procura a action em todos.
let manifest = null;
function actionId(nome) {
  if (!manifest) {
    const arquivos = [
      ".next/dev/server/app/camara-tecnica/processos/page/server-reference-manifest.json",
      ".next/dev/server/app/camara-tecnica/processos/bloqueio/page/server-reference-manifest.json",
      ".next/dev/server/server-reference-manifest.json",
      ".next-build/server/server-reference-manifest.json",
    ].filter((p) => fs.existsSync(p));
    if (!arquivos.length) throw new Error("server-reference-manifest.json não encontrado");
    manifest = { node: {} };
    for (const arquivo of arquivos) {
      const m = JSON.parse(fs.readFileSync(arquivo, "utf8"));
      Object.assign(manifest.node, m.node || {});
    }
  }
  for (const [id, info] of Object.entries(manifest.node)) {
    if (info?.exportedName === nome) return id;
  }
  return null;
}

const tokens = new Map();
async function tokenDe(cpf) {
  if (tokens.has(cpf)) return tokens.get(cpf);
  const token = await new SignJWT({ userId: cpf }).setProtectedHeader({ alg: "HS256" })
    .setIssuedAt().setExpirationTime("1h").sign(segredo);
  await db.query("DELETE FROM user_sessions WHERE user_id = $1", [cpf]);
  await db.query(
    `INSERT INTO user_sessions (id,user_id,token,expires_at,created_at)
     VALUES (gen_random_uuid(),$1,$2,now()+interval '1 hour',now())`, [cpf, token]);
  tokens.set(cpf, token);
  return token;
}

async function chamar(nome, ...args) {
  const token = await tokenDe(ADMIN);
  const id = actionId(nome);
  if (!id) throw new Error(`server action "${nome}" não encontrada`);
  const form = new FormData();
  form.append("0", JSON.stringify(args));
  const r = await fetch(`${BASE}/camara-tecnica/processos`, {
    method: "POST",
    headers: {
      cookie: `session_token=${token}`,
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
  if (resposta) return resposta;
  return { success: false, error: `sem resposta interpretável (status ${r.status}, ${texto.length} bytes)` };
}

const pasta = (sufixo) => `${PFX}-${sufixo}`;
const processo = (sufixo) => `900000${sufixo}-11.2026.8.13.0439`;

async function pastaDoCpf(cpf) {
  const r = await db.query(
    "SELECT id, numero FROM processos_pastas WHERE pessoa_cpf = $1", [cpf]);
  return r.rows[0] ?? null;
}
async function donoDaPasta(numero) {
  const r = await db.query(
    "SELECT pessoa_cpf FROM processos_pastas WHERE numero = $1", [numero]);
  return r.rows[0]?.pessoa_cpf ?? null;
}

async function limpar() {
  await db.query(
    `DELETE FROM processos_bloqueios WHERE processo_id IN
       (SELECT id FROM processos_judiciais WHERE pessoa_cpf = ANY($1))`, [[CPF_A, CPF_B]]);
  await db.query("DELETE FROM processos_judiciais WHERE pessoa_cpf = ANY($1)", [[CPF_A, CPF_B]]);
  await db.query("DELETE FROM processos_pastas WHERE numero LIKE $1", [`${PFX}%`]);
  await db.query("DELETE FROM audit_logs WHERE entidade IN ('ProcessoJudicial','ProcessoBloqueio') AND entidade_id IN (SELECT id::text FROM processos_judiciais WHERE pessoa_cpf = ANY($1))", [[CPF_A, CPF_B]]);
  await db.query("DELETE FROM pessoa WHERE cpf = ANY($1)", [[CPF_A, CPF_B]]);
  await db.query("DELETE FROM user_sessions WHERE user_id = $1", [ADMIN]);
  await db.query("DELETE FROM user_acessos WHERE user_cpf = $1", [ADMIN]);
  await db.query("DELETE FROM users WHERE cpf = $1", [ADMIN]);
}

console.log("\n0. Preparação");
await limpar();
await db.query(
  `INSERT INTO users (id,cpf,login,nome,senha_hash,ativo,primeiro_acesso,updated_at)
   VALUES ($1,$1,$1,'TESTE Processos Pasta','x',true,false,now())`, [ADMIN]);
await db.query(
  `INSERT INTO user_acessos (user_cpf,modulo,perfil,nivel,escopo,servicos,permissoes,removidas,ativo)
   VALUES ($1,'PROCESSOS','ADMINISTRADOR','ADMIN','TODOS','{}','{}','{}',true)`, [ADMIN]);
for (const [cpf, nome] of [[CPF_A, "TESTE PJ Alfa"], [CPF_B, "TESTE PJ Beta"]]) {
  await db.query(
    `INSERT INTO pessoa (cpf,nome_completo,sexo,data_nascimento,nome_mae,telefone,situacao,ativo)
     VALUES ($1,$2,'Feminino','1990-01-01','Mae Teste','32999990000','ATIVO',true)`, [cpf, nome]);
}
check("preparação criada (usuário admin, 2 pessoas)", true);

console.log("\n1. Pessoa SEM pasta criando a primeira pasta");
const novo = await chamar("criarProcesso", {
  pacienteCpf: CPF_A,
  numeroProcesso: processo("01"),
  numeroPasta: pasta("001"),
  status: "Ativo",
});
check("primeiro processo é criado", novo.success === true, JSON.stringify(novo.error || ""));
const pastaA = await pastaDoCpf(CPF_A);
check("pasta criada para o CPF A", pastaA?.numero === pasta("001"));
check("processo vinculado à pasta por FK", (await db.query(
  "SELECT pasta_id FROM processos_judiciais WHERE numero_processo = $1", [processo("01")])).rows[0]?.pasta_id === pastaA?.id);

console.log("\n2. Pessoa COM pasta cadastrando outro processo");
const segundo = await chamar("criarProcesso", {
  pacienteCpf: CPF_A,
  numeroProcesso: processo("02"),
  numeroPasta: pasta("001"),
});
check("segundo processo é aceito", segundo.success === true, JSON.stringify(segundo.error || ""));
check("a pessoa continua com UMA pasta", (await db.query(
  "SELECT count(*)::int c FROM processos_pastas WHERE pessoa_cpf = $1", [CPF_A])).rows[0].c === 1);
check("os dois processos apontam para a mesma pasta", (await db.query(
  "SELECT count(DISTINCT pasta_id)::int c FROM processos_judiciais WHERE pessoa_cpf = $1", [CPF_A])).rows[0].c === 1);

console.log("\n3. Tentativa de usar a pasta de OUTRO CPF");
const roubo = await chamar("criarProcesso", {
  pacienteCpf: CPF_B,
  numeroProcesso: processo("03"),
  numeroPasta: pasta("001"),
});
check("conflito é recusado", roubo.success === false);
check("mensagem fala em pasta vinculada a outro paciente", /outro paciente/i.test(roubo.error || ""), roubo.error);
check("titular da pasta continua sendo A", (await donoDaPasta(pasta("001"))) === CPF_A);
check("CPF B não ficou com pasta", (await pastaDoCpf(CPF_B)) === null);
check("nenhum processo foi criado para B", (await db.query(
  "SELECT count(*)::int c FROM processos_judiciais WHERE pessoa_cpf = $1", [CPF_B])).rows[0].c === 0);

console.log("\n4. Tentativa de criar uma SEGUNDA pasta para o mesmo CPF");
const segunda = await chamar("criarProcesso", {
  pacienteCpf: CPF_A,
  numeroProcesso: processo("04"),
  numeroPasta: pasta("999"),
});
check("segunda pasta é recusada", segunda.success === false);
check("mensagem aponta a pasta existente", /TSTPJ-001/.test(segunda.error || ""), segunda.error);
check("pasta nova não foi criada", (await donoDaPasta(pasta("999"))) === null);
check("CPF A continua com exatamente 1 pasta", (await db.query(
  "SELECT count(*)::int c FROM processos_pastas WHERE pessoa_cpf = $1", [CPF_A])).rows[0].c === 1);

console.log("\n5. Consulta e edição dos processos");
const lista = await chamar("listarProcessos", { pagina: 1 });
check("consulta devolve os processos do CPF A", lista.success === true && lista.data?.some((p) => p.numeroProcesso === processo("01")));
const alvo = lista.data?.find((p) => p.numeroProcesso === processo("01"));
check("consulta informa a pasta do módulo", alvo?.numeroPasta === pasta("001"), JSON.stringify(alvo?.numeroPasta));
const detalhe = await chamar("obterProcesso", alvo?.id);
check("detalhe do processo abre", detalhe.success === true, JSON.stringify(detalhe.error || ""));
check("detalhe traz numeroPastaPaciente", detalhe.data?.numeroPastaPaciente === pasta("001"));
const editado = await chamar("editarProcesso", alvo?.id, {
  pacienteCpf: CPF_A,
  numeroProcesso: processo("01"),
  numeroPasta: pasta("001"),
  status: "Inativo",
  justificativaInativacao: "Teste de inativação com justificativa válida.",
});
check("edição do processo é aceita", editado.success === true, JSON.stringify(editado.error || ""));
const pastaCpf = await chamar("obterPastaDoProcessoJudicial", CPF_A);
check("consulta da pasta por CPF devolve a pasta do módulo", pastaCpf.numeroPasta === pasta("001"));
check("consulta da pasta por CPF de quem não tem pasta devolve vazio",
  (await chamar("obterPastaDoProcessoJudicial", CPF_B)).numeroPasta === "");

console.log("\n6. Procedimentos e bloqueios preservados");
const bloqueio = await chamar("criarBloqueio", {
  processoId: alvo?.id,
  dataBloqueio: new Date().toISOString().slice(0, 10),
  valor: "1500,50",
  observacao: "Bloqueio de teste",
});
check("bloqueio é criado no processo", bloqueio.success === true, JSON.stringify(bloqueio.error || ""));
check("bloqueio preserva a pasta do processo", bloqueio.data?.processo?.numeroPasta === pasta("001") ||
  bloqueio.data?.numeroPasta === pasta("001"), JSON.stringify(bloqueio.data?.processo?.numeroPasta));
const deps = await chamar("verificarDependenciasProcesso", alvo?.id);
check("processo com bloqueio não pode ser excluído", deps.data?.podeExcluir === false);
check("o bloqueio continua apontando para o mesmo processo", (await db.query(
  "SELECT count(*)::int c FROM processos_bloqueios WHERE processo_id = $1", [alvo?.id])).rows[0].c === 1);

console.log("\n7. Concorrência: dois cadastros simultâneos com a MESMA pasta");
const [c1, c2] = await Promise.all([
  chamar("criarProcesso", { pacienteCpf: CPF_B, numeroProcesso: processo("05"), numeroPasta: pasta("777") }),
  chamar("criarProcesso", { pacienteCpf: CPF_B, numeroProcesso: processo("06"), numeroPasta: pasta("777") }),
]);
check("pelo menos um cadastro é aceito", c1.success === true || c2.success === true);
check("CPF B termina com UMA única pasta", (await db.query(
  "SELECT count(*)::int c FROM processos_pastas WHERE pessoa_cpf = $1", [CPF_B])).rows[0].c === 1);

console.log(`\n${ok} OK · ${falhas} FALHA(S)`);
await db.end();
process.exit(falhas === 0 ? 0 : 1);
