/**
 * Farmácia Judicial — proteção do vínculo pasta ↔ pessoa.
 *
 * Regra: a pasta pertence a UMA pessoa. Nenhum cadastro pode transferir a
 * pasta para outro CPF, nem criar uma segunda pasta para o mesmo CPF.
 * Tratamentos e dispensações continuam com o titular original.
 *
 * Chama a server action REAL `createPacienteJudicial` e confere o banco.
 * Uso: node scripts/teste-farmacia-pasta-vinculo.mjs   (com o servidor no ar)
 * Dados 100% fictícios. Remove apenas o próprio resíduo (prefixo TSTPV).
 */
import fs from "node:fs";
import { Client } from "pg";
import { SignJWT } from "jose";

const BASE = process.env.BASE_URL || "http://localhost:3000";
const ADMIN = "91000000980";
const PFX = "TSTPV";
const CPF_A = "91000000981";
const CPF_B = "91000000982";

const env = {};
for (const l of fs.readFileSync(".env.local", "utf8").split(/\r?\n/)) {
  const m = l.match(/^([A-Za-z_]+)="?([^"]*)"?$/);
  if (m) env[m[1]] = m[2];
}
const db = new Client({ connectionString: env.DATABASE_URL });
await db.connect();
const segredo = new TextEncoder().encode(env.JWT_SECRET);

let ok = 0;
const falhas = [];
const check = (nome, cond, extra = "") => {
  if (cond) { ok += 1; console.log(`  OK    ${nome}`); }
  else { falhas.push(nome); console.log(`  FALHA ${nome} ${extra}`); }
};

// Token em cache: nas chamadas simultâneas do passo 6, gerar dois tokens para o
// mesmo usuário colidiria em `user_sessions.token` (mesmo payload/iat).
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

let manifest = null;
function actionId(nome) {
  if (!manifest) {
    // O dev server grava em `.next/dev`; o build de produção, em `.next-build`.
    // A ordem importa: com os dois presentes, o id do dev é o válido.
    const caminho = [
      ".next/dev/server/server-reference-manifest.json",
      ".next-build/server/server-reference-manifest.json",
      ".next/server/server-reference-manifest.json",
    ].find((p) => fs.existsSync(p));
    if (!caminho) throw new Error("server-reference-manifest.json não encontrado — rode `npm run build` antes");
    manifest = JSON.parse(fs.readFileSync(caminho, "utf8"));
  }
  for (const [id, info] of Object.entries(manifest.node || {})) {
    if (info?.exportedName === nome && String(info?.filename || "").includes("camara-tecnica/farmacia-judicial/actions")) {
      return id;
    }
  }
  return null;
}

const ROUTER_STATE = encodeURIComponent(JSON.stringify([
  "", { children: ["camara-tecnica", { children: ["farmacia-judicial", { children: ["__PAGE__", {}] }] }] }, null, null, true,
]));

async function chamar(nome, args) {
  const token = await tokenDe(ADMIN);
  const id = actionId(nome);
  if (!id) throw new Error(`server action "${nome}" não encontrada`);
  const form = new FormData();
  // O client envia o objeto numa única posição: `form.append("0", JSON.stringify(payload))`.
  // O servidor entrega à action como `arguments[0]` — por isso o array de um item.
  form.append("0", JSON.stringify([args]));
  const r = await fetch(`${BASE}/camara-tecnica/farmacia-judicial`, {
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
    // O Next devolve o erro do servidor em `1:E{...}`.
    const erro = texto.split("\n").find((l) => l.startsWith("1:E"));
    return { success: false, error: `erro interno (${r.status}) ${erro ? erro.slice(0, 200) : ""}` };
  }
  // A resposta vem em linhas "N:payload"; a última linha 1 é a da action.
  let resposta = null;
  for (const linha of texto.split("\n")) {
    if (!linha.startsWith("1:")) continue;
    try {
      const v = JSON.parse(linha.slice(2));
      if (v && typeof v === "object" && "success" in v) resposta = v;
    } catch {}
  }
  if (resposta) return resposta;
  return {
    success: false,
    error: `sem resposta interpretável (status ${r.status}, ${texto.length} bytes)`,
  };
}

async function limpar() {
  await db.query("DELETE FROM farmacia_dispensacoes_medicamentos WHERE paciente_pasta LIKE $1", [`${PFX}%`]);
  await db.query("DELETE FROM farmacia_tratamentos_pacientes WHERE paciente_pasta LIKE $1", [`${PFX}%`]);
  await db.query("DELETE FROM farmacia_pacientes WHERE numero_pasta LIKE $1", [`${PFX}%`]);
  await db.query("DELETE FROM farmacia_medicamentos WHERE nome LIKE $1", [`${PFX}%`]);
  await db.query("DELETE FROM pessoa WHERE cpf = ANY($1)", [[CPF_A, CPF_B]]);
  await db.query("DELETE FROM audit_logs WHERE entidade='PacienteJudicial' AND entidade_id LIKE $1", [`${PFX}%`]);
  await db.query("DELETE FROM user_sessions WHERE user_id = $1", [ADMIN]);
  await db.query("DELETE FROM user_acessos WHERE user_cpf = $1", [ADMIN]);
  await db.query("DELETE FROM users WHERE cpf = $1", [ADMIN]);
}

const pasta = (sufixo) => `${PFX}-${sufixo}`;
const processo = (sufixo) => `900000${sufixo}-11.2026.8.13.0439`;

async function donoDaPasta(numero) {
  const r = await db.query("SELECT pessoa_cpf FROM farmacia_pacientes WHERE numero_pasta = $1", [numero]);
  return r.rows[0]?.pessoa_cpf ?? null;
}
async function pastasDoCpf(cpf) {
  const r = await db.query("SELECT numero_pasta FROM farmacia_pacientes WHERE pessoa_cpf = $1", [cpf]);
  return r.rows.map((x) => x.numero_pasta);
}

console.log("\n0. Preparação");
await limpar();
await db.query(
  `INSERT INTO users (id,cpf,login,nome,senha_hash,ativo,primeiro_acesso,updated_at)
   VALUES ($1,$1,$1,'TESTE Pasta Vinculo','x',true,false,now())`, [ADMIN]);
await db.query(
  `INSERT INTO user_acessos (user_cpf,modulo,perfil,nivel,escopo,servicos,permissoes,removidas,ativo)
   VALUES ($1,'FARMACIA','ADMINISTRADOR','ADMIN','TODOS','{}','{}','{}',true)`, [ADMIN]);
for (const [cpf, nome] of [[CPF_A, "TESTE PV Alfa"], [CPF_B, "TESTE PV Beta"]]) {
  await db.query(
    `INSERT INTO pessoa (cpf,nome_completo,sexo,data_nascimento,nome_mae,telefone,situacao,ativo)
     VALUES ($1,$2,'Feminino','1990-01-01','Mae Teste','32999990000','ATIVO',true)`, [cpf, nome]);
}
const med = (await db.query(
  `INSERT INTO farmacia_medicamentos (nome,tipo,dosagem,ativo)
   VALUES ($1,'Analgésico','500mg',true) RETURNING id`, [`${PFX} Dipirona`])).rows[0].id;
check("preparação criada (usuário admin, 2 pessoas, 1 medicamento)", true);

console.log("\n1. Cadastro de uma pasta NOVA");
const novo = await chamar("createPacienteJudicial", {
  cpf: CPF_A,
  numeroPasta: pasta("001"),
  numeroProcesso: processo("01"),
  medicamentos: [{ medicamentoId: med, qtdMensal: 60, statusMedication: "Ativo" }],
});
check("pasta nova é criada", novo.success === true, JSON.stringify(novo.error || ""));
check("pasta pertence ao CPF A", (await donoDaPasta(pasta("001"))) === CPF_A);
const trat1 = await db.query(
  "SELECT count(*)::int AS n FROM farmacia_tratamentos_pacientes WHERE paciente_pasta=$1",
  [pasta("001")]);
check("tratamento gravado na pasta nova", trat1.rows[0].n === 1);

console.log("\n2. Reutilização legítima da MESMA pasta pela MESMA pessoa");
const legit = await chamar("createPacienteJudicial", {
  cpf: CPF_A,
  numeroPasta: pasta("001"),
  numeroProcesso: processo("02"),
  medicamentos: [{ medicamentoId: med, qtdMensal: 30, statusMedication: "Ativo" }],
});
check("mesma pessoa + mesma pasta é aceito", legit.success === true, JSON.stringify(legit.error || ""));
const depois = await db.query(
  "SELECT numero_processo AS proc, pessoa_cpf AS cpf FROM farmacia_pacientes WHERE numero_pasta=$1",
  [pasta("001")]);
check("dados operacionais atualizados (nº do processo)", depois.rows[0].proc === processo("02"));
check("titular da pasta NÃO mudou", depois.rows[0].cpf === CPF_A);
check("continua existindo uma única pasta para o CPF A", (await pastasDoCpf(CPF_A)).length === 1);
const trat2 = await db.query(
  "SELECT qtd_prescrita_mensal AS q FROM farmacia_tratamentos_pacientes WHERE paciente_pasta=$1",
  [pasta("001")]);
check("tratamento atualizado (30)", trat2.rows[0].q === 30);

console.log("\n3. Tentativa de atribuir a pasta de A para outro CPF");
const roubo = await chamar("createPacienteJudicial", {
  cpf: CPF_B,
  numeroPasta: pasta("001"),
  numeroProcesso: processo("03"),
  medicamentos: [],
});
check("conflito é recusado", roubo.success === false, JSON.stringify(roubo));
check("mensagem fala em pasta já vinculada", /já está vinculada a outra pessoa/i.test(roubo.error || ""), roubo.error);
check("titular da pasta continua sendo A", (await donoDaPasta(pasta("001"))) === CPF_A);
const procApos = await db.query(
  "SELECT numero_processo AS proc FROM farmacia_pacientes WHERE numero_pasta=$1", [pasta("001")]);
check("processo da pasta não foi alterado", procApos.rows[0].proc === processo("02"));
check("CPF B não ficou com pasta nenhuma", (await pastasDoCpf(CPF_B)).length === 0);

console.log("\n4. Tentativa de criar uma SEGUNDA pasta para o mesmo CPF");
const segunda = await chamar("createPacienteJudicial", {
  cpf: CPF_A,
  numeroPasta: pasta("002"),
  numeroProcesso: processo("04"),
  medicamentos: [],
});
check("segunda pasta é recusada", segunda.success === false, JSON.stringify(segunda));
check("mensagem aponta a pasta existente", /já possui a pasta/i.test(segunda.error || ""), segunda.error);
check("pasta nova não foi criada", (await donoDaPasta(pasta("002"))) === null);
check("CPF A continua com exatamente 1 pasta", (await pastasDoCpf(CPF_A)).length === 1);

console.log("\n5. Tratamentos e dispensações não mudam de titular");
// A pasta 001 tem 1 tratamento e recebe 1 dispensação.
const lote = (await db.query(
  `INSERT INTO farmacia_lotes_medicamentos (medicamento_id,numero_lote,fornecedor,qtd_inicial,valor_unitario,data_entrada,data_validade)
   VALUES ($1,$2,'Fornecedor Teste',100,10.00,current_date,current_date + interval '1 year')
   RETURNING id`, [med, `${PFX}-LOTE-1`])).rows[0].id;
await db.query(
  `INSERT INTO farmacia_dispensacoes_medicamentos (paciente_pasta,lote_medicamento_id,qtd_entregue,data_dispensacao)
   VALUES ($1,$2,10,now())`, [pasta("001"), lote]);

// Nova tentativa de roubo e de segunda pasta, agora com histórico no caminho.
await chamar("createPacienteJudicial", {
  cpf: CPF_B, numeroPasta: pasta("001"), numeroProcesso: processo("05"), medicamentos: [],
});
await chamar("createPacienteJudicial", {
  cpf: CPF_A, numeroPasta: pasta("003"), numeroProcesso: processo("06"), medicamentos: [],
});

const donoTrat = await db.query(
  `SELECT p.pessoa_cpf AS cpf
     FROM farmacia_tratamentos_pacientes t
     JOIN farmacia_pacientes p ON p.numero_pasta = t.paciente_pasta
    WHERE t.paciente_pasta = $1`, [pasta("001")]);
check("tratamento continua no titular A", donoTrat.rows.every((r) => r.cpf === CPF_A) && donoTrat.rowCount > 0);
const donoDisp = await db.query(
  `SELECT p.pessoa_cpf AS cpf
     FROM farmacia_dispensacoes_medicamentos d
     JOIN farmacia_pacientes p ON p.numero_pasta = d.paciente_pasta
    WHERE d.paciente_pasta = $1`, [pasta("001")]);
check("dispensação continua no titular A", donoDisp.rows.every((r) => r.cpf === CPF_A) && donoDisp.rowCount === 1);
const totalPastas = await db.query(
  "SELECT count(*)::int AS n FROM farmacia_pacientes WHERE numero_pasta LIKE $1", [`${PFX}%`]);
check("nenhuma pasta extra foi criada (2 tentativas recusadas)", totalPastas.rows[0].n === 1, `n=${totalPastas.rows[0].n}`);
check("CPF B continua sem pasta", (await pastasDoCpf(CPF_B)).length === 0);

console.log("\n6. Concorrência: dois cadastros simultâneos para a mesma pasta");
// A pessoa B tenta a pasta 001 ao mesmo tempo em que A tenta a pasta 004.
// Nenhum dos dois pode terminar com a pasta de outro.
const [r1, r2] = await Promise.all([
  chamar("createPacienteJudicial", {
    cpf: CPF_B, numeroPasta: pasta("001"), numeroProcesso: processo("07"), medicamentos: [],
  }),
  chamar("createPacienteJudicial", {
    cpf: CPF_A, numeroPasta: pasta("004"), numeroProcesso: processo("08"), medicamentos: [],
  }),
]);
check("concorrência: B não toma a pasta de A", r1.success === false, JSON.stringify(r1));
check("concorrência: A também não criou pasta extra", r2.success === false, JSON.stringify(r2));
check("concorrência: titular da pasta 001 intacto", (await donoDaPasta(pasta("001"))) === CPF_A);

await limpar();
await db.end();
console.log(`\n${ok} OK · ${falhas.length} FALHA(S)`);
if (falhas.length) console.log(falhas.join("\n"));
process.exit(falhas.length ? 1 : 0);
