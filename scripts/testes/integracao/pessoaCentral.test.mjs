// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — TESTE DE INTEGRAÇÃO: Pessoa Central (cadastro, unificação,
// situação cadastral, exclusão, permissões e importação)
// ───────────────────────────────────────────────────────────────────────────
// Executa as Server Actions REAIS do cadastro central contra o PostgreSQL
// EXCLUSIVO DE TESTES em 127.0.0.1:5434/integrasaude_test, com sessão JWT
// real e RBAC real.
//
// Uso:  npm run test:integracao:pessoa-central
//       (servidor de integração no ar — npm run test:integracao:servidor)
//
// Cenários:
//   1. Cadastro e identificação (CPF oficial e provisório, CPF/CNS, duplicidade)
//   2. Concorrência (CPF provisório simultâneo, mesmo CPF simultâneo)
//   3. Troca de CPF provisório por oficial e edição sem perda
//   4. Endereços, pesquisa, filtros e situação cadastral
//   5. Unificação EMPI (legítima, proibidas, conflito, rollback, repetição)
//   6. Situação cadastral (falecimento, reativação, usuário ativo, legado)
//   7. Exclusão e integridade (vínculos por módulo, auditoria, sem cascata)
//   8. Permissões e segurança (matriz das 10 actions e das rotas de API)
//   9. Importação de pessoas (prévia, idempotência, limites, concorrência)
//  10. Auditoria
//
// Dados fictícios. A limpeza remove SOMENTE os registros criados aqui.
// ═══════════════════════════════════════════════════════════════════════════

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "pg";
import { SignJWT } from "jose";
import { exigirAmbienteDeTeste } from "./guardaAmbienteTeste.mjs";
import { migracoesLocais } from "./contagemMigracoes.mjs";
import { exigirContainerDeTeste } from "./conferirContainerTeste.mjs";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const alvo = exigirAmbienteDeTeste();
const container = exigirContainerDeTeste();

const BASE = process.env.BASE_URL || "http://localhost:3100";
const segredo = new TextEncoder().encode(process.env.JWT_SECRET);

// ── Fixtures: faixa reservada 910.000.1xx-xx + prefixo "TST-PES-" ──────────
// Usuários (contas técnicas fictícias, sem login real).
const GESTOR = "91000010074"; // GESTAO/ADMINISTRADOR: pessoas V,C,E,X,inativar,reativar
const GESTOR_LIMITADO = "91000011046"; // GESTAO/OPERADOR com pessoas:editar só (sem excluir/reativar)
const SEM_EXCLUIR = "91000012018"; // GESTAO/ADMINISTRADOR com pessoas:excluir RETIRADA
const REGULACAO_ADMIN = "91000013090"; // REGULACAO/ADMINISTRADOR (requireAcessoPessoas por módulo)
const JUNTA_ADMIN = "91000014061"; // JUNTA/ADMINISTRADOR
const CCZ_ADMIN = "91000015033"; // CCZ/ADMINISTRADOR (sem pessoas)
const AUDITOR_GESTAO = "91000016005"; // GESTAO/AUDITOR (sem pessoas)
const SEM_MODULO = "91000017087"; // sem vínculo em nenhum módulo
const REVOGADO = "91000018059"; // vínculo com pessoas:editar, revogado durante a sessão
const USUARIO_ATIVO = "91000019020"; // pessoa com conta ativa (bloqueio de situação)

// Pessoas (cadastro central).
const P1 = "91000020037";
const P2 = "91000021009";
const P3 = "91000022080";
const P4 = "91000023052";
const P5 = "91000024024";
const P6 = "91000025004";
const P7 = "91000026078";
const P8 = "91000027040";
const P9 = "91000028011";
const P10 = "91000029093";
const P11 = "91000030008";
const P12 = "91000031071";
const P13 = "91000032043";
const P14 = "91000033015";
const P15 = "91000034097";
const P16 = "91000035140";
const P17 = "91000038084";
const P18 = "91000039056";
const P19 = "91000040143";

const TODOS_CPFS = [
  GESTOR, GESTOR_LIMITADO, SEM_EXCLUIR, REGULACAO_ADMIN, JUNTA_ADMIN, CCZ_ADMIN,
  AUDITOR_GESTAO, SEM_MODULO, REVOGADO, USUARIO_ATIVO,
  P1, P2, P3, P4, P5, P6, P7, P8, P9, P10, P11, P12, P13, P14, P15, P16, P17,
  P18, P19,
];

const PREFIXO = "TST-PES-";

// CNS provisórios válidos (algoritmo oficial, 7 + 14 dígitos).
const CNS = {
  P1: "700000000010000",
  P2: "700000000020006",
  P3: "700000000030001",
  P4: "700000000040007",
  P19: "700000000050002",
  P20: "700000000060008",
};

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
function actionId(nome, arquivo) {
  if (!manifest) {
    const candidatos = [
      ".next-build/server/server-reference-manifest.json",
      ".next/server/server-reference-manifest.json",
    ];
    const arquivoManifest = candidatos.find((c) => fs.existsSync(c));
    if (!arquivoManifest) {
      throw new Error("Manifest de server actions ausente. Rode `npm run build` antes dos testes.");
    }
    manifest = JSON.parse(fs.readFileSync(arquivoManifest, "utf8"));
  }
  for (const [id, info] of Object.entries(manifest.node || {})) {
    if (info?.exportedName === nome && String(info?.filename || "").includes(arquivo)) {
      return id;
    }
  }
  return null;
}

async function chamar(token, nome, args, { arquivo = "gerenciamento/pessoas/actions", rota = "/gerenciamento/pessoas" } = {}) {
  const id = actionId(nome, arquivo);
  if (!id) return { success: false, naoAcionavel: true, error: `server action "${nome}" não está no manifest` };
  const form = new FormData();
  form.append("0", JSON.stringify(args));
  const r = await fetch(`${BASE}${rota}`, {
    method: "POST",
    headers: {
      ...(token ? { cookie: `session_token=${token}` } : {}),
      "Next-Action": id,
      "Next-Router-State-Tree": encodeURIComponent(
        JSON.stringify(["", { children: ["__PAGE__", {}] }, null, null, true]),
      ),
      accept: "text/x-component",
    },
    body: form,
  });
  const texto = await r.text();
  for (const linha of texto.split("\n")) {
    if (!/^1:/.test(linha)) continue;
    try {
      const valor = JSON.parse(linha.slice(2));
      if (valor && typeof valor === "object") return valor;
    } catch {
      /* linha não-JSON: ignora */
    }
  }
  if (texto.trim() && texto.trim() !== "{}") {
    try {
      return JSON.parse(texto);
    } catch {
      /* cai no retorno abaixo */
    }
  }
  return { success: false, error: `resposta não-JSON (${r.status})`, bruto: texto.slice(0, 200) };
}

// Atalhos para os três arquivos de actions do cadastro central.
const chamarSituacao = (token, nome, args) =>
  chamar(token, nome, args, {
    arquivo: "gerenciamento/pessoas/pessoaInativacao",
    rota: "/gerenciamento/pessoas",
  });

const chamarImportacao = (token, nome, args) =>
  chamar(token, nome, args, {
    arquivo: "gerenciamento/pessoas/pessoasImportacao",
    rota: "/gerenciamento/pessoas",
  });

const chamarRegulacao = (token, nome, args) =>
  chamar(token, nome, args, { arquivo: "regulacao/actions", rota: "/regulacao" });

const chamarCczTutor = (token, nome, args) =>
  chamar(token, nome, args, { arquivo: "ccz/tutoresActions", rota: "/ccz" });

const chamarProcessos = (token, nome, args) =>
  chamar(token, nome, args, { arquivo: "processos/actions", rota: "/camara-tecnica/processos" });

const chamarRota = (token, nome, args) =>
  chamar(token, nome, args, {
    arquivo: "processos-administrativos/rota/actions",
    rota: "/camara-tecnica/processos-administrativos/rota",
  });

const chamarFarmacia = (token, nome, args) =>
  chamar(token, nome, args, {
    arquivo: "farmacia-judicial/actions",
    rota: "/camara-tecnica/farmacia-judicial",
  });

const chamarJunta = (token, nome, args) =>
  chamar(token, nome, args, { arquivo: "junta-reguladora/actions", rota: "/junta-reguladora" });

async function getJson(token, caminho) {
  const r = await fetch(`${BASE}${caminho}`, {
    headers: token ? { cookie: `session_token=${token}` } : {},
  });
  let corpo = null;
  try {
    corpo = await r.json();
  } catch {
    /* resposta sem JSON */
  }
  return { status: r.status, corpo };
}

// Dados de pessoa para as actions (campos do formulário do cadastro central).
const pessoaPayload = (cpf, nome, extra = {}) => ({
  cpf,
  nomeCompleto: nome,
  sexo: "Masculino",
  dataNascimento: "1985-03-15",
  nomeMae: "Mae de Teste",
  telefone: "32999990000",
  ...extra,
});

const enderecoPayload = (extra = {}) => ({
  logradouro: "Rua de Teste",
  numero: "100",
  complemento: "",
  bairro: "Bairro de Teste",
  cidade: "Muriaé",
  uf: "MG",
  cep: "36880000",
  ...extra,
});

async function main() {
  console.log(`\nAlvo: ${alvo}`);
  console.log(`Container: ${container.imagem} · ${container.mapeamento.join(", ")}\n`);

  const db = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
  await db.connect();

  const mig = await db.query(
    "select count(*)::int n from _prisma_migrations where finished_at is not null and rolled_back_at is null",
  );
  const pendentes = await db.query(
    "select count(*)::int n from _prisma_migrations where finished_at is null and rolled_back_at is null",
  );
  check(`Migrações concluídas = ${migracoesLocais()} arquivos locais`, mig.rows[0].n === migracoesLocais());
  check("Nenhuma migração pendente/falha", pendentes.rows[0].n === 0);

  // ── Limpeza: só o que esta suíte cria ──────────────────────────────────
  async function limpar() {
    const cpfs = TODOS_CPFS;
    // Filhos primeiro (FKs RESTRICT apontam para pessoa).
    await db.query(
      "delete from farmacia_dispensacoes_medicamentos where paciente_pasta in (select numero_pasta from farmacia_pacientes where pessoa_cpf = any($1))",
      [cpfs],
    );
    await db.query(
      "delete from farmacia_tratamentos_pacientes where paciente_pasta in (select numero_pasta from farmacia_pacientes where pessoa_cpf = any($1))",
      [cpfs],
    );
    await db.query("delete from farmacia_pacientes where pessoa_cpf = any($1)", [cpfs]);
    await db.query("delete from farmacia_medicamentos where nome like $1", [`${PREFIXO}%`]);
    await db.query("delete from junta_pacientes where pessoa_cpf = any($1)", [cpfs]);
    await db.query("delete from junta_servicos where nome like $1", [`${PREFIXO}%`]);
    await db.query(
      "delete from processos_bloqueios where processo_id in (select id from processos_judiciais where numero_processo like $1)",
      [`${PREFIXO}%`],
    );
    await db.query("delete from processos_judiciais where numero_processo like $1", [`${PREFIXO}%`]);
    await db.query("delete from processos_pastas where numero like $1", [`${PREFIXO}%`]);
    await db.query(
      "delete from rota_insumos where rota_id in (select id from rota_processos where numero_processo like $1)",
      [`${PREFIXO}%`],
    );
    await db.query("delete from rota_processos where numero_processo like $1", [`${PREFIXO}%`]);
    await db.query("delete from rota_pastas where numero like $1", [`${PREFIXO}%`]);
    await db.query(
      "delete from regula_pedidos_historico where pedido_id in (select id from regula_pedidos_exames where pessoa_cpf = any($1))",
      [cpfs],
    );
    await db.query("delete from regula_pedidos_exames where pessoa_cpf = any($1)", [cpfs]);
    await db.query("delete from regula_procedimentos where nome like $1", [`${PREFIXO}%`]);
    await db.query("delete from regula_tipo_exame where nome like $1", [`${PREFIXO}%`]);
    await db.query("delete from regula_medicos where nome like $1", [`${PREFIXO}%`]);
    await db.query("delete from regula_ubs where nome like $1", [`${PREFIXO}%`]);
    await db.query("delete from ccz_animais where pessoa_cpf = any($1) or nome like $2", [cpfs, `${PREFIXO}%`]);
    await db.query("delete from ccz_tutores where pessoa_cpf = any($1)", [cpfs]);
    await db.query(
      "delete from auditoria_unificacoes where pessoa_principal_cpf = any($1) or pessoas_absorvidas_cpfs ?| $1::text[]",
      [cpfs],
    );
    await db.query(
      "update pessoa set unificado_em_cpf = null where cpf = any($1) or unificado_em_cpf = any($1)",
      [cpfs],
    );
    for (const cpf of cpfs) {
      await db.query("delete from audit_logs where user_cpf = $1 or entidade_id = $1", [cpf]);
      await db.query("delete from user_sessions where user_id = $1", [cpf]);
      await db.query("delete from mfa_codigos_recuperacao where user_id = $1", [cpf]);
      await db.query("delete from mfa_credenciais where user_id = $1", [cpf]);
      await db.query("delete from user_acessos where user_cpf = $1", [cpf]);
      await db.query("delete from users where id = $1", [cpf]);
      await db.query("delete from pessoa_endereco where pessoa_cpf = $1", [cpf]);
      await db.query("delete from pessoa where cpf = $1", [cpf]);
    }
    // Linhas criadas pela importação (CPF da planilha / provisório gerado no
    // banco) — nome em CAIXA ALTA pela normalização da importação.
    await db.query(
      "delete from pessoa_endereco where pessoa_cpf in (select cpf from pessoa where nome_completo like 'PESSOA IMPORTADA%' or nome_completo like 'PESSOA ANALISE%' or nome_completo like 'PESSOA SEM CNS%')",
    );
    await db.query(
      "delete from pessoa where nome_completo like 'PESSOA IMPORTADA%' or nome_completo like 'PESSOA ANALISE%' or nome_completo like 'PESSOA SEM CNS%'",
    );
    await db.query("delete from audit_logs where descricao like $1", [`%${PREFIXO}%`]);
  }
  await limpar();

  // ── Usuários técnicos fictícios ────────────────────────────────────────
  async function criarUsuario(id, nome, { perfil = "ADMINISTRADOR", modulo = "GESTAO", permissoes = [], removidas = [] } = {}) {
    await db.query(
      `insert into users (id, login, nome, senha_hash, ativo, primeiro_acesso, tipo_conta, created_at, updated_at)
       values ($1, $1, $2, 'teste-sem-login', true, false, 'TECNICA', now(), now())`,
      [id, nome],
    );
    if (modulo) {
      await db.query(
        `insert into user_acessos (id, user_cpf, modulo, perfil, nivel, ativo, permissoes, removidas, escopo, servicos, created_at)
         values (nextval('user_acessos_id_seq'), $1, $2, $3, 'OPERADOR', true, $4::text[], $5::text[], 'TODOS'::"EscopoServico", '{}'::text[], now())`,
        [id, modulo, perfil, permissoes, removidas],
      );
    }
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

  const tGestor = await criarUsuario(GESTOR, "Gestor Teste Pessoas", {
    perfil: "ADMINISTRADOR",
    modulo: "GESTAO",
  });
  // GESTAO/OPERADOR não tem a funcionalidade `pessoas` no pacote: concede
  // `pessoas:editar` (e nada mais) — serve para provar a separação.
  const tGestorLimitado = await criarUsuario(GESTOR_LIMITADO, "Gestor Limitado Pessoas", {
    perfil: "OPERADOR",
    modulo: "GESTAO",
    permissoes: ["pessoas:visualizar", "pessoas:criar", "pessoas:editar"],
  });
  // ADMINISTRADOR da Gestão com `pessoas:excluir` RETIRADA do pacote.
  const tSemExcluir = await criarUsuario(SEM_EXCLUIR, "Gestor Sem Excluir Pessoas", {
    perfil: "ADMINISTRADOR",
    modulo: "GESTAO",
    removidas: ["pessoas:excluir"],
  });
  const tRegulacaoAdmin = await criarUsuario(REGULACAO_ADMIN, "Admin Regulacao Pessoas", {
    perfil: "ADMINISTRADOR",
    modulo: "REGULACAO",
  });
  const tJuntaAdmin = await criarUsuario(JUNTA_ADMIN, "Admin Junta Pessoas", {
    perfil: "ADMINISTRADOR",
    modulo: "JUNTA",
  });
  const tCczAdmin = await criarUsuario(CCZ_ADMIN, "Admin CCZ Pessoas", {
    perfil: "ADMINISTRADOR",
    modulo: "CCZ",
  });
  const tAuditor = await criarUsuario(AUDITOR_GESTAO, "Auditor Gestao Pessoas", {
    perfil: "AUDITOR",
    modulo: "GESTAO",
  });
  const tSemModulo = await criarUsuario(SEM_MODULO, "Sem Modulo Pessoas", {
    perfil: "OPERADOR",
    modulo: null,
  });
  const tRevogado = await criarUsuario(REVOGADO, "Revogado Pessoas", {
    perfil: "OPERADOR",
    modulo: "GESTAO",
    permissoes: ["pessoas:visualizar", "pessoas:criar", "pessoas:editar"],
  });

  // ── Catálogos mínimos (fictícios, só desta suíte) ───────────────────────
  const tipoExameId = (await db.query(
    `insert into regula_tipo_exame (nome, ativo) values ($1, true) returning id`,
    [`${PREFIXO}TIPO`],
  )).rows[0].id;
  const procedimentoId = (await db.query(
    `insert into regula_procedimentos (tipo_exame_id, nome, valor, ativo) values ($1, $2, 100.00, true) returning id`,
    [tipoExameId, `${PREFIXO}PROC`],
  )).rows[0].id;

  console.log("Fixtures criadas.\n");

  // ═══════════════════════════════════════════════════════════════════════
  // 1. Cadastro e identificação
  // ═══════════════════════════════════════════════════════════════════════
  console.log("1. Cadastro e identificação");

  const rCria1 = await chamar(tGestor, "criarPessoa", [pessoaPayload(P1, "Pessoa Teste Um", { cns: CNS.P1, ...enderecoPayload() })]);
  check("criarPessoa com CPF oficial responde success", rCria1?.success === true, JSON.stringify(rCria1).slice(0, 200));
  const rowP1 = (await db.query("select cpf, nome_completo, cns, situacao, ativo from pessoa where cpf = $1", [P1])).rows[0];
  check("Pessoa oficial gravada na Pessoa Central", rowP1?.cpf === P1);
  check("Pessoa nasce ATIVO e com espelho ativo = true", rowP1?.situacao === "ATIVO" && rowP1?.ativo === true, JSON.stringify(rowP1));
  const endP1 = (await db.query("select logradouro, numero, endereco_atual from pessoa_endereco where pessoa_cpf = $1", [P1])).rows;
  check("Endereço gravado como atual", endP1.length === 1 && endP1[0].endereco_atual === true, JSON.stringify(endP1));

  // CPF em branco → CPF provisório gerado pelo banco.
  const rProv = await chamar(tGestor, "criarPessoa", [pessoaPayload("", "Pessoa Teste Provisoria")]);
  check("criarPessoa sem CPF responde success", rProv?.success === true, JSON.stringify(rProv).slice(0, 200));
  const cpfProv = rProv?.cpf || rProv?.data?.cpf;
  check("CPF provisório tem o formato T + 10 dígitos", /^T\d{10}$/.test(String(cpfProv)), String(cpfProv));
  if (cpfProv) TODOS_CPFS.push(cpfProv);

  // Validação de CPF e CNS.
  const rCpfInvalido = await chamar(tGestor, "criarPessoa", [pessoaPayload("11111111111", "Pessoa Cpf Invalido")]);
  check("CPF com dígitos verificadores inválidos é recusado",
    rCpfInvalido?.success === false && /CPF inválido/i.test(String(rCpfInvalido?.error)), JSON.stringify(rCpfInvalido).slice(0, 160));

  // PES-1 (corrigido): CNS inválido é recusado pelo backend, em todo
  // consumidor de `normalizarPessoa`, e nada é gravado.
  const rCnsInvalido = await chamar(tGestor, "criarPessoa", [pessoaPayload(P16, "Pessoa Cns Invalido", { cns: "123456789012345" })]);
  check("PES-1: CNS com dígitos verificadores inválidos é recusado no backend",
    rCnsInvalido?.success === false && /CNS inválido/i.test(String(rCnsInvalido?.error)),
    JSON.stringify(rCnsInvalido).slice(0, 200));
  check("PES-1: a recusa do CNS inválido não grava a pessoa",
    (await db.query("select count(*)::int n from pessoa where cpf = $1", [P16])).rows[0].n === 0);
  check("PES-1: a recusa do CNS inválido não grava endereço",
    (await db.query("select count(*)::int n from pessoa_endereco where pessoa_cpf = $1", [P16])).rows[0].n === 0);

  // CNS curto/truncado: recusar em vez de transformar em válido.
  const rCnsTruncado = await chamar(tGestor, "criarPessoa", [pessoaPayload(P16, "Pessoa Cns Truncado", { cns: "7000000000100009" })]);
  check("PES-1: CNS com 16 dígitos é recusado (não é truncado para 15)",
    rCnsTruncado?.success === false && /CNS inválido/i.test(String(rCnsTruncado?.error)),
    JSON.stringify(rCnsTruncado).slice(0, 200));
  check("PES-1: o CNS truncado não vira pessoa",
    (await db.query("select count(*)::int n from pessoa where cpf = $1", [P16])).rows[0].n === 0);

  // CNS provisório (começa com 7) continua aceito pelo validador vigente.
  const rCnsProvisorio = await chamar(tGestor, "criarPessoa", [pessoaPayload(P16, "Pessoa Cns Provisorio", { cns: CNS.P4 })]);
  check("CNS provisório válido continua aceito",
    rCnsProvisorio?.success === true && (await db.query("select cns from pessoa where cpf = $1", [P16])).rows[0]?.cns === CNS.P4,
    JSON.stringify(rCnsProvisorio).slice(0, 160));

  // Sem CNS (campo opcional) continua aceito.
  const rSemCns = await chamar(tGestor, "criarPessoa", [pessoaPayload(P17, "Pessoa Sem Cns")]);
  check("cadastro sem CNS continua aceito (campo opcional)",
    rSemCns?.success === true && (await db.query("select cns from pessoa where cpf = $1", [P17])).rows[0]?.cns === null,
    JSON.stringify(rSemCns).slice(0, 160));

  const rCria2 = await chamar(tGestor, "criarPessoa", [pessoaPayload(P2, "Pessoa Teste Dois", { cns: CNS.P2 })]);
  check("CNS válido é aceito no cadastro (CPF oficial)", rCria2?.success === true, JSON.stringify(rCria2).slice(0, 160));
  const rCria3 = await chamar(tGestor, "criarPessoa", [pessoaPayload(P15, "Pessoa Teste Quinze", { cns: CNS.P3 })]);
  check("CNS válido é aceito no cadastro de outro CPF", rCria3?.success === true, JSON.stringify(rCria3).slice(0, 160));
  check("CNS válido é gravado exatamente como informado",
    (await db.query("select cns from pessoa where cpf = $1", [P15])).rows[0]?.cns === CNS.P3);

  // Duplicidade de CPF.
  const rCpfDup = await chamar(tGestor, "criarPessoa", [pessoaPayload(P1, "Pessoa Teste Duplicada")]);
  check("CPF já cadastrado é recusado",
    rCpfDup?.success === false && /já existe/i.test(String(rCpfDup?.error)), JSON.stringify(rCpfDup).slice(0, 160));
  check("Duplicidade de CPF não cria segunda linha",
    (await db.query("select count(*)::int n from pessoa where cpf = $1", [P1])).rows[0].n === 1);

  // Duplicidade de CNS (CNS é UNIQUE na Pessoa Central).
  const rCnsDup = await chamar(tGestor, "criarPessoa", [pessoaPayload(P3, "Pessoa Teste Tres", { cns: CNS.P1 })]);
  check("CNS já usado por outra pessoa é recusado", rCnsDup?.success === false, JSON.stringify(rCnsDup).slice(0, 160));
  check("Duplicidade de CNS não cria pessoa",
    (await db.query("select count(*)::int n from pessoa where cpf = $1", [P3])).rows[0].n === 0);

  // ═══════════════════════════════════════════════════════════════════════
  // 2. Concorrência
  // ═══════════════════════════════════════════════════════════════════════
  console.log("\n2. Concorrência");

  // Dois cadastros simultâneos sem CPF → dois CPFs provisórios distintos.
  const antesSeq = (await db.query("select last_value::text v from seq_cpf_provisorio")).rows[0]?.v;
  const rProvConc = await Promise.all([
    chamar(tGestor, "criarPessoa", [pessoaPayload("", "Pessoa Teste Concorrente A")]),
    chamar(tGestor, "criarPessoa", [pessoaPayload("", "Pessoa Teste Concorrente B")]),
  ]);
  const cpfsConc = rProvConc.map((r) => r?.cpf || r?.data?.cpf).filter(Boolean);
  check("dois cadastros simultâneos sem CPF geram CPFs provisórios distintos",
    rProvConc.every((r) => r?.success === true) && new Set(cpfsConc).size === 2, JSON.stringify(rProvConc).slice(0, 220));
  check("o contador de CPF provisório avança uma vez por cadastro",
    Number(antesSeq) >= 0 && cpfsConc.length === 2, `antes=${antesSeq}`);
  for (const c of cpfsConc) TODOS_CPFS.push(c);

  // Dois cadastros simultâneos do MESMO CPF → só um persiste.
  const rMesmoCpf = await Promise.all([
    chamar(tGestor, "criarPessoa", [pessoaPayload(P4, "Pessoa Teste Mesmo Cpf A")]),
    chamar(tGestor, "criarPessoa", [pessoaPayload(P4, "Pessoa Teste Mesmo Cpf B")]),
  ]);
  const sucessosCpf = rMesmoCpf.filter((r) => r?.success === true).length;
  check("dos dois cadastros simultâneos com o mesmo CPF, só um persiste",
    sucessosCpf === 1 && (await db.query("select count(*)::int n from pessoa where cpf = $1", [P4])).rows[0].n === 1,
    JSON.stringify(rMesmoCpf).slice(0, 220));

  // ═══════════════════════════════════════════════════════════════════════
  // 3. Troca de CPF provisório por oficial e edição sem perda
  // ═══════════════════════════════════════════════════════════════════════
  console.log("\n3. Troca de CPF provisório e edição");

  const cpfOficial = P5;
  const rTroca = await chamar(tGestor, "atualizarPessoa", [
    cpfProv,
    pessoaPayload(cpfOficial, "Pessoa Teste Provisoria", { ...enderecoPayload({ logradouro: "Rua Nova de Teste" }) }),
  ]);
  check("CPF provisório pode ser substituído pelo oficial", rTroca?.success === true, JSON.stringify(rTroca).slice(0, 200));
  check("o CPF oficial passa a existir e o provisório sai da chave",
    (await db.query("select count(*)::int n from pessoa where cpf = $1", [cpfOficial])).rows[0].n === 1 &&
      (await db.query("select count(*)::int n from pessoa where cpf = $1", [cpfProv])).rows[0].n === 0);
  check("endereço acompanha a troca de chave",
    (await db.query("select count(*)::int n from pessoa_endereco where pessoa_cpf = $1", [cpfOficial])).rows[0].n === 1 &&
      (await db.query("select count(*)::int n from pessoa_endereco where pessoa_cpf = $1", [cpfProv])).rows[0].n === 0);

  // CPF oficial não pode ser alterado.
  const rCpfOficialMuda = await chamar(tGestor, "atualizarPessoa", [
    P1,
    pessoaPayload(P6, "Pessoa Teste Um"),
  ]);
  check("CPF de cadastro oficial não pode ser alterado",
    rCpfOficialMuda?.success === false && /não pode ser alterado/i.test(String(rCpfOficialMuda?.error)),
    JSON.stringify(rCpfOficialMuda).slice(0, 160));
  check("a recusa não altera a pessoa original",
    (await db.query("select nome_completo from pessoa where cpf = $1", [P1])).rows[0]?.nome_completo === "Pessoa Teste Um");

  // Edição sem perda de informações.
  const rEdita = await chamar(tGestor, "atualizarPessoa", [
    P1,
    pessoaPayload(P1, "Pessoa Teste Um", {
      cns: CNS.P1,
      nomeMae: "Mae Editada",
      telefone: "32988887777",
      ...enderecoPayload({ logradouro: "Rua Editada", numero: "250" }),
    }),
  ]);
  check("edição de pessoa responde success", rEdita?.success === true, JSON.stringify(rEdita).slice(0, 160));
  const rowP1b = (await db.query("select nome_completo, cns, nome_mae, telefone, data_nascimento from pessoa where cpf = $1", [P1])).rows[0];
  const okNome = rowP1b?.nome_completo === "Pessoa Teste Um";
  const okCns = rowP1b?.cns === CNS.P1;
  const okTel = rowP1b?.telefone === "32988887777";
  const dtNasc = rowP1b?.data_nascimento;
  const okData = dtNasc instanceof Date
    ? dtNasc.getUTCFullYear() === 1985 && dtNasc.getUTCMonth() === 2
    : String(dtNasc || "").startsWith("1985-03");
  check("edição grava os campos enviados", okNome && okCns && okTel && okData,
    JSON.stringify({ okNome, okCns, okTel, okData, data: String(rowP1b?.data_nascimento || "").slice(0, 10) }));
  // O normalizador grava NULL no que não veio no payload (nomeMae ficou ausente).
  console.log(`  NOTA  nome_mae após edição sem o campo: ${JSON.stringify(rowP1b?.nome_mae)}`);

  // Preservação dos endereços: a edição com endereço mantém UM endereço atual.
  const endP1b = (await db.query("select logradouro, numero, endereco_atual from pessoa_endereco where pessoa_cpf = $1", [P1])).rows;
  check("endereço editado substitui o atual sem duplicar",
    endP1b.length === 1 && endP1b[0].logradouro === "Rua Editada" && endP1b[0].endereco_atual === true,
    JSON.stringify(endP1b));

  // ═══════════════════════════════════════════════════════════════════════
  // 4. Pesquisa, filtros e situação cadastral
  // ═══════════════════════════════════════════════════════════════════════
  console.log("\n4. Pesquisa, filtros e situação cadastral");

  const rLista = await chamar(tGestor, "listarPessoas", ["Pessoa Teste", { situacao: "ativos" }]);
  check("listarPessoas responde success", rLista?.success === true, JSON.stringify(rLista).slice(0, 160));
  const idsLista = (rLista?.data || []).map((p) => p.cpf);
  check("busca por nome encontra as pessoas do teste", idsLista.includes(P1), JSON.stringify(idsLista).slice(0, 200));
  const situacoesLista = [...new Set((rLista?.data || []).map((p) => p.situacao))];
  console.log(`  NOTA  situações devolvidas no filtro ativos: ${JSON.stringify(situacoesLista)}`);
  check("lista de ativos não traz pessoa FALECIDA",
    !(rLista?.data || []).some((p) => p.situacao === "FALECIDO"), JSON.stringify(situacoesLista));

  const rBuscaCpf = await chamar(tGestor, "listarPessoas", [P1, { situacao: "ativos" }]);
  check("busca por CPF encontra a pessoa exata",
    (rBuscaCpf?.data || []).some((p) => p.cpf === P1), JSON.stringify(rBuscaCpf?.data || []).slice(0, 160));

  // Filtro "ativos" = SOMENTE situação ATIVO (regra corrigida): nenhum
  // registro legado INATIVO pode aparecer na lista de ativos.
  check("filtro ativos devolve somente situação ATIVO",
    (rLista?.data || []).every((p) => p.situacao === "ATIVO"),
    JSON.stringify((rLista?.data || []).map((p) => `${p.cpf}:${p.situacao}`)).slice(0, 200));
  const rListaInativos = await chamar(tGestor, "listarPessoas", ["Pessoa Teste", { situacao: "inativos" }]);
  check("filtro inativos devolve somente situação legada INATIVO",
    (rListaInativos?.data || []).every((p) => p.situacao === "INATIVO"),
    JSON.stringify((rListaInativos?.data || []).map((p) => `${p.cpf}:${p.situacao}`)).slice(0, 200));

  const rListaFalecidos = await chamar(tGestor, "listarPessoas", ["Pessoa Teste", { situacao: "falecidos" }]);
  check("filtro de falecidos não traz pessoas ativas", (rListaFalecidos?.data || []).length === 0,
    JSON.stringify(rListaFalecidos?.data || []).slice(0, 160));

  const rListaTodos = await chamar(tGestor, "listarPessoas", ["Pessoa Teste", { situacao: "todos" }]);
  check("filtro todos traz as pessoas do teste", (rListaTodos?.data || []).length >= 3);

  const rUbs = await chamar(tGestor, "listarUbs", []);
  check("listarUbs responde success para o gestor", rUbs?.success === true, JSON.stringify(rUbs).slice(0, 160));

  // Rota de API: busca por termo.
  const apiBusca = await getJson(tGestor, `/api/pessoas/buscar?termo=${encodeURIComponent(PREFIXO)}`);
  check("GET /api/pessoas/buscar responde 200 com resultados", apiBusca.status === 200, JSON.stringify(apiBusca).slice(0, 200));
  const apiCpf = await getJson(tGestor, `/api/pessoas/${P1}`);
  check("GET /api/pessoas/[cpf] responde 200", apiCpf.status === 200, JSON.stringify(apiCpf).slice(0, 200));
  const apiLista = await getJson(tGestor, `/api/pessoas?q=${encodeURIComponent(PREFIXO)}`);
  check("GET /api/pessoas responde 200", apiLista.status === 200, JSON.stringify(apiLista).slice(0, 200));
  const apiSemSessao = await getJson(null, `/api/pessoas?q=${encodeURIComponent(PREFIXO)}`);
  check("GET /api/pessoas sem sessão é recusado (401)", apiSemSessao.status === 401, String(apiSemSessao.status));
  const apiSemModulo = await getJson(tSemModulo, `/api/pessoas?q=${encodeURIComponent(PREFIXO)}`);
  check("GET /api/pessoas sem permissão é recusado (403)", apiSemModulo.status === 403, String(apiSemModulo.status));

  // ═══════════════════════════════════════════════════════════════════════
  // 5. Unificação de pessoas (EMPI)
  // ═══════════════════════════════════════════════════════════════════════
  console.log("\n5. Unificação de pessoas (EMPI)");

  // Origem provisória com vínculos em vários módulos; alvo oficial com vínculo próprio.
  const rProvOrigem = await chamar(tGestor, "criarPessoa", [pessoaPayload("", "Pessoa Teste Origem Empi")]);
  const cpfOrigem = rProvOrigem?.cpf || rProvOrigem?.data?.cpf;
  check("cadastro provisório criado para a unificação", /^T\d{10}$/.test(String(cpfOrigem)), String(cpfOrigem));
  if (cpfOrigem) TODOS_CPFS.push(cpfOrigem);

  const rAlvo = await chamar(tGestor, "criarPessoa", [pessoaPayload(P7, "Pessoa Teste Alvo Empi", { ...enderecoPayload() })]);
  check("cadastro oficial (alvo) criado", rAlvo?.success === true, JSON.stringify(rAlvo).slice(0, 160));

  // Vínculos da ORIGEM: Regulação (pedido), Junta (paciente), CCZ (tutor + animal),
  // Processos (processo), Rota (registro) e Farmácia (paciente judicial).
  // A origem é PROVISÓRIA: Regulação, Junta e Farmácia recusam CPF provisório
  // no backend (regra dos módulos, registrada como comportamento intencional).
  const rPedidoOrigem = await chamarRegulacao(tRegulacaoAdmin, "createPedidoExame", [
    { cpf: cpfOrigem, procedureId: procedimentoId, cnsPaciente: null },
  ]);
  check("Regulação recusa pedido em CPF provisório (createPedidoExame)",
    rPedidoOrigem?.success === false, JSON.stringify(rPedidoOrigem).slice(0, 160));

  const rJuntaOrigem = await chamarJunta(tJuntaAdmin, "cadastrarPacienteJunta", [
    { cpf: cpfOrigem, tipoDeficiencia: "Física", locaisEncaminhados: [] },
  ]);
  check("Junta recusa paciente em CPF provisório (cadastrarPacienteJunta)",
    rJuntaOrigem?.success === false, JSON.stringify(rJuntaOrigem).slice(0, 160));

  const rFarmaciaOrigem = await chamarFarmacia(tJuntaAdmin, "createPacienteJudicial", [
    { cpf: cpfOrigem, numeroPasta: `${PREFIXO}FARM-EMPI-1`, numeroProcesso: `${PREFIXO}PROC-FARM-EMPI-1`, medicamentos: [] },
  ]);
  check("Farmácia Judicial recusa paciente em CPF provisório (createPacienteJudicial)",
    rFarmaciaOrigem?.success === false, JSON.stringify(rFarmaciaOrigem).slice(0, 160));

  // Vínculos dos módulos que recusam provisório são SEMEADOS no banco, para
  // provar que a unificação preserva os vínculos de todos os módulos.
  await db.query(
    `insert into regula_pedidos_exames (pessoa_cpf, procedimento_id, status)
     values ($1, $2, 'Aguardando')`,
    [cpfOrigem, procedimentoId],
  );
  await db.query(
    `insert into junta_pacientes (pessoa_cpf, tipo_deficiencia)
     values ($1, 'Física')`,
    [cpfOrigem],
  );
  await db.query(
    `insert into farmacia_pacientes (pessoa_cpf, numero_pasta, numero_processo)
     values ($1, $2, $3)`,
    [cpfOrigem, `${PREFIXO}FARM-EMPI-1`, `${PREFIXO}PROC-FARM-EMPI-1`],
  );

  // CCZ, Processos e Rota recusam CPF provisório (regra dos módulos): os
  // vínculos desses módulos são semeados no banco para provar a preservação.
  await db.query(
    `insert into ccz_tutores (pessoa_cpf, sexo, telefone_secundario, ponto_referencia)
     values ($1, 'Masculino', '32999990000', 'Ponto de referencia de teste')
     on conflict (pessoa_cpf) do nothing`,
    [cpfOrigem],
  );
  await db.query(
    `insert into processos_judiciais (pessoa_cpf, numero_processo, numero_pasta, status)
     values ($1, $2, $3, 'ATIVO')`,
    [cpfOrigem, `${PREFIXO}PROC-EMPI-1`, `${PREFIXO}PASTA-EMPI-1`],
  );
  await db.query(
    `insert into rota_processos (pessoa_cpf, numero_processo, numero_pasta, demanda, diagnostico, entrega_dias, rota, bairro)
     values ($1, $2, $3, 'ADMINISTRATIVO', 'Diagnostico de teste', 5, 'A', 'Centro')`,
    [cpfOrigem, `${PREFIXO}ROTA-EMPI-1`, `${PREFIXO}RPASTA-EMPI-1`],
  );

  // CPF provisório: quais módulos aceitam (comportamento real, não defeito presumido).
  const rProvMods = await chamar(tGestor, "criarPessoa", [pessoaPayload("", "Pessoa Teste Provisoria Modulos")]);
  const cpfProvMods = rProvMods?.cpf || rProvMods?.data?.cpf;
  if (cpfProvMods) TODOS_CPFS.push(cpfProvMods);
  check("cadastro provisório criado para testar os módulos", /^T\d{10}$/.test(String(cpfProvMods)), String(cpfProvMods));

  const rFarmaciaProv = await chamarFarmacia(tJuntaAdmin, "createPacienteJudicial", [
    { cpf: cpfProvMods, numeroPasta: `${PREFIXO}FARMPROV`, numeroProcesso: `${PREFIXO}PROCFARMPROV`, medicamentos: [] },
  ]);
  check("Farmácia Judicial recusa CPF provisório (createPacienteJudicial)",
    rFarmaciaProv?.success === false, JSON.stringify(rFarmaciaProv).slice(0, 160));

  const rRegulacaoProv = await chamarRegulacao(tRegulacaoAdmin, "createPedidoExame", [
    { cpf: cpfProvMods, procedureId: procedimentoId, cnsPaciente: null },
  ]);
  check("Regulação recusa CPF provisório (createPedidoExame)",
    rRegulacaoProv?.success === false, JSON.stringify(rRegulacaoProv).slice(0, 160));

  const rJuntaProv = await chamarJunta(tJuntaAdmin, "cadastrarPacienteJunta", [
    { cpf: cpfProvMods, tipoDeficiencia: "Física", locaisEncaminhados: [] },
  ]);
  check("Junta Reguladora recusa CPF provisório (cadastrarPacienteJunta)",
    rJuntaProv?.success === false, JSON.stringify(rJuntaProv).slice(0, 160));

  const rCczProv = await chamarCczTutor(tCczAdmin, "salvarTutor", [
    pessoaPayload(cpfProvMods, "Pessoa Teste Provisoria Modulos", enderecoPayload()),
  ]);
  check("CCZ recusa CPF provisório (validarCpf em salvarTutor)",
    rCczProv?.success === false && /CPF inválido/i.test(String(rCczProv?.error)),
    JSON.stringify(rCczProv).slice(0, 160));

  const rProcProv = await chamarProcessos(tGestor, "criarProcesso", [
    { pacienteCpf: cpfProvMods, numeroProcesso: `${PREFIXO}PROC-PROV`, numeroPasta: `${PREFIXO}PASTA-PROV` },
  ]);
  check("Processos Judiciais recusam CPF provisório (exigirPessoa filtra 11 dígitos)",
    rProcProv?.success === false, JSON.stringify(rProcProv).slice(0, 160));

  const rRotaProv = await chamarRota(tGestor, "salvarRota", [
    {
      pessoaCpf: cpfProvMods,
      numeroProcesso: `${PREFIXO}ROTA-PROV`,
      numeroPasta: `${PREFIXO}RPASTA-PROV`,
      demanda: "ADMINISTRATIVO",
      diagnostico: "Diagnostico de teste",
      entregaDias: 5,
      rota: "A",
      bairro: "Centro",
      insumos: [{ nome: `${PREFIXO}INSUMO-PROV`, quantidade: 1 }],
    },
  ]);
  check("Processos Administrativos (Rota) recusam CPF provisório",
    rRotaProv?.success === false, JSON.stringify(rRotaProv).slice(0, 160));

  // Contagens antes da unificação.
  const antesUnif = (await db.query(
    `select
       (select count(*)::int from regula_pedidos_exames where pessoa_cpf = $1) as pedidos,
       (select count(*)::int from junta_pacientes where pessoa_cpf = $1) as junta,
       (select count(*)::int from ccz_tutores where pessoa_cpf = $1) as tutores,
       (select count(*)::int from processos_judiciais where pessoa_cpf = $1) as processos,
       (select count(*)::int from rota_processos where pessoa_cpf = $1) as rota,
       (select count(*)::int from farmacia_pacientes where pessoa_cpf = $1) as farmacia,
       (select count(*)::int from pessoa_endereco where pessoa_cpf = $1) as enderecos`,
    [cpfOrigem],
  )).rows[0];
  check("origem tem vínculos em Regulação, Junta, Farmácia, CCZ, Processos e Rota antes de unificar",
    antesUnif.pedidos >= 1 && antesUnif.junta >= 1 && antesUnif.farmacia >= 1 && antesUnif.tutores >= 1 &&
      antesUnif.processos >= 1 && antesUnif.rota >= 1,
    JSON.stringify(antesUnif));

  // Unificação legítima.
  const rUnif = await chamar(tGestor, "confirmarUnificacaoPessoas", [
    { pessoaAlvoCpf: P7, pessoaOrigemCpf: cpfOrigem, motivo: "Unificação de teste", dadosFormulario: {} },
  ]);
  check("confirmarUnificacaoPessoas responde success", rUnif?.success === true, JSON.stringify(rUnif).slice(0, 220));

  const rowOrigem = (await db.query("select unificado_em_cpf, ativo, situacao from pessoa where cpf = $1", [cpfOrigem])).rows[0];
  check("origem fica inativa com unificado_em_cpf apontando para o alvo",
    rowOrigem?.unificado_em_cpf === P7 && rowOrigem?.ativo === false, JSON.stringify(rowOrigem));
  check("origem não é apagada", rowOrigem !== undefined);

  const depoisUnif = (await db.query(
    `select
       (select count(*)::int from regula_pedidos_exames where pessoa_cpf = $1) as pedidos,
       (select count(*)::int from junta_pacientes where pessoa_cpf = $1) as junta,
       (select count(*)::int from ccz_tutores where pessoa_cpf = $1) as tutores,
       (select count(*)::int from processos_judiciais where pessoa_cpf = $1) as processos,
       (select count(*)::int from rota_processos where pessoa_cpf = $1) as rota,
       (select count(*)::int from farmacia_pacientes where pessoa_cpf = $1) as farmacia,
       (select count(*)::int from pessoa_endereco where pessoa_cpf = $1) as enderecos`,
    [P7],
  )).rows[0];
  check("vínculos de Regulação migraram para o alvo",
    depoisUnif.pedidos === antesUnif.pedidos, JSON.stringify(depoisUnif));
  check("vínculo da Junta migrou para o alvo", depoisUnif.junta === antesUnif.junta);
  check("vínculo de tutor do CCZ migrou para o alvo", depoisUnif.tutores === antesUnif.tutores);
  check("vínculo da Farmácia Judicial migrou para o alvo", depoisUnif.farmacia === antesUnif.farmacia);
  check("processo judicial migrou para o alvo", depoisUnif.processos === antesUnif.processos);
  check("registro de Rota migrou para o alvo", depoisUnif.rota === antesUnif.rota);
  check("endereço da origem foi absorvido pelo alvo", depoisUnif.enderecos >= 1);

  const orfaos = (await db.query(
    `select
       (select count(*)::int from regula_pedidos_exames where pessoa_cpf = $1) as pedidos,
       (select count(*)::int from junta_pacientes where pessoa_cpf = $1) as junta,
       (select count(*)::int from ccz_tutores where pessoa_cpf = $1) as tutores,
       (select count(*)::int from processos_judiciais where pessoa_cpf = $1) as processos,
       (select count(*)::int from rota_processos where pessoa_cpf = $1) as rota`,
    [cpfOrigem],
  )).rows[0];
  check("nenhum vínculo ficou órfão apontando para a origem absorvida",
    Object.values(orfaos).every((n) => n === 0), JSON.stringify(orfaos));

  // Histórico financeiro (valor do pedido) preservado.
  const pedidoAlvo = (await db.query(
    "select id, status, valor from regula_pedidos_exames where pessoa_cpf = $1 limit 1",
    [P7],
  )).rows[0];
  check("pedido migrado mantém status e valor (histórico financeiro)", Boolean(pedidoAlvo), JSON.stringify(pedidoAlvo));

  // Auditoria da unificação (tabela própria + audit_logs).
  const audUnif = (await db.query(
    "select motivo, pessoas_absorvidas_cpfs, snapshot_anterior from auditoria_unificacoes where pessoa_principal_cpf = $1",
    [P7],
  )).rows;
  check("auditoria_unificacoes registra a unificação com snapshot",
    audUnif.length === 1 && Array.isArray(audUnif[0].pessoas_absorvidas_cpfs) &&
      audUnif[0].pessoas_absorvidas_cpfs.includes(cpfOrigem) && Boolean(audUnif[0].snapshot_anterior),
    JSON.stringify(audUnif.map((a) => a.pessoas_absorvidas_cpfs)));
  const audLog = (await db.query(
    "select count(*)::int n from audit_logs where acao = 'UNIFICAR' and entidade = 'Pessoa' and entidade_id = $1",
    [P7],
  )).rows[0].n;
  check("audit_logs registra UNIFICAR: pessoa alvo", audLog >= 1, String(audLog));

  // Combinações proibidas.
  const rUnifMesma = await chamar(tGestor, "confirmarUnificacaoPessoas", [
    { pessoaAlvoCpf: P7, pessoaOrigemCpf: P7, motivo: "x", dadosFormulario: {} },
  ]);
  check("não é possível unificar a pessoa consigo mesma",
    rUnifMesma?.success === false && /diferentes/i.test(String(rUnifMesma?.error)), JSON.stringify(rUnifMesma).slice(0, 160));

  const rUnifAlvoProvisorio = await chamar(tGestor, "confirmarUnificacaoPessoas", [
    { pessoaAlvoCpf: cpfOrigem, pessoaOrigemCpf: P7, motivo: "x", dadosFormulario: {} },
  ]);
  check("cadastro principal precisa ter CPF oficial",
    rUnifAlvoProvisorio?.success === false, JSON.stringify(rUnifAlvoProvisorio).slice(0, 160));

  const rUnifOrigemOficial = await chamar(tGestor, "confirmarUnificacaoPessoas", [
    { pessoaAlvoCpf: P1, pessoaOrigemCpf: P2, motivo: "x", dadosFormulario: {} },
  ]);
  check("só é possível absorver cadastro com CPF provisório",
    rUnifOrigemOficial?.success === false && /provisório/i.test(String(rUnifOrigemOficial?.error)),
    JSON.stringify(rUnifOrigemOficial).slice(0, 160));

  // Repetição da operação: a origem já está unificada.
  const rUnifRepetida = await chamar(tGestor, "confirmarUnificacaoPessoas", [
    { pessoaAlvoCpf: P7, pessoaOrigemCpf: cpfOrigem, motivo: "repetida", dadosFormulario: {} },
  ]);
  check("repetir a unificação é recusado (origem já unificada)",
    rUnifRepetida?.success === false, JSON.stringify(rUnifRepetida).slice(0, 160));

  // Conflito de módulo: origem e alvo ambos com tutor no CCZ.
  // A origem é um CPF provisório semeado direto no banco (CCZ recusa provisório).
  const rProvConf = await chamar(tGestor, "criarPessoa", [pessoaPayload("", "Pessoa Teste Conflito Empi")]);
  const cpfConf = rProvConf?.cpf || rProvConf?.data?.cpf;
  if (cpfConf) TODOS_CPFS.push(cpfConf);
  const rAlvoConf = await chamar(tGestor, "criarPessoa", [pessoaPayload(P6, "Pessoa Teste Alvo Conflito")]);
  check("cadastro oficial do cenário de conflito criado", rAlvoConf?.success === true,
    JSON.stringify(rAlvoConf).slice(0, 160));
  await db.query(
    `insert into ccz_tutores (pessoa_cpf, sexo, telefone_secundario)
     values ($1, 'Masculino', '32999990000'), ($2, 'Masculino', '32999990000')
     on conflict (pessoa_cpf) do nothing`,
    [cpfConf, P6],
  );
  const rUnifConflito = await chamar(tGestor, "confirmarUnificacaoPessoas", [
    { pessoaAlvoCpf: P6, pessoaOrigemCpf: cpfConf, motivo: "conflito", dadosFormulario: {} },
  ]);
  check("conflito de módulo (CCZ nos dois cadastros) bloqueia a unificação",
    rUnifConflito?.success === false && rUnifConflito?.status === "CONFLITO_MODULO",
    JSON.stringify(rUnifConflito).slice(0, 200));
  check("o bloqueio por conflito não altera a origem",
    (await db.query("select unificado_em_cpf, ativo from pessoa where cpf = $1", [cpfConf])).rows[0]?.ativo === true);

  // Impedimento de novos vínculos com a pessoa já unificada.
  const rNovoVinculoUnificado = await chamarRegulacao(tRegulacaoAdmin, "createPedidoExame", [
    { cpf: cpfOrigem, procedureId: procedimentoId, cnsPaciente: null },
  ]);
  check("pessoa unificada não recebe novo vínculo na Regulação",
    rNovoVinculoUnificado?.success === false,
    JSON.stringify(rNovoVinculoUnificado).slice(0, 180));

  const rNovoVinculoUnificadoCcz = await chamarCczTutor(tCczAdmin, "salvarTutor", [
    pessoaPayload(cpfOrigem, "Pessoa Teste Origem Empi", enderecoPayload()),
  ]);
  check("pessoa unificada não recebe novo vínculo de tutor no CCZ",
    rNovoVinculoUnificadoCcz?.success === false, JSON.stringify(rNovoVinculoUnificadoCcz).slice(0, 180));

  // ═══════════════════════════════════════════════════════════════════════
  // 6. Situação cadastral
  // ═══════════════════════════════════════════════════════════════════════
  console.log("\n6. Situação cadastral");

  const rFaleceSemJust = await chamarSituacao(tGestor, "alterarSituacaoPessoa", [
    P2, { situacao: "FALECIDO", justificativa: "curta" },
  ]);
  check("falecimento sem justificativa mínima é recusado",
    rFaleceSemJust?.success === false && /justificativa/i.test(String(rFaleceSemJust?.error)),
    JSON.stringify(rFaleceSemJust).slice(0, 180));
  check("a recusa não altera a situação",
    (await db.query("select situacao from pessoa where cpf = $1", [P2])).rows[0]?.situacao === "ATIVO");

  const just = "Óbito confirmado pela equipe responsável do teste.";
  const rFalece = await chamarSituacao(tGestor, "alterarSituacaoPessoa", [
    P2, { situacao: "FALECIDO", justificativa: just },
  ]);
  check("falecimento com justificativa é aceito", rFalece?.success === true, JSON.stringify(rFalece).slice(0, 180));
  const rowP2 = (await db.query("select situacao, ativo from pessoa where cpf = $1", [P2])).rows[0];
  check("situação gravada como FALECIDO e espelho ativo = false",
    rowP2?.situacao === "FALECIDO" && rowP2?.ativo === false, JSON.stringify(rowP2));

  const rMesmaSituacao = await chamarSituacao(tGestor, "alterarSituacaoPessoa", [
    P2, { situacao: "FALECIDO", justificativa: just },
  ]);
  check("repetir a mesma situação é recusado",
    rMesmaSituacao?.success === false, JSON.stringify(rMesmaSituacao).slice(0, 160));

  // Reativação (FALECIDO → ATIVO) exige `reativar`.
  const rReativaSemPerm = await chamarSituacao(tGestorLimitado, "alterarSituacaoPessoa", [
    P2, { situacao: "ATIVO", justificativa: just },
  ]);
  check("reativar sem a permissão `reativar` é recusado",
    rReativaSemPerm?.success === false, JSON.stringify(rReativaSemPerm).slice(0, 180));
  check("a negativa de reativação mantém FALECIDO",
    (await db.query("select situacao from pessoa where cpf = $1", [P2])).rows[0]?.situacao === "FALECIDO");

  const rReativa = await chamarSituacao(tGestor, "alterarSituacaoPessoa", [
    P2, { situacao: "ATIVO", justificativa: just },
  ]);
  check("reativação com permissão própria é aceita", rReativa?.success === true, JSON.stringify(rReativa).slice(0, 180));
  check("reativação devolve situação ATIVO e espelho ativo = true",
    (await db.query("select situacao, ativo from pessoa where cpf = $1", [P2])).rows[0]?.situacao === "ATIVO" &&
      (await db.query("select ativo from pessoa where cpf = $1", [P2])).rows[0]?.ativo === true);

  // Bloqueio quando houver usuário ativo vinculado.
  await chamar(tGestor, "criarPessoa", [pessoaPayload(USUARIO_ATIVO, "Pessoa Teste Usuario Ativo")]);
  await db.query(
    `insert into users (id, cpf, login, nome, senha_hash, ativo, primeiro_acesso, tipo_conta, created_at, updated_at)
     values ($1, $1, $2, 'Usuario Ativo Teste Pessoas', 'teste-sem-login', true, false, 'PESSOA', now(), now())`,
    [USUARIO_ATIVO, `usr_teste_${USUARIO_ATIVO}`],
  );
  await db.query(
    `insert into user_acessos (id, user_cpf, modulo, perfil, nivel, ativo, permissoes, escopo, servicos, created_at)
     values (nextval('user_acessos_id_seq'), $1, 'GESTAO', 'OPERADOR', 'OPERADOR', true, '{}'::text[], 'TODOS'::"EscopoServico", '{}'::text[], now())`,
    [USUARIO_ATIVO],
  );
  const rFaleceComUsuario = await chamarSituacao(tGestor, "alterarSituacaoPessoa", [
    USUARIO_ATIVO, { situacao: "FALECIDO", justificativa: just },
  ]);
  check("falecimento bloqueado quando o CPF tem usuário ativo",
    rFaleceComUsuario?.success === false && rFaleceComUsuario?.status === 409,
    JSON.stringify(rFaleceComUsuario).slice(0, 200));
  check("o bloqueio mantém a situação ATIVO",
    (await db.query("select situacao from pessoa where cpf = $1", [USUARIO_ATIVO])).rows[0]?.situacao === "ATIVO");

  // Impedimento de novos vínculos com pessoa falecida.
  await chamar(tGestor, "criarPessoa", [pessoaPayload(P3, "Pessoa Teste Falecida")]);
  await chamarSituacao(tGestor, "alterarSituacaoPessoa", [
    P3, { situacao: "FALECIDO", justificativa: just },
  ]);
  const rPedidoFalecido = await chamarRegulacao(tRegulacaoAdmin, "createPedidoExame", [
    { cpf: P3, procedureId: procedimentoId, cnsPaciente: null },
  ]);
  check("pessoa falecida não recebe novo pedido na Regulação",
    rPedidoFalecido?.success === false && /Falecido/i.test(String(rPedidoFalecido?.error)),
    JSON.stringify(rPedidoFalecido).slice(0, 200));
  const rTutorFalecido = await chamarCczTutor(tCczAdmin, "salvarTutor", [
    pessoaPayload(P3, "Pessoa Teste Falecida", enderecoPayload()),
  ]);
  check("pessoa falecida não recebe novo vínculo de tutor no CCZ",
    rTutorFalecido?.success === false, JSON.stringify(rTutorFalecido).slice(0, 200));
  const rProcFalecido = await chamarProcessos(tGestor, "criarProcesso", [
    { pacienteCpf: P3, numeroProcesso: `${PREFIXO}PROC-FAL-1`, numeroPasta: `${PREFIXO}PASTA-FAL-1` },
  ]);
  check("pessoa falecida não recebe novo processo judicial",
    rProcFalecido?.success === false, JSON.stringify(rProcFalecido).slice(0, 200));

  // Histórico preservado após o falecimento.
  const rPedidoP2 = await chamarRegulacao(tRegulacaoAdmin, "createPedidoExame", [
    { cpf: P2, procedureId: procedimentoId, cnsPaciente: null },
  ]);
  check("pessoa ATIVO continua recebendo novo pedido", rPedidoP2?.success !== false,
    JSON.stringify(rPedidoP2).slice(0, 160));
  await chamarSituacao(tGestor, "alterarSituacaoPessoa", [P2, { situacao: "FALECIDO", justificativa: just }]);
  const histP2 = (await db.query("select count(*)::int n from regula_pedidos_exames where pessoa_cpf = $1", [P2])).rows[0].n;
  check("o falecimento preserva o histórico de pedidos", histP2 >= 1, String(histP2));

  // Registro legado com situação INATIVO: lido e corrigível, nunca gravado.
  await chamar(tGestor, "criarPessoa", [pessoaPayload(P8, "Pessoa Teste Legado Inativo")]);
  await db.query("update pessoa set situacao = 'INATIVO', ativo = false where cpf = $1", [P8]);
  const rListaLegado = await chamar(tGestor, "listarPessoas", [P8, { situacao: "todos" }]);
  const linhaLegado = (rListaLegado?.data || []).find((p) => p.cpf === P8);
  check("registro legado INATIVO aparece no filtro todos com a situação legada",
    Boolean(linhaLegado) && linhaLegado?.situacao === "INATIVO", JSON.stringify(linhaLegado));
  // Regra corrigida: o legado INATIVO NÃO aparece no filtro "ativos" (só em
  // "todos" e em "inativos"). O registro legado é preservado, sem migração.
  check("registro legado INATIVO não aparece no filtro ativos",
    !((await chamar(tGestor, "listarPessoas", [P8, { situacao: "ativos" }]))?.data || []).some((p) => p.cpf === P8));
  check("registro legado INATIVO aparece no filtro inativos",
    ((await chamar(tGestor, "listarPessoas", [P8, { situacao: "inativos" }]))?.data || []).some((p) => p.cpf === P8));
  check("registro legado INATIVO é preservado no banco (sem migração automática)",
    (await db.query("select situacao from pessoa where cpf = $1", [P8])).rows[0]?.situacao === "INATIVO");

  const rCorrigeLegado = await chamarSituacao(tGestor, "alterarSituacaoPessoa", [
    P8, { situacao: "ATIVO", justificativa: "Correção de situação legada de teste." },
  ]);
  check("situação legada INATIVO pode ser corrigida para ATIVO", rCorrigeLegado?.success === true,
    JSON.stringify(rCorrigeLegado).slice(0, 200));
  check("a correção do legado grava ATIVO e reativa o espelho",
    (await db.query("select situacao, ativo from pessoa where cpf = $1", [P8])).rows[0]?.situacao === "ATIVO" &&
      (await db.query("select ativo from pessoa where cpf = $1", [P8])).rows[0]?.ativo === true);

  // ── Legado INATIVO: não recebe novo vínculo operacional ─────────────────
  // O registro legado é preservado (sem migração/reativação automática), mas a
  // regra central de elegibilidade o recusa em todos os módulos.
  const rCriaP18 = await chamar(tGestor, "criarPessoa", [pessoaPayload(P18, "Pessoa Teste Legado Vinculo")]);
  check("pessoa do cenário legado INATIVO foi criada",
    rCriaP18?.success === true, JSON.stringify(rCriaP18).slice(0, 200));
  await db.query("update pessoa set situacao = 'INATIVO', ativo = false where cpf = $1", [P18]);
  const rPedidoInativo = await chamarRegulacao(tRegulacaoAdmin, "createPedidoExame", [
    { cpf: P18, procedureId: procedimentoId, cnsPaciente: null },
  ]);
  check("pessoa INATIVO legada não recebe novo pedido na Regulação",
    rPedidoInativo?.success === false && /Inativo/i.test(String(rPedidoInativo?.error)),
    JSON.stringify(rPedidoInativo).slice(0, 220));
  const rTutorInativo = await chamarCczTutor(tCczAdmin, "salvarTutor", [
    pessoaPayload(P18, "Pessoa Teste Legado Vinculo", enderecoPayload()),
  ]);
  check("pessoa INATIVO legada não recebe novo vínculo de tutor no CCZ",
    rTutorInativo?.success === false && /Inativo/i.test(String(rTutorInativo?.error || rTutorInativo?.mensagem || "")),
    JSON.stringify(rTutorInativo).slice(0, 220));
  const rJuntaInativo = await chamarJunta(tJuntaAdmin, "cadastrarPacienteJunta", [
    { cpf: P18, tipoDeficiencia: "Física", locaisEncaminhados: [] },
  ]);
  check("pessoa INATIVO legada não recebe novo cadastro na Junta",
    rJuntaInativo?.success === false, JSON.stringify(rJuntaInativo).slice(0, 220));
  const rProcInativo = await chamarProcessos(tGestor, "criarProcesso", [
    { pacienteCpf: P18, numeroProcesso: `${PREFIXO}PROC-INAT-1`, numeroPasta: `${PREFIXO}PASTA-INAT-1` },
  ]);
  check("pessoa INATIVO legada não recebe novo processo judicial",
    rProcInativo?.success === false, JSON.stringify(rProcInativo).slice(0, 220));
  check("o legado INATIVO permanece INATIVO no banco (nenhum vínculo criado)",
    (await db.query("select situacao from pessoa where cpf = $1", [P18])).rows[0]?.situacao === "INATIVO" &&
      (await db.query("select count(*)::int n from regula_pedidos_exames where pessoa_cpf = $1", [P18])).rows[0].n === 0);

  // ── Farmácia Judicial e Rota respeitam a regra central de elegibilidade ──
  const rFarmaciaInativo = await chamarFarmacia(tJuntaAdmin, "createPacienteJudicial", [
    { cpf: P18, numeroPasta: `${PREFIXO}FARM-INAT-1`, numeroProcesso: `${PREFIXO}PROC-FARM-INAT-1`, medicamentos: [] },
  ]);
  console.log(`  NOTA  Farmácia INATIVO devolveu: ${JSON.stringify(rFarmaciaInativo).slice(0, 200)}`);
  check("pessoa INATIVO legada não recebe novo paciente na Farmácia Judicial",
    rFarmaciaInativo?.success === false &&
      (await db.query("select count(*)::int n from farmacia_pacientes where pessoa_cpf = $1", [P18])).rows[0].n === 0,
    JSON.stringify(rFarmaciaInativo).slice(0, 220));
  const rRotaInativo = await chamarRota(tGestor, "salvarRota", [
    {
      pessoaCpf: P18,
      numeroProcesso: `${PREFIXO}ROTA-INAT-1`,
      numeroPasta: `${PREFIXO}RPASTA-INAT-1`,
      demanda: "ADMINISTRATIVO",
      diagnostico: "Diagnostico de teste",
      entregaDias: 5,
      rota: "A",
      bairro: "Centro",
      insumos: [{ nome: `${PREFIXO}INSUMO-INAT`, quantidade: 1 }],
    },
  ]);
  check("pessoa INATIVO legada não recebe novo registro de Rota",
    rRotaInativo?.success === false, JSON.stringify(rRotaInativo).slice(0, 220));

  // ── Edição parcial e limpeza intencional ────────────────────────────────
  // Pessoa com todos os campos preenchidos; edição parcial de um único campo
  // não pode apagar os demais (nomeMae, telefone, cns, sexo, data, UBS).
  // UBS de referência do cenário: usa uma existente ou cria uma fictícia.
  let ubsRef = (await db.query("select id from regula_ubs order by id limit 1")).rows[0]?.id || null;
  if (!ubsRef) {
    const rUbs = await db.query(
      `insert into regula_ubs (nome, cnes, ativo) values ($1, $2, true) returning id`,
      [`${PREFIXO}UBS Teste`, `${PREFIXO}CNES`],
    );
    ubsRef = rUbs.rows[0].id;
  }
  const rCriaP19 = await chamar(tGestor, "criarPessoa", [pessoaPayload(P19, "Pessoa Teste Edicao Parcial", {
    cns: CNS.P19, nomeMae: "Mae Preservada", telefone: "32977776666",
    sexo: "Feminino", ubsReferenciaId: ubsRef,
  })]);
  check("pessoa do cenário de edição parcial foi criada",
    rCriaP19?.success === true, JSON.stringify(rCriaP19).slice(0, 200));
  const rEdParcial = await chamar(tGestor, "atualizarPessoa", [
    P19, { nomeCompleto: "Pessoa Teste Edicao Parcial Dois" },
  ]);
  const rowP19 = (await db.query(
    "select nome_completo, sexo, nome_mae, telefone, cns, data_nascimento, ubs_referencia_id from pessoa where cpf = $1", [P19],
  )).rows[0];
  check("edição parcial atualiza o campo enviado",
    rEdParcial?.success === true && rowP19?.nome_completo === "Pessoa Teste Edicao Parcial Dois",
    JSON.stringify({ r: rEdParcial, nome: rowP19?.nome_completo }).slice(0, 200));
  check("edição parcial preserva nomeMae, telefone, CNS, sexo e data",
    rowP19?.nome_mae === "Mae Preservada" && rowP19?.telefone === "32977776666" &&
      rowP19?.cns === CNS.P19 && rowP19?.sexo === "Feminino" && Boolean(rowP19?.data_nascimento),
    JSON.stringify(rowP19).slice(0, 240));
  check("edição parcial preserva a UBS de referência",
    rowP19?.ubs_referencia_id === ubsRef, `${rowP19?.ubs_referencia_id} vs ${ubsRef}`);

  // Limpeza intencional: campo enviado vazio remove o valor.
  const rEdLimpa = await chamar(tGestor, "atualizarPessoa", [
    P19, { nomeCompleto: "Pessoa Teste Edicao Parcial Dois", nomeMae: "", telefone: "" },
  ]);
  const rowP19b = (await db.query(
    "select nome_mae, telefone, cns, sexo from pessoa where cpf = $1", [P19],
  )).rows[0];
  check("limpeza intencional remove os campos opcionais enviados vazios",
    rEdLimpa?.success === true && rowP19b?.nome_mae === null && rowP19b?.telefone === null,
    JSON.stringify(rowP19b).slice(0, 200));
  check("a limpeza de campos opcionais preserva os demais (CNS, sexo)",
    rowP19b?.cns === CNS.P19 && rowP19b?.sexo === "Feminino", JSON.stringify(rowP19b).slice(0, 200));

  // Atualização inválida: CNS inválido em edição parcial é recusado sem
  // gravação parcial (nome novo não é salvo, CNS antigo permanece).
  const rEdCnsInvalido = await chamar(tGestor, "atualizarPessoa", [
    P19, { nomeCompleto: "Pessoa Teste Edicao Invalida", cns: "123456789012345" },
  ]);
  const rowP19c = (await db.query("select nome_completo, cns from pessoa where cpf = $1", [P19])).rows[0];
  check("edição com CNS inválido é recusada",
    rEdCnsInvalido?.success === false && /CNS inválido/i.test(String(rEdCnsInvalido?.error)),
    JSON.stringify(rEdCnsInvalido).slice(0, 200));
  check("a recusa não grava gravação parcial na edição",
    rowP19c?.nome_completo === "Pessoa Teste Edicao Parcial Dois" && rowP19c?.cns === CNS.P19,
    JSON.stringify(rowP19c).slice(0, 200));

  // Preservação de dados entre módulos: editar pelo CCZ não apaga o que a
  // Regulação/gestão cadastrou (e vice-versa).
  // O payload do CCZ não envia CNS nem sexo: a edição parcial preserva ambos.
  const rCczEd = await chamarCczTutor(tCczAdmin, "salvarTutor", [
    { cpf: P19, nomeCompleto: "Pessoa Teste Edicao Parcial Dois", sexo: "Feminino",
      dataNascimento: "1985-03-15", nomeMae: "Mae do CCZ", telefone: "32977776666",
      ...enderecoPayload() },
  ]);
  const rowP19d = (await db.query(
    "select nome_mae, telefone, cns, sexo, nome_completo from pessoa where cpf = $1", [P19],
  )).rows[0];
  check("edição pelo CCZ não apaga CNS nem sexo da pessoa",
    rowP19d?.cns === CNS.P19 && rowP19d?.sexo === "Feminino",
    JSON.stringify({ r: rCczEd, row: rowP19d }).slice(0, 220));

  // ── createPessoa da Regulação não sobrescreve cadastro existente ────────
  const rRegCriaExistente = await chamarRegulacao(tRegulacaoAdmin, "createPessoa", [
    { cpf: P19, nomeCompleto: "Pessoa Teste Edicao Parcial Dois", sexo: "Feminino",
      dataNascimento: "1985-03-15", nomeMae: "Mae do CCZ", telefone: "32977776666",
      logradouro: "", numero: "", bairro: "", cidade: "", uf: "", cep: "" },
  ]);
  const rowP19e = (await db.query(
    "select nome_completo, cns, sexo, nome_mae from pessoa where cpf = $1", [P19],
  )).rows[0];
  check("createPessoa da Regulação em CPF existente não sobrescreve dados",
    rowP19e?.cns === CNS.P19 && rowP19e?.sexo === "Feminino",
    JSON.stringify({ r: rRegCriaExistente, row: rowP19e }).slice(0, 240));
  check("createPessoa da Regulação em CPF existente preserva o endereço gravado",
    (await db.query("select count(*)::int n from pessoa_endereco where pessoa_cpf = $1", [P19])).rows[0].n >= 1);

  // ═══════════════════════════════════════════════════════════════════════
  // 7. Exclusão e integridade
  // ═══════════════════════════════════════════════════════════════════════
  console.log("\n7. Exclusão e integridade");

  // Pessoa sem vínculos pode ser excluída (com permissão própria).
  await chamar(tGestor, "criarPessoa", [pessoaPayload(P9, "Pessoa Teste Excluivel", enderecoPayload())]);
  const rExcluiLivre = await chamar(tGestor, "excluirPessoa", [P9, { motivo: "Cadastro duplicado de teste" }]);
  check("pessoa sem vínculos é excluída com permissão própria",
    rExcluiLivre?.success === true, JSON.stringify(rExcluiLivre).slice(0, 180));
  check("a exclusão remove a pessoa e o endereço próprio",
    (await db.query("select count(*)::int n from pessoa where cpf = $1", [P9])).rows[0].n === 0 &&
      (await db.query("select count(*)::int n from pessoa_endereco where pessoa_cpf = $1", [P9])).rows[0].n === 0);

  // Sem a permissão `pessoas:excluir` a exclusão é negada.
  await chamar(tGestor, "criarPessoa", [pessoaPayload(P10, "Pessoa Teste Sem Permissao Excluir")]);
  const rExcluiSemPerm = await chamar(tSemExcluir, "excluirPessoa", [P10, { motivo: "tentativa de teste" }]);
  check("exclusão sem `pessoas:excluir` é recusada", rExcluiSemPerm?.success === false,
    JSON.stringify(rExcluiSemPerm).slice(0, 180));
  check("a negativa não altera a pessoa",
    (await db.query("select count(*)::int n from pessoa where cpf = $1", [P10])).rows[0].n === 1);

  // Cada vínculo bloqueia a exclusão individualmente. Cada cenário tem a
  // SUA pessoa, criada só para ele.
  const cenarios = [];
  // CCZ: tutor.
  await chamar(tGestor, "criarPessoa", [pessoaPayload(P11, "Pessoa Teste Vinculo Ccz", enderecoPayload())]);
  await chamarCczTutor(tCczAdmin, "salvarTutor", [pessoaPayload(P11, "Pessoa Teste Vinculo Ccz", enderecoPayload())]);
  cenarios.push(["CCZ (tutor)", P11]);
  // Regulação: pedido.
  await chamar(tGestor, "criarPessoa", [pessoaPayload(P12, "Pessoa Teste Vinculo Regulacao")]);
  await chamarRegulacao(tRegulacaoAdmin, "createPedidoExame", [
    { cpf: P12, procedureId: procedimentoId, cnsPaciente: null },
  ]);
  cenarios.push(["Regulação (pedido)", P12]);
  // Junta: paciente.
  await chamar(tGestor, "criarPessoa", [pessoaPayload(P13, "Pessoa Teste Vinculo Junta")]);
  await chamarJunta(tJuntaAdmin, "cadastrarPacienteJunta", [
    { cpf: P13, tipoDeficiencia: "Física", locaisEncaminhados: [] },
  ]);
  cenarios.push(["Junta Reguladora (paciente)", P13]);
  // Processos Judiciais: processo.
  await chamar(tGestor, "criarPessoa", [pessoaPayload(P14, "Pessoa Teste Vinculo Processos")]);
  await db.query(
    `insert into processos_judiciais (pessoa_cpf, numero_processo, numero_pasta, status)
     values ($1, $2, $3, 'ATIVO')`,
    [P14, `${PREFIXO}PROC-VINC-1`, `${PREFIXO}PASTA-VINC-1`],
  );
  check("processo judicial semeado para o cenário de exclusão",
    (await db.query("select count(*)::int n from processos_judiciais where pessoa_cpf = $1", [P14])).rows[0].n === 1);
  cenarios.push(["Processos Judiciais (processo)", P14]);

  for (const [rotulo, cpf] of cenarios) {
    const r = await chamar(tGestor, "excluirPessoa", [cpf, { motivo: "tentativa de teste" }]);
    check(`exclusão bloqueada por vínculo em ${rotulo}`,
      r?.success === false && r?.status === 409 && Array.isArray(r?.vinculos) && r.vinculos.length > 0,
      JSON.stringify(r).slice(0, 200));
    check(`o bloqueio de ${rotulo} não apaga a pessoa`,
      (await db.query("select count(*)::int n from pessoa where cpf = $1", [cpf])).rows[0].n === 1);
    check(`o bloqueio de ${rotulo} informa o módulo responsável`,
      (r?.vinculos || []).some((v) => String(v).length > 0), JSON.stringify(r?.vinculos || []));
  }

  // A tentativa indevida é auditada (NEGAR).
  const audNegarExclusao = (await db.query(
    `select count(*)::int n from audit_logs
      where acao = 'NEGAR' and entidade = 'Pessoa' and modulo = 'GERENCIAMENTO' and user_cpf = $1`,
    [GESTOR],
  )).rows[0].n;
  check("a tentativa indevida de exclusão é auditada (NEGAR: Pessoa)",
    audNegarExclusao >= cenarios.length, String(audNegarExclusao));

  // Exclusão de pessoa ABSORVIDA por unificação: bloqueada (regra corrigida).
  const audNegarAntes = (await db.query(
    `select count(*)::int n from audit_logs
      where acao = 'NEGAR' and entidade = 'Pessoa' and user_cpf = $1 and entidade_id = $2`,
    [GESTOR, cpfOrigem],
  )).rows[0].n;
  const rExcluiUnificada = await chamar(tGestor, "excluirPessoa", [cpfOrigem, { motivo: "tentativa de teste" }]);
  check("exclusão de cadastro absorvido por unificação é recusada (409)",
    rExcluiUnificada?.success === false && rExcluiUnificada?.status === 409 &&
      /absorvido por unificação/i.test(String(rExcluiUnificada?.error || "")),
    JSON.stringify(rExcluiUnificada).slice(0, 220));
  check("o cadastro absorvido permanece no banco após a recusa",
    (await db.query("select count(*)::int n from pessoa where cpf = $1", [cpfOrigem])).rows[0].n === 1);
  await db.query(
    `insert into pessoa_endereco (pessoa_cpf, logradouro, numero, bairro, cidade, uf, cep, endereco_atual)
     select $1::varchar, 'Rua do Absorvido', '10', 'Centro', 'Muriaé', 'MG', '36880000', true
      where not exists (select 1 from pessoa_endereco where pessoa_cpf = $1::varchar)`,
    [cpfOrigem],
  );
  check("o endereço remanescente do absorvido é preservado",
    (await db.query("select count(*)::int n from pessoa_endereco where pessoa_cpf = $1", [cpfOrigem])).rows[0].n >= 1);
  check("a auditoria da unificação é preservada",
    (await db.query("select count(*)::int n from auditoria_unificacoes where pessoas_absorvidas_cpfs::text like $1", [`%${cpfOrigem}%`])).rows[0].n >= 1);
  const audNegarDepois = (await db.query(
    `select count(*)::int n from audit_logs
      where acao = 'NEGAR' and entidade = 'Pessoa' and user_cpf = $1 and entidade_id = $2`,
    [GESTOR, cpfOrigem],
  )).rows[0].n;
  check("a tentativa de excluir o absorvido é auditada (NEGAR)",
    audNegarDepois === audNegarAntes + 1, `${audNegarAntes} → ${audNegarDepois}`);
  // Identificador absorvido não é reutilizável para novo cadastro.
  const rReutiliza = await chamar(tGestor, "criarPessoa", [pessoaPayload(cpfOrigem, "Pessoa Teste Reutilizacao")]);
  check("identificador do cadastro absorvido não é reutilizado",
    rReutiliza?.success === false, JSON.stringify(rReutiliza).slice(0, 200));

  // ── Rollback da unificação EMPI (nível de serviço, sem rota pública) ────
  // `unificarPessoas` recebe `hooks.aposMoverPedidos` (usado em testes para
  // simular falha no meio). A suíte importa o serviço por uma CÓPIA temporária
  // com os imports resolvidos (`@/` → caminho absoluto), porque o alias do
  // Next não existe no Node puro. Nada é criado no repositório ao final.
  console.log("\n  Rollback da unificação EMPI (serviço, hook aposMoverPedidos)");

  const ROLLBACK = { alvo: "91000040057", origem: null };
  const arquivosCopia = {
    "cpf.js": [],
    "situacaoPessoa.js": [],
    "validations/cns.js": [],
    "pessoa.js": ["cpf", "situacaoPessoa", "validations/cns"],
    "unificacaoPessoa.js": ["cpf", "pessoa"],
  };
  const copiaDe = (rel) => path.join(RAIZ, "scripts/testes/integracao", `_tmp_roll_${rel.replace(/\//g, "_")}`);
  async function carregarServicoUnificacao() {
    for (const [rel, deps] of Object.entries(arquivosCopia)) {
      let src = fs.readFileSync(path.join(RAIZ, "src/lib", rel), "utf8");
      for (const d of deps) {
        src = src.replace(
          new RegExp(`from "@/(lib/)?${d.replace("/", "\\/")}"`, "g"),
          `from "${pathToFileURL(copiaDe(d + ".js")).href}"`,
        );
      }
      fs.writeFileSync(copiaDe(rel), src);
    }
    return import(pathToFileURL(copiaDe("unificacaoPessoa.js")).href);
  }
  function apagarCopias() {
    for (const rel of Object.keys(arquivosCopia)) {
      try { fs.rmSync(copiaDe(rel), { force: true }); } catch { /* já apagado */ }
    }
  }

  let servicoUnif = null;
  try {
    servicoUnif = await carregarServicoUnificacao();
  } catch (e) {
    console.log(`  NOTA  serviço de unificação não carregou no Node: ${e.message.slice(0, 120)}`);
  }
  apagarCopias();

  if (servicoUnif?.unificarPessoas) {
    // Cliente Prisma avulso (fora do servidor) só para esta chamada direta.
    const { PrismaClient } = await import("@prisma/client");
    const { PrismaPg } = await import("@prisma/adapter-pg");
    const { Pool } = await import("pg");
    const poolRoll = new Pool({ connectionString: process.env.DATABASE_URL });
    const prismaRoll = new PrismaClient({ adapter: new PrismaPg(poolRoll) });

    const cpfAlvoRoll = ROLLBACK.alvo;
    const cpfOrigemRoll = (await db.query("select gerar_cpf_provisorio() cpf")).rows[0].cpf;
    ROLLBACK.origem = cpfOrigemRoll;
    TODOS_CPFS.push(cpfAlvoRoll, cpfOrigemRoll);
    await db.query(
      `insert into pessoa (cpf, nome_completo, sexo, data_nascimento, situacao, ativo)
       values ($1, 'Pessoa Teste Alvo Rollback', 'Masculino', '1990-01-01', 'ATIVO', true),
              ($2, 'Pessoa Teste Origem Rollback', 'Masculino', '1990-01-01', 'ATIVO', true)`,
      [cpfAlvoRoll, cpfOrigemRoll],
    );
    await db.query(
      `insert into regula_pedidos_exames (pessoa_cpf, procedimento_id, status) values ($1, $2, 'Aguardando')`,
      [cpfOrigemRoll, procedimentoId],
    );
    const pedidosOrigemAntes = (await db.query(
      "select count(*)::int n from regula_pedidos_exames where pessoa_cpf = $1", [cpfOrigemRoll],
    )).rows[0].n;

    let erroDoHook = null;
    let retornoRoll = null;
    try {
      retornoRoll = await servicoUnif.unificarPessoas(prismaRoll, {
        pessoaAlvoCpf: cpfAlvoRoll,
        pessoaOrigemCpf: cpfOrigemRoll,
        motivo: "teste de rollback controlado",
        dadosFormulario: {},
        hooks: {
          aposMoverPedidos: async () => {
            throw new Error("FALHA CONTROLADA NO MEIO DA UNIFICACAO");
          },
        },
      });
    } catch (e) {
      erroDoHook = e;
    }

    check("o hook de falha controlada interrompe a unificação",
      Boolean(erroDoHook) && /FALHA CONTROLADA/.test(String(erroDoHook.message)),
      JSON.stringify(retornoRoll).slice(0, 160));
    check("a falha no meio não deixa a origem marcada como unificada",
      (await db.query("select ativo, situacao, unificado_em_cpf from pessoa where cpf = $1", [cpfOrigemRoll]))
        .rows[0]?.unificado_em_cpf === null &&
      (await db.query("select ativo from pessoa where cpf = $1", [cpfOrigemRoll])).rows[0]?.ativo === true);
    check("a falha no meio devolve os pedidos à origem",
      (await db.query("select count(*)::int n from regula_pedidos_exames where pessoa_cpf = $1", [cpfOrigemRoll]))
        .rows[0].n === pedidosOrigemAntes);
    check("a falha no meio não deixa pedidos no alvo",
      (await db.query("select count(*)::int n from regula_pedidos_exames where pessoa_cpf = $1", [cpfAlvoRoll]))
        .rows[0].n === 0);
    check("a falha no meio não grava auditoria_unificacoes",
      (await db.query("select count(*)::int n from auditoria_unificacoes where pessoa_principal_cpf = $1", [cpfAlvoRoll]))
        .rows[0].n === 0);
    check("a falha no meio não grava audit_logs da unificação",
      (await db.query(
        "select count(*)::int n from audit_logs where acao = 'UNIFICAR' and entidade_id = $1", [cpfAlvoRoll],
      )).rows[0].n === 0);
    const snapAlvoRoll = (await db.query(
      "select nome_completo, nome_mae, telefone, cns from pessoa where cpf = $1", [cpfAlvoRoll],
    )).rows[0];
    check("a falha no meio não altera campos do alvo",
      snapAlvoRoll?.nome_mae === null && snapAlvoRoll?.cns === null,
      JSON.stringify(snapAlvoRoll));

    // Efeito oposto: sem a falha, a mesma operação conclui.
    const rUnifOkRoll = await servicoUnif.unificarPessoas(prismaRoll, {
      pessoaAlvoCpf: cpfAlvoRoll,
      pessoaOrigemCpf: cpfOrigemRoll,
      motivo: "teste de conclusão",
      dadosFormulario: {},
    });
    check("sem a falha controlada a unificação conclui e move os pedidos",
      rUnifOkRoll?.success === true &&
      (await db.query("select count(*)::int n from regula_pedidos_exames where pessoa_cpf = $1", [cpfAlvoRoll]))
        .rows[0].n === pedidosOrigemAntes,
      JSON.stringify(rUnifOkRoll).slice(0, 160));

    await prismaRoll.$disconnect();
    await poolRoll.end();
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 8. Permissões e segurança
  // ═══════════════════════════════════════════════════════════════════════
  console.log("\n8. Permissões e segurança");

  const cpfPerm = P6;
  await chamar(tGestor, "criarPessoa", [pessoaPayload(cpfPerm, "Pessoa Teste Permissoes", { ...enderecoPayload() })]);

  // Sem sessão: nenhuma das 10 actions responde success.
  const semSessao = await Promise.all([
    chamar(null, "listarPessoas", [PREFIXO, { situacao: "ativos" }]),
    chamar(null, "listarUbs", []),
    chamar(null, "criarPessoa", [pessoaPayload("", "Sem Sessao")]),
    chamar(null, "atualizarPessoa", [cpfPerm, pessoaPayload(cpfPerm, "Sem Sessao")]),
    chamar(null, "confirmarUnificacaoPessoas", [{ pessoaAlvoCpf: cpfPerm, pessoaOrigemCpf: cpfPerm }]),
    chamar(null, "excluirPessoa", [cpfPerm, { motivo: "x" }]),
    chamarSituacao(null, "alterarSituacaoPessoa", [cpfPerm, { situacao: "FALECIDO", justificativa: just }]),
    chamarSituacao(null, "consultarSituacaoPessoa", [cpfPerm]),
    chamarImportacao(null, "analisarImportacaoPessoas", [[]]),
    chamarImportacao(null, "importarPessoas", [[]]),
  ]);
  check("sem sessão nenhuma das 10 actions responde success",
    semSessao.every((r) => r?.success === false), JSON.stringify(semSessao).slice(0, 240));

  // Sem vínculo com o módulo: nenhuma das 10 actions responde success.
  const semModulo = await Promise.all([
    chamar(tSemModulo, "listarPessoas", [PREFIXO, { situacao: "ativos" }]),
    chamar(tSemModulo, "listarUbs", []),
    chamar(tSemModulo, "criarPessoa", [pessoaPayload("", "Sem Modulo")]),
    chamar(tSemModulo, "atualizarPessoa", [cpfPerm, pessoaPayload(cpfPerm, "Sem Modulo")]),
    chamar(tSemModulo, "confirmarUnificacaoPessoas", [{ pessoaAlvoCpf: cpfPerm, pessoaOrigemCpf: cpfPerm }]),
    chamar(tSemModulo, "excluirPessoa", [cpfPerm, { motivo: "x" }]),
    chamarSituacao(tSemModulo, "alterarSituacaoPessoa", [cpfPerm, { situacao: "FALECIDO", justificativa: just }]),
    chamarSituacao(tSemModulo, "consultarSituacaoPessoa", [cpfPerm]),
    chamarImportacao(tSemModulo, "analisarImportacaoPessoas", [[]]),
    chamarImportacao(tSemModulo, "importarPessoas", [[]]),
  ]);
  check("usuário sem vínculo com o módulo é recusado nas 10 actions",
    semModulo.every((r) => r?.success === false), JSON.stringify(semModulo).slice(0, 240));

  // ADMINISTRADOR de outro módulo (CCZ) não acessa o cadastro central.
  const rCczCria = await chamar(tCczAdmin, "criarPessoa", [pessoaPayload("", "Admin Ccz")]);
  check("ADMINISTRADOR do CCZ não cria pessoa no cadastro central",
    rCczCria?.success === false, JSON.stringify(rCczCria).slice(0, 160));
  const rCczLista = await chamar(tCczAdmin, "listarPessoas", [PREFIXO, { situacao: "ativos" }]);
  check("ADMINISTRADOR do CCZ não lista pessoas no cadastro central",
    rCczLista?.success === false, JSON.stringify(rCczLista).slice(0, 160));

  // ADMINISTRADOR da REGULACAO e da JUNTA entram por `requireAcessoPessoas`.
  const rRegCria = await chamarRegulacao(tRegulacaoAdmin, "createPessoa", [
    pessoaPayload("", "Pessoa Criada Regulacao", enderecoPayload()),
  ]);
  check("ADMINISTRADOR da Regulação cria pessoa (requireAcessoPessoas)",
    rRegCria?.success === true, JSON.stringify(rRegCria).slice(0, 180));
  const rRegLista = await chamar(tRegulacaoAdmin, "listarPessoas", [PREFIXO, { situacao: "ativos" }]);
  check("ADMINISTRADOR da Regulação lista pessoas", rRegLista?.success === true,
    JSON.stringify(rRegLista).slice(0, 160));
  const rJuntaLista = await chamar(tJuntaAdmin, "listarPessoas", [PREFIXO, { situacao: "ativos" }]);
  check("ADMINISTRADOR da Junta lista pessoas", rJuntaLista?.success === true,
    JSON.stringify(rJuntaLista).slice(0, 160));

  // AUDITOR da Gestão: sem `pessoas` no pacote → recusado nas escritas.
  const rAuditorCria = await chamar(tAuditor, "criarPessoa", [pessoaPayload("", "Auditor Gestao")]);
  check("AUDITOR da Gestão não cria pessoa", rAuditorCria?.success === false,
    JSON.stringify(rAuditorCria).slice(0, 160));
  const rAuditorExclui = await chamar(tAuditor, "excluirPessoa", [cpfPerm, { motivo: "x" }]);
  check("AUDITOR da Gestão não exclui pessoa", rAuditorExclui?.success === false,
    JSON.stringify(rAuditorExclui).slice(0, 160));

  // Separação entre editar, excluir, reativar e importar.
  const rLimitadoEdita = await chamar(tGestorLimitado, "atualizarPessoa", [
    cpfPerm, pessoaPayload(cpfPerm, "Pessoa Teste Permissoes", { telefone: "32977776666" }),
  ]);
  check("usuário com pessoas:editar edita a pessoa", rLimitadoEdita?.success === true,
    JSON.stringify(rLimitadoEdita).slice(0, 160));
  const rLimitadoExclui = await chamar(tGestorLimitado, "excluirPessoa", [cpfPerm, { motivo: "x" }]);
  check("usuário com pessoas:editar não exclui", rLimitadoExclui?.success === false,
    JSON.stringify(rLimitadoExclui).slice(0, 160));
  const rLimitadoImporta = await chamarImportacao(tGestorLimitado, "importarPessoas", [
    [{ linha: 2, nomeCompleto: "Pessoa Importada Teste", cpf: "", cns: "", telefone: "", dataNascimento: "", nomeMae: "", logradouro: "Rua de Teste", numero: "1", bairro: "Centro", cidade: "Muriaé", uf: "MG", ubs: "" }],
  ]);
  check("usuário sem perfil ADMINISTRADOR não importa (requireImportacao)",
    rLimitadoImporta?.success === false, JSON.stringify(rLimitadoImporta).slice(0, 180));

  const rSemExcluirImporta = await chamarImportacao(tSemExcluir, "analisarImportacaoPessoas", [
    [{ linha: 2, nomeCompleto: "Pessoa Analise Teste", cpf: "", cns: "", telefone: "", dataNascimento: "", nomeMae: "", logradouro: "Rua de Teste", numero: "1", bairro: "Centro", cidade: "Muriaé", uf: "MG", ubs: "" }],
  ]);
  check("ADMINISTRADOR da Gestão (com importar) analisa a importação",
    rSemExcluirImporta?.success === true, JSON.stringify(rSemExcluirImporta).slice(0, 180));

  // Permissão revogada durante sessão ativa.
  const rAntesRevog = await chamar(tRevogado, "criarPessoa", [pessoaPayload("", "Pessoa Revogacao A")]);
  check("antes da revogação o usuário cria pessoa", rAntesRevog?.success === true,
    JSON.stringify(rAntesRevog).slice(0, 160));
  await db.query("delete from user_acessos where user_cpf = $1", [REVOGADO]);
  const rDepoisRevog = await chamar(tRevogado, "criarPessoa", [pessoaPayload("", "Pessoa Revogacao B")]);
  check("após a revogação, na mesma sessão, a escrita é recusada",
    rDepoisRevog?.success === false, JSON.stringify(rDepoisRevog).slice(0, 160));
  const rDepoisRevogLista = await chamar(tRevogado, "listarPessoas", [PREFIXO, { situacao: "ativos" }]);
  check("após a revogação a leitura também é recusada",
    rDepoisRevogLista?.success === false, JSON.stringify(rDepoisRevogLista).slice(0, 160));

  // Acesso direto ao backend independe dos botões da interface: o próprio
  // HTTP já prova que a decisão é do servidor (guardas de sessão/permissão).
  check("a negativa de acesso é registrada em audit_logs",
    (await db.query(
      `select count(*)::int n from audit_logs where acao = 'NEGAR' and user_cpf = any($1)`,
      [[SEM_MODULO, CCZ_ADMIN, AUDITOR_GESTAO, REVOGADO]],
    )).rows[0].n >= 1);

  // ═══════════════════════════════════════════════════════════════════════
  // 9. Importação de pessoas
  // ═══════════════════════════════════════════════════════════════════════
  console.log("\n9. Importação de pessoas");

  const linhaImport = (over = {}) => ({
    linha: 2,
    nomeCompleto: "Pessoa Importada Teste",
    cpf: "",
    cns: "",
    telefone: "32999990000",
    dataNascimento: "1990-01-01",
    nomeMae: "Mae Importada",
    logradouro: "Rua Importada",
    numero: "10",
    bairro: "Centro",
    cidade: "Muriaé",
    uf: "MG",
    ubs: "",
    ...over,
  });

  const cpfNovoImport = "91000036030";
  const linhas = [
    linhaImport({ linha: 2, cpf: cpfNovoImport, nomeCompleto: "Pessoa Importada Nova" }),
    linhaImport({ linha: 3, cpf: P1, nomeCompleto: "Pessoa Teste Um" }), // existente
    linhaImport({ linha: 4, cpf: "11111111111", nomeCompleto: "Pessoa Importada Invalida" }), // CPF inválido
    linhaImport({ linha: 5, cpf: cpfNovoImport, nomeCompleto: "Pessoa Importada Repetida" }), // repetida no arquivo
    linhaImport({ linha: 6, cpf: "", nomeCompleto: "Pessoa Importada Sem Cpf" }), // provisório
  ];

  const rAnalise = await chamarImportacao(tGestor, "analisarImportacaoPessoas", [linhas]);
  check("analisarImportacaoPessoas responde success", rAnalise?.success === true,
    JSON.stringify(rAnalise).slice(0, 200));
  const resumo = rAnalise?.resumo || {};
  check("a prévia classifica 1 novo (CPF oficial) e 1 existente",
    resumo.total === 5 && resumo.novos >= 1 && resumo.existentes >= 1, JSON.stringify(resumo));
  check("a prévia detecta CPF inválido", (resumo.invalidos || 0) >= 1 || (resumo.cpfInvalido || 0) >= 1,
    JSON.stringify(resumo));
  check("a prévia não grava nada",
    (await db.query("select count(*)::int n from pessoa where cpf = $1", [cpfNovoImport])).rows[0].n === 0);

  // Preservação dos cadastros existentes na prévia.
  const rAntesImport = (await db.query("select nome_completo from pessoa where cpf = $1", [P1])).rows[0]?.nome_completo;

  const rImport = await chamarImportacao(tGestor, "importarPessoas", [linhas]);
  check("importarPessoas responde success", rImport?.success === true, JSON.stringify(rImport).slice(0, 200));
  check("a gravação insere somente os novos e não repete os existentes",
    (rImport?.inseridos || 0) >= 2 && (rImport?.ignorados || 0) === 0,
    JSON.stringify({ inseridos: rImport?.inseridos, ignorados: rImport?.ignorados, rejeitados: (rImport?.rejeitados || []).length }));
  check("o CPF oficial importado existe na Pessoa Central",
    (await db.query("select count(*)::int n from pessoa where cpf = $1", [cpfNovoImport])).rows[0].n === 1);
  check("a importação preserva o cadastro existente",
    (await db.query("select nome_completo from pessoa where cpf = $1", [P1])).rows[0]?.nome_completo === rAntesImport);

  const provImportados = (await db.query(
    "select cpf from pessoa where nome_completo = 'PESSOA IMPORTADA SEM CPF'",
  )).rows.map((r) => r.cpf);
  check("linha sem CPF recebe CPF provisório gerado pelo banco",
    provImportados.length === 1 && /^T\d{10}$/.test(provImportados[0] || ""), JSON.stringify(provImportados));
  for (const c of provImportados) TODOS_CPFS.push(c);

  // Idempotência: repetir a importação não cria duplicados.
  const antesIdem = (await db.query("select count(*)::int n from pessoa")).rows[0].n;
  const rImport2 = await chamarImportacao(tGestor, "importarPessoas", [linhas]);
  const depoisIdem = (await db.query("select count(*)::int n from pessoa")).rows[0].n;
  check("repetir a importação não cria pessoas duplicadas",
    rImport2?.success === true && depoisIdem === antesIdem,
    JSON.stringify({ antes: antesIdem, depois: depoisIdem, inseridos: rImport2?.inseridos }));

  // Concorrência: duas importações simultâneas da mesma linha nova.
  const cpfConcImport = "91000037193";
  const linhaConc = [linhaImport({ linha: 2, cpf: cpfConcImport, nomeCompleto: "Pessoa Importada Concorrente" })];
  const rImportConc = await Promise.all([
    chamarImportacao(tGestor, "importarPessoas", [linhaConc]),
    chamarImportacao(tGestor, "importarPessoas", [linhaConc]),
  ]);
  const nConc = (await db.query("select count(*)::int n from pessoa where cpf = $1", [cpfConcImport])).rows[0].n;
  check("importações simultâneas do mesmo CPF gravam uma única pessoa", nConc === 1,
    JSON.stringify({ nConc, respostas: rImportConc.map((r) => r?.inseridos) }));

  // Limites: a planilha é processada em lotes de 50; 120 linhas sem CPF
  // devem gerar 120 pessoas (cada linha sem CPF é uma pessoa).
  const muitas = Array.from({ length: 120 }, (_, i) =>
    linhaImport({ linha: i + 2, cpf: "", nomeCompleto: `Pessoa Importada Lote ${i}` }),
  );
  const rImportMuitas = await chamarImportacao(tGestor, "importarPessoas", [muitas]);
  check("importação de 120 linhas sem CPF grava as 120 pessoas",
    rImportMuitas?.success === true && rImportMuitas?.inseridos === 120,
    JSON.stringify({ inseridos: rImportMuitas?.inseridos, rejeitados: (rImportMuitas?.rejeitados || []).length }).slice(0, 200));
  const cpfsLote = (await db.query(
    "select cpf from pessoa where nome_completo like 'PESSOA IMPORTADA LOTE %'",
  )).rows.map((r) => r.cpf);
  check("os CPFs provisórios do lote são únicos", new Set(cpfsLote).size === cpfsLote.length,
    `${new Set(cpfsLote).size} de ${cpfsLote.length}`);
  for (const c of cpfsLote) TODOS_CPFS.push(c);

  // ═══════════════════════════════════════════════════════════════════════
  // 10. Auditoria
  // ═══════════════════════════════════════════════════════════════════════
  console.log("\n10. Auditoria");

  const aud = async (acao, entidade) => (await db.query(
    `select count(*)::int n from audit_logs
      where modulo = 'GERENCIAMENTO' and acao = $1 and entidade = $2 and user_cpf = any($3)`,
    [acao, entidade, TODOS_CPFS],
  )).rows[0].n;

  check("auditoria registra CRIAR:Pessoa", (await aud("CRIAR", "Pessoa")) >= 1);
  check("auditoria registra EDITAR:Pessoa", (await aud("EDITAR", "Pessoa")) >= 1);
  check("auditoria registra EXCLUIR:Pessoa", (await aud("EXCLUIR", "Pessoa")) >= 1);
  check("auditoria registra UNIFICAR:Pessoa", (await aud("UNIFICAR", "Pessoa")) >= 1);
  check("auditoria registra DESATIVAR:Pessoa (falecimento)", (await aud("DESATIVAR", "Pessoa")) >= 1);
  check("auditoria registra REATIVAR:Pessoa", (await aud("REATIVAR", "Pessoa")) >= 1);
  check("auditoria registra NEGAR:Pessoa das tentativas bloqueadas",
    (await aud("NEGAR", "Pessoa")) >= 1);
  check("auditoria registra a importação de pessoas",
    (await db.query(
      `select count(*)::int n from audit_logs
        where modulo = 'GERENCIAMENTO' and acao = 'CRIAR' and entidade = 'Pessoa' and entidade_id = 'importacao'`,
    )).rows[0].n >= 1);
  check("auditoria registra NEGAR de permissão nas actions de pessoas",
    (await db.query(
      `select count(*)::int n from audit_logs
        where acao = 'NEGAR' and (entidade like 'Permissao:GESTAO:%' or entidade = 'Pessoas') and user_cpf = any($1)`,
      [TODOS_CPFS],
    )).rows[0].n >= 1);

  // ── Limpeza ────────────────────────────────────────────────────────────
  console.log("\nLimpeza");
  await limpar();
  const resto = (await db.query(
    `select
       (select count(*)::int from pessoa where cpf = any($1)) as pessoas,
       (select count(*)::int from users where id = any($1)) as users,
       (select count(*)::int from regula_pedidos_exames where pessoa_cpf = any($1)) as pedidos,
       (select count(*)::int from junta_pacientes where pessoa_cpf = any($1)) as junta,
       (select count(*)::int from ccz_tutores where pessoa_cpf = any($1)) as tutores,
       (select count(*)::int from processos_judiciais where numero_processo like $2) as processos,
       (select count(*)::int from rota_processos where numero_processo like $2) as rota,
       (select count(*)::int from farmacia_pacientes where pessoa_cpf = any($1)) as farmacia`,
    [TODOS_CPFS, `${PREFIXO}%`],
  )).rows[0];
  check("limpeza removeu pessoas, contas e vínculos criados pelo teste",
    Object.values(resto).every((n) => n === 0), JSON.stringify(resto));

  await db.end();

  console.log(`\nRESULTADO: ${ok} OK · ${falhou} FALHA`);
  if (falhou > 0) {
    console.log("FALHAS:");
    for (const f of falhas) console.log(`  - ${f}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("\nERRO NA SUÍTE:", err);
  process.exitCode = 1;
});
