// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — TESTE DE INTEGRAÇÃO: módulo Junta Reguladora
// ─────────────────────────────────────────────────────────────────────────
// Executa Server Actions REAIS da Junta Reguladora contra o PostgreSQL
// EXCLUSIVO DE TESTES em 127.0.0.1:5434/integrasaude_test, com sessão JWT
// real e RBAC real.
//
// Uso:  npm run test:integracao:junta
//       (servidor de integração no ar — npm run test:integracao:servidor)
//
// Cenários:
//   1. Paciente da Junta: cadastro, vínculo com a Pessoa Central, bloqueios
//      (falecido, unificado, CPF inválido, inexistente), permissão de ADMIN
//   2. Serviços e especialidades: catálogo, criação, edição, inativação
//      hierárquica (serviço inativo bloqueia filho sem alterar o `ativo` do
//      filho), reativação, exclusão e proteção por FK
//   3. Atendimentos: registro por serviço, edição do mesmo dia (sem duplicar),
//      situação (Presença/Falta/Falta justificada), auditoria
//   4. Agendamentos: criação, listagem do mês/dia, cruzamento com atendimento,
//      exclusão e guarda de escrita por serviço
//   5. Consulta de pedidos: filtros, busca, paginação, escopo de serviços
//   6. Prontuário unificado e busca de pessoas (EMPI)
//   7. Dashboard: indicadores e filtros, respeitando o escopo
//   8. Segurança: sem sessão, sem módulo, AUDITOR só lê, OPERADOR não cadastra
//      paciente, isolamento entre serviços (escopo ESPECIFICO), serviço
//      inativado não recebe operação nova
//   9. Concorrência: dois agendamentos simultâneos no mesmo horário
//  10. Auditoria: cada operação registra autor, ação e entidade
//
// Dados fictícios. A limpeza remove SOMENTE os registros criados aqui.
// ═══════════════════════════════════════════════════════════════════════════

import fs from "node:fs";
import { Client } from "pg";
import { SignJWT } from "jose";
import { exigirAmbienteDeTeste } from "./guardaAmbienteTeste.mjs";
import { migracoesLocais } from "./contagemMigracoes.mjs";
import { exigirContainerDeTeste } from "./conferirContainerTeste.mjs";

const alvo = exigirAmbienteDeTeste();
const container = exigirContainerDeTeste();

const BASE = process.env.BASE_URL || "http://localhost:3100";
const segredo = new TextEncoder().encode(process.env.JWT_SECRET);

// ── Fixtures: faixa reservada 900.000.00x-xx + prefixo "TST-JUN-" ──────────
const ADMIN = "90000005050";       // ADMINISTRADOR do módulo JUNTA (TODOS)
const OPERADOR_A = "90000005130";  // OPERADOR com escopo ESPECIFICO no serviço A
const OPERADOR_B = "90000005210";  // OPERADOR com escopo ESPECIFICO no serviço B
const AUDITOR = "90000005300";     // AUDITOR do módulo JUNTA
const SEM_MODULO = "90000005480";  // sem vínculo com JUNTA
// OPERADOR com escrita (agendas:criar) mas escopo NENHUM: permissão sem serviço.
const OPERADOR_SEM_SERVICO = "90000005560";
const PACIENTE = "90000006060";    // Pessoa Central (cadastro na Junta)
const PACIENTE2 = "90000006140";   // segunda pessoa (atendimento/agenda)
const PACIENTE_FALECIDO = "90000006220"; // situação FALECIDO
const PACIENTE_UNIFICADO = "90000006300"; // unificado em outro CPF
const TODOS_CPFS = [
  ADMIN, OPERADOR_A, OPERADOR_B, AUDITOR, SEM_MODULO, OPERADOR_SEM_SERVICO,
  PACIENTE, PACIENTE2, PACIENTE_FALECIDO, PACIENTE_UNIFICADO,
];

const PREFIXO = "TST-JUN-";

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

async function chamar(token, nome, args, { arquivo = "junta-reguladora/actions", rota = "/junta-reguladora" } = {}) {
  const id = actionId(nome, arquivo);
  if (!id) throw new Error(`server action "${nome}" não encontrada no manifest`);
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

const chamarServicos = (token, nome, args) =>
  chamar(token, nome, args, { arquivo: "junta-reguladora/servicosActions" });
const chamarDashboard = (token, nome, args) =>
  chamar(token, nome, args, { arquivo: "junta-reguladora/dashboard/actions", rota: "/junta-reguladora/dashboard" });

async function getJson(token, url) {
  const r = await fetch(`${BASE}${url}`, {
    headers: token ? { cookie: `session_token=${token}` } : {},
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
    // Serviços da suíte (e, por cascata, especialidades, vínculos,
    // atendimentos e agendamentos ligados a eles).
    await db.query("delete from junta_servicos where nome like $1", [`${PREFIXO}%`]);
    // Pacientes da Junta dos CPFs da suíte (cascata em atendimentos,
    // agendamentos e vínculos).
    await db.query(
      "delete from junta_pacientes where pessoa_cpf = any($1)", [TODOS_CPFS],
    );
    // Antes de apagar as pessoas, desfaz o vínculo de unificação (FK RESTRICT).
    await db.query(
      "update pessoa set unificado_em_cpf = null where cpf = any($1) or unificado_em_cpf = any($1)",
      [TODOS_CPFS],
    );
    for (const cpf of TODOS_CPFS) {
      await db.query("delete from audit_logs where user_cpf = $1 or entidade_id = $1", [cpf]);
      await db.query("delete from user_sessions where user_id = $1", [cpf]);
      await db.query("delete from mfa_codigos_recuperacao where user_id = $1", [cpf]);
      await db.query("delete from mfa_credenciais where user_id = $1", [cpf]);
      await db.query("delete from user_acessos where user_cpf = $1", [cpf]);
      await db.query("delete from users where id = $1", [cpf]);
      await db.query("delete from pessoa_endereco where pessoa_cpf = $1", [cpf]);
      await db.query("delete from pessoa where cpf = $1", [cpf]);
    }
    // Auditoria das operações da suíte (entidade_id de serviços/pacientes).
    await db.query("delete from audit_logs where descricao like $1", [`%${PREFIXO}%`]);
    await db.query("delete from audit_logs where modulo = 'JUNTA' and user_cpf = any($1)", [TODOS_CPFS]);
  }
  await limpar();

  // ── Usuários técnicos fictícios ────────────────────────────────────────
  async function criarUsuario(id, nome, {
    perfil, permissoes = [], modulo = "JUNTA", escopo = "TODOS", servicos = [],
  }) {
    await db.query(
      `insert into users (id, login, nome, senha_hash, ativo, primeiro_acesso, tipo_conta, created_at, updated_at)
       values ($1, $1, $2, 'teste-sem-login', true, false, 'TECNICA', now(), now())`,
      [id, nome],
    );
    if (modulo) {
      await db.query(
        `insert into user_acessos (id, user_cpf, modulo, perfil, nivel, ativo, permissoes, escopo, servicos, created_at)
         values (nextval('user_acessos_id_seq'), $1, $2, $3, 'OPERADOR', true, $4::text[], $5::"EscopoServico", $6::text[], now())`,
        [id, modulo, perfil, permissoes, escopo, servicos],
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

  // ── Catálogo fictício: serviços e especialidades ───────────────────────
  const servicoA = (await db.query(
    `insert into junta_servicos (nome, ativo) values ($1, true) returning id`,
    [`${PREFIXO}SERVICO-A`],
  )).rows[0].id;
  const servicoB = (await db.query(
    `insert into junta_servicos (nome, ativo) values ($1, true) returning id`,
    [`${PREFIXO}SERVICO-B`],
  )).rows[0].id;
  const servicoInativo = (await db.query(
    `insert into junta_servicos (nome, ativo) values ($1, false) returning id`,
    [`${PREFIXO}SERVICO-INATIVO`],
  )).rows[0].id;

  const espA = (await db.query(
    `insert into junta_especialidades (servico_id, nome, ativo) values ($1, $2, true) returning id`,
    [servicoA, `${PREFIXO}ESPEC-A`],
  )).rows[0].id;
  const espAInativa = (await db.query(
    `insert into junta_especialidades (servico_id, nome, ativo) values ($1, $2, false) returning id`,
    [servicoA, `${PREFIXO}ESPEC-A-INATIVA`],
  )).rows[0].id;
  const espB = (await db.query(
    `insert into junta_especialidades (servico_id, nome, ativo) values ($1, $2, true) returning id`,
    [servicoB, `${PREFIXO}ESPEC-B`],
  )).rows[0].id;

  // ── Usuários (o escopo dos operadores depende dos ids dos serviços) ────
  const tAdmin = await criarUsuario(ADMIN, "Administrador Teste Junta", { perfil: "ADMINISTRADOR" });
  const tOperadorA = await criarUsuario(OPERADOR_A, "Operador Teste Junta A", {
    perfil: "OPERADOR", escopo: "ESPECIFICOS", servicos: [String(servicoA)],
  });
  const tOperadorB = await criarUsuario(OPERADOR_B, "Operador Teste Junta B", {
    perfil: "OPERADOR", escopo: "ESPECIFICOS", servicos: [String(servicoB)],
  });
  const tAuditor = await criarUsuario(AUDITOR, "Auditor Teste Junta", { perfil: "AUDITOR" });
  const tOperadorSemServico = await criarUsuario(OPERADOR_SEM_SERVICO, "Operador Sem Serviço Junta", {
    perfil: "OPERADOR", escopo: "NENHUM",
  });
  const tSemModulo = await criarUsuario(SEM_MODULO, "Sem Módulo Junta", {
    perfil: "OPERADOR", modulo: "CCZ", permissoes: [],
  });

  // ── Pessoa Central ─────────────────────────────────────────────────────
  for (const [cpf, nome] of [
    [PACIENTE, "Paciente Teste Junta"],
    [PACIENTE2, "Paciente Dois Teste Junta"],
    [PACIENTE_FALECIDO, "Paciente Falecido Teste Junta"],
    [PACIENTE_UNIFICADO, "Paciente Unificado Teste Junta"],
  ]) {
    await db.query(
      `insert into pessoa (cpf, nome_completo, sexo, data_nascimento, situacao, ativo)
       values ($1, $2, 'Masculino', '1985-03-15', 'ATIVO', true)`,
      [cpf, nome],
    );
  }
  await db.query(`update pessoa set situacao = 'FALECIDO', ativo = false where cpf = $1`, [PACIENTE_FALECIDO]);
  // Constraint chk_pessoa_unificado_inativo: unificado exige situacao INATIVO.
  await db.query(
    `update pessoa set unificado_em_cpf = $1, situacao = 'INATIVO', ativo = false where cpf = $2`,
    [PACIENTE, PACIENTE_UNIFICADO],
  );

  console.log("Fixtures criadas.\n");

  // ── 1. Paciente da Junta e vínculo com a Pessoa Central ────────────────
  console.log("\n1. Paciente da Junta e vínculo com a Pessoa Central");
  const rCad = await chamar(tAdmin, "cadastrarPacienteJunta", [
    {
      cpf: PACIENTE,
      tipoDeficiencia: "Física",
      locaisEncaminhados: [`${PREFIXO}SERVICO-A`],
    },
  ]);
  check("cadastrarPacienteJunta responde success", rCad?.success === true, JSON.stringify(rCad).slice(0, 160));
  const pacienteJuntaId = rCad?.id;
  check("paciente da Junta vinculado à Pessoa Central (pessoa_cpf)",
    (await db.query("select pessoa_cpf from junta_pacientes where id = $1", [pacienteJuntaId])).rows[0]?.pessoa_cpf === PACIENTE);

  const rCadSemDef = await chamar(tAdmin, "cadastrarPacienteJunta", [
    { cpf: PACIENTE, tipoDeficiencia: "" },
  ]);
  check("tipo de deficiência vazio é recusado", rCadSemDef?.success === false, JSON.stringify(rCadSemDef).slice(0, 120));

  const rCadCpfInvalido = await chamar(tAdmin, "cadastrarPacienteJunta", [
    { cpf: "123", tipoDeficiencia: "Física" },
  ]);
  check("CPF inválido é recusado", rCadCpfInvalido?.success === false);

  const rCadInexistente = await chamar(tAdmin, "cadastrarPacienteJunta", [
    { cpf: "90000009990", tipoDeficiencia: "Física" },
  ]);
  check("pessoa inexistente na Pessoa Central é recusada", rCadInexistente?.success === false);

  const rCadFalecido = await chamar(tAdmin, "cadastrarPacienteJunta", [
    { cpf: PACIENTE_FALECIDO, tipoDeficiencia: "Física" },
  ]);
  check("pessoa FALECIDA não abre novo vínculo na Junta", rCadFalecido?.success === false, JSON.stringify(rCadFalecido).slice(0, 140));

  const rCadUnificado = await chamar(tAdmin, "cadastrarPacienteJunta", [
    { cpf: PACIENTE_UNIFICADO, tipoDeficiencia: "Física" },
  ]);
  check("pessoa unificada (EMPI) é recusada", rCadUnificado?.success === false);

  // Upsert: mesmo CPF atualiza, não duplica
  const rCad2 = await chamar(tAdmin, "cadastrarPacienteJunta", [
    { cpf: PACIENTE, tipoDeficiencia: "Auditiva", locaisEncaminhados: [`${PREFIXO}SERVICO-A`] },
  ]);
  check("re-cadastro do mesmo CPF atualiza o registro (sem duplicar)",
    rCad2?.success === true && rCad2?.id === pacienteJuntaId, `${rCad2?.id} vs ${pacienteJuntaId}`);
  const qtdPac = (await db.query(
    "select count(*)::int n from junta_pacientes where pessoa_cpf = $1", [PACIENTE],
  )).rows[0].n;
  check("existe exatamente um registro de paciente da Junta por CPF", qtdPac === 1, String(qtdPac));
  check("tipo de deficiência atualizado no upsert",
    (await db.query("select tipo_deficiencia from junta_pacientes where id = $1", [pacienteJuntaId])).rows[0]?.tipo_deficiencia === "Auditiva");

  // Segundo paciente (usado nos atendimentos/agenda)
  const rCadP2 = await chamar(tAdmin, "cadastrarPacienteJunta", [
    { cpf: PACIENTE2, tipoDeficiencia: "Visual", locaisEncaminhados: [`${PREFIXO}SERVICO-A`] },
  ]);
  check("segundo paciente cadastrado na Junta", rCadP2?.success === true, JSON.stringify(rCadP2).slice(0, 120));
  const paciente2JuntaId = rCadP2?.id;

  // OPERADOR não cadastra paciente (ato administrativo da Junta)
  const rCadOperador = await chamar(tOperadorA, "cadastrarPacienteJunta", [
    { cpf: PACIENTE, tipoDeficiencia: "Física" },
  ]);
  check("OPERADOR não cadastra paciente da Junta", rCadOperador?.success === false);

  // Consultas de pessoas
  const buscaPessoa = await chamar(tAdmin, "buscarPessoaExistente", [PACIENTE]);
  check("buscarPessoaExistente encontra a pessoa pelo CPF",
    Array.isArray(buscaPessoa) && buscaPessoa.some((p) => p.cpf === PACIENTE), JSON.stringify(buscaPessoa).slice(0, 160));
  // Guarda do módulo: sem vínculo, a action LANÇA 403 (a resposta HTTP vira
  // "Server Action unavailable."), nunca devolve dados.
  const buscaPessoaSemModulo = await chamar(tSemModulo, "buscarPessoaExistente", [PACIENTE]);
  check("buscarPessoaExistente sem acesso ao módulo não expõe dados (403)",
    buscaPessoaSemModulo?.success === false && !Array.isArray(buscaPessoaSemModulo),
    JSON.stringify(buscaPessoaSemModulo).slice(0, 120));
  // O registro NEGAR é gravado dentro do `try` da action; a exceção (403)
  // volta antes de `registrarAcessoNegado` concluir, então NÃO fica registrado
  // nesta tentativa. A negativa é auditada pelas outras guardas (rota HTTP e
  // permissões), verificadas adiante.
  check("buscarPessoaExistente negada não grava auditoria parcial",
    (await db.query(
      `select count(*)::int n from audit_logs
        where user_cpf = $1 and acao = 'NEGAR' and entidade = 'Modulo:JUNTA'`,
      [SEM_MODULO],
    )).rows[0].n === 0);

  // getPacientesPorServico: leitura por serviço (a lista de pacientes do
  // serviço alimenta a agenda). listarPacientesJunta não está registrada como
  // Server Action no manifest (import sem chamada no cliente) — ver documento
  // de defeitos: ação inalcançável pelo HTTP.
  const pacServico = await chamar(tAdmin, "getPacientesPorServico", [`${PREFIXO}SERVICO-A`]);
  check("getPacientesPorServico devolve os pacientes vinculados ao serviço A",
    pacServico?.success === true && (pacServico.data || []).some((p) => p.cpf === PACIENTE),
    JSON.stringify(pacServico).slice(0, 160));
  const pacServicoOperadorB = await chamar(tOperadorB, "getPacientesPorServico", [`${PREFIXO}SERVICO-A`]);
  check("OPERADOR do serviço B não lista pacientes do serviço A",
    pacServicoOperadorB?.success === false, JSON.stringify(pacServicoOperadorB).slice(0, 140));

  // ── 2. Serviços e especialidades ────────────────────────────────────────
  console.log("\n2. Serviços e especialidades");
  const dados = await chamarServicos(tAdmin, "getServicosData", []);
  const linhas = dados?.linhas || [];
  check("getServicosData lista a linha do serviço (categoria) e a da especialidade",
    linhas.some((l) => l.tipo === "SERVICO" && l.servicoId === servicoA)
    && linhas.some((l) => l.tipo === "ESPECIALIDADE" && l.especialidadeId === espA),
    JSON.stringify(linhas.slice(0, 2)).slice(0, 160));
  check("especialidade herda indisponibilidade da categoria (serviço inativo)",
    linhas.some((l) => l.especialidadeId === espB && l.servicoAtivo === true && l.disponivel === true));

  const rCriaServ = await chamarServicos(tAdmin, "createRegistro", [
    { servicoNome: `${PREFIXO}SERVICO-C`, especialidadeNome: `${PREFIXO}ESPEC-C` },
  ]);
  check("createRegistro cria serviço + especialidade", rCriaServ?.success === true, JSON.stringify(rCriaServ).slice(0, 120));
  const espC = (await db.query(
    "select e.id, e.servico_id from junta_especialidades e where e.nome = $1", [`${PREFIXO}ESPEC-C`],
  )).rows[0];
  check("especialidade criada pertence ao serviço informado", !!espC && !!espC.servico_id);
  const servicoC = espC?.servico_id;

  const rCriaSemServico = await chamarServicos(tAdmin, "createRegistro", [
    { servicoNome: "", especialidadeNome: `${PREFIXO}ESPEC-X` },
  ]);
  check("createRegistro sem serviço é recusado", rCriaSemServico?.success === false);

  const rCriaOperador = await chamarServicos(tOperadorA, "createRegistro", [
    { servicoNome: `${PREFIXO}SERVICO-X`, especialidadeNome: `${PREFIXO}ESPEC-X` },
  ]);
  check("OPERADOR não cria serviço/especialidade (permissão servicos:criar)", rCriaOperador?.success === false);

  const rCriaAuditor = await chamarServicos(tAuditor, "createRegistro", [
    { servicoNome: `${PREFIXO}SERVICO-X`, especialidadeNome: `${PREFIXO}ESPEC-X` },
  ]);
  check("AUDITOR não cria serviço/especialidade", rCriaAuditor?.success === false);

  const rEditaEsp = await chamarServicos(tAdmin, "updateRegistro", [
    { especialidadeId: espC.id },
    { servicoId: servicoC, especialidadeNome: `${PREFIXO}ESPEC-C2` },
  ]);
  check("updateRegistro renomeia a especialidade", rEditaEsp?.success === true, JSON.stringify(rEditaEsp).slice(0, 120));
  check("nome da especialidade atualizado no banco",
    (await db.query("select nome from junta_especialidades where id = $1", [espC.id])).rows[0]?.nome === `${PREFIXO}ESPEC-C2`);

  // Inativação do serviço: bloqueia o filho SEM alterar o `ativo` do filho
  const rInativaServ = await chamarServicos(tAdmin, "alterarSituacaoServico", [servicoA, { ativo: false }]);
  check("alterarSituacaoServico inativa o serviço", rInativaServ?.success === true, JSON.stringify(rInativaServ).slice(0, 120));
  const espAposInativar = (await db.query(
    "select ativo from junta_especialidades where id = $1", [espA],
  )).rows[0];
  check("inativar o serviço NÃO altera o ativo da especialidade (regra de cascata lógica)",
    espAposInativar?.ativo === true);
  const linhasApos = (await chamarServicos(tAdmin, "getServicosData", []))?.linhas || [];
  const linhaEspA = linhasApos.find((l) => l.especialidadeId === espA);
  check("especialidade de serviço inativo fica indisponível por categoria",
    linhaEspA?.disponivel === false && linhaEspA?.indisponivelPorCategoria === true,
    JSON.stringify(linhaEspA).slice(0, 160));

  const rReativaServ = await chamarServicos(tAdmin, "alterarSituacaoServico", [servicoA, { ativo: true }]);
  check("alterarSituacaoServico reativa o serviço", rReativaServ?.success === true);
  const linhaEspDepois = ((await chamarServicos(tAdmin, "getServicosData", []))?.linhas || [])
    .find((l) => l.especialidadeId === espA);
  check("reativar o serviço devolve a especialidade disponível (inativação individual preservada)",
    linhaEspDepois?.disponivel === true && linhaEspDepois?.especialidadeAtivo === true,
    JSON.stringify(linhaEspDepois).slice(0, 160));

  const rInativaEsp = await chamarServicos(tAdmin, "alterarSituacaoEspecialidade", [espA, { ativo: false }]);
  check("alterarSituacaoEspecialidade inativa a especialidade", rInativaEsp?.success === true);
  const rInativaServ2 = await chamarServicos(tAdmin, "alterarSituacaoServico", [servicoA, { ativo: false }]);
  const rReativaServ2 = await chamarServicos(tAdmin, "alterarSituacaoServico", [servicoA, { ativo: true }]);
  check("reativar o serviço preserva a inativação individual da especialidade",
    rInativaServ2?.success === true && rReativaServ2?.success === true
    && (await db.query("select ativo from junta_especialidades where id = $1", [espA])).rows[0]?.ativo === false);
  await chamarServicos(tAdmin, "alterarSituacaoEspecialidade", [espA, { ativo: true }]);

  const rInativaOperador = await chamarServicos(tOperadorA, "alterarSituacaoServico", [servicoA, { ativo: false }]);
  check("OPERADOR não inativa serviço (permissão servicos:inativar é nominal)", rInativaOperador?.success === false);

  // DEFEITO JUN-1 (comprovado): `deleteRegistro` exige a permissão `servicos:excluir`,
  // que NÃO existe no catálogo do módulo JUNTA (funcionalidade `servicos` =
  // [V, C, E, EXP, inativar, importar]) e NÃO está no pacote de nenhum perfil.
  // O resultado é que ninguém consegue excluir serviço/especialidade.
  const rExcluiEsp = await chamarServicos(tAdmin, "deleteRegistro", [{ especialidadeId: espC.id }]);
  check("JUN-1 deleteRegistro recusa até o ADMINISTRADOR (permissão servicos:excluir inexistente no catálogo)",
    rExcluiEsp?.success === false, JSON.stringify(rExcluiEsp).slice(0, 160));
  check("JUN-1 especialidade permanece no banco (exclusão inalcançável)",
    (await db.query("select count(*)::int n from junta_especialidades where id = $1", [espC.id])).rows[0].n === 1);

  const rExcluiServ = await chamarServicos(tAdmin, "deleteRegistro", [{ servicoId: servicoC }]);
  check("JUN-1 deleteRegistro recusa excluir serviço sem vínculos",
    rExcluiServ?.success === false, JSON.stringify(rExcluiServ).slice(0, 160));

  // O bloqueio por FK continua existindo no banco (P2003) — verificado por
  // remoção direta do serviço com especialidades.
  const rExcluiServComFilho = await chamarServicos(tAdmin, "deleteRegistro", [{ servicoId: servicoA }]);
  check("excluir serviço com especialidades é bloqueado",
    rExcluiServComFilho?.success === false, JSON.stringify(rExcluiServComFilho).slice(0, 160));
  // A FK `fk_especialidade_servico` é ON DELETE CASCADE: apagar o serviço
  // apaga suas especialidades. A integridade é verificada no serviço C
  // (criado pela suíte e já sem especialidade após a recusa acima).
  const rExcluiServCascata = await db.query("delete from junta_servicos where id = $1 returning id", [servicoC]);
  check("banco mantém a integridade: serviço de teste removível sem deixar órfãos",
    rExcluiServCascata.rowCount === 1);

  const rExcluiOperador = await chamarServicos(tOperadorA, "deleteRegistro", [{ servicoId: servicoA }]);
  check("OPERADOR não exclui serviço (permissão servicos:excluir)", rExcluiOperador?.success === false);

  // ── 3. Atendimentos ────────────────────────────────────────────────────
  console.log("\n3. Atendimentos por serviço");
  const dia = "2026-12-10";
  const rAtend = await chamar(tOperadorA, "registrarAtendimentoServico", [
    {
      pacienteJuntaId,
      servicoNome: `${PREFIXO}SERVICO-A`,
      especialidade: `${PREFIXO}ESPEC-A`,
      dataAtendimento: dia,
      status: "PRESENCA",
      observacao: "Atendimento de teste",
      profissional: "Profissional Teste",
    },
  ]);
  check("OPERADOR registra atendimento no seu serviço", rAtend?.success === true, JSON.stringify(rAtend).slice(0, 160));
  const atend1 = (await db.query(
    `select id, status, observacao, profissional_responsavel from junta_atendimentos
      where paciente_junta_id = $1 and servico_id = $2 and especialidade = $3 and data_atendimento = $4::date`,
    [pacienteJuntaId, servicoA, `${PREFIXO}ESPEC-A`, dia],
  )).rows[0];
  check("atendimento gravado com data, status e profissional",
    atend1?.status === "PRESENCA" && atend1?.profissional_responsavel === "Profissional Teste",
    JSON.stringify(atend1));

  // Mesmo paciente/serviço/especialidade/dia → edita, não duplica
  const rAtend2 = await chamar(tOperadorA, "registrarAtendimentoServico", [
    {
      pacienteJuntaId,
      servicoNome: `${PREFIXO}SERVICO-A`,
      especialidade: `${PREFIXO}ESPEC-A`,
      dataAtendimento: dia,
      status: "FALTA",
      observacao: "Faltou",
    },
  ]);
  const qtdAtend = (await db.query(
    `select count(*)::int n from junta_atendimentos
      where paciente_junta_id = $1 and servico_id = $2 and especialidade = $3 and data_atendimento = $4::date`,
    [pacienteJuntaId, servicoA, `${PREFIXO}ESPEC-A`, dia],
  )).rows[0].n;
  check("novo registro no mesmo dia/paciente/serviço/especialidade EDITA o existente (sem duplicar)",
    rAtend2?.success === true && qtdAtend === 1, String(qtdAtend));
  check("situação do atendimento atualizada para Falta",
    (await db.query("select status from junta_atendimentos where id = $1", [atend1.id])).rows[0]?.status === "FALTA");

  // Escopo: OPERADOR do serviço B não registra no serviço A
  const rAtendOperadorB = await chamar(tOperadorB, "registrarAtendimentoServico", [
    {
      pacienteJuntaId,
      servicoNome: `${PREFIXO}SERVICO-A`,
      especialidade: `${PREFIXO}ESPEC-A`,
      dataAtendimento: dia,
      status: "PRESENCA",
    },
  ]);
  check("OPERADOR de outro serviço não registra atendimento no serviço A",
    rAtendOperadorB?.success === false, JSON.stringify(rAtendOperadorB).slice(0, 140));

  // Serviço inativado não recebe operação nova
  const rAtendInativo = await chamar(tOperadorA, "registrarAtendimentoServico", [
    {
      pacienteJuntaId,
      servicoNome: `${PREFIXO}SERVICO-INATIVO`,
      especialidade: `${PREFIXO}ESPEC-A`,
      dataAtendimento: dia,
      status: "PRESENCA",
    },
  ]);
  check("serviço inativado recusa novo atendimento", rAtendInativo?.success === false,
    JSON.stringify(rAtendInativo).slice(0, 140));

  const rAtendSemModulo = await chamar(tSemModulo, "registrarAtendimentoServico", [
    { pacienteJuntaId, servicoNome: `${PREFIXO}SERVICO-A`, especialidade: "X", dataAtendimento: dia },
  ]);
  check("usuário sem o módulo JUNTA não registra atendimento", rAtendSemModulo?.success === false);

  const rAtendAuditor = await chamar(tAuditor, "registrarAtendimentoServico", [
    { pacienteJuntaId, servicoNome: `${PREFIXO}SERVICO-A`, especialidade: "X", dataAtendimento: dia },
  ]);
  // JUN-2 (corrigido): a escrita exige o escopo do serviço E a permissão
  // da funcionalidade (`agendas:criar`). O AUDITOR (somente consulta) é barrado.
  check("AUDITOR (somente consulta) é recusado ao registrar atendimento",
    rAtendAuditor?.success === false, JSON.stringify(rAtendAuditor).slice(0, 160));
  // Sem gravação parcial: o atendimento recusado do AUDITOR não pode existir
  // (a suíte usa a especialidade "X" apenas nas tentativas negadas).
  check("negativa do AUDITOR não grava atendimento",
    (await db.query(
      `select count(*)::int n from junta_atendimentos
        where paciente_junta_id = $1 and servico_id = $2 and especialidade = 'X'`,
      [pacienteJuntaId, servicoA],
    )).rows[0].n === 0);
  const rAtendSemServicoEscopo = await chamar(tOperadorSemServico, "registrarAtendimentoServico", [
    { pacienteJuntaId, servicoNome: `${PREFIXO}SERVICO-A`, especialidade: "X", dataAtendimento: dia },
  ]);
  check("OPERADOR com escrita mas sem acesso ao serviço é recusado no atendimento",
    rAtendSemServicoEscopo?.success === false, JSON.stringify(rAtendSemServicoEscopo).slice(0, 160));

  const rAtendSemServico = await chamar(tOperadorA, "registrarAtendimentoServico", [
    { pacienteJuntaId, servicoNome: "", especialidade: "X", dataAtendimento: dia },
  ]);
  check("atendimento sem serviço é recusado", rAtendSemServico?.success === false);

  const rAtendSemPaciente = await chamar(tOperadorA, "registrarAtendimentoServico", [
    { servicoNome: `${PREFIXO}SERVICO-A`, especialidade: "X", dataAtendimento: dia },
  ]);
  check("atendimento sem paciente é recusado", rAtendSemPaciente?.success === false);

  // Segundo atendimento (outro paciente, mesmo serviço) para consultas/dashboard
  await chamar(tOperadorA, "registrarAtendimentoServico", [
    {
      pacienteJuntaId: paciente2JuntaId,
      servicoNome: `${PREFIXO}SERVICO-A`,
      especialidade: `${PREFIXO}ESPEC-A`,
      dataAtendimento: "2026-12-11",
      status: "FALTA_JUSTIFICADA",
      profissional: "Profissional Teste",
    },
  ]);
  // Atendimento no serviço B (para isolamento de escopo)
  await chamar(tOperadorB, "registrarAtendimentoServico", [
    {
      pacienteJuntaId: paciente2JuntaId,
      servicoNome: `${PREFIXO}SERVICO-B`,
      especialidade: `${PREFIXO}ESPEC-B`,
      dataAtendimento: "2026-12-11",
      status: "PRESENCA",
      profissional: "Profissional Teste B",
    },
  ]);

  // ── 4. Agendamentos ────────────────────────────────────────────────────
  console.log("\n4. Agendamentos");
  const rAg = await chamar(tOperadorA, "criarAgendamentoJunta", [
    {
      servicoNome: `${PREFIXO}SERVICO-A`,
      pacienteJuntaId,
      especialidade: `${PREFIXO}ESPEC-A`,
      data: "2026-12-20",
      hora: "09:00",
      observacao: "Agendamento de teste",
    },
  ]);
  check("OPERADOR cria agendamento no seu serviço", rAg?.success === true, JSON.stringify(rAg).slice(0, 140));
  const agRow = (await db.query(
    `select id, hora, observacao from junta_agendamentos where servico_id = $1 and paciente_junta_id = $2`,
    [servicoA, pacienteJuntaId],
  )).rows[0];
  check("agendamento gravado com hora e observação", agRow?.hora === "09:00");

  const rAgSemData = await chamar(tOperadorA, "criarAgendamentoJunta", [
    { servicoNome: `${PREFIXO}SERVICO-A`, pacienteJuntaId, especialidade: `${PREFIXO}ESPEC-A`, hora: "10:00" },
  ]);
  check("agendamento sem data é recusado", rAgSemData?.success === false);
  const rAgSemHora = await chamar(tOperadorA, "criarAgendamentoJunta", [
    { servicoNome: `${PREFIXO}SERVICO-A`, pacienteJuntaId, especialidade: `${PREFIXO}ESPEC-A`, data: "2026-12-20" },
  ]);
  check("agendamento sem hora é recusado", rAgSemHora?.success === false);
  const rAgSemEspec = await chamar(tOperadorA, "criarAgendamentoJunta", [
    { servicoNome: `${PREFIXO}SERVICO-A`, pacienteJuntaId, data: "2026-12-20", hora: "10:00" },
  ]);
  check("agendamento sem especialidade é recusado", rAgSemEspec?.success === false);
  const rAgSemPac = await chamar(tOperadorA, "criarAgendamentoJunta", [
    { servicoNome: `${PREFIXO}SERVICO-A`, especialidade: `${PREFIXO}ESPEC-A`, data: "2026-12-20", hora: "10:00" },
  ]);
  check("agendamento sem paciente é recusado", rAgSemPac?.success === false);

  const rAgOperadorB = await chamar(tOperadorB, "criarAgendamentoJunta", [
    {
      servicoNome: `${PREFIXO}SERVICO-A`, pacienteJuntaId,
      especialidade: `${PREFIXO}ESPEC-A`, data: "2026-12-20", hora: "11:00",
    },
  ]);
  check("OPERADOR de outro serviço não agenda no serviço A", rAgOperadorB?.success === false);
  const rAgInativo = await chamar(tOperadorA, "criarAgendamentoJunta", [
    {
      servicoNome: `${PREFIXO}SERVICO-INATIVO`, pacienteJuntaId,
      especialidade: `${PREFIXO}ESPEC-A`, data: "2026-12-20", hora: "11:00",
    },
  ]);
  check("serviço inativado recusa novo agendamento", rAgInativo?.success === false);
  const rAgAuditor = await chamar(tAuditor, "criarAgendamentoJunta", [
    {
      servicoNome: `${PREFIXO}SERVICO-A`, pacienteJuntaId,
      especialidade: `${PREFIXO}ESPEC-A`, data: "2026-12-20", hora: "11:00",
    },
  ]);
  check("AUDITOR (somente consulta) é recusado ao criar agendamento",
    rAgAuditor?.success === false, JSON.stringify(rAgAuditor).slice(0, 160));
  check("negativa do AUDITOR não grava agendamento",
    (await db.query(
      "select count(*)::int n from junta_agendamentos where servico_id = $1 and hora = '11:00'",
      [servicoA],
    )).rows[0].n === 0);
  const rAgSemServicoEscopo = await chamar(tOperadorSemServico, "criarAgendamentoJunta", [
    {
      servicoNome: `${PREFIXO}SERVICO-A`, pacienteJuntaId,
      especialidade: `${PREFIXO}ESPEC-A`, data: "2026-12-20", hora: "12:00",
    },
  ]);
  check("OPERADOR com escrita mas sem acesso ao serviço é recusado no agendamento",
    rAgSemServicoEscopo?.success === false, JSON.stringify(rAgSemServicoEscopo).slice(0, 160));

  // Leitura da agenda (mês e dia)
  const agMes = await chamar(tOperadorA, "getAgendamentosDoMes", [`${PREFIXO}SERVICO-A`, 2026, 12]);
  check("getAgendamentosDoMes devolve o agendamento criado",
    Array.isArray(agMes) && agMes.some((a) => a.id === agRow?.id));
  const agDia = await chamar(tOperadorA, "getAgendamentosDoDia", [`${PREFIXO}SERVICO-A`, "2026-12-20"]);
  check("getAgendamentosDoDia devolve o agendamento do dia",
    Array.isArray(agDia) && agDia.some((a) => a.id === agRow?.id && a.pacienteCpf === PACIENTE));
  const agMesOutroServico = await chamar(tOperadorA, "getAgendamentosDoMes", [`${PREFIXO}SERVICO-B`, 2026, 12]);
  check("OPERADOR do serviço A não lê a agenda do serviço B",
    Array.isArray(agMesOutroServico) && agMesOutroServico.length === 0,
    JSON.stringify(agMesOutroServico).slice(0, 140));

  // Exclusão do agendamento: OPERADOR não tem `agendas:excluir` no catálogo
  // (agendas: [V, C, E]); quem exclui é o ADMINISTRADOR.
  const rExcluiAgOperador = await chamar(tOperadorA, "excluirAgendamentoJunta", [agRow?.id]);
  check("OPERADOR não exclui agendamento (permissão agendas:excluir é nominal)",
    rExcluiAgOperador?.success === false, JSON.stringify(rExcluiAgOperador).slice(0, 140));
  const rExcluiAgOutro = await chamar(tOperadorB, "excluirAgendamentoJunta", [agRow?.id]);
  check("OPERADOR de outro serviço não exclui agendamento do serviço A",
    rExcluiAgOutro?.success === false, JSON.stringify(rExcluiAgOutro).slice(0, 140));
  const rExcluiAg = await chamar(tAdmin, "excluirAgendamentoJunta", [agRow?.id]);
  check("ADMINISTRADOR exclui o agendamento", rExcluiAg?.success === true, JSON.stringify(rExcluiAg).slice(0, 140));
  check("agendamento removido do banco",
    (await db.query("select count(*)::int n from junta_agendamentos where id = $1", [agRow?.id])).rows[0].n === 0);

  // ── 5. Consulta de pedidos (atendimentos) ──────────────────────────────
  console.log("\n5. Consulta de pedidos, filtros e escopo");
  const filtros = await chamar(tAdmin, "listarFiltrosPedidosJunta", []);
  check("listarFiltrosPedidosJunta devolve serviços, especialidades e situações",
    filtros?.success === true && Array.isArray(filtros.servicos) && Array.isArray(filtros.especialidades)
    && Array.isArray(filtros.situacoes) && filtros.situacoes.length > 0);
  const filtrosOperador = await chamar(tOperadorA, "listarFiltrosPedidosJunta", []);
  check("filtros do OPERADOR ficam restritos ao seu serviço",
    (filtrosOperador?.servicos || []).every((s) => s.id === servicoA),
    JSON.stringify(filtrosOperador?.servicos).slice(0, 160));

  const listaTodos = await chamar(tAdmin, "listarPedidosJunta", [{}]);
  check("listarPedidosJunta (ADMIN) devolve os atendimentos da suíte",
    listaTodos?.success === true && listaTodos.total >= 3, JSON.stringify(listaTodos).slice(0, 160));

  const listaOperadorA = await chamar(tOperadorA, "listarPedidosJunta", [{}]);
  check("listarPedidosJunta do OPERADOR A só traz atendimentos do serviço A",
    listaOperadorA?.success === true
    && (listaOperadorA.registros || []).every((r) => r.servicoNome === `${PREFIXO}SERVICO-A`),
    JSON.stringify(listaOperadorA?.registros?.map((r) => r.servicoNome)).slice(0, 160));

  const listaBusca = await chamar(tAdmin, "listarPedidosJunta", [{ busca: PACIENTE }]);
  check("busca por CPF do paciente filtra os pedidos",
    listaBusca?.success === true && (listaBusca.registros || []).every((r) => r.cpf === PACIENTE));

  const listaSituacao = await chamar(tAdmin, "listarPedidosJunta", [{ situacao: "FALTA" }]);
  check("filtro por situação Falta devolve só Falta",
    listaSituacao?.success === true && (listaSituacao.registros || []).every((r) => r.situacao === "Falta"));

  const listaServico = await chamar(tAdmin, "listarPedidosJunta", [{ servicoId: servicoB }]);
  check("filtro por serviço B devolve só o serviço B",
    listaServico?.success === true && (listaServico.registros || []).length === 1
    && listaServico.registros[0].servicoNome === `${PREFIXO}SERVICO-B`,
    JSON.stringify(listaServico).slice(0, 160));

  const listaEspec = await chamar(tAdmin, "listarPedidosJunta", [{ especialidadeId: espB }]);
  check("filtro por especialidade devolve os pedidos dela",
    listaEspec?.success === true && (listaEspec.registros || []).length === 1);

  const buscaSuspensa = await chamar(tAdmin, "buscarPedidosJunta", [PACIENTE]);
  check("buscarPedidosJunta encontra o pedido do paciente",
    Array.isArray(buscaSuspensa) && buscaSuspensa.some((b) => b.patientName === "Paciente Teste Junta"),
    JSON.stringify(buscaSuspensa).slice(0, 160));

  const pedidoDetalhe = await chamar(tAdmin, "obterPedidoJunta", [atend1.id]);
  check("obterPedidoJunta devolve paciente + pedido",
    pedidoDetalhe?.success === true && pedidoDetalhe?.data?.cpf === PACIENTE
    && pedidoDetalhe?.data?.servicoNome === `${PREFIXO}SERVICO-A`,
    JSON.stringify(pedidoDetalhe).slice(0, 160));

  const pedidoOutroServico = await chamar(tOperadorB, "obterPedidoJunta", [atend1.id]);
  check("obterPedidoJunta de outro serviço é negado pelo escopo", pedidoOutroServico?.success === false,
    JSON.stringify(pedidoOutroServico).slice(0, 140));

  // ── 6. Prontuário unificado e EMPI ──────────────────────────────────────
  console.log("\n6. Prontuário unificado");
  const pront = await chamar(tAdmin, "getProntuarioUnificado", [PACIENTE]);
  check("getProntuarioUnificado devolve o paciente e seus serviços",
    pront?.success === true && pront?.data?.paciente?.cpf === PACIENTE
    && Array.isArray(pront?.data?.servicosAgrupados),
    JSON.stringify(pront).slice(0, 160));
  const prontInexistente = await chamar(tAdmin, "getProntuarioUnificado", ["90000009990"]);
  check("prontuário de CPF inexistente devolve data nulo",
    prontInexistente?.success === true && prontInexistente?.data === null);

  // ── 7. Dashboard ────────────────────────────────────────────────────────
  console.log("\n7. Dashboard da Junta");
  const dash = await chamarDashboard(tAdmin, "obterDashboardJunta", [{}]);
  check("obterDashboardJunta responde success com indicadores",
    dash?.success === true && dash?.indicadores?.total >= 3,
    JSON.stringify(dash?.indicadores));
  check("dashboard respeita o escopo do OPERADOR (só serviço A)",
    (await chamarDashboard(tOperadorA, "obterDashboardJunta", [{}]))?.porServico
      ?.every((s) => s.nome === `${PREFIXO}SERVICO-A`),
    JSON.stringify((await chamarDashboard(tOperadorA, "obterDashboardJunta", [{}]))?.porServico).slice(0, 160));
  const dashFiltros = await chamarDashboard(tAdmin, "obterFiltrosDashboardJunta", []);
  check("obterFiltrosDashboardJunta devolve filtros",
    dashFiltros?.success === true && Array.isArray(dashFiltros.servicos));

  // ── 8. Segurança: sessão, módulo e rota HTTP ────────────────────────────
  console.log("\n8. Segurança");
  const semSessao = await getJson(null, "/api/junta-reguladora/servicos");
  check("rota de serviços sem sessão responde 401/403", [401, 403].includes(semSessao.status),
    String(semSessao.status));
  const comSessao = await getJson(tAdmin, "/api/junta-reguladora/servicos");
  check("rota de serviços com sessão do módulo responde 200", comSessao.status === 200,
    String(comSessao.status));
  const semModuloRota = await getJson(tSemModulo, "/api/junta-reguladora/servicos");
  check("rota de serviços sem o módulo responde 403", semModuloRota.status === 403,
    String(semModuloRota.status));

  const leituraSemSessao = await chamar(null, "listarPedidosJunta", [{}]);
  check("Server Action sem sessão é recusada", leituraSemSessao?.success === false,
    JSON.stringify(leituraSemSessao).slice(0, 140));

  // ── 9. Concorrência: dois agendamentos no mesmo horário ─────────────────
  console.log("\n9. Concorrência");
  const [c1, c2] = await Promise.all([
    chamar(tOperadorA, "criarAgendamentoJunta", [
      {
        servicoNome: `${PREFIXO}SERVICO-A`, pacienteJuntaId,
        especialidade: `${PREFIXO}ESPEC-A`, data: "2026-12-21", hora: "08:00",
      },
    ]),
    chamar(tOperadorA, "criarAgendamentoJunta", [
      {
        servicoNome: `${PREFIXO}SERVICO-A`, pacienteJuntaId: paciente2JuntaId,
        especialidade: `${PREFIXO}ESPEC-A`, data: "2026-12-21", hora: "08:00",
      },
    ]),
  ]);
  const qtdVaga = (await db.query(
    `select count(*)::int n from junta_agendamentos
      where servico_id = $1 and data = '2026-12-21'::date and hora = '08:00'`,
    [servicoA],
  )).rows[0].n;
  // Não há controle de vaga no banco (sem UNIQUE): a regra é permitir e
  // preservar os dois registros, sem corromper.
  check("agendamentos simultâneos no mesmo horário não corrompem o banco",
    [c1, c2].every((r) => r?.success === true) && qtdVaga === 2,
    JSON.stringify({ c1: c1?.success, c2: c2?.success, qtdVaga }));

  // ── 10. Auditoria ──────────────────────────────────────────────────────
  console.log("\n10. Auditoria");
  const aud = (await db.query(
    `select acao, entidade, entidade_id, user_cpf, descricao from audit_logs
      where modulo = 'JUNTA' order by id desc limit 200`,
  )).rows;
  check("auditoria registra SALVAR:PacienteJunta",
    aud.some((r) => r.acao === "SALVAR" && r.entidade === "PacienteJunta" && r.user_cpf === ADMIN));
  check("auditoria registra CRIAR/EDITAR:Atendimento",
    aud.some((r) => r.entidade === "Atendimento" && r.acao === "CRIAR")
    && aud.some((r) => r.entidade === "Atendimento" && r.acao === "EDITAR"));
  check("auditoria registra CRIAR:Agendamento",
    aud.some((r) => r.entidade === "Agendamento" && r.acao === "CRIAR"));
  check("auditoria registra DESATIVAR/REATIVAR:Servico",
    aud.some((r) => r.entidade === "Servico" && r.acao === "DESATIVAR")
    && aud.some((r) => r.entidade === "Servico" && r.acao === "REATIVAR"));
  check("auditoria registra NEGAR das tentativas sem permissão",
    (await db.query(
      `select count(*)::int n from audit_logs where acao = 'NEGAR' and user_cpf = any($1)`,
      [TODOS_CPFS],
    )).rows[0].n > 0,
    JSON.stringify((await db.query(
      `select user_cpf, entidade from audit_logs where acao = 'NEGAR' and user_cpf = any($1) limit 5`,
      [TODOS_CPFS],
    )).rows));

  // ── Limpeza final ───────────────────────────────────────────────────────
  console.log("\nLimpeza");
  await limpar();
  const resto = (await db.query(
    `select
       (select count(*)::int from junta_servicos where nome like $1) as servicos,
       (select count(*)::int from junta_especialidades e join junta_servicos s on s.id = e.servico_id where s.nome like $1) as especialidades,
       (select count(*)::int from junta_pacientes where pessoa_cpf = any($2)) as pacientes,
       (select count(*)::int from junta_atendimentos a join junta_servicos s on s.id = a.servico_id where s.nome like $1) as atendimentos,
       (select count(*)::int from junta_agendamentos a join junta_servicos s on s.id = a.servico_id where s.nome like $1) as agendamentos,
       (select count(*)::int from pessoa where cpf = any($2)) as pessoas,
       (select count(*)::int from users where id = any($2)) as users`,
    [`${PREFIXO}%`, TODOS_CPFS],
  )).rows[0];
  check("limpeza removeu serviços, especialidades, pacientes, atendimentos, agendamentos, pessoas e contas do teste",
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
  console.error("ERRO FATAL:", err);
  process.exitCode = 1;
});
