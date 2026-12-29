// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — TESTE DE INTEGRAÇÃO: Pessoa Central e tutores (CCZ)
// ─────────────────────────────────────────────────────────────────────────
// Executa as Server Actions REAIS (`salvarTutor`, `excluirTutor`) contra o
// PostgreSQL EXCLUSIVO DE TESTES em 127.0.0.1:5434/integrasaude_test, com
// sessão JWT real e RBAC real.
//
// Uso:  npm run test:integracao:tutores
//       (o servidor de integração precisa estar no ar — npm run test:integracao:servidor)
//
// Cenários:
//   1. criação de Pessoa Central + vínculo de tutor por CPF
//   2. cadastro de tutor vinculado à Pessoa Central
//   3. atualização de tutor existente (não duplica a pessoa)
//   4. prevenção de duplicidade de Pessoa Central
//   5. `jaEhTutor: true` reaproveita a pessoa e não revalida situação
//   6. exclusão de tutor bloqueada quando há animal vinculado
//   7. exclusão de tutor permitida sem animal (pessoa preservada)
//   8. auditoria das operações
//
// Toda escrita passa pelas guardas de ambiente antes de abrir a conexão.
// A limpeza remove SOMENTE os CPFs deste teste.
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

// ── Fixtures: CPFs fictícios válidos, faixa reservada 900.000.00x-xx ───────
const ADMIN = "90000000175"; // usuário técnico do teste (administrador do CCZ)
const SEM_EXCLUIR = "90000000509"; // acesso ao CCZ SEM `tutores:excluir`
const COM_EXCLUIR = "90000000681"; // acesso ao CCZ COM `tutores:excluir`
const PESSOA_NOVA = "90000000256"; // pessoa central criada pelo teste
const TUTOR_UPDATE = "90000000337"; // pessoa + tutor para atualização
const TUTOR_COM_ANIMAL = "90000000418"; // tutor com animal vinculado
const TODOS_CPFS = [ADMIN, SEM_EXCLUIR, COM_EXCLUIR, PESSOA_NOVA, TUTOR_UPDATE, TUTOR_COM_ANIMAL];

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
    // O servidor de integração roda em production (`next start`), então o
    // manifest usado é o do build de produção (`.next-build`).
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
    if (info?.exportedName === nome && String(info?.filename || "").includes("ccz/tutoresActions")) {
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
  // Uma action que devolve objeto simples vem como JSON puro; corpo vazio ou
  // `{}` significa que a action não chegou a ser executada.
  if (texto.trim() && texto.trim() !== "{}") {
    try {
      return JSON.parse(texto);
    } catch {
      /* cai no erro abaixo */
    }
  }
  return {
    success: false,
    error: `resposta não-JSON (${r.status})`,
    bruto: texto.slice(0, 200),
  };
}

// Exclusão de tutor: a única via exposta ao sistema é a rota
// `DELETE /api/ccz/tutores/[cpf]` (a action `excluirTutor` não tem consumidor
// e, por isso, não entra no manifest de Server Actions do build).
async function excluirTutorHttp(token, cpf) {
  const r = await fetch(`${BASE}/api/ccz/tutores/${cpf}`, {
    method: "DELETE",
    headers: { cookie: `session_token=${token}` },
  });
  let corpo = null;
  try {
    corpo = await r.json();
  } catch {
    corpo = { error: "resposta não-JSON" };
  }
  return { status: r.status, corpo };
}

async function main() {
  console.log(`\nAlvo: ${alvo}`);
  console.log(`Container: ${container.imagem} · ${container.mapeamento.join(", ")}\n`);

  const db = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
  await db.connect();

  // Confirma as 63 migrações antes de qualquer escrita.
  const mig = await db.query(
    "select count(*)::int n from _prisma_migrations where finished_at is not null and rolled_back_at is null",
  );
  const pendentes = await db.query(
    "select count(*)::int n from _prisma_migrations where finished_at is null and rolled_back_at is null",
  );
  check(
    `Migrações concluídas = ${migracoesLocais()} arquivos locais (atual: ${mig.rows[0].n})`,
    mig.rows[0].n === migracoesLocais(),
  );
  check(`Nenhuma migração pendente/falha (atual: ${pendentes.rows[0].n})`, pendentes.rows[0].n === 0);

  // ── Limpeza inicial: só os CPFs deste teste ────────────────────────────
  async function limpar() {
    for (const cpf of TODOS_CPFS) {
      await db.query("delete from audit_logs where user_cpf = $1 or entidade_id = $1", [cpf]);
      await db.query("delete from ccz_animais where pessoa_cpf = $1", [cpf]);
      await db.query("delete from ccz_tutores where pessoa_cpf = $1", [cpf]);
      await db.query("delete from pessoa_endereco where pessoa_cpf = $1", [cpf]);
      await db.query("delete from user_sessions where user_id = $1", [cpf]);
      await db.query("delete from mfa_codigos_recuperacao where user_id = $1", [cpf]);
      await db.query("delete from mfa_credenciais where user_id = $1", [cpf]);
      await db.query("delete from user_acessos where user_cpf = $1", [cpf]);
      await db.query("delete from users where id = $1", [cpf]);
      await db.query("delete from pessoa where cpf = $1", [cpf]);
    }
  }
  await limpar();

  // ── Usuários técnicos fictícios + permissões do CCZ ────────────────────
  // `perfil`/`permissoes` definem o que cada um pode fazer dentro do módulo.
  async function criarUsuario(id, nome, { perfil, permissoes }) {
    // `users_cpf_por_tipo`: conta TÉCNICA não tem CPF; o identificador é o login.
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
    // A conta é técnica: o sistema exige o segundo fator antes de qualquer
    // operação. O teste não exercita MFA — emite a sessão já marcada como
    // verificada, que é o estado de uma sessão criada após o cadastro, e
    // registra a credencial correspondente (a exigência lê o banco também).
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

  const token = await criarUsuario(ADMIN, "Usuário de Teste Integração", {
    perfil: "ADMINISTRADOR",
    permissoes: [],
  });
  // Acesso ao CCZ, mas SEM a operação de exclusão em `tutores`.
  const tokenSemExcluir = await criarUsuario(SEM_EXCLUIR, "Operador Sem Excluir", {
    perfil: "OPERADOR",
    // Perfil OPERADOR já concede tutores:visualizar/criar/editar — não `excluir`.
    permissoes: ["tutores:visualizar", "tutores:criar", "tutores:editar"],
  });
  // Acesso ao CCZ COM `tutores:excluir`.
  const tokenComExcluir = await criarUsuario(COM_EXCLUIR, "Operador Com Excluir", {
    perfil: "OPERADOR",
    permissoes: [
      "tutores:visualizar",
      "tutores:criar",
      "tutores:editar",
      "tutores:excluir",
    ],
  });
  console.log("Usuários técnicos e sessões criados.\n");

  const tutor = (cpf, nome, extra = {}) => ({
    cpf,
    nomeCompleto: nome,
    dataNascimento: "1990-05-10",
    telefone: "32999990000",
    sexo: "Masculino",
    logradouro: "Rua de Teste",
    numero: "100",
    bairro: "Bairro de Teste",
    cidade: "Muriaé",
    uf: "MG",
    cep: "36880000",
    ...extra,
  });

  // ── CENÁRIO 1 — criação de Pessoa Central + vínculo de tutor ───────────
  console.log("1. Criação de Pessoa Central e vínculo de tutor");
  const r1 = await chamar(token, "salvarTutor", [tutor(PESSOA_NOVA, "Pessoa Teste Um")]);
  check("action retorna success", r1?.success === true, JSON.stringify(r1).slice(0, 160));
  const pessoa1 = await db.query("select cpf, nome_completo, situacao from pessoa where cpf = $1", [PESSOA_NOVA]);
  check("Pessoa Central criada por CPF", pessoa1.rows.length === 1);
  check("Nome gravado na Pessoa Central", pessoa1.rows[0]?.nome_completo === "Pessoa Teste Um");
  const vinculo1 = await db.query("select pessoa_cpf from ccz_tutores where pessoa_cpf = $1", [PESSOA_NOVA]);
  check("Vínculo de tutor criado", vinculo1.rows.length === 1);
  const end1 = await db.query("select logradouro from pessoa_endereco where pessoa_cpf = $1", [PESSOA_NOVA]);
  check("Endereço gravado", end1.rows[0]?.logradouro === "Rua de Teste");

  // ── CENÁRIO 2 — tutor vinculado à Pessoa Central existente ─────────────
  console.log("\n2. Cadastro de tutor sobre Pessoa Central já existente");
  await db.query(
    `insert into pessoa (cpf, nome_completo, situacao, ativo, sexo, data_nascimento)
     values ($1, $2, 'ATIVO', true, 'Feminino', '1985-03-20')`,
    [TUTOR_UPDATE, "Pessoa Teste Dois"],
  );
  const r2 = await chamar(token, "salvarTutor", [tutor(TUTOR_UPDATE, "Pessoa Teste Dois", { jaEhTutor: false })]);
  check("action retorna success", r2?.success === true, JSON.stringify(r2).slice(0, 160));
  const qtd2 = await db.query("select count(*)::int n from pessoa where cpf = $1", [TUTOR_UPDATE]);
  check("Pessoa Central NÃO foi duplicada", qtd2.rows[0].n === 1);
  const vinculo2 = await db.query("select pessoa_cpf from ccz_tutores where pessoa_cpf = $1", [TUTOR_UPDATE]);
  check("Vínculo de tutor criado sobre a pessoa existente", vinculo2.rows.length === 1);

  // ── CENÁRIO 3 — atualização de tutor existente ─────────────────────────
  console.log("\n3. Atualização de tutor existente");
  const r3 = await chamar(token, "salvarTutor", [
    tutor(TUTOR_UPDATE, "Pessoa Teste Dois Atualizada", { jaEhTutor: true, telefone: "32988887777" }),
  ]);
  check("action retorna success", r3?.success === true, JSON.stringify(r3).slice(0, 160));
  const p3 = await db.query("select nome_completo, telefone from pessoa where cpf = $1", [TUTOR_UPDATE]);
  check("Nome atualizado", p3.rows[0]?.nome_completo === "Pessoa Teste Dois Atualizada");
  check("Telefone atualizado", p3.rows[0]?.telefone === "32988887777");
  const qtd3 = await db.query("select count(*)::int n from pessoa where cpf = $1", [TUTOR_UPDATE]);
  check("Continua uma única Pessoa Central", qtd3.rows[0].n === 1);
  const v3 = await db.query("select count(*)::int n from ccz_tutores where pessoa_cpf = $1", [TUTOR_UPDATE]);
  check("Continua um único vínculo de tutor", v3.rows[0].n === 1);

  // ── CENÁRIO 4 — prevenção de duplicidade ───────────────────────────────
  console.log("\n4. Prevenção de duplicidade de Pessoa Central");
  const antes = await db.query("select count(*)::int n from pessoa");
  const r4 = await chamar(token, "salvarTutor", [tutor(PESSOA_NOVA, "Pessoa Teste Um Reescrita")]);
  const depois = await db.query("select count(*)::int n from pessoa");
  check("Nenhuma pessoa a mais criada", antes.rows[0].n === depois.rows[0].n);
  const p4 = await db.query("select count(*)::int n from pessoa where cpf = $1", [PESSOA_NOVA]);
  check("CPF continua com um único registro", p4.rows[0].n === 1);
  check("Segundo envio não falha por CPF duplicado", r4?.success === true, JSON.stringify(r4).slice(0, 120));

  // ── CENÁRIO 5 — `jaEhTutor: true` ──────────────────────────────────────
  console.log("\n5. Comportamento de `jaEhTutor: true`");
  await db.query("update pessoa set situacao = 'INATIVO' where cpf = $1", [TUTOR_UPDATE]);
  const r5sem = await chamar(token, "salvarTutor", [tutor(TUTOR_UPDATE, "Pessoa Teste Dois", { jaEhTutor: false })]);
  // Regra corrigida (regra central de elegibilidade): para uma pessoa já
  // existente, `jaEhTutor: false` chama `validarPessoaParaVinculo`, que agora
  // barra situação INATIVO (legada) e FALECIDO — pessoa INATIVO não recebe
  // novo vínculo de tutor.
  const situacao5b = await db.query("select situacao from pessoa where cpf = $1", [TUTOR_UPDATE]);
  check(
    "sem jaEhTutor: pessoa INATIVO é recusada pela regra central",
    r5sem?.success === false && /Inativo/i.test(String(r5sem?.error || "")),
    JSON.stringify(r5sem).slice(0, 160),
  );
  check("situação INATIVO preservada após o salvar", situacao5b.rows[0]?.situacao === "INATIVO");
  const r5com = await chamar(token, "salvarTutor", [tutor(TUTOR_UPDATE, "Pessoa Teste Dois", { jaEhTutor: true })]);
  check("com jaEhTutor: atualização permitida", r5com?.success === true, JSON.stringify(r5com).slice(0, 140));
  const situacao5 = await db.query("select situacao from pessoa where cpf = $1", [TUTOR_UPDATE]);
  check("Situação cadastral NÃO foi alterada pelo salvar", situacao5.rows[0]?.situacao === "INATIVO");
  await db.query("update pessoa set situacao = 'ATIVO' where cpf = $1", [TUTOR_UPDATE]);

  // ── CENÁRIO 6 — exclusão bloqueada com animal vinculado ────────────────
  console.log("\n6. Exclusão de tutor bloqueada por animal vinculado");
  await chamar(token, "salvarTutor", [tutor(TUTOR_COM_ANIMAL, "Tutor Com Animal")]);
  await db.query(
    `insert into ccz_animais (id, pessoa_cpf, nome, especie, sexo, porte, data_cadastro)
     values ($1, $2, 'Animal de Teste', 'Cão', 'M', 'Médio', now())`,
    [`teste-integracao-${TUTOR_COM_ANIMAL}`, TUTOR_COM_ANIMAL],
  );
  const r6 = await excluirTutorHttp(token, TUTOR_COM_ANIMAL);
  check("exclusão recusada", r6.status === 400, `status=${r6.status}`);
  check("mensagem cita o animal vinculado", /animal/i.test(String(r6?.corpo?.error || "")));
  const aindaTutor = await db.query("select count(*)::int n from ccz_tutores where pessoa_cpf = $1", [TUTOR_COM_ANIMAL]);
  check("Vínculo de tutor preservado após recusa", aindaTutor.rows[0].n === 1);
  const aindaAnimal = await db.query("select count(*)::int n from ccz_animais where pessoa_cpf = $1", [TUTOR_COM_ANIMAL]);
  check("Animal preservado após recusa", aindaAnimal.rows[0].n === 1);

  // ── CENÁRIO 7 — exclusão permitida sem animal ──────────────────────────
  console.log("\n7. Exclusão de tutor sem animal (Pessoa preservada)");
  const r7 = await excluirTutorHttp(tokenComExcluir, PESSOA_NOVA);
  check("exclusão aceita", r7.status === 200 && r7?.corpo?.success === true, `status=${r7.status}`);
  const v7 = await db.query("select count(*)::int n from ccz_tutores where pessoa_cpf = $1", [PESSOA_NOVA]);
  check("Vínculo de tutor removido", v7.rows[0].n === 0);
  const p7 = await db.query("select count(*)::int n from pessoa where cpf = $1", [PESSOA_NOVA]);
  check("Pessoa Central PRESERVADA", p7.rows[0].n === 1);

  // ── CENÁRIO 9 — autorização: acesso ao módulo não basta ────────────────
  console.log("\n9. Autorização da rota de exclusão");
  await chamar(token, "salvarTutor", [tutor(PESSOA_NOVA, "Pessoa Teste Um")]);
  const r9 = await excluirTutorHttp(tokenSemExcluir, PESSOA_NOVA);
  check("sem tutores:excluir → acesso negado (403)", r9.status === 403, `status=${r9.status}`);
  check("mensagem não expõe detalhe interno", /permiss/i.test(String(r9?.corpo?.error || "")));
  const v9 = await db.query("select count(*)::int n from ccz_tutores where pessoa_cpf = $1", [PESSOA_NOVA]);
  check("vínculo de tutor NÃO foi excluído", v9.rows[0].n === 1);
  const r9sem = await fetch(`${BASE}/api/ccz/tutores/${PESSOA_NOVA}`, { method: "DELETE" });
  check("sem sessão → 401", r9sem.status === 401, `status=${r9sem.status}`);
  const v9b = await db.query("select count(*)::int n from ccz_tutores where pessoa_cpf = $1", [PESSOA_NOVA]);
  check("vínculo preservado após tentativa sem sessão", v9b.rows[0].n === 1);

  // ── CENÁRIO 10 — animal protege mesmo usuário autorizado ───────────────
  console.log("\n10. Animal vinculado protege usuário autorizado");
  const r10 = await excluirTutorHttp(tokenComExcluir, TUTOR_COM_ANIMAL);
  check("com tutores:excluir → bloqueado por animal (400)", r10.status === 400, `status=${r10.status}`);
  const v10 = await db.query("select count(*)::int n from ccz_tutores where pessoa_cpf = $1", [TUTOR_COM_ANIMAL]);
  check("vínculo preservado", v10.rows[0].n === 1);
  const a10 = await db.query("select count(*)::int n from ccz_animais where pessoa_cpf = $1", [TUTOR_COM_ANIMAL]);
  check("animal preservado", a10.rows[0].n === 1);
  // Exclusão autorizada sem animal, para fechar o cenário.
  const r10b = await excluirTutorHttp(tokenComExcluir, PESSOA_NOVA);
  check("autorizado exclui tutor sem animal (200)", r10b.status === 200, `status=${r10b.status}`);

  // ── CENÁRIO 8 — auditoria ──────────────────────────────────────────────
  console.log("\n8. Auditoria das operações");
  const aud = await db.query(
    "select acao, entidade from audit_logs where entidade_id = any($1) order by created_at",
    [TODOS_CPFS],
  );
  const acoes = aud.rows.map((r) => `${r.acao}:${r.entidade}`);
  check("auditoria registra CRIAÇÃO de tutor", acoes.some((a) => a === "CRIAR:Tutor"));
  check("auditoria registra EDIÇÃO de tutor", acoes.some((a) => a === "EDITAR:Tutor"));
  check("auditoria registra EXCLUSÃO de tutor", acoes.some((a) => a === "EXCLUIR:Tutor"));

  // ── Limpeza final ──────────────────────────────────────────────────────
  await limpar();
  const resto = await db.query("select count(*)::int n from pessoa where cpf = any($1)", [TODOS_CPFS]);
  check("Limpeza removeu todos os registros fictícios", resto.rows[0].n === 0);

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
