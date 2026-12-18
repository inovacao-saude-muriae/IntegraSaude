// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — TESTE DE INTEGRAÇÃO: animais do CCZ
// ─────────────────────────────────────────────────────────────────────────
// Executa as Server Actions REAIS (`salvarAnimal`, `excluirAnimal`) contra o
// PostgreSQL EXCLUSIVO DE TESTES em 127.0.0.1:5434/integrasaude_test, com
// sessão JWT real, RBAC real e Prisma real.
//
// Uso:  npm run test:integracao:animais
//       (o servidor de integração precisa estar no ar — npm run test:integracao:servidor)
//
// Cenários:
//   1. cadastro de animal vinculado a tutor fictício existente
//   2. animal associado ao CPF correto (vínculo Pessoa → Tutor → Animal)
//   3. edição sem duplicidade
//   4. edição não altera a Pessoa Central
//   5. cadastro recusado com tutor inexistente / falecido
//   6. exclusão autorizada de animal sem histórico
//   7. exclusão bloqueada por procedimento
//   8. exclusão bloqueada por esporotricose
//   9. exclusão bloqueada por leishmaniose
//  10. exclusão bloqueada por denúncia
//  11. exclusão bloqueada por termo de internação
//  12. histórico integralmente preservado após recusa
//  13. exclusão negada sem `animais:excluir`
//  14. auditoria com identificação do usuário
//
// Toda escrita passa pelas guardas de ambiente antes de abrir a conexão.
// A limpeza remove SOMENTE os identificadores criados por esta suíte.
// ═══════════════════════════════════════════════════════════════════════════

import fs from "node:fs";
import { Client } from "pg";
import { SignJWT } from "jose";
import { exigirAmbienteDeTeste } from "./guardaAmbienteTeste.mjs";
import { migracoesLocais } from "./contagemMigracoes.mjs";
import { exigirContainerDeTeste } from "./conferirContainerTeste.mjs";

// ── Guardas (antes de qualquer conexão) ────────────────────────────────────
const alvo = exigirAmbienteDeTeste();
const container = exigirContainerDeTeste();

const BASE = process.env.BASE_URL || "http://localhost:3100";
const segredo = new TextEncoder().encode(process.env.JWT_SECRET);

// ── Fixtures: faixa reservada 900.000.00x-xx / IDs de teste ────────────────
const ADMIN = "90000000762"; // administrador do CCZ (cria, edita e exclui)
const SEM_EXCLUIR = "90000000843"; // CCZ com animais:visualizar/criar/editar
const TUTOR = "90000000924"; // tutor fictício ativo
const FALECIDO = "90000001005"; // pessoa FALECIDO (não recebe novo animal)
const CPFS = [ADMIN, SEM_EXCLUIR, TUTOR, FALECIDO];

const ANIMAL = "TST-ANIMAL-001";
const ANIMAL_EDIT = "TST-ANIMAL-002";
const ANIMAL_SEM_HIST = "TST-ANIMAL-003";
const ANIMAL_PROC = "TST-ANIMAL-004";
const ANIMAL_ESPORO = "TST-ANIMAL-005";
const ANIMAL_LEISH = "TST-ANIMAL-006";
const ANIMAL_DEN = "TST-ANIMAL-007";
const ANIMAL_TERMO = "TST-ANIMAL-008";
const ANIMAL_RBAC = "TST-ANIMAL-009";
const ANIMAL_FISC = "TST-ANIMAL-010";
const ANIMAL_GRS = "TST-ANIMAL-011";
const ANIMAL_ROTA_AUTH = "TST-ANIMAL-012";
const ANIMAL_ROTA_OK = "TST-ANIMAL-013";
const ANIMAIS = [
  ANIMAL,
  ANIMAL_EDIT,
  ANIMAL_SEM_HIST,
  ANIMAL_PROC,
  ANIMAL_ESPORO,
  ANIMAL_LEISH,
  ANIMAL_DEN,
  ANIMAL_TERMO,
  ANIMAL_RBAC,
  ANIMAL_FISC,
  ANIMAL_GRS,
  ANIMAL_ROTA_AUTH,
  ANIMAL_ROTA_OK,
];

const MODULO_CCZ = "CCZ";

let ok = 0;
let falhou = 0;
const falhas = [];
function check(nome, cond, extra = "") {
  if (cond) {
    ok += 1;
    console.log(`  OK   ${nome}`);
  } else {
    falhou += 1;
    falhas.push(nome);
    console.log(`  FALHA ${nome} ${extra}`);
  }
}

// ── Chamada de Server Action pelo HTTP real ────────────────────────────────
let manifest = null;
function actionId(nome) {
  if (!manifest) {
    const candidatos = [
      ".next-build/server/server-reference-manifest.json",
      ".next/server/server-reference-manifest.json",
    ];
    const arquivo = candidatos.find((c) => fs.existsSync(c));
    if (!arquivo) {
      throw new Error(
        "Manifest de server actions ausente. Rode `npm run build` com NODE_ENV=production antes dos testes.",
      );
    }
    manifest = JSON.parse(fs.readFileSync(arquivo, "utf8"));
  }
  for (const [id, info] of Object.entries(manifest.node || {})) {
    if (info?.exportedName === nome && String(info?.filename || "").includes("ccz/actions")) {
      return id;
    }
  }
  return null;
}

async function chamar(token, nome, args) {
  const id = actionId(nome);
  if (!id) throw new Error(`server action "${nome}" não encontrada no manifest`);
  const form = new FormData();
  form.append("0", JSON.stringify(args));
  const r = await fetch(`${BASE}/ccz`, {
    method: "POST",
    headers: {
      cookie: `session_token=${token}`,
      "Next-Action": id,
      "Next-Router-State-Tree": encodeURIComponent(
        JSON.stringify(["", { children: ["__PAGE__", {}] }, null, null, true]),
      ),
      accept: "text/x-component",
    },
    body: form,
  });
  const texto = await r.text();
  let resposta = null;
  for (const linha of texto.split("\n")) {
    if (!/^1:/.test(linha)) continue;
    try {
      const valor = JSON.parse(linha.slice(2));
      if (valor && typeof valor === "object") resposta = valor;
    } catch {
      /* linha não-JSON: ignora */
    }
  }
  if (resposta) return resposta;
  try {
    return JSON.parse(texto);
  } catch {
    return { success: false, error: `resposta não-JSON (${r.status})`, bruto: texto.slice(0, 200) };
  }
}


async function excluirAnimalHttp(token, id) {
  // O Next resolve `params` das rotas dinâmicas pelo cabeçalho Next-Action.
  const r = await fetch(`${BASE}/api/ccz/animais/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: {
      ...(token ? { cookie: `session_token=${token}` } : {}),
      // Cabeçalhos de navegação: o Next só materializa `params` das rotas
      // dinâmicas quando a requisição traz o estado do roteador.
      "Next-Action": "0000000000000000000000000000000000000001",
      "Next-Router-State-Tree": encodeURIComponent(
        JSON.stringify(["", { children: ["__PAGE__", {}] }, null, null, true]),
      ),
    },
  });
  const texto = await r.text();
  let body = null;
  try {
    body = JSON.parse(texto);
  } catch {
    /* resposta sem JSON */
  }
  return { status: r.status, body, texto };
}

async function main() {
  console.log(`\nAlvo: ${alvo}`);
  console.log(`Container: ${container.imagem} · ${container.mapeamento.join(", ")}\n`);

  const db = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
  await db.connect();

  // ── Confirmações de segurança antes de qualquer escrita ────────────────
  const ident = await db.query(
    "select current_database() db, inet_server_port() porta, current_user usr",
  );
  check(`banco conectado = integrasaude_test (${ident.rows[0].db})`, ident.rows[0].db === "integrasaude_test");
  check(`não é a porta de desenvolvimento 5433 (URL: 5434)`, !/5433/.test(process.env.DATABASE_URL || ""));
  const mig = await db.query(
    "select count(*)::int n from _prisma_migrations where finished_at is not null and rolled_back_at is null",
  );
  const pend = await db.query(
    "select count(*)::int n from _prisma_migrations where finished_at is null and rolled_back_at is null",
  );
  check(
    `Migrações concluídas = ${migracoesLocais()} arquivos locais (atual: ${mig.rows[0].n})`,
    mig.rows[0].n === migracoesLocais(),
  );
  check(`Nenhuma migração pendente/falha (atual: ${pend.rows[0].n})`, pend.rows[0].n === 0);

  // ── Limpeza: somente os identificadores desta suíte ────────────────────
  async function limpar() {
    // Ordem das FKs: histórico → animal → tutor → endereço → pessoa → usuário.
    await db.query("delete from ccz_termos_internacao where animal_id = any($1)", [ANIMAIS]);
    await db.query("delete from ccz_procedimentos where animal_id = any($1)", [ANIMAIS]);
    await db.query("delete from ccz_denuncias where animal_id = any($1)", [ANIMAIS]);
    await db.query("delete from ccz_esporotricose where animal_id = any($1)", [ANIMAIS]);
    await db.query("delete from ccz_leishmaniose where animal_id = any($1)", [ANIMAIS]);
    await db.query("delete from ccz_fiscalizacoes where animal_id = any($1)", [ANIMAIS]);
    await db.query("delete from ccz_fichas_grs where animal_id = any($1)", [ANIMAIS]);
    await db.query("delete from audit_logs where entidade_id = any($1) or user_cpf = any($2)", [
      [...ANIMAIS, ...CPFS],
      CPFS,
    ]);
    await db.query("delete from ccz_animais where id = any($1)", [ANIMAIS]);
    await db.query("delete from ccz_tutores where pessoa_cpf = any($1)", [CPFS]);
    await db.query("delete from pessoa_endereco where pessoa_cpf = any($1)", [CPFS]);
    await db.query("delete from user_sessions where user_id = any($1)", [CPFS]);
    await db.query("delete from user_acessos where user_cpf = any($1)", [CPFS]);
    await db.query("delete from users where id = any($1)", [CPFS]);
    await db.query("delete from pessoa where cpf = any($1)", [CPFS]);
  }
  await limpar();

  // ── Usuários técnicos fictícios + permissões ───────────────────────────
  async function criarUsuario(id, nome, { perfil, permissoes }) {
    await db.query(
      `insert into users (id, login, nome, senha_hash, ativo, primeiro_acesso, tipo_conta, created_at, updated_at)
       values ($1, $2, $3, $4, true, false, 'TECNICA', now(), now())`,
      [id, id, nome, "teste-sem-login"],
    );
    await db.query(
      `insert into user_acessos (id, user_cpf, modulo, perfil, nivel, ativo, permissoes, created_at)
       values (nextval('user_acessos_id_seq'), $1, $2, $3, 'OPERADOR', true, $4::text[], now())`,
      [id, MODULO_CCZ, perfil, permissoes],
    );
    // Conta técnica: o segundo fator é exigido antes de qualquer operação.
    // A suíte não exercita MFA — a sessão nasce marcada como verificada e a
    // credencial correspondente é registrada (a exigência também lê o banco).
    const jwt = await new SignJWT({ userId: id, nome, mfaVerificado: true })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(segredo);
    await db.query(
      `insert into user_sessions (id, user_id, token, expires_at, created_at)
       values (gen_random_uuid()::text, $1, $2, now() + interval '1 hour', now())`,
      [id, jwt],
    );
    const { cifrarSegredo } = await import("../../../src/lib/mfaCifra.js");
    const { gerarSegredo } = await import("../../../src/lib/mfaRegra.js");
    await db.query(
      `insert into mfa_credenciais (user_id, segredo_cifrado, chave_versao, confirmado_em, ativo, tentativas, created_at, updated_at)
       values ($1, $2, 'v1', now(), true, 0, now(), now())
       on conflict (user_id) do update set segredo_cifrado = excluded.segredo_cifrado, ativo = true, confirmado_em = now()`,
      [id, cifrarSegredo(gerarSegredo())],
    );
    return jwt;
  }

  const token = await criarUsuario(ADMIN, "Admin Animais Teste", {
    perfil: "ADMINISTRADOR",
    permissoes: [],
  });
  const tokenSemExcluir = await criarUsuario(SEM_EXCLUIR, "Operador Animais Sem Excluir", {
    perfil: "OPERADOR",
    permissoes: ["animais:visualizar", "animais:criar", "animais:editar"],
  });

  // ── Pessoas fictícias ──────────────────────────────────────────────────
  await db.query(
    `insert into pessoa (cpf, nome_completo, situacao, ativo, sexo, data_nascimento)
     values ($1, 'Tutor Animais Teste', 'ATIVO', true, 'Masculino', '1980-01-01')`,
    [TUTOR],
  );
  await db.query(
    `insert into pessoa (cpf, nome_completo, situacao, ativo, sexo, data_nascimento)
     values ($1, 'Pessoa Falecida Teste', 'FALECIDO', false, 'Feminino', '1940-01-01')`,
    [FALECIDO],
  );
  console.log("Usuários, sessões e pessoas fictícias criados.\n");

  const animal = (id, extra = {}) => ({
    id,
    nome: `Animal ${id}`,
    especie: "Cão",
    porte: "Médio",
    sexo: "M",
    possuiResponsavel: "Sim",
    pessoaCpf: TUTOR,
    castrado: "Não",
    ...extra,
  });

  // ── CENÁRIO 1 — cadastro vinculado a tutor existente ───────────────────
  console.log("1. Cadastro de animal vinculado a tutor existente");
  const r1 = await chamar(token, "salvarAnimal", [animal(ANIMAL)]);
  check("action retorna success", r1?.success === true, JSON.stringify(r1).slice(0, 160));
  const a1 = await db.query(
    "select id, pessoa_cpf, especie, sexo, porte from ccz_animais where id = $1",
    [ANIMAL],
  );
  check("animal persistido", a1.rows.length === 1);
  check("sexo gravado como 1 caractere", a1.rows[0]?.sexo === "M");

  // ── CENÁRIO 2 — vínculo Pessoa → Tutor → Animal ────────────────────────
  console.log("\n2. Vínculo com a Pessoa Central correta");
  check("animal aponta para o CPF do tutor", a1.rows[0]?.pessoa_cpf === TUTOR);
  const t2 = await db.query("select pessoa_cpf from ccz_tutores where pessoa_cpf = $1", [TUTOR]);
  check("tutor criado automaticamente pelo salvarAnimal", t2.rows.length === 1);
  const p2 = await db.query("select nome_completo from pessoa where cpf = $1", [TUTOR]);
  check("Pessoa Central única e íntegra", p2.rows.length === 1);

  // ── CENÁRIO 3 — edição sem duplicidade ─────────────────────────────────
  console.log("\n3. Edição sem duplicidade");
  await chamar(token, "salvarAnimal", [animal(ANIMAL_EDIT, { nome: "Animal Edição" })]);
  const r3 = await chamar(token, "salvarAnimal", [
    animal(ANIMAL_EDIT, { editando: true, nome: "Animal Editado", idade: "3 anos" }),
  ]);
  check("edição retorna success", r3?.success === true, JSON.stringify(r3).slice(0, 160));
  const a3 = await db.query("select nome, idade from ccz_animais where id = $1", [ANIMAL_EDIT]);
  check("nome atualizado", a3.rows[0]?.nome === "Animal Editado");
  check("idade gravada", a3.rows[0]?.idade === "3 anos");
  const q3 = await db.query("select count(*)::int n from ccz_animais where id = $1", [ANIMAL_EDIT]);
  check("continua um único registro do animal", q3.rows[0].n === 1);

  // ── CENÁRIO 4 — edição não altera a Pessoa Central ─────────────────────
  console.log("\n4. Edição não altera a Pessoa Central");
  const antes4 = await db.query("select nome_completo, situacao from pessoa where cpf = $1", [TUTOR]);
  await chamar(token, "salvarAnimal", [
    animal(ANIMAL_EDIT, {
      editando: true,
      nome: "Animal Editado",
      pessoaCpf: TUTOR,
    }),
  ]);
  const depois4 = await db.query("select nome_completo, situacao from pessoa where cpf = $1", [TUTOR]);
  check(
    "Pessoa Central inalterada pela edição do animal",
    antes4.rows[0]?.nome_completo === depois4.rows[0]?.nome_completo &&
      antes4.rows[0]?.situacao === depois4.rows[0]?.situacao,
  );
  const q4 = await db.query("select count(*)::int n from pessoa where cpf = $1", [TUTOR]);
  check("Pessoa Central não duplicada", q4.rows[0].n === 1);

  // ── CENÁRIO 5 — tutor inexistente / não apto ───────────────────────────
  console.log("\n5. Cadastro com tutor inexistente ou não apto");
  const r5a = await chamar(token, "salvarAnimal", [
    animal(ANIMAL_SEM_HIST, { pessoaCpf: "90000009999" }),
  ]);
  check("tutor inexistente recusado", r5a?.success === false, JSON.stringify(r5a).slice(0, 140));
  check("mensagem identifica tutor não encontrado", /tutor/i.test(String(r5a?.error || "")));
  const q5a = await db.query("select count(*)::int n from ccz_animais where id = $1", [ANIMAL_SEM_HIST]);
  check("animal não foi criado", q5a.rows[0].n === 0);
  const r5b = await chamar(token, "salvarAnimal", [
    animal(ANIMAL_SEM_HIST, { pessoaCpf: FALECIDO }),
  ]);
  check("pessoa FALECIDO recusada", r5b?.success === false, JSON.stringify(r5b).slice(0, 140));
  check("mensagem cita situação falecido", /falecid/i.test(String(r5b?.error || "")));
  const q5b = await db.query("select count(*)::int n from ccz_animais where id = $1", [ANIMAL_SEM_HIST]);
  check("animal não foi criado com pessoa falecida", q5b.rows[0].n === 0);
  // Animal sem tutor é permitido (possuiResponsavel = "Não").
  const r5c = await chamar(token, "salvarAnimal", [
    animal(ANIMAL_SEM_HIST, { possuiResponsavel: "Não", pessoaCpf: null }),
  ]);
  check("animal sem responsável aceito", r5c?.success === true, JSON.stringify(r5c).slice(0, 140));
  const a5c = await db.query("select pessoa_cpf from ccz_animais where id = $1", [ANIMAL_SEM_HIST]);
  check("animal sem tutor gravado com pessoa_cpf nulo", a5c.rows[0]?.pessoa_cpf === null);

  // ── CENÁRIO 6 — exclusão autorizada sem histórico ──────────────────────
  console.log("\n6. Exclusão autorizada de animal sem histórico");
  const r6 = await chamar(token, "excluirAnimal", [ANIMAL_SEM_HIST]);
  check("exclusão aceita", r6?.success === true, JSON.stringify(r6).slice(0, 160));
  const q6 = await db.query("select count(*)::int n from ccz_animais where id = $1", [ANIMAL_SEM_HIST]);
  check("animal removido", q6.rows[0].n === 0);
  const t6 = await db.query("select count(*)::int n from ccz_tutores where pessoa_cpf = $1", [TUTOR]);
  check("vínculo de tutor preservado", t6.rows[0].n === 1);

  // ── Fixtures de histórico (inspeção de obrigatórios já validada) ────────
  async function criarAnimaisDeHistorico() {
    for (const id of [
      ANIMAL_PROC,
      ANIMAL_ESPORO,
      ANIMAL_LEISH,
      ANIMAL_DEN,
      ANIMAL_TERMO,
      ANIMAL_RBAC,
      ANIMAL_FISC,
      ANIMAL_GRS,
      ANIMAL_ROTA_AUTH,
      ANIMAL_ROTA_OK,
    ]) {
      await chamar(token, "salvarAnimal", [animal(id)]);
    }
  }
  await criarAnimaisDeHistorico();

  await db.query(
    `insert into ccz_procedimentos (id, animal_id, tipo, data_procedimento, created_at)
     values ($1, $2, 'Castração', current_date, now())`,
    [`${ANIMAL_PROC}-PROC`, ANIMAL_PROC],
  );
  await db.query(
    `insert into ccz_esporotricose (id, animal_id, "dataVisita") values ($1, $2, current_date)`,
    [`${ANIMAL_ESPORO}-ESP`, ANIMAL_ESPORO],
  );
  await db.query(
    `insert into ccz_leishmaniose (id, animal_id, data_fiscalizacao, responsavel_cpf, responsavel_nome, updated_at)
     values ($1, $2, current_date, $3, 'Responsável Teste', now())`,
    [`${ANIMAL_LEISH}-LEI`, ANIMAL_LEISH, ADMIN],
  );
  await db.query(
    `insert into ccz_denuncias (id, animal_id, tipo, "descricao_cao", relato)
     values ($1, $2, 'Mordida', 'Cão de teste', 'Relato de teste')`,
    [`${ANIMAL_DEN}-DEN`, ANIMAL_DEN],
  );
  // O termo exige um procedimento do mesmo animal (FK procedimento_id).
  await db.query(
    `insert into ccz_procedimentos (id, animal_id, tipo, data_procedimento, created_at)
     values ($1, $2, 'Internação', current_date, now())`,
    [`${ANIMAL_TERMO}-PROC`, ANIMAL_TERMO],
  );
  await db.query(
    `insert into ccz_termos_internacao (id, procedimento_id, animal_id, responsavel_nome, data_termo)
     values ($1, $2, $3, 'Responsável Teste', current_date)`,
    [`${ANIMAL_TERMO}-TERMO`, `${ANIMAL_TERMO}-PROC`, ANIMAL_TERMO],
  );
  await db.query(
    `insert into ccz_fiscalizacoes
       (id, zoonose, animal_id, data_fiscalizacao, responsavel_cpf, responsavel_nome,
        enc_acompanhamento, enc_notificacao, enc_ministerio_publico, enc_outras_medidas,
        situacao_caso, created_at, updated_at)
     values ($1, $2, $3, current_date, $4, 'Responsável Teste', false, false, false, false, 'Em andamento', now(), now())`,
    [`${ANIMAL_FISC}-FISC`, "Esporotricose", ANIMAL_FISC, ADMIN],
  );
  await db.query(
    `insert into ccz_fichas_grs (id, animal_id, created_at, updated_at)
     values ($1, $2, now(), now())`,
    [`${ANIMAL_GRS}-GRS`, ANIMAL_GRS],
  );
  console.log("\nHistóricos fictícios criados (procedimento, esporotricose, leishmaniose, denúncia, termo, fiscalização, ficha GRS).");

  // ── CENÁRIOS 7–11 — exclusão bloqueada por histórico ───────────────────
  const bloqueios = [
    ["7", "procedimento", ANIMAL_PROC, /procedimento/i],
    ["8", "esporotricose", ANIMAL_ESPORO, /esporotricose/i],
    ["9", "leishmaniose", ANIMAL_LEISH, /leishmaniose/i],
    ["10", "denúncia", ANIMAL_DEN, /denúncia/i],
    ["11", "termo de internação", ANIMAL_TERMO, /termo/i],
    ["11b", "fiscalização", ANIMAL_FISC, /fiscaliza/i],
    ["11c", "ficha GRS", ANIMAL_GRS, /GRS/i],
  ];
  for (const [num, nome, id, re] of bloqueios) {
    console.log(`\n${num}. Exclusão bloqueada por ${nome}`);
    const r = await chamar(token, "excluirAnimal", [id]);
    check(`exclusão recusada (${nome})`, r?.success === false, JSON.stringify(r).slice(0, 160));
    check(`mensagem cita ${nome}`, re.test(String(r?.error || "")));
  }

  // ── CENÁRIO 12 — histórico integralmente preservado ────────────────────
  console.log("\n12. Histórico preservado após as recusas");
  const contagem = async () => {
    const q = await db.query(
      `select
         (select count(*)::int from ccz_animais where id = any($1)) animais,
         (select count(*)::int from ccz_procedimentos where animal_id = any($1)) procedimentos,
         (select count(*)::int from ccz_esporotricose where animal_id = any($1)) esporotricose,
         (select count(*)::int from ccz_leishmaniose where animal_id = any($1)) leishmaniose,
         (select count(*)::int from ccz_denuncias where animal_id = any($1)) denuncias,
         (select count(*)::int from ccz_termos_internacao where animal_id = any($1)) termos,
         (select count(*)::int from ccz_fiscalizacoes where animal_id = any($1)) fiscalizacoes,
         (select count(*)::int from ccz_fichas_grs where animal_id = any($1)) fichas_grs`,
      [ANIMAIS],
    );
    return q.rows[0];
  };
  const c12 = await contagem();
  // 13 criados − 1 excluído no cenário 6 = 12 preservados.
  check(`animais preservados = 12 (atual: ${c12.animais})`, c12.animais === 12);
  check(`procedimentos preservados = 2 (atual: ${c12.procedimentos})`, c12.procedimentos === 2);
  check(`esporotricose preservada = 1 (atual: ${c12.esporotricose})`, c12.esporotricose === 1);
  check(`leishmaniose preservada = 1 (atual: ${c12.leishmaniose})`, c12.leishmaniose === 1);
  check(`denúncia preservada = 1 (atual: ${c12.denuncias})`, c12.denuncias === 1);
  check(`termo preservado = 1 (atual: ${c12.termos})`, c12.termos === 1);
  check(`fiscalização preservada = 1 (atual: ${c12.fiscalizacoes})`, c12.fiscalizacoes === 1);
  check(`ficha GRS preservada = 1 (atual: ${c12.fichas_grs})`, c12.fichas_grs === 1);

  // ── CENÁRIO 13 — RBAC: sem `animais:excluir` ───────────────────────────
  console.log("\n13. Exclusão negada sem animais:excluir");
  const r13 = await chamar(tokenSemExcluir, "excluirAnimal", [ANIMAL_RBAC]);
  check("exclusão negada", r13?.success === false, JSON.stringify(r13).slice(0, 160));
  check("mensagem de permissão", /permiss/i.test(String(r13?.error || "")));
  const q13 = await db.query("select count(*)::int n from ccz_animais where id = $1", [ANIMAL_RBAC]);
  check("animal preservado", q13.rows[0].n === 1);
  const r13b = await chamar(tokenSemExcluir, "salvarAnimal", [
    animal(ANIMAL_RBAC, { editando: true, nome: "Editado por operador" }),
  ]);
  check("operador com animais:editar pode editar", r13b?.success === true, JSON.stringify(r13b).slice(0, 140));

  // ── CENÁRIO 14 — auditoria ─────────────────────────────────────────────
  console.log("\n14. Auditoria das operações");
  const aud = await db.query(
    `select acao, entidade, entidade_id, user_cpf from audit_logs
     where entidade in ('Animal','Tutor') and (entidade_id = any($1) or user_cpf = any($2))
     order by created_at`,
    [ANIMAIS, CPFS],
  );
  const acoes = aud.rows.map((r) => `${r.acao}:${r.entidade}`);
  check("auditoria registra CRIAÇÃO de animal", acoes.includes("CRIAR:Animal"));
  check("auditoria registra EDIÇÃO de animal", acoes.includes("EDITAR:Animal"));
  check("auditoria registra EXCLUSÃO de animal", acoes.includes("EXCLUIR:Animal"));
  const doAdmin = aud.rows.filter((r) => r.acao !== "EXCLUIR" || r.entidade_id === ANIMAL_SEM_HIST);
  check(
    "auditoria identifica o usuário (user_cpf preenchido)",
    doAdmin.every((r) => CPFS.includes(r.user_cpf)),
  );
  const edicaoOperador = aud.rows.find(
    (r) => r.acao === "EDITAR" && r.entidade_id === ANIMAL_RBAC && r.user_cpf === SEM_EXCLUIR,
  );
  check("edição do operador registrada com o usuário correto", Boolean(edicaoOperador));

  // ── CENÁRIOS 15–20 — ROTA DELETE /api/ccz/animais/[id] ────────────────
  console.log("\n15. Rota DELETE sem sessão");
  const r15 = await excluirAnimalHttp(null, ANIMAL_ROTA_AUTH);
  check("status 401", r15.status === 401, `status=${r15.status}`);
  check("mensagem de sessão", /sess[ãa]o/i.test(String(r15.body?.error || "")));
  const q15 = await db.query("select count(*)::int n from ccz_animais where id = $1", [ANIMAL_ROTA_AUTH]);
  check("animal preservado (401)", q15.rows[0].n === 1);

  console.log("\n16. Rota DELETE sem animais:excluir");
  const r16 = await excluirAnimalHttp(tokenSemExcluir, ANIMAL_ROTA_AUTH);
  check("status 403", r16.status === 403, `status=${r16.status}`);
  check("mensagem de permissão", /permiss/i.test(String(r16.body?.error || "")));
  const q16 = await db.query("select count(*)::int n from ccz_animais where id = $1", [ANIMAL_ROTA_AUTH]);
  check("animal preservado (403)", q16.rows[0].n === 1);
  const neg16 = await db.query(
    `select count(*)::int n from audit_logs
     where user_cpf = $1 and acao = 'NEGAR' and entidade ilike '%animais%excluir%'`,
    [SEM_EXCLUIR],
  );
  check("auditoria registra o acesso negado", neg16.rows[0].n >= 1);

  console.log("\n17. Rota DELETE com as sete relações históricas");
  const rotasBloqueadas = [
    ["procedimento", ANIMAL_PROC, /procedimento/i],
    ["esporotricose", ANIMAL_ESPORO, /esporotricose/i],
    ["leishmaniose", ANIMAL_LEISH, /leishmaniose/i],
    ["denúncia", ANIMAL_DEN, /denúncia/i],
    ["termo de internação", ANIMAL_TERMO, /termo/i],
    ["fiscalização", ANIMAL_FISC, /fiscaliza/i],
    ["ficha GRS", ANIMAL_GRS, /GRS/i],
  ];
  for (const [nome, id, re] of rotasBloqueadas) {
    const r = await excluirAnimalHttp(token, id);
    check(`rota recusa exclusão (${nome})`, r.status === 400, `status=${r.status}`);
    check(
      `mensagem da rota cita ${nome}`,
      re.test(String(r.body?.error || r.texto || "")),
    );
  }

  console.log("\n18. Histórico íntegro após as recusas da rota");
  const c18 = await contagem();
  check(`animais preservados = 12 (atual: ${c18.animais})`, c18.animais === 12);
  check(`procedimentos preservados = 2 (atual: ${c18.procedimentos})`, c18.procedimentos === 2);
  check(`esporotricose preservada = 1 (atual: ${c18.esporotricose})`, c18.esporotricose === 1);
  check(`leishmaniose preservada = 1 (atual: ${c18.leishmaniose})`, c18.leishmaniose === 1);
  check(`denúncia preservada = 1 (atual: ${c18.denuncias})`, c18.denuncias === 1);
  check(`termo preservado = 1 (atual: ${c18.termos})`, c18.termos === 1);
  check(`fiscalização preservada = 1 (atual: ${c18.fiscalizacoes})`, c18.fiscalizacoes === 1);
  check(`ficha GRS preservada = 1 (atual: ${c18.fichas_grs})`, c18.fichas_grs === 1);

  console.log("\n19. Rota DELETE autorizada em animal sem histórico");
  const r19 = await excluirAnimalHttp(token, ANIMAL_ROTA_OK);
  check("status 200", r19.status === 200, `status=${r19.status}`);
  check("resposta success", r19.body?.success === true, JSON.stringify(r19.body).slice(0, 120));
  const q19 = await db.query("select count(*)::int n from ccz_animais where id = $1", [ANIMAL_ROTA_OK]);
  check("animal removido pela rota", q19.rows[0].n === 0);

  console.log("\n20. Rota DELETE — auditoria e erro interno");
  const aud20 = await db.query(
    `select acao, entidade, entidade_id, user_cpf from audit_logs
     where entidade = 'Animal' and entidade_id = $1 and acao = 'EXCLUIR'`,
    [ANIMAL_ROTA_OK],
  );
  check("auditoria da exclusão pela rota", aud20.rows.length === 1);
  check("auditoria identifica o usuário", aud20.rows[0]?.user_cpf === ADMIN);
  const r20 = await excluirAnimalHttp(token, "TST-ANIMAL-INEXISTENTE");
  check("animal inexistente → 404", r20.status === 404, `status=${r20.status}`);
  check("mensagem de não encontrado", /n[ãa]o encontrado/i.test(String(r20.body?.error || "")));
  // Sem id a URL /api/ccz/animais/ não casa com a rota dinâmica (405 do Next).
  const r21 = await excluirAnimalHttp(token, "");
  check("sem id → nunca 500", r21.status !== 500, `status=${r21.status}`);

  // ── Limpeza final ──────────────────────────────────────────────────────
  await limpar();
  const resto = await db.query(
    `select
       (select count(*)::int from ccz_animais where id = any($1)) animais,
       (select count(*)::int from ccz_procedimentos where animal_id = any($1)) procedimentos,
       (select count(*)::int from ccz_esporotricose where animal_id = any($1)) esporotricose,
       (select count(*)::int from ccz_leishmaniose where animal_id = any($1)) leishmaniose,
       (select count(*)::int from ccz_denuncias where animal_id = any($1)) denuncias,
       (select count(*)::int from ccz_termos_internacao where animal_id = any($1)) termos,
       (select count(*)::int from pessoa where cpf = any($2)) pessoas,
       (select count(*)::int from users where id = any($2)) usuarios`,
    [ANIMAIS, CPFS],
  );
  const r = resto.rows[0];
  check(
    "limpeza removeu todos os registros fictícios",
    Object.values(r).every((v) => v === 0),
    JSON.stringify(r),
  );

  await db.end();

  console.log(`\n${ok} OK / ${falhou} FALHA`);
  if (falhou) {
    console.log("Falhas:", falhas.join(" | "));
    process.exitCode = 1;
  }
}

main().catch((erro) => {
  console.error(`\n⛔ ${erro.message || erro}\n`);
  process.exitCode = 1;
});
