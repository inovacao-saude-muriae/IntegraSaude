// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — TESTE DE INTEGRAÇÃO: módulo Farmácia Judicial
// ─────────────────────────────────────────────────────────────────────────
// Executa Server Actions REAIS da Farmácia Judicial contra o PostgreSQL
// EXCLUSIVO DE TESTES em 127.0.0.1:5434/integrasaude_test, com sessão JWT real
// e RBAC real.
//
// Uso:  npm run test:integracao:farmacia
//       (servidor de integração no ar — npm run test:integracao:servidor)
//
// Cenários:
//   1. Processo: cadastro vinculado à Pessoa Central, pasta única, pessoa
//      única, número do processo obrigatório, pessoa falecida recusada
//   2. Edição: número do processo, medicamentos do tratamento, inativação com
//      justificativa e reativação preservando o histórico
//   3. Medicamentos: catálogo (chave nome + concentração), edição, desativação
//   4. Estoque: entrada de lote (validade/quantidade), edição do lote sem
//      ficar abaixo do já dispensado, saldo agrupado
//   5. Dispensação: FEFO, lote vencido ignorado, estoque insuficiente não
//      grava nada (transação), ajuste de estoque com justificativa
//   6. Exclusão: bloqueada por dispensação (histórico preservado); permitida
//      sem dispensação; inativação no lugar da exclusão
//   7. Permissões: por funcionalidade (pacientes, estoque, dispensação,
//      medicamentos) — o vínculo no módulo não basta
//   8. Auditoria: cada operação registra autor, ação e entidade
//   9. Concorrência: cadastro simultâneo da mesma pasta e dispensações
//      simultâneas do mesmo lote não geram saldo negativo
//  10. Consultas e rotas: pacientes, estoque, processos, relatórios e
//      GET /api/farmacia/medicamentos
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

// ── Fixtures: faixa reservada 900.000.00x-xx + prefixo "TST-FAR-" ──────────
const ADMIN = "90000003030";        // ADMINISTRADOR do módulo FARMACIA
const OPERADOR = "90000003110";     // OPERADOR do módulo FARMACIA
const AUDITOR = "90000003200";      // AUDITOR do módulo FARMACIA
const SEM_MODULO = "90000003380";   // sem vínculo com FARMACIA
const PACIENTE = "90000004040";     // Pessoa Central do processo
const PACIENTE2 = "90000004120";    // segunda pessoa (pasta/pessoa única)
const PACIENTE_FALECIDO = "90000004200"; // pessoa falecida (não abre processo)
const CONCORRENTE = "90000004390"; // pessoa nova para o cadastro simultâneo
const TODOS_CPFS = [
  ADMIN, OPERADOR, AUDITOR, SEM_MODULO,
  PACIENTE, PACIENTE2, PACIENTE_FALECIDO, CONCORRENTE,
];

const PREFIXO = "TST-FAR-";
const PASTA = "TST-FAR-PASTA-1";
const PASTA2 = "TST-FAR-PASTA-2";
const PASTA_FALECIDO = "TST-FAR-PASTA-3";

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
      throw new Error("Manifest de server actions ausente. Rode `npm run build` antes dos testes.");
    }
    manifest = JSON.parse(fs.readFileSync(arquivo, "utf8"));
  }
  for (const [id, info] of Object.entries(manifest.node || {})) {
    if (info?.exportedName === nome && String(info?.filename || "").includes("farmacia-judicial/actions")) {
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
  const r = await fetch(`${BASE}/camara-tecnica/farmacia-judicial`, {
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

  // ── Limpeza: só o que esta suíte cria (prefixo TST-FAR- e faixa 900.000.03/04)
  async function limpar() {
    const pastas = await db.query(
      "select numero_pasta from farmacia_pacientes where numero_pasta like $1",
      [`${PREFIXO}%`],
    );
    for (const { numero_pasta: pasta } of pastas.rows) {
      await db.query("delete from farmacia_dispensacoes_medicamentos where paciente_pasta = $1", [pasta]);
      await db.query("delete from farmacia_tratamentos_pacientes where paciente_pasta = $1", [pasta]);
      await db.query("delete from farmacia_pacientes where numero_pasta = $1", [pasta]);
    }
    const meds = await db.query(
      "select id from farmacia_medicamentos where nome like $1",
      [`${PREFIXO}%`],
    );
    for (const { id } of meds.rows) {
      await db.query("delete from farmacia_dispensacoes_medicamentos where lote_medicamento_id in (select id from farmacia_lotes_medicamentos where medicamento_id = $1)", [id]);
      await db.query("delete from farmacia_baixas_estoque where medicamento_id = $1", [id]);
      await db.query("delete from farmacia_ajustes_estoque where medicamento_id = $1", [id]);
      await db.query("delete from farmacia_lotes_medicamentos where medicamento_id = $1", [id]);
      await db.query("delete from farmacia_tratamentos_pacientes where medicamento_id = $1", [id]);
      await db.query("delete from farmacia_medicamentos where id = $1", [id]);
    }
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
    await db.query("delete from audit_logs where entidade_id like $1", [`${PREFIXO}%`]);
    await db.query("delete from audit_logs where descricao like $1", [`%${PREFIXO}%`]);
  }
  await limpar();

  // ── Usuários técnicos fictícios ────────────────────────────────────────
  async function criarUsuario(id, nome, { perfil, permissoes = [], modulo = "FARMACIA" }) {
    await db.query(
      `insert into users (id, login, nome, senha_hash, ativo, primeiro_acesso, tipo_conta, created_at, updated_at)
       values ($1, $1, $2, 'teste-sem-login', true, false, 'TECNICA', now(), now())`,
      [id, nome],
    );
    if (modulo) {
      await db.query(
        `insert into user_acessos (id, user_cpf, modulo, perfil, nivel, ativo, permissoes, created_at)
         values (nextval('user_acessos_id_seq'), $1, $2, $3, 'OPERADOR', true, $4::text[], now())`,
        [id, modulo, perfil, permissoes],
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

  const tAdmin = await criarUsuario(ADMIN, "Administrador Teste Farmácia", { perfil: "ADMINISTRADOR" });
  const tOperador = await criarUsuario(OPERADOR, "Operador Teste Farmácia", { perfil: "OPERADOR" });
  const tAuditor = await criarUsuario(AUDITOR, "Auditor Teste Farmácia", { perfil: "AUDITOR" });
  const tSemModulo = await criarUsuario(SEM_MODULO, "Sem Módulo Farmácia", {
    perfil: "OPERADOR",
    modulo: "CCZ",
    permissoes: [],
  });

  // Pessoas da Pessoa Central
  await db.query(
    `insert into pessoa (cpf, nome_completo, sexo, data_nascimento, situacao, ativo)
     values ($1, 'Paciente Teste Farmácia', 'Masculino', '1980-04-10', 'ATIVO', true)`,
    [PACIENTE],
  );
  await db.query(
    `insert into pessoa (cpf, nome_completo, sexo, data_nascimento, situacao, ativo)
     values ($1, 'Paciente Dois Teste Farmácia', 'Feminino', '1988-09-22', 'ATIVO', true)`,
    [PACIENTE2],
  );
  await db.query(
    `insert into pessoa (cpf, nome_completo, sexo, data_nascimento, situacao, ativo)
     values ($1, 'Paciente Falecido Teste Farmácia', 'Masculino', '1950-01-05', 'FALECIDO', false)`,
    [PACIENTE_FALECIDO],
  );
  console.log("Fixtures criadas.\n");

  // ── 1. Processo: cadastro e vínculo com a Pessoa Central ───────────────
  console.log("\n1. Processo: cadastro e vínculo com a Pessoa Central");
  const rPac = await chamar(tAdmin, "createPacienteJudicial", [
    {
      cpf: PACIENTE,
      numeroPasta: PASTA,
      numeroProcesso: `${PREFIXO}PROC-1`,
      medicamentos: [],
    },
  ]);
  check("createPacienteJudicial responde success", rPac?.success === true, JSON.stringify(rPac).slice(0, 160));
  const linhaPac = (await db.query(
    "select pessoa_cpf, numero_processo, status from farmacia_pacientes where numero_pasta = $1",
    [PASTA],
  )).rows[0];
  check("processo vinculado à Pessoa Central (pessoa_cpf)", linhaPac?.pessoa_cpf === PACIENTE, JSON.stringify(linhaPac));
  check("processo nasce ATIVO", String(linhaPac?.status).toUpperCase() === "ATIVO", linhaPac?.status);

  const rPacFalecido = await chamar(tAdmin, "createPacienteJudicial", [
    { cpf: PACIENTE_FALECIDO, numeroPasta: PASTA_FALECIDO, numeroProcesso: `${PREFIXO}PROC-F`, medicamentos: [] },
  ]);
  check("pessoa falecida não abre processo", rPacFalecido?.success === false, JSON.stringify(rPacFalecido).slice(0, 120));

  const rPacSemProcesso = await chamar(tAdmin, "createPacienteJudicial", [
    { cpf: PACIENTE2, numeroPasta: PASTA2, numeroProcesso: "", medicamentos: [] },
  ]);
  check("número do processo é obrigatório", rPacSemProcesso?.success === false);

  const rPacCpfInvalido = await chamar(tAdmin, "createPacienteJudicial", [
    { cpf: "123", numeroPasta: `${PREFIXO}PASTA-X`, numeroProcesso: `${PREFIXO}PROC-X`, medicamentos: [] },
  ]);
  check("CPF inválido é recusado", rPacCpfInvalido?.success === false);

  // Pasta já vinculada a outra pessoa: nunca transfere.
  const rPacPastaDeOutro = await chamar(tAdmin, "createPacienteJudicial", [
    { cpf: PACIENTE2, numeroPasta: PASTA, numeroProcesso: `${PREFIXO}PROC-1`, medicamentos: [] },
  ]);
  check("pasta de outra pessoa é recusada (não transfere)", rPacPastaDeOutro?.success === false,
    JSON.stringify(rPacPastaDeOutro).slice(0, 160));
  const donoDaPasta = (await db.query(
    "select pessoa_cpf from farmacia_pacientes where numero_pasta = $1", [PASTA],
  )).rows[0]?.pessoa_cpf;
  check("a pasta continua da pessoa original", donoDaPasta === PACIENTE, donoDaPasta);

  // Pessoa que já tem pasta não ganha uma segunda.
  const rPacPessoaDuplicada = await chamar(tAdmin, "createPacienteJudicial", [
    { cpf: PACIENTE, numeroPasta: `${PREFIXO}PASTA-DUP`, numeroProcesso: `${PREFIXO}PROC-DUP`, medicamentos: [] },
  ]);
  check("pessoa com pasta já cadastrada é recusada", rPacPessoaDuplicada?.success === false,
    JSON.stringify(rPacPessoaDuplicada).slice(0, 160));
  const pastasDaPessoa = (await db.query(
    "select count(*)::int n from farmacia_pacientes where pessoa_cpf = $1", [PACIENTE],
  )).rows[0].n;
  check("a pessoa continua com uma única pasta", pastasDaPessoa === 1, String(pastasDaPessoa));

  // Reutilização legítima: mesma pasta, mesmo CPF → atualiza o número do processo.
  const rPacMesmaPasta = await chamar(tAdmin, "createPacienteJudicial", [
    { cpf: PACIENTE, numeroPasta: PASTA, numeroProcesso: `${PREFIXO}PROC-1B`, medicamentos: [] },
  ]);
  check("mesma pasta e mesmo CPF é aceito (atualiza o processo)", rPacMesmaPasta?.success === true,
    JSON.stringify(rPacMesmaPasta).slice(0, 140));
  const procAtualizado = (await db.query(
    "select numero_processo from farmacia_pacientes where numero_pasta = $1", [PASTA],
  )).rows[0]?.numero_processo;
  check("número do processo foi atualizado", procAtualizado === `${PREFIXO}PROC-1B`, procAtualizado);

  // ── 2. Medicamentos: catálogo, chave nome + concentração ────────────────
  console.log("\n2. Medicamentos: catálogo e unicidade");
  const rMed = await chamar(tAdmin, "createMedicamento", [
    { nome: `${PREFIXO}MED-A`, tipo: "Comprimido", dosagem: "50 mg", volumeFrascoMl: null },
  ]);
  check("createMedicamento responde success", rMed?.success === true, JSON.stringify(rMed).slice(0, 160));
  const medA = (await db.query(
    "select id, nome, ativo from farmacia_medicamentos where nome like $1 order by id desc limit 1",
    [`${PREFIXO}MED-A%`],
  )).rows[0];
  check("medicamento é gravado em CAIXA ALTA", medA?.nome === `${PREFIXO}MED-A`, medA?.nome);
  check("medicamento nasce ativo", medA?.ativo === true);

  const rMedDup = await chamar(tAdmin, "createMedicamento", [
    { nome: `${PREFIXO}med-a`, tipo: "Cápsula", dosagem: "50 MG", volumeFrascoMl: null },
  ]);
  check("mesmo nome e concentração é recusado (duplicidade)", rMedDup?.success === false,
    JSON.stringify(rMedDup).slice(0, 140));

  const rMedOutraConc = await chamar(tAdmin, "createMedicamento", [
    { nome: `${PREFIXO}MED-A`, tipo: "Comprimido", dosagem: "100 mg", volumeFrascoMl: null },
  ]);
  check("mesmo nome com outra concentração é aceito", rMedOutraConc?.success === true,
    JSON.stringify(rMedOutraConc).slice(0, 140));

  const rMedSemNome = await chamar(tAdmin, "createMedicamento", [
    { nome: "", tipo: "Comprimido", dosagem: "10 mg" },
  ]);
  check("medicamento sem nome é recusado", rMedSemNome?.success === false);

  const rMedFrascoInvalido = await chamar(tAdmin, "createMedicamento", [
    { nome: `${PREFIXO}MED-FRASCO`, tipo: "Frasco", dosagem: "20 mg/mL", volumeFrascoMl: 0 },
  ]);
  check("frasco com volume inválido é recusado", rMedFrascoInvalido?.success === false);

  const rMedEdita = await chamar(tAdmin, "updateMedicamento", [
    medA.id,
    { nome: `${PREFIXO}MED-A`, tipo: "Comprimido", dosagem: "50 mg", volumeFrascoMl: null },
  ]);
  check("updateMedicamento responde success", rMedEdita?.success === true, JSON.stringify(rMedEdita).slice(0, 140));

  const medB = (await db.query(
    "select id from farmacia_medicamentos where nome = $1 and dosagem = '100 mg' limit 1",
    [`${PREFIXO}MED-A`],
  )).rows[0]?.id;
  const rMedDesativa = await chamar(tAdmin, "deleteMedicamento", [medB]);
  check("deleteMedicamento desativa (não apaga)", rMedDesativa?.success === true,
    JSON.stringify(rMedDesativa).slice(0, 140));
  const medBDepois = (await db.query(
    "select ativo from farmacia_medicamentos where id = $1", [medB],
  )).rows[0];
  check("medicamento desativado permanece no banco com ativo=false",
    medBDepois?.ativo === false, JSON.stringify(medBDepois));

  // ── 3. Estoque: entrada de lote, saldo agrupado ─────────────────────────
  console.log("\n3. Estoque: entradas, lotes e validade");
  const hoje = new Date();
  const dataEntrada = hoje.toISOString().slice(0, 10);
  const validadeFutura = new Date(hoje.getTime() + 365 * 86400000).toISOString().slice(0, 10);
  const validadeProxima = new Date(hoje.getTime() + 30 * 86400000).toISOString().slice(0, 10);
  const validadeVencida = new Date(hoje.getTime() - 30 * 86400000).toISOString().slice(0, 10);

  const rLote1 = await chamar(tAdmin, "createLoteMedicamento", [
    {
      medicamentoId: medA.id,
      numeroLote: `${PREFIXO}LOTE-1`,
      fornecedor: "Fornecedor Teste",
      qtdInicial: 100,
      valorUnitario: 2.5,
      dataEntrada,
      dataValidade: validadeFutura,
    },
  ]);
  check("createLoteMedicamento responde success", rLote1?.success === true, JSON.stringify(rLote1).slice(0, 160));
  const lote1 = (await db.query(
    "select id, qtd_inicial from farmacia_lotes_medicamentos where numero_lote = $1", [`${PREFIXO}LOTE-1`],
  )).rows[0];
  check("lote gravado com a quantidade inicial", Number(lote1?.qtd_inicial) === 100, JSON.stringify(lote1));

  const rLote2 = await chamar(tAdmin, "createLoteMedicamento", [
    {
      medicamentoId: medA.id,
      numeroLote: `${PREFIXO}LOTE-2`,
      fornecedor: "Fornecedor Teste",
      qtdInicial: 50,
      valorUnitario: 3,
      dataEntrada,
      dataValidade: validadeProxima,
    },
  ]);
  check("segundo lote (validade mais próxima) é aceito", rLote2?.success === true);
  const lote2 = (await db.query(
    "select id from farmacia_lotes_medicamentos where numero_lote = $1", [`${PREFIXO}LOTE-2`],
  )).rows[0];

  const rLoteVencido = await chamar(tAdmin, "createLoteMedicamento", [
    {
      medicamentoId: medA.id,
      numeroLote: `${PREFIXO}LOTE-VENCIDO`,
      fornecedor: "Fornecedor Teste",
      qtdInicial: 10,
      valorUnitario: 1,
      dataEntrada,
      dataValidade: validadeVencida,
    },
  ]);
  check("lote com validade vencida é aceito no cadastro (controle é na dispensação)",
    rLoteVencido?.success === true, JSON.stringify(rLoteVencido).slice(0, 140));

  const estoqueAgrupado = await chamar(tAdmin, "getEstoqueAgrupado", []);
  const linhaEstoque = (Array.isArray(estoqueAgrupado) ? estoqueAgrupado : [])
    .find((e) => Number(e.medicamentoId) === Number(medA.id));
  check("saldo agrupado soma os lotes (100 + 50 + 10)", Number(linhaEstoque?.qtdTotal) === 160,
    JSON.stringify(linhaEstoque));

  // ── 4. Dispensação: FEFO, lote vencido, estoque insuficiente ────────────
  console.log("\n4. Dispensação: FEFO e estoque");
  const rDisp = await chamar(tOperador, "registrarDispensacao", [
    { numeroPasta: PASTA, itens: [{ medicamentoId: medA.id, qtdEntregue: 20 }], observacao: "Teste" },
  ]);
  check("registrarDispensacao responde success", rDisp?.success === true, JSON.stringify(rDisp).slice(0, 160));

  const dispensados = (await db.query(
    `select dm.lote_medicamento_id, dm.qtd_entregue
       from farmacia_dispensacoes_medicamentos dm
       join farmacia_lotes_medicamentos lm on lm.id = dm.lote_medicamento_id
      where dm.paciente_pasta = $1
      order by dm.id`,
    [PASTA],
  )).rows;
  check("dispensação saiu do lote de validade mais próxima (FEFO)",
    dispensados.length === 1 && Number(dispensados[0].lote_medicamento_id) === Number(lote2.id),
    JSON.stringify(dispensados));
  check("quantidade entregue é a solicitada", Number(dispensados[0]?.qtd_entregue) === 20,
    JSON.stringify(dispensados[0]));

  const saldoLote1 = (await db.query(
    `select (lm.qtd_inicial - coalesce((select sum(qtd_entregue) from farmacia_dispensacoes_medicamentos where lote_medicamento_id = lm.id), 0))::int as saldo
       from farmacia_lotes_medicamentos lm where lm.id = $1`, [lote1.id],
  )).rows[0].saldo;
  check("lote de validade distante permanece intacto", saldoLote1 === 100, String(saldoLote1));

  const rDispVencido = await chamar(tOperador, "registrarDispensacao", [
    { numeroPasta: PASTA, itens: [{ medicamentoId: medA.id, qtdEntregue: 500 }], observacao: "Insuficiente" },
  ]);
  check("estoque insuficiente é recusado", rDispVencido?.success === false,
    JSON.stringify(rDispVencido).slice(0, 140));
  const totalDisp = (await db.query(
    "select count(*)::int n from farmacia_dispensacoes_medicamentos where paciente_pasta = $1", [PASTA],
  )).rows[0].n;
  check("recusa não grava dispensação parcial (transação)", totalDisp === 1, String(totalDisp));

  // Medicamento sem lote: recusa e nada gravado.
  const medSemEstoque = (await db.query(
    "select id from farmacia_medicamentos where nome like $1 and dosagem = '100 mg' limit 1",
    [`${PREFIXO}MED-A`],
  )).rows[0]?.id;
  const rDispSemLote = await chamar(tOperador, "registrarDispensacao", [
    { numeroPasta: PASTA, itens: [{ medicamentoId: medSemEstoque, qtdEntregue: 1 }], observacao: "Sem lote" },
  ]);
  check("medicamento sem estoque é recusado", rDispSemLote?.success === false,
    JSON.stringify(rDispSemLote).slice(0, 140));

  const rDispSemItens = await chamar(tOperador, "registrarDispensacao", [
    { numeroPasta: PASTA, itens: [], observacao: "Vazio" },
  ]);
  check("dispensação sem itens é recusada", rDispSemItens?.success === false);

  // ── 5. Ajuste de estoque e edição de lote ───────────────────────────────
  console.log("\n5. Ajuste de estoque e edição de lote");
  const saldoAntesAjuste = 160 - 20; // 140: lotes 100 + 50 + 10 − 20 dispensados
  const rAjuste = await chamar(tAdmin, "ajustarEstoque", [
    medA.id, { saldoNovo: 130, justificativa: "Perda por quebra no transporte" },
  ]);
  check("ajustarEstoque responde success", rAjuste?.success === true, JSON.stringify(rAjuste).slice(0, 160));
  const ajuste = (await db.query(
    "select saldo_anterior, saldo_novo, delta, justificativa from farmacia_ajustes_estoque where medicamento_id = $1 order by id desc limit 1",
    [medA.id],
  )).rows[0];
  check("ajuste registra saldo anterior, novo e delta",
    Number(ajuste?.saldo_anterior) === saldoAntesAjuste &&
      Number(ajuste?.saldo_novo) === 130 && Number(ajuste?.delta) === -10,
    JSON.stringify(ajuste));
  check("justificativa do ajuste é preservada", String(ajuste?.justificativa).includes("quebra"), ajuste?.justificativa);

  const rAjusteIgual = await chamar(tAdmin, "ajustarEstoque", [
    medA.id, { saldoNovo: 130, justificativa: "Mesmo saldo" },
  ]);
  check("ajuste para o mesmo saldo é recusado", rAjusteIgual?.success === false);

  const rAjusteNegativo = await chamar(tAdmin, "ajustarEstoque", [
    medA.id, { saldoNovo: -5, justificativa: "Negativo" },
  ]);
  check("ajuste para saldo negativo é recusado", rAjusteNegativo?.success === false);

  const rAjusteSemJust = await chamar(tAdmin, "ajustarEstoque", [
    medA.id, { saldoNovo: 130, justificativa: "" },
  ]);
  check("ajuste sem justificativa é recusado", rAjusteSemJust?.success === false);

  // Lote: quantidade não pode ficar abaixo do já dispensado.
  const rLoteAbaixo = await chamar(tAdmin, "updateLoteMedicamento", [
    lote2.id,
    {
      numeroLote: `${PREFIXO}LOTE-2`,
      fornecedor: "Fornecedor Teste",
      qtdInicial: 10,
      valorUnitario: 3,
      dataEntrada,
      dataValidade: validadeProxima,
    },
  ]);
  check("lote não pode ficar abaixo do já dispensado", rLoteAbaixo?.success === false,
    JSON.stringify(rLoteAbaixo).slice(0, 160));

  const rLoteOk = await chamar(tAdmin, "updateLoteMedicamento", [
    lote2.id,
    {
      numeroLote: `${PREFIXO}LOTE-2`,
      fornecedor: "Fornecedor Teste",
      qtdInicial: 60,
      valorUnitario: 3,
      dataEntrada,
      dataValidade: validadeProxima,
    },
  ]);
  check("lote pode ser editado acima do já dispensado", rLoteOk?.success === true,
    JSON.stringify(rLoteOk).slice(0, 140));

  // ── 6. Edição do processo, inativação e reativação ──────────────────────
  console.log("\n6. Edição do processo: situação e tratamento");
  const rEdita = await chamar(tAdmin, "editarProcessoFarmacia", [
    {
      numeroPasta: PASTA,
      numeroProcesso: `${PREFIXO}PROC-1C`,
      status: "ATIVO",
      medicamentos: [{ medicamentoId: medA.id, qtdMensal: 30, statusMedication: "Ativo" }],
    },
  ]);
  check("editarProcessoFarmacia responde success", rEdita?.success === true, JSON.stringify(rEdita).slice(0, 160));
  const trat = (await db.query(
    "select medicamento_id, qtd_prescrita_mensal, ativo from farmacia_tratamentos_pacientes where paciente_pasta = $1",
    [PASTA],
  )).rows;
  check("tratamento do paciente é gravado com a quantidade mensal",
    trat.length === 1 && Number(trat[0].qtd_prescrita_mensal) === 30 && trat[0].ativo === true,
    JSON.stringify(trat));

  const rInativaSemJust = await chamar(tAdmin, "editarProcessoFarmacia", [
    { numeroPasta: PASTA, numeroProcesso: `${PREFIXO}PROC-1C`, status: "INATIVO", justificativaInativacao: "" },
  ]);
  check("inativar sem justificativa é recusado", rInativaSemJust?.success === false,
    JSON.stringify(rInativaSemJust).slice(0, 140));

  const rInativaCurta = await chamar(tAdmin, "editarProcessoFarmacia", [
    { numeroPasta: PASTA, numeroProcesso: `${PREFIXO}PROC-1C`, status: "INATIVO", justificativaInativacao: "curta" },
  ]);
  check("justificativa curta é recusada", rInativaCurta?.success === false);

  const rInativa = await chamar(tAdmin, "editarProcessoFarmacia", [
    {
      numeroPasta: PASTA,
      numeroProcesso: `${PREFIXO}PROC-1C`,
      status: "INATIVO",
      justificativaInativacao: "Processo inativado para teste de integração",
    },
  ]);
  check("inativar com justificativa é aceito", rInativa?.success === true, JSON.stringify(rInativa).slice(0, 140));
  const inativado = (await db.query(
    "select status, justificativa_inativacao from farmacia_pacientes where numero_pasta = $1", [PASTA],
  )).rows[0];
  check("processo fica INATIVO com a justificativa gravada",
    String(inativado?.status).toUpperCase() === "INATIVO" &&
      String(inativado?.justificativa_inativacao).includes("teste de integração"),
    JSON.stringify(inativado));

  const rReativa = await chamar(tAdmin, "editarProcessoFarmacia", [
    { numeroPasta: PASTA, numeroProcesso: `${PREFIXO}PROC-1C`, status: "ATIVO" },
  ]);
  check("reativar é aceito", rReativa?.success === true, JSON.stringify(rReativa).slice(0, 140));
  const reativado = (await db.query(
    "select status, justificativa_inativacao from farmacia_pacientes where numero_pasta = $1", [PASTA],
  )).rows[0];
  check("reativar preserva o histórico da última inativação",
    String(reativado?.status).toUpperCase() === "ATIVO" &&
      String(reativado?.justificativa_inativacao).includes("teste de integração"),
    JSON.stringify(reativado));

  const rEditaInexistente = await chamar(tAdmin, "editarProcessoFarmacia", [
    { numeroPasta: `${PREFIXO}NAO-EXISTE`, numeroProcesso: "X", status: "ATIVO" },
  ]);
  check("editar processo inexistente é recusado", rEditaInexistente?.success === false);

  // ── 7. Exclusão: histórico preservado ───────────────────────────────────
  console.log("\n7. Exclusão do processo");
  const rExcluiComDisp = await chamar(tAdmin, "excluirProcessoFarmacia", [PASTA, { confirmado: true }]);
  check("processo com dispensação não pode ser excluído", rExcluiComDisp?.success === false,
    JSON.stringify(rExcluiComDisp).slice(0, 200));
  const aindaExiste = (await db.query(
    "select count(*)::int n from farmacia_pacientes where numero_pasta = $1", [PASTA],
  )).rows[0].n;
  check("processo e histórico continuam no banco", aindaExiste === 1, String(aindaExiste));

  const rExcluiSemConfirmar = await chamar(tAdmin, "excluirProcessoFarmacia", [PASTA, { confirmado: false }]);
  check("exclusão sem confirmação é recusada", rExcluiSemConfirmar?.success === false);

  // Processo sem dispensação: pode ser excluído.
  await chamar(tAdmin, "createPacienteJudicial", [
    { cpf: PACIENTE2, numeroPasta: PASTA2, numeroProcesso: `${PREFIXO}PROC-2`, medicamentos: [] },
  ]);
  const rExcluiOk = await chamar(tAdmin, "excluirProcessoFarmacia", [PASTA2, { confirmado: true }]);
  check("processo sem dispensação é excluído", rExcluiOk?.success === true,
    JSON.stringify(rExcluiOk).slice(0, 160));
  const removido = (await db.query(
    "select count(*)::int n from farmacia_pacientes where numero_pasta = $1", [PASTA2],
  )).rows[0].n;
  check("processo excluído sai do banco", removido === 0, String(removido));

  // ── 8. Permissões por funcionalidade ────────────────────────────────────
  console.log("\n8. Permissões por funcionalidade");
  const rSemModulo = await chamar(tSemModulo, "createPacienteJudicial", [
    { cpf: PACIENTE, numeroPasta: `${PREFIXO}PASTA-SM`, numeroProcesso: "X", medicamentos: [] },
  ]);
  check("usuário sem vínculo com FARMACIA é recusado", rSemModulo?.success === false,
    JSON.stringify(rSemModulo).slice(0, 120));
  const rSemSessao = await chamar(null, "createPacienteJudicial", [
    { cpf: PACIENTE, numeroPasta: `${PREFIXO}PASTA-SS`, numeroProcesso: "X", medicamentos: [] },
  ]);
  check("chamada sem sessão é recusada", rSemSessao?.success === false);

  // OPERADOR: pacote do perfil (pacientes:visualizar, dispensacao:criar) —
  // não é administrador do módulo.
  const rOperCriaPac = await chamar(tOperador, "createPacienteJudicial", [
    { cpf: PACIENTE2, numeroPasta: `${PREFIXO}PASTA-OP`, numeroProcesso: "X", medicamentos: [] },
  ]);
  check("OPERADOR não cria processo (pacientes:criar é do administrador)",
    rOperCriaPac?.success === false, JSON.stringify(rOperCriaPac).slice(0, 140));
  const rOperEditaPac = await chamar(tOperador, "editarProcessoFarmacia", [
    { numeroPasta: PASTA, numeroProcesso: `${PREFIXO}PROC-1C`, status: "ATIVO" },
  ]);
  check("OPERADOR não edita processo (pacientes:editar é do administrador)",
    rOperEditaPac?.success === false, JSON.stringify(rOperEditaPac).slice(0, 140));
  const rOperMed = await chamar(tOperador, "createMedicamento", [
    { nome: `${PREFIXO}MED-OP`, tipo: "Comprimido", dosagem: "5 mg" },
  ]);
  check("OPERADOR não cadastra medicamento", rOperMed?.success === false);
  const rOperLote = await chamar(tOperador, "createLoteMedicamento", [
    { medicamentoId: medA.id, numeroLote: `${PREFIXO}LOTE-OP`, fornecedor: "X", qtdInicial: 5, valorUnitario: 1, dataEntrada, dataValidade: validadeFutura },
  ]);
  check("OPERADOR não dá entrada em lote", rOperLote?.success === false);
  const rOperAjuste = await chamar(tOperador, "ajustarEstoque", [
    medA.id, { saldoNovo: 100, justificativa: "Teste de permissão" },
  ]);
  check("OPERADOR não ajusta estoque", rOperAjuste?.success === false);
  const rOperExclui = await chamar(tOperador, "excluirProcessoFarmacia", [PASTA, { confirmado: true }]);
  check("OPERADOR não exclui processo", rOperExclui?.success === false);

  // OPERADOR DISPENSA (dispensacao:criar no pacote do perfil).
  const rOperDispensa = await chamar(tOperador, "registrarDispensacao", [
    { numeroPasta: PASTA, itens: [{ medicamentoId: medA.id, qtdEntregue: 1 }], observacao: "Operador" },
  ]);
  check("OPERADOR autorizado registra dispensação", rOperDispensa?.success === true,
    JSON.stringify(rOperDispensa).slice(0, 160));

  // AUDITOR: somente leitura.
  const rAudCria = await chamar(tAuditor, "createPacienteJudicial", [
    { cpf: PACIENTE2, numeroPasta: `${PREFIXO}PASTA-AU`, numeroProcesso: "X", medicamentos: [] },
  ]);
  check("AUDITOR não cria processo", rAudCria?.success === false, JSON.stringify(rAudCria).slice(0, 140));
  const rAudDispensa = await chamar(tAuditor, "registrarDispensacao", [
    { numeroPasta: PASTA, itens: [{ medicamentoId: medA.id, qtdEntregue: 1 }], observacao: "Auditor" },
  ]);
  // REG-FAR-1 (corrigido): `registrarDispensacao` exige
  // `requirePermissao(MODULOS.FARMACIA, "dispensacao", "criar")`.
  check("REG-FAR-1: AUDITOR (somente leitura) não dispensa",
    rAudDispensa?.success === false, JSON.stringify(rAudDispensa).slice(0, 160));
  const rAudLe = await chamar(tAuditor, "getPacientesJudiciais", []);
  check("AUDITOR consulta os processos", Array.isArray(rAudLe) && rAudLe.length > 0,
    Array.isArray(rAudLe) ? `n=${rAudLe.length}` : JSON.stringify(rAudLe).slice(0, 120));

  // ── 9. Auditoria ────────────────────────────────────────────────────────
  console.log("\n9. Auditoria das operações");
  const aud = (await db.query(
    `select acao, entidade from audit_logs
      where modulo = 'FARMACIA_JUDICIAL'
        and (entidade_id = $1 or entidade_id like $2 or descricao like $3
             or descricao like $4 or descricao like $5 or descricao ilike $6)
      order by created_at`,
    [PASTA, `${PREFIXO}%`, `%${PREFIXO}%`, `medicamento #${medA.id}`, `estoque do medicamento #${medA.id}%`, `%ajustado%`],
  )).rows.map((r) => `${r.acao}:${r.entidade}`);
  const tem = (x) => aud.some((a) => a === x);
  check("auditoria registra SALVAR do processo", tem("SALVAR:PacienteJudicial"), aud.join(", "));
  check("auditoria registra DESATIVAR do processo", tem("DESATIVAR:PacienteJudicial"));
  check("auditoria registra REATIVAR do processo", tem("REATIVAR:PacienteJudicial"));
  check("auditoria registra CRIAR do medicamento", tem("CRIAR:Medicamento"));
  check("auditoria registra CRIAR do lote", tem("CRIAR:LoteMedicamento"));
  check("auditoria registra EDITAR do lote", tem("EDITAR:LoteMedicamento"));
  check("auditoria registra AJUSTAR do estoque", tem("AJUSTAR:Estoque"));
  check("auditoria registra DISPENSAR", tem("DISPENSAR:Dispensacao"));
  check("auditoria registra EXCLUIR do processo", tem("EXCLUIR:PacienteJudicial"));

  // ── 10. Concorrência ────────────────────────────────────────────────────
  console.log("\n10. Concorrência");
  // a) Duas dispensações simultâneas disputando o último saldo do lote.
  const loteDisputa = (await db.query(
    "select id from farmacia_lotes_medicamentos where numero_lote = $1", [`${PREFIXO}LOTE-1`],
  )).rows[0].id;
  const saldoDisputa = (await db.query(
    `select (lm.qtd_inicial - coalesce((select sum(qtd_entregue) from farmacia_dispensacoes_medicamentos where lote_medicamento_id = lm.id), 0))::int s
       from farmacia_lotes_medicamentos lm where id = $1`, [loteDisputa],
  )).rows[0].s;
  const qtdDisputa = saldoDisputa - 1; // deixa 1 unidade de folga
  const disp1 = chamar(tOperador, "registrarDispensacao", [
    { numeroPasta: PASTA, itens: [{ medicamentoId: medA.id, qtdEntregue: qtdDisputa }], observacao: "Disputa A" },
  ]);
  const disp2 = chamar(tOperador, "registrarDispensacao", [
    { numeroPasta: PASTA, itens: [{ medicamentoId: medA.id, qtdEntregue: qtdDisputa }], observacao: "Disputa B" },
  ]);
  const [r1, r2] = await Promise.all([disp1, disp2]);
  const sucessos = [r1, r2].filter((r) => r?.success === true).length;
  check("REG-FAR-2: duas dispensações simultâneas não podem consumir o mesmo saldo", sucessos === 1,
    `sucessos=${sucessos} ${JSON.stringify([r1, r2]).slice(0, 200)}`);
  const saldoFinal = (await db.query(
    `select coalesce(sum(lm.qtd_inicial - coalesce((select sum(qtd_entregue) from farmacia_dispensacoes_medicamentos where lote_medicamento_id = lm.id), 0)), 0)::int s
       from farmacia_lotes_medicamentos lm where lm.medicamento_id = $1`, [medA.id],
  )).rows[0].s;
  check("REG-FAR-2: saldo do medicamento nunca fica negativo", saldoFinal >= 0, String(saldoFinal));

  // b) Cadastro simultâneo da MESMA pasta: um cria, o outro não duplica.
  // Pessoa NOVA (sem pasta) para o cadastro simultâneo.
  await db.query(
    `insert into pessoa (cpf, nome_completo, sexo, data_nascimento, situacao, ativo)
     values ($1, 'Paciente Concorrente Teste Farmácia', 'Feminino', '1992-02-02', 'ATIVO', true)`,
    [CONCORRENTE],
  );
  const pastaConc = `${PREFIXO}PASTA-CONC`;
  const [c1, c2] = await Promise.all([
    chamar(tAdmin, "createPacienteJudicial", [
      { cpf: CONCORRENTE, numeroPasta: pastaConc, numeroProcesso: `${PREFIXO}PROC-C1`, medicamentos: [] },
    ]),
    chamar(tAdmin, "createPacienteJudicial", [
      { cpf: CONCORRENTE, numeroPasta: pastaConc, numeroProcesso: `${PREFIXO}PROC-C2`, medicamentos: [] },
    ]),
  ]);
  const linhasPasta = (await db.query(
    "select count(*)::int n from farmacia_pacientes where numero_pasta = $1", [pastaConc],
  )).rows[0].n;
  check("cadastro simultâneo da mesma pasta não duplica o registro",
    linhasPasta === 1 && (c1?.success === true || c2?.success === true),
    `linhas=${linhasPasta} ${JSON.stringify([c1, c2]).slice(0, 200)}`);
  await db.query("delete from farmacia_pacientes where numero_pasta = $1", [pastaConc]);

  // ── 11. Consultas e rotas ───────────────────────────────────────────────
  console.log("\n11. Consultas e rotas");
  const listaPac = await chamar(tAdmin, "getPacientesJudiciais", []);
  check("getPacientesJudiciais devolve lista",
    Array.isArray(listaPac) && listaPac.some((p) => p.numeroPasta === PASTA),
    Array.isArray(listaPac) ? `n=${listaPac.length}` : JSON.stringify(listaPac).slice(0, 120));

  const listaProc = await chamar(tAdmin, "listarProcessosFarmacia", [{ busca: PASTA }]);
  check("listarProcessosFarmacia encontra o processo pela pasta",
    Boolean(listaProc) && JSON.stringify(listaProc).includes(PASTA),
    JSON.stringify(listaProc).slice(0, 200));

  const detalhe = await chamar(tAdmin, "obterProcessoFarmacia", [PASTA]);
  check("obterProcessoFarmacia devolve o processo",
    Boolean(detalhe) && JSON.stringify(detalhe).includes(PASTA),
    JSON.stringify(detalhe).slice(0, 200));

  const medsPac = await chamar(tAdmin, "getMedicamentosDoPaciente", [PASTA]);
  check("getMedicamentosDoPaciente devolve o tratamento",
    JSON.stringify(medsPac).includes(`${PREFIXO}MED-A`),
    JSON.stringify(medsPac).slice(0, 200));

  const relEntradas = await chamar(tAdmin, "getRelatorioEntradas", [dataEntrada, dataEntrada]);
  check("relatório de entradas inclui o lote do teste",
    JSON.stringify(relEntradas).includes(`${PREFIXO}LOTE-1`),
    JSON.stringify(relEntradas).slice(0, 160));

  const relSaidas = await chamar(tAdmin, "getRelatorioSaidas", [dataEntrada, dataEntrada]);
  check("relatório de saídas inclui a dispensação do teste",
    JSON.stringify(relSaidas).includes(PASTA),
    JSON.stringify(relSaidas).slice(0, 160));

  const rotaMed = await getJson(tAdmin, "/api/farmacia/medicamentos");
  check("GET /api/farmacia/medicamentos responde 200 para o módulo",
    rotaMed.status === 200 && Array.isArray(rotaMed.corpo?.data),
    `${rotaMed.status} ${JSON.stringify(rotaMed.corpo).slice(0, 120)}`);
  const rotaSemSessao = await getJson(null, "/api/farmacia/medicamentos");
  check("rota de medicamentos sem sessão é recusada",
    rotaSemSessao.status === 401 || rotaSemSessao.status === 403,
    String(rotaSemSessao.status));
  const rotaSemModulo = await getJson(tSemModulo, "/api/farmacia/medicamentos");
  check("rota de medicamentos sem vínculo no módulo é recusada",
    rotaSemModulo.status === 403, String(rotaSemModulo.status));

  // ── 12. Gestão de estoque: baixa por lote, estoque mínimo, alertas ──────
  console.log("\n12. Gestão de estoque: baixa, estoque mínimo, alertas");
  const dias = (n) => new Date(hoje.getTime() + n * 86400000).toISOString().slice(0, 10);

  // Medicamento próprio do cenário (não interfere nos saldos dos anteriores).
  await chamar(tAdmin, "createMedicamento", [
    { nome: `${PREFIXO}MED-GESTAO`, tipo: "Comprimido", dosagem: "25 mg", volumeFrascoMl: null },
  ]);
  const medG = (await db.query(
    "select id from farmacia_medicamentos where nome = $1 and dosagem = '25 mg' limit 1",
    [`${PREFIXO}MED-GESTAO`],
  )).rows[0].id;

  // Lote G1: validade distante, 100 un. | G2: vence em 10 dias, 40 un. |
  // G3: já vencido, 15 un.
  for (const [nome, qtd, validade] of [
    [`${PREFIXO}LOTE-G1`, 100, dias(365)],
    [`${PREFIXO}LOTE-G2`, 40, dias(10)],
    [`${PREFIXO}LOTE-G3`, 15, dias(-5)],
  ]) {
    await chamar(tAdmin, "createLoteMedicamento", [
      { medicamentoId: medG, numeroLote: nome, fornecedor: "Fornecedor Teste", qtdInicial: qtd, valorUnitario: 2, dataEntrada, dataValidade: validade },
    ]);
  }
  const loteG = {};
  for (const r of (await db.query(
    "select id, numero_lote from farmacia_lotes_medicamentos where medicamento_id = $1", [medG],
  )).rows) loteG[r.numero_lote] = r.id;
  const G1 = loteG[`${PREFIXO}LOTE-G1`];
  const G2 = loteG[`${PREFIXO}LOTE-G2`];
  const G3 = loteG[`${PREFIXO}LOTE-G3`];

  // a) Saldo físico × disponível (lote vencido fica no físico, sai do disponível)
  const agrG = (await chamar(tAdmin, "getEstoqueAgrupado", [])).find(
    (e) => Number(e.medicamentoId) === Number(medG),
  );
  check("saldo físico soma lotes vencidos (100+40+15=155)", Number(agrG?.qtdTotal) === 155, JSON.stringify(agrG));
  check("saldo disponível exclui o lote vencido (140)", Number(agrG?.qtdDisponivel) === 140, JSON.stringify(agrG));
  check("medicamento sem mínimo configurado não recebe limite (estoqueMinimo null)",
    agrG?.estoqueMinimo === null || agrG?.estoqueMinimo === undefined, JSON.stringify(agrG?.estoqueMinimo));

  // b) Baixa: validações no servidor
  const rBaixaSemJust = await chamar(tAdmin, "darBaixaEstoque", [
    { loteId: G1, quantidade: 10, motivo: "AVARIA", justificativa: "" },
  ]);
  check("baixa sem justificativa é recusada", rBaixaSemJust?.success === false,
    JSON.stringify(rBaixaSemJust).slice(0, 140));
  const rBaixaMotivoInvalido = await chamar(tAdmin, "darBaixaEstoque", [
    { loteId: G1, quantidade: 10, motivo: "QUALQUER", justificativa: "Justificativa válida de teste" },
  ]);
  check("baixa com motivo inválido é recusada", rBaixaMotivoInvalido?.success === false);
  const rBaixaQtdInvalida = await chamar(tAdmin, "darBaixaEstoque", [
    { loteId: G1, quantidade: 0, motivo: "AVARIA", justificativa: "Justificativa válida de teste" },
  ]);
  check("baixa com quantidade zero é recusada", rBaixaQtdInvalida?.success === false);
  const rBaixaQtdMaior = await chamar(tAdmin, "darBaixaEstoque", [
    { loteId: G1, quantidade: 999, motivo: "AVARIA", justificativa: "Justificativa válida de teste" },
  ]);
  check("baixa maior que o saldo do lote é recusada", rBaixaQtdMaior?.success === false,
    JSON.stringify(rBaixaQtdMaior).slice(0, 140));
  const semBaixa = (await db.query(
    "select count(*)::int n from farmacia_baixas_estoque where lote_medicamento_id = $1", [G1],
  )).rows[0].n;
  check("recusas não gravam baixa", semBaixa === 0, String(semBaixa));

  // c) Baixa parcial por avaria
  const rBaixaParcial = await chamar(tAdmin, "darBaixaEstoque", [
    { loteId: G1, quantidade: 10, motivo: "AVARIA", justificativa: "Caixas amassadas no recebimento" },
  ]);
  check("baixa parcial responde success", rBaixaParcial?.success === true,
    JSON.stringify(rBaixaParcial).slice(0, 160));
  const bx1 = (await db.query(
    "select quantidade, motivo, saldo_anterior, saldo_posterior, justificativa, responsavel from farmacia_baixas_estoque where lote_medicamento_id = $1 order by id desc limit 1", [G1],
  )).rows[0];
  check("baixa registra saldo anterior/posterior (100 → 90)",
    Number(bx1?.saldo_anterior) === 100 && Number(bx1?.saldo_posterior) === 90, JSON.stringify(bx1));
  check("baixa registra motivo, justificativa e responsável",
    bx1?.motivo === "AVARIA" && String(bx1?.justificativa).includes("amassadas") && Boolean(bx1?.responsavel),
    JSON.stringify(bx1));
  const saldoG1 = (await db.query(
    `select (lm.qtd_inicial - coalesce((select sum(quantidade) from farmacia_baixas_estoque where lote_medicamento_id = lm.id),0))::int s
       from farmacia_lotes_medicamentos lm where id = $1`, [G1],
  )).rows[0].s;
  check("saldo do lote cai para 90 após a baixa", saldoG1 === 90, String(saldoG1));
  check("lote não é excluído pela baixa", Boolean((await db.query(
    "select id from farmacia_lotes_medicamentos where id = $1", [G1],
  )).rows[0]));

  // d) Baixa de lote vencido (motivo VENCIMENTO) — total
  const rBaixaVencido = await chamar(tAdmin, "darBaixaEstoque", [
    { loteId: G3, quantidade: 15, motivo: "VENCIMENTO", justificativa: "Lote vencido, retirado da dispensação" },
  ]);
  check("baixa total de lote vencido responde success", rBaixaVencido?.success === true,
    JSON.stringify(rBaixaVencido).slice(0, 160));

  // e) Outros motivos aceitos (PERDA_EXTRAVIO, RECOLHIMENTO, OUTROS)
  for (const [motivo, qtd] of [["PERDA_EXTRAVIO", 1], ["RECOLHIMENTO", 1], ["OUTROS", 1]]) {
    const r = await chamar(tAdmin, "darBaixaEstoque", [
      { loteId: G1, quantidade: qtd, motivo, justificativa: `Baixa de teste — ${motivo}` },
    ]);
    check(`motivo ${motivo} é aceito na baixa`, r?.success === true, JSON.stringify(r).slice(0, 140));
  }

  // f) Saldo após as baixas: G1 87, G2 40, G3 0 → físico 127
  const agrG2 = (await chamar(tAdmin, "getEstoqueAgrupado", [])).find(
    (e) => Number(e.medicamentoId) === Number(medG),
  );
  check("saldo físico após baixas = 127", Number(agrG2?.qtdTotal) === 127, JSON.stringify(agrG2));
  check("saldo disponível após baixas = 127 (vencido zerado)", Number(agrG2?.qtdDisponivel) === 127,
    JSON.stringify(agrG2));

  // g) Estoque mínimo: abaixo / igual / acima / zerado / sem mínimo
  const rMin = await chamar(tAdmin, "configurarEstoqueMinimo", [medG, { estoqueMinimo: 200 }]);
  check("configurarEstoqueMinimo responde success", rMin?.success === true, JSON.stringify(rMin).slice(0, 140));
  const alertas1 = await chamar(tAdmin, "getAlertasEstoque", [30]);
  const linha1 = (alertas1?.medicamentos || []).find((m) => Number(m.medicamentoId) === Number(medG));
  check("mínimo 200 > disponível 127 → situação BAIXO", linha1?.situacao === "BAIXO", JSON.stringify(linha1));
  check("mínimo 200: medicamento entra em medicamentosBaixo",
    (alertas1?.medicamentosBaixoLista || []).some((m) => Number(m.medicamentoId) === Number(medG)));

  await chamar(tAdmin, "configurarEstoqueMinimo", [medG, { estoqueMinimo: 127 }]);
  const alertas2 = await chamar(tAdmin, "getAlertasEstoque", [30]);
  const linha2 = (alertas2?.medicamentos || []).find((m) => Number(m.medicamentoId) === Number(medG));
  check("disponível igual ao mínimo (127 = 127) → BAIXO", linha2?.situacao === "BAIXO", JSON.stringify(linha2));

  await chamar(tAdmin, "configurarEstoqueMinimo", [medG, { estoqueMinimo: 126 }]);
  const alertas3 = await chamar(tAdmin, "getAlertasEstoque", [30]);
  const linha3 = (alertas3?.medicamentos || []).find((m) => Number(m.medicamentoId) === Number(medG));
  check("disponível acima do mínimo (127 > 126) → OK", linha3?.situacao === "OK", JSON.stringify(linha3));

  // mínimo removido (vazio) → sem limite
  const rMinVazio = await chamar(tAdmin, "configurarEstoqueMinimo", [medG, { estoqueMinimo: null }]);
  check("estoque mínimo pode ser removido (sem mínimo)", rMinVazio?.success === true,
    JSON.stringify(rMinVazio).slice(0, 140));
  const linha4 = ((await chamar(tAdmin, "getAlertasEstoque", [30]))?.medicamentos || [])
    .find((m) => Number(m.medicamentoId) === Number(medG));
  check("sem mínimo configurado o medicamento não fica BAIXO", linha4?.situacao === "OK" && linha4?.estoqueMinimo === null,
    JSON.stringify(linha4));

  // zerado: baixa total do restante de G1 e G2
  await chamar(tAdmin, "darBaixaEstoque", [
    { loteId: G1, quantidade: 87, motivo: "OUTROS", justificativa: "Baixa total do lote para o cenário de zerado" },
  ]);
  await chamar(tAdmin, "darBaixaEstoque", [
    { loteId: G2, quantidade: 40, motivo: "VENCIMENTO", justificativa: "Baixa total do lote próximo do vencimento" },
  ]);
  const alertas4 = await chamar(tAdmin, "getAlertasEstoque", [30]);
  const linha5 = (alertas4?.medicamentos || []).find((m) => Number(m.medicamentoId) === Number(medG));
  check("saldo zerado → situação ZERADO (separado de BAIXO)", linha5?.situacao === "ZERADO", JSON.stringify(linha5));
  check("zerado entra em medicamentosZerados",
    (alertas4?.medicamentosZeradosLista || []).some((m) => Number(m.medicamentoId) === Number(medG)));

  // h) Lotes zerados não geram alerta de vencimento
  const lotesG = (alertas4?.lotes || []).filter((l) => Number(l.medicamentoId) === Number(medG));
  check("lote zerado não aparece como vencido nem próximo",
    lotesG.every((l) => l.saldoFisico === 0 && l.situacao === "SEM_SALDO"), JSON.stringify(lotesG));
  check("nenhum lote zerado em lotesVencidosLista",
    !(alertas4?.lotesVencidosLista || []).some((l) => Number(l.medicamentoId) === Number(medG)));
  check("nenhum lote zerado em lotesProximosLista",
    !(alertas4?.lotesProximosLista || []).some((l) => Number(l.medicamentoId) === Number(medG)));

  // i) Limites do período de alerta: validade de hoje e no limite dos 30 dias
  for (const [nome, qtd, validade] of [
    [`${PREFIXO}LOTE-G4`, 5, dias(0)],
    [`${PREFIXO}LOTE-G5`, 5, dias(30)],
    [`${PREFIXO}LOTE-G6`, 5, dias(31)],
  ]) {
    await chamar(tAdmin, "createLoteMedicamento", [
      { medicamentoId: medG, numeroLote: nome, fornecedor: "Fornecedor Teste", qtdInicial: qtd, valorUnitario: 2, dataEntrada, dataValidade: validade },
    ]);
  }
  const alertas5 = await chamar(tAdmin, "getAlertasEstoque", [30]);
  const sit = (nome) => (alertas5?.lotes || []).find((l) => l.numeroLote === nome)?.situacao;
  check("validade na data atual → PROXIMO", sit(`${PREFIXO}LOTE-G4`) === "PROXIMO", sit(`${PREFIXO}LOTE-G4`));
  check("validade no limite dos 30 dias → PROXIMO", sit(`${PREFIXO}LOTE-G5`) === "PROXIMO", sit(`${PREFIXO}LOTE-G5`));
  check("validade em 31 dias → VALIDO", sit(`${PREFIXO}LOTE-G6`) === "VALIDO", sit(`${PREFIXO}LOTE-G6`));

  // prazo configurável: 60 dias passa a classificar o lote de 31 dias como próximo
  const alertas60 = await chamar(tAdmin, "getAlertasEstoque", [60]);
  check("prazo de alerta configurável (60 dias) muda a classificação",
    (alertas60?.lotes || []).find((l) => l.numeroLote === `${PREFIXO}LOTE-G6`)?.situacao === "PROXIMO",
    JSON.stringify(alertas60?.lotes?.find((l) => l.numeroLote === `${PREFIXO}LOTE-G6`)));
  check("indicador de vencidos é contagem de LOTES (não de medicamentos)",
    typeof alertas5?.lotesVencidos === "number" && typeof alertas5?.medicamentosAlerta === "number");

  // j) Permissões específicas no backend
  const rOperBaixa = await chamar(tOperador, "darBaixaEstoque", [
    { loteId: G1, quantidade: 1, motivo: "AVARIA", justificativa: "Teste de permissão do operador" },
  ]);
  check("OPERADOR sem baixa_estoque:gerenciar é recusado na baixa",
    rOperBaixa?.success === false, JSON.stringify(rOperBaixa).slice(0, 140));
  const rOperMin = await chamar(tOperador, "configurarEstoqueMinimo", [medG, { estoqueMinimo: 5 }]);
  check("OPERADOR sem estoque_minimo:gerenciar é recusado no mínimo",
    rOperMin?.success === false, JSON.stringify(rOperMin).slice(0, 140));
  const rAudBaixa = await chamar(tAuditor, "darBaixaEstoque", [
    { loteId: G1, quantidade: 1, motivo: "AVARIA", justificativa: "Teste de permissão do auditor" },
  ]);
  check("AUDITOR é recusado na baixa", rAudBaixa?.success === false);
  const rSemModBaixa = await chamar(tSemModulo, "darBaixaEstoque", [
    { loteId: G1, quantidade: 1, motivo: "AVARIA", justificativa: "Teste de permissão sem módulo" },
  ]);
  check("usuário sem vínculo no módulo é recusado na baixa", rSemModBaixa?.success === false);
  const rLeituraAlertas = await chamar(tAuditor, "getAlertasEstoque", [30]);
  check("AUDITOR consulta os alertas de estoque", Boolean(rLeituraAlertas?.lotes),
    JSON.stringify(rLeituraAlertas).slice(0, 120));

  // k) Isolamento entre lotes e entre medicamentos de concentrações diferentes
  await chamar(tAdmin, "createMedicamento", [
    { nome: `${PREFIXO}MED-GESTAO`, tipo: "Comprimido", dosagem: "75 mg", volumeFrascoMl: null },
  ]);
  const medG2 = (await db.query(
    "select id from farmacia_medicamentos where nome = $1 and dosagem = '75 mg' limit 1", [`${PREFIXO}MED-GESTAO`],
  )).rows[0].id;
  await chamar(tAdmin, "createLoteMedicamento", [
    { medicamentoId: medG2, numeroLote: `${PREFIXO}LOTE-H1`, fornecedor: "Fornecedor Teste", qtdInicial: 8, valorUnitario: 1, dataEntrada, dataValidade: dias(200) },
  ]);
  const H1 = (await db.query(
    "select id from farmacia_lotes_medicamentos where numero_lote = $1", [`${PREFIXO}LOTE-H1`],
  )).rows[0].id;
  await chamar(tAdmin, "darBaixaEstoque", [
    { loteId: H1, quantidade: 3, motivo: "AVARIA", justificativa: "Baixa isolada no medicamento de 75 mg" },
  ]);
  const saldoH1 = (await db.query(
    `select (lm.qtd_inicial - coalesce((select sum(quantidade) from farmacia_baixas_estoque where lote_medicamento_id = lm.id),0))::int s
       from farmacia_lotes_medicamentos lm where id = $1`, [H1],
  )).rows[0].s;
  check("baixa de um medicamento não afeta a concentração diferente", saldoH1 === 5, String(saldoH1));
  const agrG3 = (await chamar(tAdmin, "getEstoqueAgrupado", [])).find(
    (e) => Number(e.medicamentoId) === Number(medG),
  );
  check("baixa do medicamento de 75 mg não altera o saldo do de 25 mg",
    Number(agrG3?.qtdTotal) === 15, JSON.stringify(agrG3));

  // l) Baixa simultânea do mesmo lote não pode gerar saldo negativo
  const [b1, b2] = await Promise.all([
    chamar(tAdmin, "darBaixaEstoque", [
      { loteId: H1, quantidade: 4, motivo: "AVARIA", justificativa: "Baixa simultânea A do mesmo lote" },
    ]),
    chamar(tAdmin, "darBaixaEstoque", [
      { loteId: H1, quantidade: 4, motivo: "AVARIA", justificativa: "Baixa simultânea B do mesmo lote" },
    ]),
  ]);
  const sucessosBaixa = [b1, b2].filter((r) => r?.success === true).length;
  const saldoH1Final = (await db.query(
    `select (lm.qtd_inicial - coalesce((select sum(quantidade) from farmacia_baixas_estoque where lote_medicamento_id = lm.id),0))::int s
       from farmacia_lotes_medicamentos lm where id = $1`, [H1],
  )).rows[0].s;
  check("baixas simultâneas do mesmo lote: apenas uma consome o saldo", sucessosBaixa === 1,
    `sucessos=${sucessosBaixa} ${JSON.stringify([b1, b2]).slice(0, 200)}`);
  check("saldo do lote nunca fica negativo", saldoH1Final >= 0, String(saldoH1Final));

  // m) Baixa simultânea com dispensação do MESMO LOTE.
  // A disputa precisa ser pelo mesmo lote: o medicamento medG tem G4 (vence
  // hoje, 5 un.), G5 (30 dias) e G6 (31 dias). A dispensação segue FEFO e
  // começaria por G4; se a baixa chegar antes, ela consome G4 e a dispensação
  // desce para G5 — saldo não fica negativo, mas os dois sucessos consomem
  // lotes diferentes (não é disputa). Por isso a dispensação pede 10 un., que
  // só cabem com G4 inteiro (5) + G5 (5): sobram duas saídas legítimas, ambas
  // esgotando o medicamento — e nunca as duas usando o mesmo lote.
  const G4 = (await db.query(
    "select id from farmacia_lotes_medicamentos where numero_lote = $1", [`${PREFIXO}LOTE-G4`],
  )).rows[0].id;
  const [bxSim, dispSim] = await Promise.all([
    chamar(tAdmin, "darBaixaEstoque", [
      { loteId: G4, quantidade: 5, motivo: "AVARIA", justificativa: "Baixa simultânea com a dispensação" },
    ]),
    chamar(tOperador, "registrarDispensacao", [
      { numeroPasta: PASTA, itens: [{ medicamentoId: medG, qtdEntregue: 10 }], observacao: "Concorrência baixa" },
    ]),
  ]);
  const saldoG4 = (await db.query(
    `select (lm.qtd_inicial
             - coalesce((select sum(qtd_entregue) from farmacia_dispensacoes_medicamentos where lote_medicamento_id = lm.id),0)
             - coalesce((select sum(quantidade) from farmacia_baixas_estoque where lote_medicamento_id = lm.id),0))::int s
       from farmacia_lotes_medicamentos lm where id = $1`, [G4],
  )).rows[0].s;
  check("baixa e dispensação simultâneas não geram saldo negativo no lote", saldoG4 >= 0, String(saldoG4));
  // Leitura da disputa: o resultado aceitável é o saldo nunca negativo, sem
  // movimentação parcial e sem o MESMO saldo consumido duas vezes. Duas saídas
  // legítimas coexistem quando as duas operações se sucedem e consomem lotes
  // diferentes (baixa em G4, dispensação em G5) — o que se proíbe é as duas
  // usarem o mesmo saldo do lote (saldo negativo) ou uma delas gravar parcial.
  const consumoG4 = (await db.query(
    `select coalesce((select sum(qtd_entregue) from farmacia_dispensacoes_medicamentos where lote_medicamento_id = $1),0)::int d,
            coalesce((select sum(quantidade) from farmacia_baixas_estoque where lote_medicamento_id = $1),0)::int b`,
    [G4],
  )).rows[0];
  const movG4 = Number(consumoG4.d) + Number(consumoG4.b);
  check("baixa e dispensação simultâneas não consomem o mesmo saldo do lote",
    movG4 <= 5 && saldoG4 >= 0,
    `consumo=${movG4} saldo=${saldoG4} ${JSON.stringify([bxSim, dispSim]).slice(0, 200)}`);
  check("baixa grava o saldo exato (sem movimentação parcial)",
    bxSim?.success === false ||
      (Number(bxSim?.saldoAnterior) === 5 && Number(bxSim?.saldoPosterior) === 0),
    JSON.stringify(bxSim).slice(0, 200));
  // A dispensação só pode entregar 5 ou 10 (G4 inteiro, ou G4+G5 quando a
  // baixa chegou antes) — nunca um valor intermediário.
  const dispMov = (await db.query(
    `select coalesce(sum(qtd_entregue),0)::int t from farmacia_dispensacoes_medicamentos
      where paciente_pasta = $1 and lote_medicamento_id in
        (select id from farmacia_lotes_medicamentos where medicamento_id = $2)
        and observacao like '%Concorrência baixa%'`, [PASTA, medG],
  )).rows[0].t;
  check("dispensação simultânea entrega só o total exato (5 ou 10, nunca parcial)",
    dispSim?.success === false ? dispMov === 0 : (dispMov === 5 || dispMov === 10),
    `dispMov=${dispMov} ${JSON.stringify(dispSim).slice(0, 160)}`);
  check("lote G4 tem saldo 0 (baixa ou dispensação, nunca as duas)",
    (await db.query(
      `select (lm.qtd_inicial
               - coalesce((select sum(qtd_entregue) from farmacia_dispensacoes_medicamentos where lote_medicamento_id = lm.id),0)
               - coalesce((select sum(quantidade) from farmacia_baixas_estoque where lote_medicamento_id = lm.id),0))::int s
         from farmacia_lotes_medicamentos lm where id = $1`, [G4],
    )).rows[0].s === 0);
  check("nenhuma movimentação duplicada no lote G4 (baixa + dispensação ≤ 5)",
    (await db.query(
      `select (coalesce((select sum(qtd_entregue) from farmacia_dispensacoes_medicamentos where lote_medicamento_id = $1),0)
             + coalesce((select sum(quantidade) from farmacia_baixas_estoque where lote_medicamento_id = $1),0))::int t`,
      [G4],
    )).rows[0].t <= 5);

  // n) Auditoria das novas operações
  const audEstoque = (await db.query(
    `select acao, entidade, descricao from audit_logs
      where modulo = 'FARMACIA_JUDICIAL' and (acao in ('BAIXAR','CONFIGURAR'))
      order by created_at desc limit 40`,
  )).rows;
  check("auditoria registra BAIXAR:BaixaEstoque",
    audEstoque.some((r) => r.acao === "BAIXAR" && r.entidade === "BaixaEstoque"));
  check("auditoria registra CONFIGURAR:EstoqueMinimo",
    audEstoque.some((r) => r.acao === "CONFIGURAR" && r.entidade === "EstoqueMinimo"));
  check("auditoria da baixa descreve saldo anterior → posterior",
    audEstoque.some((r) => String(r.descricao || "").includes("→")), audEstoque[0]?.descricao);

  // o) Auditoria/histórico da baixa preservados em farmacia_baixas_estoque
  const histBaixas = (await db.query(
    `select quantidade, motivo, saldo_anterior, saldo_posterior, responsavel
       from farmacia_baixas_estoque where lote_medicamento_id = $1 order by id`, [G1],
  )).rows;
  check("histórico de baixas do lote preservado (5 registros em G1)", histBaixas.length === 5,
    String(histBaixas.length));
  check("histórico guarda motivo, saldos e responsável",
    histBaixas.every((b) => b.motivo && b.responsavel && Number(b.saldo_anterior) >= Number(b.saldo_posterior)),
    JSON.stringify(histBaixas[0]));

  // ── Limpeza final ───────────────────────────────────────────────────────
  console.log("\nLimpeza");
  await limpar();
  const restoPac = (await db.query(
    "select count(*)::int n from farmacia_pacientes where numero_pasta like $1", [`${PREFIXO}%`],
  )).rows[0].n;
  const restoMed = (await db.query(
    "select count(*)::int n from farmacia_medicamentos where nome like $1", [`${PREFIXO}%`],
  )).rows[0].n;
  const restoPessoa = (await db.query(
    "select count(*)::int n from pessoa where cpf = any($1)", [TODOS_CPFS],
  )).rows[0].n;
  const restoUsers = (await db.query(
    "select count(*)::int n from users where id = any($1)", [TODOS_CPFS],
  )).rows[0].n;
  check("limpeza removeu processos, medicamentos, pessoas e contas do teste",
    restoPac === 0 && restoMed === 0 && restoPessoa === 0 && restoUsers === 0,
    JSON.stringify({ restoPac, restoMed, restoPessoa, restoUsers }));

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
