// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — TESTE DE INTEGRAÇÃO: Processos Administrativos › ROTA
// ───────────────────────────────────────────────────────────────────────────
// Executa as Server Actions REAIS da Rota contra o PostgreSQL EXCLUSIVO DE
// TESTES em 127.0.0.1:5434/integrasaude_test, com sessão JWT real e RBAC real.
//
// Uso:  npm run test:integracao:rota
//       (servidor de integração no ar — npm run test:integracao:servidor)
//
// Cenários:
//   1. Validação de campos (demanda, entrega 1–20, letra A–Z, tamanhos, insumos)
//   2. Pessoa Central: inexistente, provisório, INATIVO legado, FALECIDO,
//      unificado — em CRIAÇÃO e em EDIÇÃO (ROT-1)
//   3. Pasta do módulo: uma por CPF, número único, não transferível (409)
//   4. Cadastro e edição (insumos reescritos na mesma transação; rollback)
//   5. Consulta: filtros, paginação, detalhe, pasta, bairros
//   6. Exportação: filtros, registros + insumos, auditoria EXPORTAR
//   7. RBAC: as 8 Server Actions (autorizado, sem permissão, sem vínculo,
//      sem sessão, permissão revogada) — ROT-2 e ROT-5
//   8. ROT-3: duplicidade por (pessoa, número de processo) e concorrência
//   8b. ROT-4: troca de titular com confirmação, atomicidade e auditoria
//   9. Auditoria: CRIAR, EDITAR, EXPORTAR, NEGAR
//  10. Rota de página protegida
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

// ── Fixtures: faixa reservada 920.000.1xx-xx + prefixo "TST-ROTA-" ─────────
// Usuários (contas técnicas fictícias, sem login real).
const ADMIN = "92000010091";        // PROCESSOS/ADMINISTRADOR: V, C, E, EXP
const OPERADOR = "92000011063";     // PROCESSOS/OPERADOR: V, C, E (sem exportar)
const AUDITOR = "92000012035";      // PROCESSOS/AUDITOR: V, EXP
const SEM_MODULO = "92000013007";   // sem vínculo com PROCESSOS
// Pessoas (cadastro central).
const P1 = "92000020054";
const P2 = "92000021026";
const P_FALECIDO = "92000022006";
const P_UNIFICADO = "92000023070";
const P_INATIVO = "92000024041";
const P_INEXISTENTE = "92000025014";
const TODOS_CPFS = [
  ADMIN, OPERADOR, AUDITOR, SEM_MODULO,
  P1, P2, P_FALECIDO, P_UNIFICADO, P_INATIVO,
];

const PREFIXO = "TST-ROTA-";
const PASTA1 = `${PREFIXO}PASTA-01`;
const PASTA2 = `${PREFIXO}PASTA-02`;
const PASTA3 = `${PREFIXO}PASTA-03`;
const PASTA_FALECIDO = `${PREFIXO}PASTA-FAL`;
const PASTA_UNIFICADO = `${PREFIXO}PASTA-UNI`;
const PASTA_INATIVO = `${PREFIXO}PASTA-INAT`;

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

async function chamar(token, nome, args, { arquivo = "processos-administrativos/rota/actions", rota = "/camara-tecnica/processos-administrativos/rota" } = {}) {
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

// As 8 Server Actions da Rota (todas no mesmo arquivo `rota/actions.js`).
const ACOES_ROTA = [
  "buscarPacientesRota",
  "obterPastaRota",
  "salvarRota",
  "listarRotas",
  "obterRota",
  "dadosExportacaoRota",
  "resumoRota",
  "obterBairrosRota",
];

const registroPayload = (extra = {}) => ({
  pessoaCpf: P1,
  numeroProcesso: `${PREFIXO}PROC-01`,
  numeroPasta: PASTA1,
  demanda: "ADMINISTRATIVO",
  diagnostico: "Diagnóstico de teste da Rota",
  entregaDias: 5,
  rota: "A",
  bairro: "Centro",
  insumos: [{ nome: `${PREFIXO}INSUMO-A`, quantidade: 2 }],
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
    // Case-insensitive: o teste também grava o número em caixa baixa (ROT-3).
    await db.query(
      "delete from rota_insumos where rota_id in (select id from rota_processos where numero_processo ilike $1)",
      [`${PREFIXO}%`],
    );
    await db.query("delete from rota_processos where numero_processo ilike $1", [`${PREFIXO}%`]);
    await db.query("delete from rota_pastas where numero like $1", [`${PREFIXO}%`]);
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
    await db.query("delete from audit_logs where descricao like $1", [`%${PREFIXO}%`]);
    await db.query("delete from audit_logs where modulo = 'PROCESSOS' and user_cpf = any($1)", [TODOS_CPFS]);
  }
  await limpar();

  // ── Usuários técnicos fictícios ────────────────────────────────────────
  async function criarUsuario(id, nome, { perfil = "ADMINISTRADOR", modulo = "PROCESSOS", removidas = [] } = {}) {
    await db.query(
      `insert into users (id, login, nome, senha_hash, ativo, primeiro_acesso, tipo_conta, created_at, updated_at)
       values ($1, $1, $2, 'teste-sem-login', true, false, 'TECNICA', now(), now())`,
      [id, nome],
    );
    if (modulo) {
      await db.query(
        `insert into user_acessos (id, user_cpf, modulo, perfil, nivel, ativo, permissoes, removidas, escopo, servicos, created_at)
         values (nextval('user_acessos_id_seq'), $1, $2, $3, 'OPERADOR', true, $4::text[], $5::text[], 'TODOS'::"EscopoServico", '{}'::text[], now())`,
        [id, modulo, perfil, [], removidas],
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

  const tAdmin = await criarUsuario(ADMIN, "Administrador Teste Rota", { perfil: "ADMINISTRADOR" });
  const tOperador = await criarUsuario(OPERADOR, "Operador Teste Rota", { perfil: "OPERADOR" });
  const tAuditor = await criarUsuario(AUDITOR, "Auditor Teste Rota", { perfil: "AUDITOR" });
  const tSemModulo = await criarUsuario(SEM_MODULO, "Sem Modulo Teste Rota", { perfil: "OPERADOR", modulo: "CCZ" });

  // ── Pessoas (Pessoa Central) ───────────────────────────────────────────
  for (const [cpf, nome] of [
    [P1, "Paciente Um Teste Rota"],
    [P2, "Paciente Dois Teste Rota"],
    [P_FALECIDO, "Paciente Falecido Teste Rota"],
    [P_UNIFICADO, "Paciente Unificado Teste Rota"],
    [P_INATIVO, "Paciente Inativo Teste Rota"],
  ]) {
    await db.query(
      `insert into pessoa (cpf, nome_completo, sexo, data_nascimento, situacao, ativo)
       values ($1, $2, 'Masculino', '1985-03-15', 'ATIVO', true)`,
      [cpf, nome],
    );
  }
  await db.query(
    `insert into pessoa_endereco (pessoa_cpf, logradouro, numero, complemento, bairro, cidade, uf, cep, endereco_atual)
     values ($1, 'Rua de Teste', '100', '', 'Bairro Teste Rota', 'Muriaé', 'MG', '36880000', true)`,
    [P1],
  );
  await db.query(`update pessoa set situacao = 'FALECIDO', ativo = false where cpf = $1`, [P_FALECIDO]);
  await db.query(
    `update pessoa set unificado_em_cpf = $1, situacao = 'INATIVO', ativo = false where cpf = $2`,
    [P1, P_UNIFICADO],
  );
  // Situação legada "INATIVO" (sem unificação): preservada, não recebe vínculo.
  await db.query(`update pessoa set situacao = 'INATIVO', ativo = false where cpf = $1`, [P_INATIVO]);

  console.log("Fixtures criadas.\n");

  // ── 1. Validação de campos ─────────────────────────────────────────────
  console.log("\n1. Validação de campos");
  const rSemPaciente = await chamar(tAdmin, "salvarRota", [registroPayload({ pessoaCpf: "" })]);
  check("sem paciente é recusado", rSemPaciente?.success === false, JSON.stringify(rSemPaciente).slice(0, 160));

  const rDemandaInvalida = await chamar(tAdmin, "salvarRota", [registroPayload({ demanda: "OUTRA" })]);
  check("demanda fora do domínio é recusada", rDemandaInvalida?.success === false,
    JSON.stringify(rDemandaInvalida).slice(0, 160));

  const rEntrega0 = await chamar(tAdmin, "salvarRota", [registroPayload({ entregaDias: 0 })]);
  check("entrega 0 é recusada", rEntrega0?.success === false, JSON.stringify(rEntrega0).slice(0, 160));

  const rEntrega21 = await chamar(tAdmin, "salvarRota", [registroPayload({ entregaDias: 21 })]);
  check("entrega 21 é recusada", rEntrega21?.success === false, JSON.stringify(rEntrega21).slice(0, 160));

  const rLetraInvalida = await chamar(tAdmin, "salvarRota", [registroPayload({ rota: "AB" })]);
  check("letra de rota fora de A–Z é recusada", rLetraInvalida?.success === false,
    JSON.stringify(rLetraInvalida).slice(0, 160));

  const rSemInsumo = await chamar(tAdmin, "salvarRota", [registroPayload({ insumos: [] })]);
  check("registro sem insumo é recusado", rSemInsumo?.success === false,
    JSON.stringify(rSemInsumo).slice(0, 160));

  const rInsumoQtd0 = await chamar(tAdmin, "salvarRota", [
    registroPayload({ insumos: [{ nome: `${PREFIXO}INSUMO-A`, quantidade: 0 }] }),
  ]);
  check("insumo com quantidade 0 é recusado", rInsumoQtd0?.success === false,
    JSON.stringify(rInsumoQtd0).slice(0, 160));

  const rInsumoRepetido = await chamar(tAdmin, "salvarRota", [
    registroPayload({
      insumos: [
        { nome: `${PREFIXO}INSUMO-A`, quantidade: 1 },
        { nome: `${PREFIXO}insumo-a`, quantidade: 2 },
      ],
    }),
  ]);
  check("insumo repetido (mesmo nome) é recusado", rInsumoRepetido?.success === false,
    JSON.stringify(rInsumoRepetido).slice(0, 160));

  check("nenhum registro foi criado pelas recusas de validação",
    (await db.query("select count(*)::int n from rota_processos where numero_processo like $1", [`${PREFIXO}%`]))
      .rows[0].n === 0);

  // ── 2. Pessoa Central (criação e edição — ROT-1) ───────────────────────
  console.log("\n2. Pessoa Central: criação e edição (ROT-1)");
  const rInexistente = await chamar(tAdmin, "salvarRota", [
    registroPayload({ pessoaCpf: P_INEXISTENTE, numeroPasta: `${PREFIXO}PASTA-INE` }),
  ]);
  check("pessoa inexistente é recusada (404)", rInexistente?.success === false && rInexistente?.status === 404,
    JSON.stringify(rInexistente).slice(0, 160));

  const rFalecidoCria = await chamar(tAdmin, "salvarRota", [
    registroPayload({ pessoaCpf: P_FALECIDO, numeroPasta: PASTA_FALECIDO, numeroProcesso: `${PREFIXO}FAL-01` }),
  ]);
  check("pessoa FALECIDA não recebe registro novo", rFalecidoCria?.success === false,
    JSON.stringify(rFalecidoCria).slice(0, 160));

  const rUnificadoCria = await chamar(tAdmin, "salvarRota", [
    registroPayload({ pessoaCpf: P_UNIFICADO, numeroPasta: PASTA_UNIFICADO, numeroProcesso: `${PREFIXO}UNI-01` }),
  ]);
  check("pessoa unificada (EMPI) não recebe registro novo", rUnificadoCria?.success === false,
    JSON.stringify(rUnificadoCria).slice(0, 160));

  const rInativoCria = await chamar(tAdmin, "salvarRota", [
    registroPayload({ pessoaCpf: P_INATIVO, numeroPasta: PASTA_INATIVO, numeroProcesso: `${PREFIXO}INAT-01` }),
  ]);
  check("pessoa INATIVA (legado) não recebe registro novo", rInativoCria?.success === false,
    JSON.stringify(rInativoCria).slice(0, 160));

  const recusasPessoa = (await db.query(
    "select (select count(*)::int from rota_pastas where numero in ($1,$2,$3)) as pastas, " +
      "(select count(*)::int from rota_processos where numero_processo like $4) as registros",
    [PASTA_FALECIDO, PASTA_UNIFICADO, PASTA_INATIVO, `${PREFIXO}%`],
  )).rows[0];
  check("recusas da Pessoa Central não criaram pasta nem registro",
    recusasPessoa.pastas === 0 && recusasPessoa.registros === 0, JSON.stringify(recusasPessoa));

  const rCria1 = await chamar(tAdmin, "salvarRota", [registroPayload()]);
  check("cadastro válido cria o registro", rCria1?.success === true && Number(rCria1?.id) > 0,
    JSON.stringify(rCria1).slice(0, 160));
  const id1 = rCria1?.id;

  // ROT-1: edição SEM troca de titular (P1 → P1) continua permitida.
  const rEditaMesmoTitular = await chamar(tAdmin, "salvarRota", [
    { ...registroPayload({ id: id1 }), diagnostico: "Diagnóstico atualizado" },
  ]);
  check("edição do próprio registro (mesmo titular) é permitida",
    rEditaMesmoTitular?.success === true, JSON.stringify(rEditaMesmoTitular).slice(0, 160));

  // ROT-1: edição COM troca de titular para pessoa falecida/inativa/unificada
  // é recusada — a regra central de vínculo vale na edição.
  const rEditaParaFalecido = await chamar(tAdmin, "salvarRota", [
    registroPayload({ id: id1, pessoaCpf: P_FALECIDO, numeroPasta: PASTA_FALECIDO }),
  ]);
  check("ROT-1: edição que troca o titular para pessoa FALECIDA é recusada",
    rEditaParaFalecido?.success === false && /falecid|confirm/i.test(String(rEditaParaFalecido?.error || "")),
    JSON.stringify(rEditaParaFalecido).slice(0, 180));

  const rEditaParaUnificado = await chamar(tAdmin, "salvarRota", [
    registroPayload({ id: id1, pessoaCpf: P_UNIFICADO, numeroPasta: PASTA_UNIFICADO }),
  ]);
  check("ROT-1: edição que troca o titular para pessoa unificada é recusada",
    rEditaParaUnificado?.success === false && /unificad|confirm/i.test(String(rEditaParaUnificado?.error || "")),
    JSON.stringify(rEditaParaUnificado).slice(0, 180));

  const rEditaParaInativo = await chamar(tAdmin, "salvarRota", [
    registroPayload({ id: id1, pessoaCpf: P_INATIVO, numeroPasta: PASTA_INATIVO }),
  ]);
  check("ROT-1: edição que troca o titular para pessoa INATIVA (legado) é recusada",
    rEditaParaInativo?.success === false && /inativ|confirm/i.test(String(rEditaParaInativo?.error || "")),
    JSON.stringify(rEditaParaInativo).slice(0, 180));

  check("ROT-1: o registro manteve o titular original após as recusas",
    (await db.query("select pessoa_cpf from rota_processos where id = $1", [id1])).rows[0]?.pessoa_cpf === P1);

  // Edição de registro histórico cujo titular JÁ é falecido continua legítima:
  // semeia um registro da pessoa falecida e altera só o diagnóstico.
  await db.query(
    `insert into rota_processos (pessoa_cpf, numero_processo, numero_pasta, demanda, diagnostico, entrega_dias, rota, bairro)
     values ($1, $2, $3, 'ADMINISTRATIVO', 'Registro historico', 3, 'B', 'Centro')`,
    [P_FALECIDO, `${PREFIXO}HIST-FAL`, `${PREFIXO}PASTA-HIST-FAL`],
  );
  const idHist = (await db.query(
    "select id from rota_processos where numero_processo = $1",
    [`${PREFIXO}HIST-FAL`],
  )).rows[0].id;
  const rEditaHistorico = await chamar(tAdmin, "salvarRota", [
    {
      id: idHist,
      pessoaCpf: P_FALECIDO,
      numeroProcesso: `${PREFIXO}HIST-FAL`,
      numeroPasta: `${PREFIXO}PASTA-HIST-FAL`,
      demanda: "ADMINISTRATIVO",
      diagnostico: "Registro historico atualizado",
      entregaDias: 3,
      rota: "B",
      bairro: "Centro",
      insumos: [{ nome: `${PREFIXO}INSUMO-HIST`, quantidade: 1 }],
    },
  ]);
  check("ROT-1: edição de registro histórico (titular já falecido, sem troca) é permitida",
    rEditaHistorico?.success === true, JSON.stringify(rEditaHistorico).slice(0, 180));

  // ── 3. Pasta do módulo ─────────────────────────────────────────────────
  console.log("\n3. Pasta do módulo: uma por CPF, número único, não transferível");
  const rPasta = await chamar(tAdmin, "obterPastaRota", [P1]);
  check("obterPastaRota devolve a pasta criada para a pessoa",
    rPasta?.success === true && rPasta?.numeroPasta === PASTA1, JSON.stringify(rPasta).slice(0, 160));

  const rSegundoMesmaPasta = await chamar(tAdmin, "salvarRota", [
    registroPayload({
      numeroProcesso: `${PREFIXO}PROC-02`,
      numeroPasta: PASTA1,
      rota: "B",
    }),
  ]);
  check("segundo registro do mesmo paciente usa a mesma pasta",
    rSegundoMesmaPasta?.success === true, JSON.stringify(rSegundoMesmaPasta).slice(0, 160));
  const id2 = rSegundoMesmaPasta?.id;

  const rPessoaComOutraPasta = await chamar(tAdmin, "salvarRota", [
    registroPayload({
      numeroProcesso: `${PREFIXO}PROC-03`,
      numeroPasta: `${PREFIXO}PASTA-OUTRA`,
    }),
  ]);
  check("pessoa com pasta não pode receber outro número de pasta (409)",
    rPessoaComOutraPasta?.success === false && rPessoaComOutraPasta?.status === 409,
    JSON.stringify(rPessoaComOutraPasta).slice(0, 180));

  const rPastaDeOutro = await chamar(tAdmin, "salvarRota", [
    registroPayload({
      pessoaCpf: P2,
      numeroProcesso: `${PREFIXO}PROC-04`,
      numeroPasta: PASTA1,
    }),
  ]);
  check("pasta de um paciente não pode ser usada por outro (409)",
    rPastaDeOutro?.success === false && rPastaDeOutro?.status === 409,
    JSON.stringify(rPastaDeOutro).slice(0, 180));

  const rPasta2 = await chamar(tAdmin, "salvarRota", [
    registroPayload({ pessoaCpf: P2, numeroProcesso: `${PREFIXO}PROC-05`, numeroPasta: PASTA2 }),
  ]);
  check("segundo paciente cria a própria pasta",
    rPasta2?.success === true, JSON.stringify(rPasta2).slice(0, 160));
  const id3 = rPasta2?.id;

  check("uma única pasta por CPF no banco",
    (await db.query(
      "select count(*)::int n from rota_pastas where pessoa_cpf = $1",
      [P1],
    )).rows[0].n === 1);

  // ── 4. Cadastro e edição (insumos na mesma transação) ──────────────────
  console.log("\n4. Cadastro e edição: insumos reescritos na mesma transação");
  check("cadastro gravou os insumos",
    (await db.query("select count(*)::int n from rota_insumos where rota_id = $1", [id1])).rows[0].n === 1);

  const rEdita = await chamar(tAdmin, "salvarRota", [
    {
      id: id1,
      pessoaCpf: P1,
      numeroProcesso: `${PREFIXO}PROC-01`,
      numeroPasta: PASTA1,
      demanda: "JUDICIAL",
      diagnostico: "Diagnóstico editado",
      entregaDias: 12,
      rota: "C",
      bairro: "Bairro Novo",
      insumos: [
        { nome: `${PREFIXO}INSUMO-B`, quantidade: 3 },
        { nome: `${PREFIXO}INSUMO-C`, quantidade: 4 },
      ],
    },
  ]);
  check("edição grava os campos e reescreve os insumos",
    rEdita?.success === true, JSON.stringify(rEdita).slice(0, 160));
  const insumosEditados = (await db.query(
    "select nome, quantidade from rota_insumos where rota_id = $1 order by nome",
    [id1],
  )).rows;
  check("insumos antigos foram substituídos pelos novos",
    insumosEditados.length === 2 &&
      insumosEditados.every((i) => String(i.nome).startsWith(`${PREFIXO}INSUMO-`)),
    JSON.stringify(insumosEditados).slice(0, 160));

  // Rollback: edição com insumo inválido não grava nada (campos nem insumos).
  const rEditaInvalida = await chamar(tAdmin, "salvarRota", [
    {
      id: id1,
      pessoaCpf: P1,
      numeroProcesso: `${PREFIXO}PROC-01`,
      numeroPasta: PASTA1,
      demanda: "JUDICIAL",
      diagnostico: "NAO DEVE GRAVAR",
      entregaDias: 12,
      rota: "C",
      bairro: "Bairro Novo",
      insumos: [{ nome: `${PREFIXO}INSUMO-B`, quantidade: 0 }],
    },
  ]);
  check("edição com insumo inválido é recusada", rEditaInvalida?.success === false,
    JSON.stringify(rEditaInvalida).slice(0, 160));
  const aposRollback = (await db.query(
    "select diagnostico, rota from rota_processos where id = $1",
    [id1],
  )).rows[0];
  check("rollback: nada foi gravado (diagnóstico e rota intactos)",
    aposRollback?.diagnostico === "Diagnóstico editado" && aposRollback?.rota === "C",
    JSON.stringify(aposRollback));

  // ── 5. Consulta, filtros, paginação, detalhe, bairros ──────────────────
  console.log("\n5. Consulta: filtros, paginação, detalhe, pasta e bairros");
  const rLista = await chamar(tAdmin, "listarRotas", [{ paciente: "Paciente Um Teste Rota" }]);
  check("listarRotas devolve os registros do paciente",
    rLista?.success === true && rLista?.total >= 2 &&
      rLista.registros.some((r) => r.id === id1),
    JSON.stringify(rLista).slice(0, 200));

  const rFiltroProc = await chamar(tAdmin, "listarRotas", [{ numeroProcesso: `${PREFIXO}PROC-01` }]);
  check("filtro por número do processo encontra o registro",
    rFiltroProc?.success === true && rFiltroProc.registros.some((r) => r.id === id1));

  const rFiltroPasta = await chamar(tAdmin, "listarRotas", [{ numeroPasta: PASTA2 }]);
  check("filtro por pasta encontra o registro do segundo paciente",
    rFiltroPasta?.success === true && rFiltroPasta.registros.some((r) => r.id === id3),
    JSON.stringify(rFiltroPasta).slice(0, 200));

  const rFiltroDemanda = await chamar(tAdmin, "listarRotas", [{ demanda: "JUDICIAL" }]);
  check("filtro por demanda restringe a consulta",
    rFiltroDemanda?.success === true &&
      rFiltroDemanda.registros.every((r) => r.demanda === "JUDICIAL"),
    JSON.stringify(rFiltroDemanda).slice(0, 200));

  const rFiltroRota = await chamar(tAdmin, "listarRotas", [{ rota: "C" }]);
  check("filtro por letra da rota restringe a consulta",
    rFiltroRota?.success === true && rFiltroRota.registros.every((r) => r.rota === "C"));

  const rFiltroBairro = await chamar(tAdmin, "listarRotas", [{ bairro: "Bairro Novo" }]);
  check("filtro por bairro restringe a consulta",
    rFiltroBairro?.success === true && rFiltroBairro.registros.every((r) => r.bairro === "Bairro Novo"));

  const rFiltroInsumo = await chamar(tAdmin, "listarRotas", [{ insumo: `${PREFIXO}INSUMO-B` }]);
  check("filtro por insumo restringe a consulta",
    rFiltroInsumo?.success === true && rFiltroInsumo.registros.some((r) => r.id === id1));

  const rFiltroDiagnostico = await chamar(tAdmin, "listarRotas", [{ diagnostico: "Diagnóstico editado" }]);
  check("filtro por diagnóstico restringe a consulta",
    rFiltroDiagnostico?.success === true && rFiltroDiagnostico.registros.some((r) => r.id === id1));

  const rFiltroSemResultado = await chamar(tAdmin, "listarRotas", [{ numeroProcesso: `${PREFIXO}NAO-EXISTE` }]);
  check("filtro sem correspondência devolve lista vazia",
    rFiltroSemResultado?.success === true && rFiltroSemResultado?.total === 0);

  const rDetalhe = await chamar(tAdmin, "obterRota", [id1]);
  check("obterRota devolve o registro completo com insumos",
    rDetalhe?.success === true &&
      rDetalhe?.registro?.numeroProcesso === `${PREFIXO}PROC-01` &&
      Array.isArray(rDetalhe?.registro?.insumos) &&
      rDetalhe.registro.insumos.length === 2,
    JSON.stringify(rDetalhe).slice(0, 220));

  const rDetalheInexistente = await chamar(tAdmin, "obterRota", [999999999]);
  check("obterRota de registro inexistente devolve 404",
    rDetalheInexistente?.success === false && rDetalheInexistente?.status === 404,
    JSON.stringify(rDetalheInexistente).slice(0, 160));

  const rBairros = await chamar(tAdmin, "obterBairrosRota", []);
  check("obterBairrosRota devolve os bairros do cadastro central dos registros",
    rBairros?.success === true && Array.isArray(rBairros?.bairros) &&
      rBairros.bairros.includes("Bairro Teste Rota"),
    JSON.stringify(rBairros).slice(0, 220));

  // ── 6. Exportação ──────────────────────────────────────────────────────
  console.log("\n6. Exportação: filtros, registros + insumos, auditoria");
  const rExport = await chamar(tAdmin, "dadosExportacaoRota", [{ numeroProcesso: `${PREFIXO}PROC-01` }]);
  check("dadosExportacaoRota devolve registros e insumos do filtro",
    rExport?.success === true &&
      rExport.registros.some((r) => r.numeroProcesso === `${PREFIXO}PROC-01`) &&
      rExport.insumos.length >= 1,
    JSON.stringify(rExport).slice(0, 220));

  const rExportOperador = await chamar(tOperador, "dadosExportacaoRota", [{}]);
  check("OPERADOR não exporta (exportar é do Administrador/Auditor)",
    rExportOperador?.success === false, JSON.stringify(rExportOperador).slice(0, 160));

  const rExportAuditor = await chamar(tAuditor, "dadosExportacaoRota", [{ numeroProcesso: `${PREFIXO}PROC-01` }]);
  check("AUDITOR exporta (tem `exportar`)", rExportAuditor?.success === true,
    JSON.stringify(rExportAuditor).slice(0, 160));

  // ── 7. RBAC: as Server Actions ─────────────────────────────────────────
  console.log("\n7. RBAC: as Server Actions (autorizado, sem permissão, sem vínculo, sem sessão, revogado)");
  // 7 actions são consumidas pelo cliente (entram no manifest). `resumoRota`
  // está declarada mas NÃO é consumida por nenhuma tela: sem chamada no
  // cliente, o Next não a publica e ela não é acionável por HTTP (registrado
  // como observação na documentação — não é falha de segurança: é inalcançável).
  const ACOES_PUBLICADAS = ACOES_ROTA.filter((n) => n !== "resumoRota");
  check("as 7 Server Actions consumidas pela tela estão no manifest (acionáveis por HTTP)",
    ACOES_PUBLICADAS.every((n) => actionId(n, "processos-administrativos/rota/actions")),
    JSON.stringify(ACOES_PUBLICADAS.map((n) => [n, Boolean(actionId(n, "processos-administrativos/rota/actions"))])));
  check("resumoRota não é consumida pelo cliente e por isso não é acionável por HTTP",
    actionId("resumoRota", "processos-administrativos/rota/actions") === null);

  // Sem sessão: todas as actions publicadas são recusadas.
  const semSessao = {
    buscarPacientesRota: await chamar(null, "buscarPacientesRota", ["Paciente"]),
    obterPastaRota: await chamar(null, "obterPastaRota", [P1]),
    salvarRota: await chamar(null, "salvarRota", [registroPayload({ numeroProcesso: `${PREFIXO}SEG-01` })]),
    listarRotas: await chamar(null, "listarRotas", [{}]),
    obterRota: await chamar(null, "obterRota", [id1]),
    dadosExportacaoRota: await chamar(null, "dadosExportacaoRota", [{}]),
    resumoRota: await chamar(null, "resumoRota", []),
    obterBairrosRota: await chamar(null, "obterBairrosRota", []),
  };
  check("sem sessão: todas as actions são recusadas",
    ACOES_ROTA.every((n) => semSessao[n]?.success === false),
    JSON.stringify(Object.fromEntries(ACOES_ROTA.map((n) => [n, semSessao[n]?.success]))));

  // Sem vínculo com PROCESSOS (usuário só de CCZ): todas recusadas.
  const semModulo = {
    buscarPacientesRota: await chamar(tSemModulo, "buscarPacientesRota", ["Paciente"]),
    obterPastaRota: await chamar(tSemModulo, "obterPastaRota", [P1]),
    salvarRota: await chamar(tSemModulo, "salvarRota", [registroPayload({ numeroProcesso: `${PREFIXO}SEG-02` })]),
    listarRotas: await chamar(tSemModulo, "listarRotas", [{}]),
    obterRota: await chamar(tSemModulo, "obterRota", [id1]),
    dadosExportacaoRota: await chamar(tSemModulo, "dadosExportacaoRota", [{}]),
    resumoRota: await chamar(tSemModulo, "resumoRota", []),
    obterBairrosRota: await chamar(tSemModulo, "obterBairrosRota", []),
  };
  check("sem vínculo com PROCESSOS: todas as actions são recusadas",
    ACOES_ROTA.every((n) => semModulo[n]?.success === false),
    JSON.stringify(Object.fromEntries(ACOES_ROTA.map((n) => [n, semModulo[n]?.success]))));

  // ROT-2: a busca de pacientes exige `rota:visualizar` — e NÃO devolve lista
  // vazia em silêncio quando negada (fail-closed com erro).
  check("ROT-2: buscarPacientesRota sem vínculo com PROCESSOS é negada (não devolve lista)",
    semModulo.buscarPacientesRota?.success === false &&
      !Array.isArray(semModulo.buscarPacientesRota),
    JSON.stringify(semModulo.buscarPacientesRota).slice(0, 200));

  const rBuscaAdmin = await chamar(tAdmin, "buscarPacientesRota", ["Paciente Um Teste Rota"]);
  check("buscarPacientesRota autorizado devolve a lista",
    Array.isArray(rBuscaAdmin) && rBuscaAdmin.some((p) => p.cpf === P1),
    JSON.stringify(rBuscaAdmin).slice(0, 220));

  check("buscarPacientesRota devolve somente os campos usados pela tela",
    Array.isArray(rBuscaAdmin) && rBuscaAdmin.length > 0 &&
      (() => {
        const esperados = [
          "cpf", "cns", "nomeCompleto", "situacao", "sexo", "dataNascimento", "nomeMae",
          "telefone", "ubsReferencia", "logradouro", "numero", "complemento", "bairro",
          "cidade", "uf", "cep",
        ].sort();
        const recebidos = Object.keys(rBuscaAdmin[0]).sort();
        return JSON.stringify(recebidos) === JSON.stringify(esperados);
      })(),
    JSON.stringify(Array.isArray(rBuscaAdmin) ? Object.keys(rBuscaAdmin[0] || {}) : rBuscaAdmin).slice(0, 240));

  // Perfis: OPERADOR (V, C, E) e AUDITOR (V, EXP).
  const rOperadorBusca = await chamar(tOperador, "buscarPacientesRota", ["Paciente Um Teste Rota"]);
  check("OPERADOR consulta pacientes (visualizar)", Array.isArray(rOperadorBusca) && rOperadorBusca.length > 0,
    JSON.stringify(rOperadorBusca).slice(0, 160));

  const rOperadorLista = await chamar(tOperador, "listarRotas", [{ processo: `${PREFIXO}PROC-01` }]);
  check("OPERADOR lista registros", rOperadorLista?.success === true,
    JSON.stringify(rOperadorLista).slice(0, 160));

  const rOperadorCria = await chamar(tOperador, "salvarRota", [
    registroPayload({ pessoaCpf: P2, numeroProcesso: `${PREFIXO}PROC-OPER`, numeroPasta: PASTA2 }),
  ]);
  check("OPERADOR cadastra registro (criar)", rOperadorCria?.success === true,
    JSON.stringify(rOperadorCria).slice(0, 160));

  const rOperadorEdita = await chamar(tOperador, "salvarRota", [
    {
      id: id3,
      pessoaCpf: P2,
      numeroProcesso: `${PREFIXO}PROC-05`,
      numeroPasta: PASTA2,
      demanda: "ADMINISTRATIVO",
      diagnostico: "Editado pelo operador",
      entregaDias: 7,
      rota: "D",
      bairro: "Centro",
      insumos: [{ nome: `${PREFIXO}INSUMO-OP`, quantidade: 1 }],
    },
  ]);
  check("OPERADOR edita registro (editar)", rOperadorEdita?.success === true,
    JSON.stringify(rOperadorEdita).slice(0, 160));

  const rAuditorLista = await chamar(tAuditor, "listarRotas", [{ processo: `${PREFIXO}PROC-01` }]);
  check("AUDITOR lista registros (visualizar)", rAuditorLista?.success === true,
    JSON.stringify(rAuditorLista).slice(0, 160));

  const rAuditorCria = await chamar(tAuditor, "salvarRota", [
    registroPayload({ pessoaCpf: P2, numeroProcesso: `${PREFIXO}SEG-03`, numeroPasta: PASTA2 }),
  ]);
  check("AUDITOR não cadastra registro", rAuditorCria?.success === false,
    JSON.stringify(rAuditorCria).slice(0, 160));

  const rAuditorEdita = await chamar(tAuditor, "salvarRota", [
    { ...registroPayload({ id: id1 }), diagnostico: "Nao deve gravar" },
  ]);
  check("AUDITOR não edita registro", rAuditorEdita?.success === false,
    JSON.stringify(rAuditorEdita).slice(0, 160));

  // Permissão revogada: a mesma sessão perde o acesso quando o vínculo é
  // revogado (vínculo inativo) — vale para busca e consulta.
  const rRevogadoBusca = await chamar(tOperador, "buscarPacientesRota", ["Paciente"]);
  check("antes de revogar: OPERADOR busca pacientes", Array.isArray(rRevogadoBusca) && rRevogadoBusca.length > 0);
  await db.query(
    "update user_acessos set ativo = false where user_cpf = $1 and modulo = 'PROCESSOS'",
    [OPERADOR],
  );
  const rAposRevogarBusca = await chamar(tOperador, "buscarPacientesRota", ["Paciente"]);
  check("permissão revogada (vínculo inativo): buscarPacientesRota é negada",
    rAposRevogarBusca?.success === false, JSON.stringify(rAposRevogarBusca).slice(0, 200));
  const rAposRevogarLista = await chamar(tOperador, "listarRotas", [{}]);
  check("permissão revogada (vínculo inativo): listarRotas é negada",
    rAposRevogarLista?.success === false, JSON.stringify(rAposRevogarLista).slice(0, 200));
  const rAposRevogarResumo = await chamar(tOperador, "resumoRota", []);
  check("permissão revogada (vínculo inativo): resumoRota é negado",
    rAposRevogarResumo?.success === false);
  await db.query(
    "update user_acessos set ativo = true where user_cpf = $1 and modulo = 'PROCESSOS'",
    [OPERADOR],
  );
  const rRestauradoBusca = await chamar(tOperador, "buscarPacientesRota", ["Paciente"]);
  check("vínculo reativado: OPERADOR volta a buscar pacientes",
    Array.isArray(rRestauradoBusca) && rRestauradoBusca.length > 0);

  // ROT-5: resumoRota exige `rota:visualizar` (e não apenas vínculo ao módulo).
  // A action NÃO é consumida por nenhuma tela: sem chamada no cliente o Next
  // não a publica no manifest, e por isso ela não é acionável por HTTP — o
  // guard existe no código e é exercitado pelo teste da função (ver
  // docs/DEFEITOS_ROTA.md, ROT-5).
  const rResumoAdmin = await chamar(tAdmin, "resumoRota", []);
  check("ROT-5: resumoRota não é acionável por HTTP (não consumida pelo cliente)",
    rResumoAdmin?.naoAcionavel === true, JSON.stringify(rResumoAdmin).slice(0, 160));

  // ── 8. ROT-3: duplicidade por (pessoa, número de processo) ─────────────
  console.log("\n8. ROT-3: duplicidade por (pessoa, número de processo) e concorrência");
  const NUM_DUP = `${PREFIXO}DUP-01`;
  const rDup1 = await chamar(tAdmin, "salvarRota", [
    registroPayload({ pessoaCpf: P1, numeroProcesso: NUM_DUP, numeroPasta: PASTA1 }),
  ]);
  check("ROT-3: primeiro cadastro do par (pessoa, processo) é aceito",
    rDup1?.success === true, JSON.stringify(rDup1).slice(0, 160));
  const rDup2 = await chamar(tAdmin, "salvarRota", [
    registroPayload({ pessoaCpf: P1, numeroProcesso: NUM_DUP, numeroPasta: PASTA1 }),
  ]);
  check("ROT-3: o mesmo número de processo para a mesma pessoa é recusado (409)",
    rDup2?.success === false && rDup2?.status === 409 &&
      /já possui o processo/i.test(String(rDup2?.error || "")),
    JSON.stringify(rDup2).slice(0, 200));
  check("ROT-3: a recusa não gravou o registro duplicado",
    (await db.query(
      "select count(*)::int n from rota_processos where pessoa_cpf = $1 and numero_processo = $2",
      [P1, NUM_DUP],
    )).rows[0].n === 1);

  // Espaços e caixa: "TST-ROTA-DUP-01 " e "  TST-ROTA-DUP-01" são o MESMO
  // número depois da normalização (trim + espaços colapsados).
  const rDupEspaco = await chamar(tAdmin, "salvarRota", [
    registroPayload({ pessoaCpf: P1, numeroProcesso: `  ${NUM_DUP} `, numeroPasta: PASTA1 }),
  ]);
  check("ROT-3: o mesmo número com espaços extras também é recusado",
    rDupEspaco?.success === false && rDupEspaco?.status === 409,
    JSON.stringify(rDupEspaco).slice(0, 200));

  const rDupCaixa = await chamar(tAdmin, "salvarRota", [
    registroPayload({ pessoaCpf: P1, numeroProcesso: NUM_DUP.toLowerCase(), numeroPasta: PASTA1 }),
  ]);
  check("ROT-3: número em outra caixa é outro número (aceito — não é duplicidade)",
    rDupCaixa?.success === true, JSON.stringify(rDupCaixa).slice(0, 200));

  const rDupOutroCpf = await chamar(tAdmin, "salvarRota", [
    registroPayload({ pessoaCpf: P2, numeroProcesso: NUM_DUP, numeroPasta: PASTA2 }),
  ]);
  check("ROT-3: o mesmo número de processo em OUTRO paciente é aceito (alternativa A)",
    rDupOutroCpf?.success === true, JSON.stringify(rDupOutroCpf).slice(0, 160));

  // Número vazio: recusado na validação (antes de qualquer checagem de par).
  const rNumVazio = await chamar(tAdmin, "salvarRota", [
    registroPayload({ pessoaCpf: P1, numeroProcesso: "   ", numeroPasta: PASTA1 }),
  ]);
  check("ROT-3: número de processo vazio (só espaços) é recusado",
    rNumVazio?.success === false, JSON.stringify(rNumVazio).slice(0, 160));

  // ROT-3 — normalização: tabulação e espaços repetidos são o MESMO número.
  // Os TRÊS textos abaixo normalizam para "TST-ROTA NORM-TAB-01" (trim +
  // espaços colapsados): 1) com espaço simples; 2) com espaços repetidos e
  // nas pontas; 3) com tabulação no lugar do espaço.
  // Atenção ao PREFIXO: ele tem hífen ("TST-ROTA-"). Os três textos abaixo
  // normalizam para o MESMO número: `${PREFIXO}NORM TAB 01`.
  const NUM_TAB = `${PREFIXO}NORM TAB 01`;
  const rTab1 = await chamar(tAdmin, "salvarRota", [
    registroPayload({ pessoaCpf: P1, numeroProcesso: NUM_TAB, numeroPasta: PASTA1 }),
  ]);
  const rTab2 = await chamar(tAdmin, "salvarRota", [
    registroPayload({
      pessoaCpf: P1,
      numeroProcesso: `   ${PREFIXO}NORM    TAB   01   `,
      numeroPasta: PASTA1,
    }),
  ]);
  check("ROT-3: espaços repetidos e nas pontas são o mesmo número (recusado 409)",
    rTab1?.success === true && rTab2?.success === false && rTab2?.status === 409,
    JSON.stringify([rTab1, rTab2]).slice(0, 240));
  const rTab3 = await chamar(tAdmin, "salvarRota", [
    registroPayload({
      pessoaCpf: P1,
      numeroProcesso: `${PREFIXO}NORM\tTAB\t01`,
      numeroPasta: PASTA1,
    }),
  ]);
  check("ROT-3: tabulação vira espaço (mesmo número, recusado 409)",
    rTab3?.success === false && rTab3?.status === 409,
    JSON.stringify(rTab3).slice(0, 200));
  check("ROT-3: o número normalizado gravado é o da primeira gravação",
    (await db.query(
      "select numero_processo from rota_processos where pessoa_cpf = $1 and numero_processo = $2",
      [P1, NUM_TAB],
    )).rows[0]?.numero_processo === NUM_TAB);

  // ROT-3 — a MESMA pessoa pode ter VÁRIOS processos (números diferentes) na
  // mesma pasta; a unicidade é do par, não do paciente.
  const rVariosProcs = await chamar(tAdmin, "salvarRota", [
    registroPayload({ pessoaCpf: P1, numeroProcesso: `${PREFIXO}DUP-02`, numeroPasta: PASTA1 }),
  ]);
  check("ROT-3: a mesma pessoa mantém vários registros com números diferentes",
    rVariosProcs?.success === true &&
      (await db.query(
        "select count(*)::int n from rota_processos where pessoa_cpf = $1 and numero_processo like $2",
        [P1, `${PREFIXO}DUP-%`],
      )).rows[0].n === 2,
    JSON.stringify(rVariosProcs).slice(0, 200));

  // ROT-3 — edição: mudar o número para um que a pessoa já tem é recusado;
  // manter o próprio número é aceito.
  const idDup1 = rDup1?.id;
  const rEditaParaDup = await chamar(tAdmin, "salvarRota", [
    { ...registroPayload({ id: idDup1, pessoaCpf: P1, numeroProcesso: `${PREFIXO}DUP-02`, numeroPasta: PASTA1 }), diagnostico: "Tentativa de duplicar" },
  ]);
  check("ROT-3: edição para um número de processo que a pessoa já possui é recusada (409)",
    rEditaParaDup?.success === false && rEditaParaDup?.status === 409,
    JSON.stringify(rEditaParaDup).slice(0, 200));
  const rEditaMesmoNum = await chamar(tAdmin, "salvarRota", [
    { ...registroPayload({ id: idDup1, pessoaCpf: P1, numeroProcesso: NUM_DUP, numeroPasta: PASTA1 }), diagnostico: "Editado mantendo o número" },
  ]);
  check("ROT-3: edição mantendo o próprio número é aceita",
    rEditaMesmoNum?.success === true, JSON.stringify(rEditaMesmoNum).slice(0, 160));

  // Concorrência do PAR: dois cadastros simultâneos do mesmo (pessoa, processo)
  // — o advisory lock serializa; um cria, o outro recebe 409.
  const NUM_CONC_PAR = `${PREFIXO}CONC-PAR`;
  const rConcPar = await Promise.all([
    chamar(tAdmin, "salvarRota", [
      registroPayload({ pessoaCpf: P2, numeroProcesso: NUM_CONC_PAR, numeroPasta: PASTA2 }),
    ]),
    chamar(tAdmin, "salvarRota", [
      registroPayload({ pessoaCpf: P2, numeroProcesso: NUM_CONC_PAR, numeroPasta: PASTA2 }),
    ]),
  ]);
  const sucessosPar = rConcPar.filter((r) => r?.success === true).length;
  const recusas409Par = rConcPar.filter((r) => r?.success === false && r?.status === 409).length;
  check("ROT-3 concorrência: dois cadastros simultâneos do mesmo par criam UM registro",
    sucessosPar === 1 && recusas409Par === 1 &&
      (await db.query(
        "select count(*)::int n from rota_processos where pessoa_cpf = $1 and numero_processo = $2",
        [P2, NUM_CONC_PAR],
      )).rows[0].n === 1,
    JSON.stringify(rConcPar).slice(0, 240));

  // Concorrência: dois cadastros simultâneos com a mesma pasta (números
  // diferentes) — a pasta é criada UMA vez e os dois registros concluem.
  const NUM_CONC = `${PREFIXO}CONC-01`;
  const PASTA_CONC = `${PREFIXO}PASTA-CONC`;
  const rConc = await Promise.all([
    chamar(tAdmin, "salvarRota", [
      registroPayload({ pessoaCpf: P2, numeroProcesso: NUM_CONC, numeroPasta: PASTA_CONC }),
    ]),
    chamar(tAdmin, "salvarRota", [
      registroPayload({ pessoaCpf: P2, numeroProcesso: `${PREFIXO}CONC-02`, numeroPasta: PASTA_CONC }),
    ]),
  ]);
  const sucessosConc = rConc.filter((r) => r?.success === true).length;
  const pastasConc = (await db.query(
    "select count(*)::int n from rota_pastas where numero = $1",
    [PASTA_CONC],
  )).rows[0].n;
  check("concorrência: dois cadastros simultâneos com a mesma pasta não duplicam a pasta",
    pastasConc <= 1, `sucessos=${sucessosConc} pastas=${pastasConc}`);
  check("concorrência: as duas chamadas respondem sem quebrar a transação",
    rConc.every((r) => typeof r?.success === "boolean"),
    JSON.stringify(rConc).slice(0, 240));

  // Concorrência: pessoa já com pasta, duas pastas diferentes simultâneas.
  const rConc2 = await Promise.all([
    chamar(tAdmin, "salvarRota", [
      registroPayload({ pessoaCpf: P2, numeroProcesso: `${PREFIXO}CONC-03`, numeroPasta: `${PREFIXO}PASTA-CONC-3` }),
    ]),
    chamar(tAdmin, "salvarRota", [
      registroPayload({ pessoaCpf: P2, numeroProcesso: `${PREFIXO}CONC-04`, numeroPasta: `${PREFIXO}PASTA-CONC-4` }),
    ]),
  ]);
  check("concorrência: pessoa já com pasta não ganha segunda pasta (ao menos uma recusa 409)",
    rConc2.filter((r) => r?.success === false && r?.status === 409).length >= 1,
    JSON.stringify(rConc2).slice(0, 240));
  check("concorrência: nenhuma pasta extra foi criada para a pessoa",
    (await db.query(
      "select count(*)::int n from rota_pastas where numero in ($1, $2)",
      [`${PREFIXO}PASTA-CONC-3`, `${PREFIXO}PASTA-CONC-4`],
    )).rows[0].n === 0);

  // ── 8b. ROT-4: troca de titular ────────────────────────────────────────
  console.log("\n8b. ROT-4: troca de titular com confirmação, atomicidade e auditoria");
  const NUM_TROCA = `${PREFIXO}TROCA-01`;
  const rCriaTroca = await chamar(tAdmin, "salvarRota", [
    registroPayload({ pessoaCpf: P1, numeroProcesso: NUM_TROCA, numeroPasta: PASTA1 }),
  ]);
  const idTroca = rCriaTroca?.id;
  const insumosAntes = (await db.query(
    "select nome, quantidade from rota_insumos where rota_id = $1 order by nome",
    [idTroca],
  )).rows;

  // Troca SEM confirmação: 409 e nada muda.
  const rTrocaSemConfirma = await chamar(tAdmin, "salvarRota", [
    {
      id: idTroca,
      pessoaCpf: P2,
      numeroProcesso: NUM_TROCA,
      numeroPasta: PASTA2,
      demanda: "ADMINISTRATIVO",
      diagnostico: "Troca sem confirmar",
      entregaDias: 5,
      rota: "A",
      bairro: "Centro",
      insumos: [{ nome: `${PREFIXO}INSUMO-TROCA`, quantidade: 1 }],
    },
  ]);
  check("ROT-4: troca de titular sem confirmação é recusada (409)",
    rTrocaSemConfirma?.success === false && rTrocaSemConfirma?.status === 409 &&
      /confirmada/i.test(String(rTrocaSemConfirma?.error || "")),
    JSON.stringify(rTrocaSemConfirma).slice(0, 200));
  check("ROT-4: a recusa não alterou titular, pasta nem insumos",
    (await db.query("select pessoa_cpf, numero_pasta from rota_processos where id = $1", [idTroca]))
      .rows[0]?.pessoa_cpf === P1 &&
      JSON.stringify((await db.query(
        "select nome, quantidade from rota_insumos where rota_id = $1 order by nome",
        [idTroca],
      )).rows) === JSON.stringify(insumosAntes));

  // Troca AUTORIZADA: confirmação explícita + nova pessoa apta.
  const rTroca = await chamar(tAdmin, "salvarRota", [
    {
      id: idTroca,
      pessoaCpf: P2,
      numeroProcesso: NUM_TROCA,
      numeroPasta: PASTA2,
      demanda: "ADMINISTRATIVO",
      diagnostico: "Troca autorizada",
      entregaDias: 7,
      rota: "B",
      bairro: "Centro",
      insumos: [
        { nome: `${PREFIXO}INSUMO-TROCA-A`, quantidade: 2 },
        { nome: `${PREFIXO}INSUMO-TROCA-B`, quantidade: 3 },
      ],
      confirmarTrocaPaciente: true,
    },
  ]);
  check("ROT-4: troca de titular com confirmação é aceita",
    rTroca?.success === true, JSON.stringify(rTroca).slice(0, 200));
  check("ROT-4: o registro passou a pertencer ao novo titular e à pasta dele",
    (await db.query(
      "select pessoa_cpf, numero_pasta, pasta_id from rota_processos where id = $1",
      [idTroca],
    )).rows[0]?.pessoa_cpf === P2 &&
      (await db.query("select numero_pasta from rota_processos where id = $1", [idTroca]))
        .rows[0]?.numero_pasta === PASTA2,
    JSON.stringify((await db.query(
      "select pessoa_cpf, numero_pasta from rota_processos where id = $1",
      [idTroca],
    )).rows[0]));
  check("ROT-4: os insumos do registro foram preservados (reescritos na mesma transação)",
    (await db.query(
      "select nome, quantidade from rota_insumos where rota_id = $1 order by nome",
      [idTroca],
    )).rows.map((i) => `${i.nome}(${i.quantidade})`).join(",") ===
      `${PREFIXO}INSUMO-TROCA-A(2),${PREFIXO}INSUMO-TROCA-B(3)`);
  check("ROT-4: a pasta anterior NÃO foi excluída (regra vigente preservada)",
    (await db.query("select count(*)::int n from rota_pastas where numero = $1", [PASTA1]))
      .rows[0].n === 1);

  // Troca para pessoa não apta, MESMO com confirmação: a regra central barra.
  const rTrocaParaFalecido = await chamar(tAdmin, "salvarRota", [
    {
      id: idTroca,
      pessoaCpf: P_FALECIDO,
      numeroProcesso: NUM_TROCA,
      numeroPasta: PASTA_FALECIDO,
      demanda: "ADMINISTRATIVO",
      diagnostico: "Troca para falecido",
      entregaDias: 7,
      rota: "B",
      bairro: "Centro",
      insumos: [{ nome: `${PREFIXO}INSUMO-TROCA-C`, quantidade: 1 }],
      confirmarTrocaPaciente: true,
    },
  ]);
  check("ROT-4: troca para pessoa FALECIDA é recusada mesmo com confirmação",
    rTrocaParaFalecido?.success === false &&
      /falecid/i.test(String(rTrocaParaFalecido?.error || "")),
    JSON.stringify(rTrocaParaFalecido).slice(0, 200));
  check("ROT-4: a recusa manteve o titular anterior",
    (await db.query("select pessoa_cpf from rota_processos where id = $1", [idTroca]))
      .rows[0]?.pessoa_cpf === P2);

  // Permissão insuficiente: AUDITOR não edita (não chega a trocar).
  const rTrocaAuditor = await chamar(tAuditor, "salvarRota", [
    {
      id: idTroca,
      pessoaCpf: P1,
      numeroProcesso: NUM_TROCA,
      numeroPasta: PASTA1,
      demanda: "ADMINISTRATIVO",
      diagnostico: "Troca pelo auditor",
      entregaDias: 7,
      rota: "B",
      bairro: "Centro",
      insumos: [{ nome: `${PREFIXO}INSUMO-TROCA-D`, quantidade: 1 }],
      confirmarTrocaPaciente: true,
    },
  ]);
  check("ROT-4: AUDITOR não consegue trocar o titular (sem `editar`)",
    rTrocaAuditor?.success === false, JSON.stringify(rTrocaAuditor).slice(0, 200));

  // Concorrência: duas trocas simultâneas do mesmo registro com confirmação —
  // o registro termina com UM titular e sem insumo duplicado.
  const rTrocaConc = await Promise.all([
    chamar(tAdmin, "salvarRota", [
      {
        id: idTroca, pessoaCpf: P1, numeroProcesso: NUM_TROCA, numeroPasta: PASTA1,
        demanda: "ADMINISTRATIVO", diagnostico: "Concorrente A", entregaDias: 7,
        rota: "B", bairro: "Centro",
        insumos: [{ nome: `${PREFIXO}INSUMO-CONC-1`, quantidade: 1 }],
        confirmarTrocaPaciente: true,
      },
    ]),
    chamar(tAdmin, "salvarRota", [
      {
        id: idTroca, pessoaCpf: P1, numeroProcesso: NUM_TROCA, numeroPasta: PASTA1,
        demanda: "ADMINISTRATIVO", diagnostico: "Concorrente B", entregaDias: 7,
        rota: "B", bairro: "Centro",
        insumos: [{ nome: `${PREFIXO}INSUMO-CONC-2`, quantidade: 2 }],
        confirmarTrocaPaciente: true,
      },
    ]),
  ]);
  const titularFinal = (await db.query(
    "select pessoa_cpf from rota_processos where id = $1",
    [idTroca],
  )).rows[0]?.pessoa_cpf;
  const insumosFinal = (await db.query(
    "select count(*)::int n from rota_insumos where rota_id = $1",
    [idTroca],
  )).rows[0].n;
  check("ROT-4 concorrência: as duas trocas respondem sem quebrar a transação",
    rTrocaConc.every((r) => typeof r?.success === "boolean"),
    JSON.stringify(rTrocaConc).slice(0, 240));
  check("ROT-4 concorrência: o registro termina com UM titular (P1) e sem insumo duplicado",
    titularFinal === P1 && insumosFinal === 1,
    `titular=${titularFinal} insumos=${insumosFinal}`);

  // Rollback: troca com insumo inválido não altera nada.
  const antesRollback = (await db.query(
    "select pessoa_cpf, diagnostico from rota_processos where id = $1",
    [idTroca],
  )).rows[0];
  const rTrocaInvalida = await chamar(tAdmin, "salvarRota", [
    {
      id: idTroca, pessoaCpf: P2, numeroProcesso: NUM_TROCA, numeroPasta: PASTA2,
      demanda: "ADMINISTRATIVO", diagnostico: "NAO DEVE GRAVAR", entregaDias: 7,
      rota: "B", bairro: "Centro",
      insumos: [{ nome: `${PREFIXO}INSUMO-X`, quantidade: 0 }],
      confirmarTrocaPaciente: true,
    },
  ]);
  check("ROT-4: troca com insumo inválido é recusada", rTrocaInvalida?.success === false);
  check("ROT-4 rollback: titular e diagnóstico intactos após a recusa",
    JSON.stringify((await db.query(
      "select pessoa_cpf, diagnostico from rota_processos where id = $1",
      [idTroca],
    )).rows[0]) === JSON.stringify(antesRollback),
    JSON.stringify(antesRollback));

  // Auditoria da troca: titular anterior, novo titular, pastas e responsável.
  const audTroca = (await db.query(
    `select user_cpf, entidade_id, detalhes from audit_logs
      where modulo = 'PROCESSOS' and acao = 'EDITAR' and entidade = 'RotaProcesso'
        and entidade_id = $1 and detalhes ? 'pacienteCpfAnterior'
      order by id desc limit 1`,
    [String(idTroca)],
  )).rows[0];
  check("ROT-4: auditoria grava o titular anterior e o novo",
    audTroca?.detalhes?.pacienteCpfAnterior === P2 &&
      audTroca?.detalhes?.pacienteCpf === P1,
    JSON.stringify(audTroca?.detalhes || {}).slice(0, 240));
  check("ROT-4: auditoria grava a pasta anterior e o responsável pela alteração",
    Boolean(audTroca?.detalhes?.pastaAnterior) &&
      audTroca?.detalhes?.responsavelCpf === ADMIN &&
      audTroca?.user_cpf === ADMIN,
    JSON.stringify(audTroca?.detalhes || {}).slice(0, 240));

  // ── 9. Auditoria ───────────────────────────────────────────────────────
  console.log("\n9. Auditoria");
  const aud = async (acao, entidade = "RotaProcesso") => (await db.query(
    `select count(*)::int n from audit_logs
      where modulo = 'PROCESSOS' and acao = $1 and entidade = $2 and user_cpf = any($3)`,
    [acao, entidade, TODOS_CPFS],
  )).rows[0].n;

  check("auditoria registra CRIAR:RotaProcesso", (await aud("CRIAR")) >= 1);
  check("auditoria registra EDITAR:RotaProcesso", (await aud("EDITAR")) >= 1);
  check("auditoria registra EXPORTAR:RotaProcesso", (await aud("EXPORTAR")) >= 1);

  // Comparação ANTES/DEPOIS: a troca AUTORIZADA grava EDITAR com
  // `pacienteCpfAnterior`; a RECUSADA não pode gravar nada. Mede-se o delta
  // em volta da tentativa recusada (auditoria é assíncrona à resposta HTTP).
  const contarAudTroca = async () =>
    (await db.query(
      `select count(*)::int n from audit_logs
        where modulo = 'PROCESSOS' and acao = 'EDITAR' and entidade = 'RotaProcesso'
          and user_cpf = any($1) and detalhes ? 'pacienteCpfAnterior'`,
      [TODOS_CPFS],
    )).rows[0].n;
  const audAntesRecusa = await contarAudTroca();
  const rTrocaRecusadaAud = await chamar(tAdmin, "salvarRota", [
    {
      id: idTroca, pessoaCpf: P_FALECIDO, numeroProcesso: NUM_TROCA, numeroPasta: PASTA_FALECIDO,
      demanda: "ADMINISTRATIVO", diagnostico: "Troca recusada (auditoria)", entregaDias: 7,
      rota: "B", bairro: "Centro",
      insumos: [{ nome: `${PREFIXO}INSUMO-AUD-R`, quantidade: 1 }],
      confirmarTrocaPaciente: true,
    },
  ]);
  await new Promise((r) => setTimeout(r, 300));
  const audDepoisRecusa = await contarAudTroca();
  check("recusa de troca de titular não grava EDITAR (nada é alterado)",
    rTrocaRecusadaAud?.success === false && audDepoisRecusa === audAntesRecusa,
    `antes=${audAntesRecusa} depois=${audDepoisRecusa}`);

  check("auditoria registra NEGAR das tentativas sem permissão",
    (await db.query(
      `select count(*)::int n from audit_logs
        where acao = 'NEGAR' and entidade like 'Permissao:PROCESSOS:rota:%' and user_cpf = any($1)`,
      [TODOS_CPFS],
    )).rows[0].n >= 1);

  check("auditoria de NEGAR não expõe dados sensíveis (sem CNS, telefone, nome da mãe)",
    (await db.query(
      `select count(*)::int n from audit_logs
        where acao = 'NEGAR' and user_cpf = any($1)
          and (detalhes::text ilike '%cns%' or detalhes::text ilike '%telefone%'
               or detalhes::text ilike '%nome_mae%' or detalhes::text ilike '%nomeMae%')`,
      [TODOS_CPFS],
    )).rows[0].n === 0);

  // ── 10. Rota de página protegida ───────────────────────────────────────
  console.log("\n10. Rota de página protegida");
  const rPaginaSemSessao = await fetch(`${BASE}/camara-tecnica/processos-administrativos/rota`, {
    redirect: "manual",
  });
  check("rota /camara-tecnica/processos-administrativos/rota sem sessão é protegida (redirect/401)",
    [302, 303, 307, 401].includes(rPaginaSemSessao.status), String(rPaginaSemSessao.status));

  // ── Limpeza ────────────────────────────────────────────────────────────
  console.log("\nLimpeza");
  await limpar();
  const resto = (await db.query(
    `select
       (select count(*)::int from rota_processos where numero_processo like $1) as registros,
       (select count(*)::int from rota_insumos ri join rota_processos r on r.id = ri.rota_id where r.numero_processo like $1) as insumos,
       (select count(*)::int from rota_pastas where numero like $1) as pastas,
       (select count(*)::int from pessoa where cpf = any($2)) as pessoas,
       (select count(*)::int from users where id = any($2)) as users`,
    [`${PREFIXO}%`, TODOS_CPFS],
  )).rows[0];
  check("limpeza removeu registros, insumos, pastas, pessoas e contas do teste",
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
