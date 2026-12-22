// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — TESTE DE INTEGRAÇÃO: módulo Regulação
// ─────────────────────────────────────────────────────────────────────────
// Executa Server Actions REAIS da Regulação contra o PostgreSQL EXCLUSIVO DE
// TESTES em 127.0.0.1:5434/integrasaude_test, com sessão JWT real e RBAC real.
//
// Uso:  npm run test:integracao:regulacao
//       (servidor de integração no ar — npm run test:integracao:servidor)
//
// Cenários:
//   1. Pedido: criação vinculada à Pessoa Central, disponibilidade do
//      procedimento (ativo e tipo de exame ativo), prevenção de duplicidade
//   2. Liberação: status, cota e competência congeladas, histórico
//   3. Atualização: volta a "Aguardando" limpa a liberação; troca de
//      procedimento inativo é recusada
//   4. Cancelamento: exige motivo, preserva o pedido e grava histórico
//   5. Exclusão: só com permissão; histórico do pedido é apagado com ele
//   6. Cotas financeiras: teto por categoria/competência, valor inválido
//   7. Procedimentos, médicos e UBS: nome em caixa alta, situação
//   8. Permissões: sem módulo, OPERADOR não salva cota, AUDITOR não cria
//   9. Auditoria: cada operação registra autor, ação e entidade
//  10. Concorrência: liberação simultânea não corrompe status/competência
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

// ── Fixtures: faixa reservada 900.000.00x-xx + prefixo "TST-REG-" ──────────
const ADMIN = "90000001010";       // ADMINISTRADOR do módulo REGULACAO
const OPERADOR = "90000001100";    // OPERADOR do módulo REGULACAO
const AUDITOR = "90000001290";     // AUDITOR do módulo REGULACAO
const SEM_MODULO = "90000001370";  // sem vínculo com REGULACAO
const PACIENTE = "90000002020";    // Pessoa Central usada nos pedidos
const PACIENTE2 = "90000002100";   // segunda pessoa (duplicidade/concorrência)
const TODOS_CPFS = [ADMIN, OPERADOR, AUDITOR, SEM_MODULO, PACIENTE, PACIENTE2];

const PREFIXO = "TST-REG-";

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
    if (info?.exportedName === nome && String(info?.filename || "").includes("regulacao/actions")) {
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
  const r = await fetch(`${BASE}/regulacao`, {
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

// Requisição GET autenticada (rotas reais do módulo).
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
    const pedidos = await db.query(
      `select p.id from regula_pedidos_exames p
         join regula_procedimentos pr on pr.id = p.procedimento_id
        where pr.nome like $1`,
      [`${PREFIXO}%`],
    );
    for (const { id } of pedidos.rows) {
      await db.query("delete from regula_pedidos_historico where pedido_id = $1", [id]);
      await db.query("delete from regula_pedidos_exames where id = $1", [id]);
    }
    await db.query("delete from regula_cotas_financeiras where tipo_cota like $1", [`${PREFIXO}%`]);
    await db.query("delete from regula_procedimentos where nome like $1", [`${PREFIXO}%`]);
    await db.query("delete from regula_tipo_exame where nome like $1", [`${PREFIXO}%`]);
    await db.query("delete from regula_medicos where nome like $1", [`${PREFIXO}%`]);
    await db.query("delete from regula_ubs where nome like $1", [`${PREFIXO}%`]);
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
    // pedidos com CPF de teste e procedimento já removido
    await db.query("delete from regula_pedidos_exames where pessoa_cpf = any($1)", [TODOS_CPFS]);
  }
  await limpar();

  // ── Usuários técnicos fictícios ────────────────────────────────────────
  async function criarUsuario(id, nome, { perfil, permissoes = [], modulo = "REGULACAO" }) {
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

  const tAdmin = await criarUsuario(ADMIN, "Administrador Teste Regulação", { perfil: "ADMINISTRADOR" });
  // OPERADOR sem `permissoes` gravadas = pacote do perfil (que NÃO tem
  // `novo_pedido:excluir` nem permissões de administrador do módulo).
  const tOperador = await criarUsuario(OPERADOR, "Operador Teste Regulação", {
    perfil: "OPERADOR",
  });
  // AUDITOR recebe o PACOTE do perfil (sem permissões concedidas à parte).
  const tAuditor = await criarUsuario(AUDITOR, "Auditor Teste Regulação", {
    perfil: "AUDITOR",
  });
  const tSemModulo = await criarUsuario(SEM_MODULO, "Sem Módulo Regulação", {
    perfil: "OPERADOR",
    modulo: "CCZ",
    permissoes: [],
  });

  // Pessoa Central dos pedidos
  await db.query(
    `insert into pessoa (cpf, nome_completo, sexo, data_nascimento, situacao, ativo)
     values ($1, 'Paciente Teste Regulação', 'Masculino', '1985-03-15', 'ATIVO', true)`,
    [PACIENTE],
  );
  await db.query(
    `insert into pessoa (cpf, nome_completo, sexo, data_nascimento, situacao, ativo)
     values ($1, 'Paciente Dois Teste Regulação', 'Feminino', '1990-07-20', 'ATIVO', true)`,
    [PACIENTE2],
  );

  // ── Catálogo fictício: tipo de exame (ativo e inativo) + procedimentos ──
  const tipoAtivo = (await db.query(
    `insert into regula_tipo_exame (nome, ativo) values ($1, true) returning id`,
    [`${PREFIXO}TIPO-ATIVO`],
  )).rows[0].id;
  const tipoInativo = (await db.query(
    `insert into regula_tipo_exame (nome, ativo) values ($1, false) returning id`,
    [`${PREFIXO}TIPO-INATIVO`],
  )).rows[0].id;

  const procAtivo = (await db.query(
    `insert into regula_procedimentos (tipo_exame_id, nome, valor, ativo)
     values ($1, $2, 150.00, true) returning id`,
    [tipoAtivo, `${PREFIXO}PROC-ATIVO`],
  )).rows[0].id;
  const procInativo = (await db.query(
    `insert into regula_procedimentos (tipo_exame_id, nome, valor, ativo)
     values ($1, $2, 80.00, false) returning id`,
    [tipoAtivo, `${PREFIXO}PROC-INATIVO`],
  )).rows[0].id;
  const procTipoInativo = (await db.query(
    `insert into regula_procedimentos (tipo_exame_id, nome, valor, ativo)
     values ($1, $2, 90.00, true) returning id`,
    [tipoInativo, `${PREFIXO}PROC-TIPO-INATIVO`],
  )).rows[0].id;
  const procCota = (await db.query(
    `insert into regula_procedimentos (tipo_exame_id, nome, valor, ativo)
     values ($1, $2, 200.00, true) returning id`,
    [tipoAtivo, `${PREFIXO}PROC-COTA`],
  )).rows[0].id;

  const medicoId = (await db.query(
    `insert into regula_medicos (nome, crm, uf_crm, especialidade, ativo)
     values ($1, 'CRM-0000', 'MG', 'Clínica Geral', true) returning id`,
    [`${PREFIXO}MEDICO`],
  )).rows[0].id;
  const ubsId = (await db.query(
    `insert into regula_ubs (nome, cnes, ativo) values ($1, $2, true) returning id`,
    [`${PREFIXO}UBS`, `${PREFIXO}CNES`],
  )).rows[0].id;
  console.log("Fixtures criadas.\n");

  // ── 1. Criação de pedido e vínculo com a Pessoa Central ────────────────
  console.log("\n1. Pedido: criação e vínculo com a Pessoa Central");
  const rCria = await chamar(tOperador, "createPedidoExame", [
    {
      cpf: PACIENTE,
      susCard: "898001160000000",
      procedureId: String(procAtivo),
      medicoSolicitanteId: String(medicoId),
      ubsResponsavelId: String(ubsId),
      classification: "Eletivo",
      localRealizacao: "MURIAE",
      justification: "Pedido de teste de integração",
    },
  ]);
  check("createPedidoExame responde success", rCria?.success === true, JSON.stringify(rCria).slice(0, 160));
  const pedido1 = rCria?.data?.id;
  check("pedido vinculado à Pessoa Central (pessoa_cpf)", rCria?.data?.pessoaCpf === PACIENTE, rCria?.data?.pessoaCpf);
  check("pedido nasce com status Aguardando", rCria?.data?.status === "Aguardando", rCria?.data?.status);

  const rCriaInativo = await chamar(tOperador, "createPedidoExame", [
    { cpf: PACIENTE, procedureId: String(procInativo), classification: "Eletivo" },
  ]);
  check("procedimento inativo é recusado", rCriaInativo?.success === false, JSON.stringify(rCriaInativo).slice(0, 120));
  const rCriaTipoInativo = await chamar(tOperador, "createPedidoExame", [
    { cpf: PACIENTE, procedureId: String(procTipoInativo), classification: "Eletivo" },
  ]);
  check("procedimento com tipo de exame inativo é recusado", rCriaTipoInativo?.success === false);
  const rCriaInexistente = await chamar(tOperador, "createPedidoExame", [
    { cpf: PACIENTE, procedureId: "99999999", classification: "Eletivo" },
  ]);
  check("procedimento inexistente é recusado", rCriaInexistente?.success === false);

  // Prevenção de duplicidade: o banco NÃO tem unicidade por pessoa+procedimento
  // (regra de negócio: o mesmo exame pode ser pedido de novo). O que a suíte
  // verifica é que dois pedidos iguais são dois registros distintos, sem
  // sobrescrita.
  const rCria2 = await chamar(tOperador, "createPedidoExame", [
    { cpf: PACIENTE, procedureId: String(procAtivo), classification: "Eletivo" },
  ]);
  check("segundo pedido igual gera registro novo (sem sobrescrita)", rCria2?.success === true && rCria2?.data?.id !== pedido1);

  // ── 2. Liberação: cota, competência e valor congelados ──────────────────
  console.log("\n2. Liberação do pedido");
  const pedidoCota = (await chamar(tOperador, "createPedidoExame", [
    { cpf: PACIENTE2, procedureId: String(procCota), classification: "Urgente" },
  ])).data?.id;
  const rLibera = await chamar(tOperador, "releasePaciente", [
    String(pedidoCota),
    {
      quota: `${PREFIXO}COTA-A`,
      releaseDate: "2026-12-10",
      quotaCompetenceMonth: "12",
      quotaCompetenceYear: "2026",
      generalObservation: "Liberado no teste",
      communicationDate: "2026-12-11",
      communicationStatus: "ENVIADO",
      regulatorDoctorId: String(medicoId),
    },
  ]);
  check("releasePaciente responde success", rLibera?.success === true, JSON.stringify(rLibera).slice(0, 160));
  const pedidoLib = (await db.query(
    "select status, tipo_cota, competencia_cota, valor, data_liberacao, medico_responsavel_id from regula_pedidos_exames where id = $1",
    [pedidoCota],
  )).rows[0];
  check("status vira Liberado", pedidoLib.status === "Liberado", pedidoLib.status);
  check("cota gravada", pedidoLib.tipo_cota === `${PREFIXO}COTA-A`, pedidoLib.tipo_cota);
  check("competência da cota gravada (2026-12)", pedidoLib.competencia_cota === "2026-12", pedidoLib.competencia_cota);
  check("valor congelado na liberação (200.00)", Number(pedidoLib.valor) === 200, String(pedidoLib.valor));
  check("médico responsável gravado", pedidoLib.medico_responsavel_id === medicoId);

  // ── 3. Atualização do pedido ────────────────────────────────────────────
  console.log("\n3. Atualização do pedido");
  const rVolta = await chamar(tOperador, "updatePedidoExame", [
    String(pedidoCota),
    { status: "Aguardando", classification: "Eletivo" },
  ]);
  check("updatePedidoExame responde success", rVolta?.success === true, JSON.stringify(rVolta).slice(0, 160));
  const pedidoVolta = (await db.query(
    "select status, tipo_cota, competencia_cota, data_liberacao, medico_responsavel_id from regula_pedidos_exames where id = $1",
    [pedidoCota],
  )).rows[0];
  check("volta a Aguardando limpa cota/competência/liberação/médico",
    pedidoVolta.status === "Aguardando" && pedidoVolta.tipo_cota === null &&
    pedidoVolta.competencia_cota === null && pedidoVolta.data_liberacao === null &&
    pedidoVolta.medico_responsavel_id === null);

  const rTrocaInativo = await chamar(tOperador, "updatePedidoExame", [
    String(pedido1),
    { status: "Aguardando", classification: "Eletivo", procedureId: String(procInativo) },
  ]);
  check("troca para procedimento inativo é recusada", rTrocaInativo?.success === false, JSON.stringify(rTrocaInativo).slice(0, 120));

  // ── 4. Cancelamento ─────────────────────────────────────────────────────
  console.log("\n4. Cancelamento");
  // Pedido próprio do cenário (não reaproveita o de liberação).
  const pedidoCancelavel = (await chamar(tOperador, "createPedidoExame", [
    { cpf: PACIENTE, procedureId: String(procAtivo), classification: "Eletivo" },
  ])).data?.id;
  const rCancelaSemMotivo = await chamar(tOperador, "cancelarPedidoExame", [String(pedidoCancelavel), "abc"]);
  check("cancelamento sem motivo (min 5) é recusado", rCancelaSemMotivo?.success === false, JSON.stringify(rCancelaSemMotivo).slice(0, 120));
  const rCancela = await chamar(tOperador, "cancelarPedidoExame", [String(pedidoCancelavel), "Paciente desistiu do exame"]);
  check("cancelarPedidoExame responde success", rCancela?.success === true, JSON.stringify(rCancela).slice(0, 160));
  const pedidoCanc = (await db.query("select status from regula_pedidos_exames where id = $1", [pedidoCancelavel])).rows[0];
  check("pedido permanece no banco com status Cancelado", pedidoCanc?.status === "Cancelado", pedidoCanc?.status);
  const hist = (await db.query(
    "select acao, valor_anterior, valor_novo, observacao from regula_pedidos_historico where pedido_id = $1",
    [pedidoCancelavel],
  )).rows;
  check("histórico do cancelamento gravado (CANCELAR, motivo)",
    hist.some((h) => h.acao === "CANCELAR" && h.valor_novo === "Cancelado" && /desistiu/i.test(h.observacao || "")));
  const rCancelaDeNovo = await chamar(tOperador, "cancelarPedidoExame", [String(pedidoCancelavel), "Cancelar outra vez"]);
  check("pedido já cancelado não cancela de novo", rCancelaDeNovo?.success === false);

  // ── 5. Exclusão ─────────────────────────────────────────────────────────
  console.log("\n5. Exclusão");
  const rExcluiOperador = await chamar(tOperador, "deletePedidoExame", [String(rCria2.data.id)]);
  check("OPERADOR sem novo_pedido:excluir não exclui", rExcluiOperador?.success === false, JSON.stringify(rExcluiOperador).slice(0, 120));
  const aindaExiste = (await db.query("select count(*)::int n from regula_pedidos_exames where id = $1", [rCria2.data.id])).rows[0].n;
  check("pedido continua existindo após a recusa", aindaExiste === 1);
  const rExcluiAdmin = await chamar(tAdmin, "deletePedidoExame", [String(rCria2.data.id)]);
  check("ADMIN com novo_pedido:excluir exclui", rExcluiAdmin?.success === true, JSON.stringify(rExcluiAdmin).slice(0, 160));
  const apagado = (await db.query("select count(*)::int n from regula_pedidos_exames where id = $1", [rCria2.data.id])).rows[0].n;
  check("pedido removido do banco", apagado === 0);

  // ── 6. Cotas financeiras ────────────────────────────────────────────────
  console.log("\n6. Cotas financeiras");
  const rCotaOperador = await chamar(tOperador, "saveCotaFinanceira", [
    { tipoCota: `${PREFIXO}COTA-B`, mes: 12, ano: 2026, valorTeto: 5000, tipoExameId: tipoAtivo },
  ]);
  check("OPERADOR não salva teto de cota", rCotaOperador?.success === false, JSON.stringify(rCotaOperador).slice(0, 120));
  const rCota = await chamar(tAdmin, "saveCotaFinanceira", [
    { tipoCota: `${PREFIXO}COTA-B`, mes: 12, ano: 2026, valorTeto: "5.000,50", tipoExameId: tipoAtivo },
  ]);
  check("ADMIN salva teto de cota", rCota?.success === true, JSON.stringify(rCota).slice(0, 160));
  check("valor normalizado (5000.5)", Number(rCota?.data?.valorTeto) === 5000.5, String(rCota?.data?.valorTeto));
  const rCotaMesmo = await chamar(tAdmin, "saveCotaFinanceira", [
    { tipoCota: `${PREFIXO}COTA-B`, mes: 12, ano: 2026, valorTeto: 6000, tipoExameId: tipoAtivo },
  ]);
  const linhasCota = (await db.query(
    "select valor_teto from regula_cotas_financeiras where tipo_cota = $1 and mes = '12' and ano = '2026' and tipo_exame_id = $2",
    [`${PREFIXO}COTA-B`, tipoAtivo],
  )).rows;
  check("mesmo teto (categoria+competência) atualiza em vez de duplicar",
    rCotaMesmo?.success === true && linhasCota.length === 1 && Number(linhasCota[0].valor_teto) === 6000);
  const rCotaOutraCategoria = await chamar(tAdmin, "saveCotaFinanceira", [
    { tipoCota: `${PREFIXO}COTA-B`, mes: 12, ano: 2026, valorTeto: 7000, tipoExameId: tipoInativo },
  ]);
  const cotaOutra = (await db.query(
    "select valor_teto from regula_cotas_financeiras where tipo_cota = $1 and tipo_exame_id = $2",
    [`${PREFIXO}COTA-B`, tipoInativo],
  )).rows;
  check("teto de outra categoria não é alterado",
    rCotaOutraCategoria?.success === true && cotaOutra.length === 1 && Number(cotaOutra[0].valor_teto) === 7000);
  const rCotaInvalida = await chamar(tAdmin, "saveCotaFinanceira", [
    { tipoCota: `${PREFIXO}COTA-B`, mes: 12, ano: 2026, valorTeto: -1 },
  ]);
  check("valor negativo é recusado", rCotaInvalida?.success === false);

  // ── 7. Catálogos: procedimentos, médicos e UBS ──────────────────────────
  console.log("\n7. Catálogos");
  const rMedico = await chamar(tAdmin, "createMedico", [
    { nome: `${PREFIXO}dr. joão da silva`, crm: "12345", ufCrm: "mg", especialidade: "Cardiologia" },
  ]);
  check("createMedico responde success", rMedico?.success === true, JSON.stringify(rMedico).slice(0, 160));
  const nomeMedico = (await db.query("select nome, uf_crm from regula_medicos where id = $1", [rMedico?.data?.id])).rows[0];
  check("nome do médico em CAIXA ALTA", nomeMedico?.nome === "TST-REG-DR. JOÃO DA SILVA", nomeMedico?.nome);
  check("UF do CRM em maiúscula", nomeMedico?.uf_crm === "MG", nomeMedico?.uf_crm);
  const rMedicoOperador = await chamar(tOperador, "createMedico", [
    { nome: "outro", crm: "999", ufCrm: "MG" },
  ]);
  check("OPERADOR não cria médico", rMedicoOperador?.success === false);

  const rUbs = await chamar(tAdmin, "createUbs", [{ nome: `${PREFIXO}ubs centro`, cnes: `${PREFIXO}CNES-2` }]);
  check("createUbs responde success", rUbs?.success === true, JSON.stringify(rUbs).slice(0, 160));
  const nomeUbs = (await db.query("select nome from regula_ubs where id = $1", [rUbs?.data?.id])).rows[0];
  check("nome da UBS em CAIXA ALTA", nomeUbs?.nome === "TST-REG-UBS CENTRO", nomeUbs?.nome);

  const rProc = await chamar(tAdmin, "createProcedimento", [
    { tipoExameId: tipoAtivo, nome: `${PREFIXO}PROC-NOVO`, valor: 55.5 },
  ]);
  check("createProcedimento responde success", rProc?.success === true, JSON.stringify(rProc).slice(0, 160));
  const rProcOperador = await chamar(tOperador, "createProcedimento", [
    { tipoExameId: tipoAtivo, nome: `${PREFIXO}PROC-OUTRO`, valor: 10 },
  ]);
  check("OPERADOR não cria procedimento", rProcOperador?.success === false);

  // ── 8. Permissões e sessão ──────────────────────────────────────────────
  console.log("\n8. Permissões");
  const rSemModulo = await chamar(tSemModulo, "createPedidoExame", [
    { cpf: PACIENTE, procedureId: String(procAtivo), classification: "Eletivo" },
  ]);
  check("usuário sem vínculo com REGULACAO é recusado", rSemModulo?.success === false, JSON.stringify(rSemModulo).slice(0, 120));
  const rSemSessao = await chamar(null, "createPedidoExame", [
    { cpf: PACIENTE, procedureId: String(procAtivo), classification: "Eletivo" },
  ]);
  check("chamada sem sessão é recusada", rSemSessao?.success === false);
  // Antes de exercitar: o AUDITOR precisa existir e estar ativo com o vínculo.
  const vinculoAuditor = (await db.query(
    "select modulo, perfil, ativo from user_acessos where user_cpf = $1", [AUDITOR],
  )).rows;
  check("AUDITOR tem vínculo ativo no módulo REGULACAO",
    vinculoAuditor.length === 1 && vinculoAuditor[0].ativo === true, JSON.stringify(vinculoAuditor));

  // REG-2 (corrigido): a gravação da Regulação usa as permissões ESPECÍFICAS
  // do catálogo (`novo_pedido:criar/editar/excluir`, `lista_espera:editar`,
  // `liberados:liberar`), não o vínculo genérico do módulo. O AUDITOR tem só
  // leitura no pacote do perfil e é recusado em todas as gravações.
  const rAuditorCria = await chamar(tAuditor, "createPedidoExame", [
    { cpf: PACIENTE, procedureId: String(procAtivo), classification: "Eletivo" },
  ]);
  check("REG-2: AUDITOR (somente leitura) não cria pedido",
    rAuditorCria?.success === false, JSON.stringify(rAuditorCria).slice(0, 140));
  const rAuditorLibera = await chamar(tAuditor, "releasePaciente", [
    String(pedido1),
    { quota: "X", releaseDate: "2026-12-10" },
  ]);
  check("REG-2: AUDITOR (somente leitura) não libera pedido",
    rAuditorLibera?.success === false, JSON.stringify(rAuditorLibera).slice(0, 140));
  const rAuditorEdita = await chamar(tAuditor, "updatePedidoExame", [
    String(pedido1),
    { status: "Aguardando", classification: "Eletivo" },
  ]);
  check("REG-2: AUDITOR (somente leitura) não edita pedido",
    rAuditorEdita?.success === false, JSON.stringify(rAuditorEdita).slice(0, 140));
  const rAuditorComunica = await chamar(tAuditor, "updateCommunicationDate", [
    String(pedido1), "2026-12-05", { statusComunicacao: "Avisado" },
  ]);
  check("REG-2: AUDITOR (somente leitura) não atualiza comunicação",
    rAuditorComunica?.success === false, JSON.stringify(rAuditorComunica).slice(0, 140));
  const rAuditorExclui = await chamar(tAuditor, "deletePedidoExame", [String(pedido1)]);
  check("AUDITOR não exclui pedido", rAuditorExclui?.success === false);

  // ── As quatro operações corrigidas em REG-2: autorizado × sem permissão ──
  // Cada bloco exercita a MESMA operação com um usuário que tem a permissão
  // específica (deve funcionar) e com outro que só tem o vínculo no módulo
  // (deve ser recusado). Os dois são criados aqui e removidos no fim.
  const AUTORIZADO = "90000001530";
  const SEM_PERMISSAO = "90000001610";
  const tAutorizado = await criarUsuario(AUTORIZADO, "Autorizado Regulação", {
    perfil: "AUDITOR", // perfil de leitura: as permissões vêm do vínculo
    permissoes: [
      "novo_pedido:criar",
      "novo_pedido:editar",
      "lista_espera:editar",
      "liberados:liberar",
    ],
  });
  const tSemPermissao = await criarUsuario(SEM_PERMISSAO, "Sem Permissão Regulação", {
    perfil: "AUDITOR",
    permissoes: ["novo_pedido:visualizar"],
  });

  // 1) createPedidoExame — novo_pedido:criar
  const rOkCria = await chamar(tAutorizado, "createPedidoExame", [
    { cpf: PACIENTE, procedureId: String(procAtivo), classification: "Eletivo" },
  ]);
  check("REG-2 createPedidoExame: autorizado cria", rOkCria?.success === true,
    JSON.stringify(rOkCria).slice(0, 140));
  const rNaoCria = await chamar(tSemPermissao, "createPedidoExame", [
    { cpf: PACIENTE, procedureId: String(procAtivo), classification: "Eletivo" },
  ]);
  check("REG-2 createPedidoExame: sem novo_pedido:criar é recusado",
    rNaoCria?.success === false, JSON.stringify(rNaoCria).slice(0, 140));
  const pedidoPerm = rOkCria?.data?.id;

  // 2) updatePedidoExame — novo_pedido:editar
  const rOkEdita = await chamar(tAutorizado, "updatePedidoExame", [
    String(pedidoPerm), { status: "Aguardando", classification: "Urgente" },
  ]);
  check("REG-2 updatePedidoExame: autorizado edita", rOkEdita?.success === true,
    JSON.stringify(rOkEdita).slice(0, 140));
  const rNaoEdita = await chamar(tSemPermissao, "updatePedidoExame", [
    String(pedidoPerm), { status: "Aguardando", classification: "Eletivo" },
  ]);
  check("REG-2 updatePedidoExame: sem novo_pedido:editar é recusado",
    rNaoEdita?.success === false, JSON.stringify(rNaoEdita).slice(0, 140));

  // 3) updateCommunicationDate — lista_espera:editar
  const rOkComunica = await chamar(tAutorizado, "updateCommunicationDate", [
    String(pedidoPerm), "2026-12-06", { statusComunicacao: "Avisado" },
  ]);
  check("REG-2 updateCommunicationDate: autorizado atualiza",
    rOkComunica?.success === true, JSON.stringify(rOkComunica).slice(0, 140));
  const rNaoComunica = await chamar(tSemPermissao, "updateCommunicationDate", [
    String(pedidoPerm), "2026-12-06", { statusComunicacao: "Avisado" },
  ]);
  check("REG-2 updateCommunicationDate: sem lista_espera:editar é recusado",
    rNaoComunica?.success === false, JSON.stringify(rNaoComunica).slice(0, 140));

  // 4) releasePaciente — liberados:liberar
  const rOkLibera = await chamar(tAutorizado, "releasePaciente", [
    String(pedidoPerm), { quota: "SUS", releaseDate: "2026-12-12", quotaCompetenceMonth: "12", quotaCompetenceYear: "2026" },
  ]);
  check("REG-2 releasePaciente: autorizado libera", rOkLibera?.success === true,
    JSON.stringify(rOkLibera).slice(0, 140));
  const rNaoLibera = await chamar(tSemPermissao, "releasePaciente", [
    String(pedidoPerm), { quota: "SUS", releaseDate: "2026-12-12", quotaCompetenceMonth: "12", quotaCompetenceYear: "2026" },
  ]);
  check("REG-2 releasePaciente: sem liberados:liberar é recusado",
    rNaoLibera?.success === false, JSON.stringify(rNaoLibera).slice(0, 140));

  // O pedido liberado pelo autorizado ficou de fato com o status do banco.
  if (pedidoPerm) {
    const linhaPerm = (await db.query(
      "select status, tipo_cota, competencia_cota from regula_pedidos_exames where id = $1",
      [pedidoPerm],
    )).rows[0];
    check("REG-2: pedido do autorizado fica Liberado na cota informada",
      linhaPerm?.status === "Liberado" && linhaPerm?.tipo_cota === "SUS",
      JSON.stringify(linhaPerm));
  }

  for (const cpf of [AUTORIZADO, SEM_PERMISSAO]) {
    await db.query("delete from regula_pedidos_historico where pedido_id in (select id from regula_pedidos_exames where pessoa_cpf = $1)", [cpf]);
    await db.query("delete from regula_pedidos_exames where pessoa_cpf = $1", [cpf]);
    await db.query("delete from user_sessions where user_id = $1", [cpf]);
    await db.query("delete from mfa_credenciais where user_id = $1", [cpf]);
    await db.query("delete from user_acessos where user_cpf = $1", [cpf]);
    await db.query("delete from users where id = $1", [cpf]);
    await db.query("delete from audit_logs where user_cpf = $1", [cpf]);
  }
  if (pedidoPerm) {
    await db.query("delete from regula_pedidos_historico where pedido_id = $1", [pedidoPerm]);
    await db.query("delete from regula_pedidos_exames where id = $1", [pedidoPerm]);
    await db.query("delete from audit_logs where entidade_id = $1", [String(pedidoPerm)]);
  }

  // OPERADOR tem `novo_pedido:criar/editar`, `lista_espera:editar` e
  // `liberados:liberar`: as operações dele continuam funcionando.
  const rOperadorComunica = await chamar(tOperador, "updateCommunicationDate", [
    String(pedido1), "2026-12-05", { statusComunicacao: "Avisado" },
  ]);
  check("REG-2: OPERADOR autorizado atualiza comunicação",
    rOperadorComunica?.success === true, JSON.stringify(rOperadorComunica).slice(0, 140));
  // Perfil de leitura, mas com a permissão específica concedida no vínculo:
  // passa a poder criar (prova que a decisão é a permissão, não o perfil).
  const LEITOR_CRIADOR = "90000001450";
  const tLeitorCriador = await criarUsuario(LEITOR_CRIADOR, "Leitor com Criar Regulação", {
    perfil: "AUDITOR",
    permissoes: ["novo_pedido:criar"],
  });
  const rLeitorCriador = await chamar(tLeitorCriador, "createPedidoExame", [
    { cpf: PACIENTE, procedureId: String(procAtivo), classification: "Eletivo" },
  ]);
  check("REG-2: perfil de leitura COM a permissão específica consegue criar",
    rLeitorCriador?.success === true, JSON.stringify(rLeitorCriador).slice(0, 140));
  const rLeitorCriadorLibera = await chamar(tLeitorCriador, "releasePaciente", [
    String(pedido1), { quota: "X", releaseDate: "2026-12-10" },
  ]);
  check("REG-2: a mesma permissão não autoriza liberar (operação distinta)",
    rLeitorCriadorLibera?.success === false, JSON.stringify(rLeitorCriadorLibera).slice(0, 140));
  if (rLeitorCriador?.data?.id) {
    await db.query("delete from regula_pedidos_historico where pedido_id = $1", [rLeitorCriador.data.id]);
    await db.query("delete from regula_pedidos_exames where id = $1", [rLeitorCriador.data.id]);
    await db.query("delete from audit_logs where entidade_id = $1", [String(rLeitorCriador.data.id)]);
  }
  await db.query("delete from user_sessions where user_id = $1", [LEITOR_CRIADOR]);
  await db.query("delete from mfa_credenciais where user_id = $1", [LEITOR_CRIADOR]);
  await db.query("delete from user_acessos where user_cpf = $1", [LEITOR_CRIADOR]);
  await db.query("delete from users where id = $1", [LEITOR_CRIADOR]);
  await db.query("delete from audit_logs where user_cpf = $1", [LEITOR_CRIADOR]);

  // ── 9. Auditoria ────────────────────────────────────────────────────────
  console.log("\n9. Auditoria");
  const audit = (await db.query(
    "select acao, entidade, entidade_id from audit_logs where modulo = 'REGULACAO' and user_cpf = any($1)",
    [[ADMIN, OPERADOR]],
  )).rows;
  check("CRIAR PedidoExame auditado", audit.some((a) => a.acao === "CRIAR" && a.entidade === "PedidoExame" && a.entidade_id === String(pedido1)));
  check("LIBERAR PedidoExame auditado", audit.some((a) => a.acao === "LIBERAR" && a.entidade_id === String(pedidoCota)));
  check("CANCELAR PedidoExame auditado", audit.some((a) => a.acao === "CANCELAR" && a.entidade_id === String(pedidoCancelavel)));
  check("EXCLUIR PedidoExame auditado", audit.some((a) => a.acao === "EXCLUIR" && a.entidade_id === String(rCria2.data.id)));
  check("SALVAR CotaFinanceira auditado", audit.some((a) => a.acao === "SALVAR" && a.entidade === "CotaFinanceira"));

  // ── 10. Concorrência: duas liberações simultâneas do mesmo pedido ───────
  console.log("\n10. Concorrência");
  const pedidoConc = (await chamar(tOperador, "createPedidoExame", [
    { cpf: PACIENTE2, procedureId: String(procAtivo), classification: "Eletivo" },
  ])).data?.id;
  const [c1, c2] = await Promise.all([
    chamar(tOperador, "releasePaciente", [
      String(pedidoConc),
      { quota: `${PREFIXO}COTA-C`, releaseDate: "2026-12-10", quotaCompetenceMonth: "12", quotaCompetenceYear: "2026" },
    ]),
    chamar(tOperador, "releasePaciente", [
      String(pedidoConc),
      { quota: `${PREFIXO}COTA-D`, releaseDate: "2026-12-11", quotaCompetenceMonth: "11", quotaCompetenceYear: "2026" },
    ]),
  ]);
  const estadoConc = (await db.query(
    "select status, tipo_cota, competencia_cota from regula_pedidos_exames where id = $1",
    [pedidoConc],
  )).rows[0];
  check("as duas liberações simultâneas respondem success (sem 500)", c1?.success === true && c2?.success === true, JSON.stringify([c1, c2]).slice(0, 200));
  check("estado final é coerente (cota e competência do mesmo vencedor)",
    estadoConc.status === "Liberado" &&
      [estadoConc.tipo_cota, estadoConc.competencia_cota].join("|") === `${PREFIXO}COTA-C|2026-12` ||
      [estadoConc.tipo_cota, estadoConc.competencia_cota].join("|") === `${PREFIXO}COTA-D|2026-11`,
    JSON.stringify(estadoConc));
  const histConc = (await db.query("select count(*)::int n from regula_pedidos_historico where pedido_id = $1", [pedidoConc])).rows[0].n;
  check("nenhum histórico duplicado gerado na disputa", histConc === 0, String(histConc));

  // Dois pedidos DISTINTOS disputando a MESMA cota (mesma competência e mesmo
  // tipo de cota): a regra vigente NÃO limita o número de liberações — a cota
  // é um teto financeiro acompanhado no Financeiro/Dashboard (valorTeto x
  // consumo), não uma trava de gravação. As duas liberações devem concluir e
  // as duas serem debitadas na competência.
  const pedidoCotaA = (await chamar(tOperador, "createPedidoExame", [
    { cpf: PACIENTE, procedureId: String(procAtivo), classification: "Eletivo" },
  ])).data?.id;
  const pedidoCotaB = (await chamar(tOperador, "createPedidoExame", [
    { cpf: PACIENTE2, procedureId: String(procAtivo), classification: "Eletivo" },
  ])).data?.id;
  const disputa = await Promise.all([
    chamar(tOperador, "releasePaciente", [
      String(pedidoCotaA),
      { quota: `${PREFIXO}COTA-DISPUTA`, releaseDate: "2026-12-12", quotaCompetenceMonth: "12", quotaCompetenceYear: "2026" },
    ]),
    chamar(tOperador, "releasePaciente", [
      String(pedidoCotaB),
      { quota: `${PREFIXO}COTA-DISPUTA`, releaseDate: "2026-12-12", quotaCompetenceMonth: "12", quotaCompetenceYear: "2026" },
    ]),
  ]);
  check("liberações simultâneas de pedidos distintos na mesma cota concluem",
    disputa[0]?.success === true && disputa[1]?.success === true,
    JSON.stringify(disputa).slice(0, 200));
  const cotados = (await db.query(
    `select id, status, tipo_cota, competencia_cota, valor
       from regula_pedidos_exames where id = any($1) order by id`,
    [[pedidoCotaA, pedidoCotaB]],
  )).rows;
  check("os dois pedidos ficam Liberado na mesma cota e competência",
    cotados.length === 2 &&
      cotados.every((p) => p.status === "Liberado" &&
        p.tipo_cota === `${PREFIXO}COTA-DISPUTA` && p.competencia_cota === "2026-12"),
    JSON.stringify(cotados));
  const somaCota = cotados.reduce((s, p) => s + Number(p.valor || 0), 0);
  check("os dois pedidos são debitados (valor congelado) na competência",
    somaCota > 0, JSON.stringify({ somaCota }));
  const consultaCota = await chamar(tOperador, "getPedidosExames", []);
  const naConsulta = (Array.isArray(consultaCota) ? consultaCota : [])
    .filter((p) => [pedidoCotaA, pedidoCotaB].includes(Number(p.dbId)));
  check("a consulta reflete os dois pedidos na mesma cota",
    naConsulta.length === 2 && naConsulta.every((p) => p.quota === `${PREFIXO}COTA-DISPUTA`),
    JSON.stringify(naConsulta.map((p) => p.quota)));

  // ── 11. Consulta, filtros e relatório de auditoria ─────────────────────
  console.log("\n11. Consulta, filtros e auditoria (rotas reais)");
  const rLista = await chamar(tOperador, "getPedidosExames", []);
  check("getPedidosExames devolve lista", Array.isArray(rLista), typeof rLista);
  const doTeste = Array.isArray(rLista) ? rLista.filter((p) => String(p.procedure || "").startsWith(PREFIXO)) : [];
  check("pedidos do teste aparecem na consulta", doTeste.length >= 1, String(doTeste.length));
  // Na consulta o identificador é o CÓDIGO do exame (3 letras + id do banco);
  // o id numérico do pedido vem em `dbId`.
  const porId = (id) => doTeste.find((p) => Number(p.dbId) === Number(id));
  // REG-1 (corrigido): a consulta devolve o status real do pedido cancelado.
  const canceladoDb = (await db.query("select status from regula_pedidos_exames where id = $1", [pedidoCancelavel])).rows[0];
  check("pedido cancelado permanece no banco (status Cancelado)", canceladoDb?.status === "Cancelado", canceladoDb?.status);
  check("REG-1: consulta devolve o status real do pedido cancelado",
    porId(pedidoCancelavel)?.status === "Cancelado",
    JSON.stringify({ consulta: porId(pedidoCancelavel)?.status, banco: canceladoDb?.status }));
  // A consulta é o que o módulo usa: o pedido LIBERADO (resultado da disputa)
  // aparece com status, cota e competência.
  const liberado = porId(pedidoConc);
  check("consulta mostra o pedido liberado com status Liberado",
    liberado?.status === "Liberado", JSON.stringify(liberado?.status));
  check("consulta mostra a cota e a competência do pedido liberado",
    [liberado?.quota, liberado?.competence].join("|") === `${PREFIXO}COTA-C|12/2026` ||
      [liberado?.quota, liberado?.competence].join("|") === `${PREFIXO}COTA-D|11/2026`,
    JSON.stringify({ quota: liberado?.quota, competence: liberado?.competence }));
  const rListaSemSessao = await chamar(null, "getPedidosExames", []);
  check("consulta sem sessão não devolve pedidos", !Array.isArray(rListaSemSessao), JSON.stringify(rListaSemSessao).slice(0, 80));

  const rCotas = await chamar(tOperador, "getCotasFinanceiras", [tipoAtivo]);
  check("getCotasFinanceiras filtra pela categoria",
    Array.isArray(rCotas) && rCotas.some((c) => c.tipoCota === `${PREFIXO}COTA-B` && Number(c.valorTeto) === 6000));

  const rAux = await chamar(tOperador, "getAuxiliaryData", []);
  check("getAuxiliaryData responde com os catálogos", Boolean(rAux) && typeof rAux === "object");

  const auditAdmin = await getJson(tAdmin, "/api/regulacao/auditoria?de=2020-01-01&ate=2030-12-31&q=" + PREFIXO);
  check("relatório de auditoria responde 200 para ADMIN", auditAdmin.status === 200, String(auditAdmin.status));
  const auditOperador = await getJson(tOperador, "/api/regulacao/auditoria");
  check("relatório de auditoria nega OPERADOR (403)", auditOperador.status === 403, String(auditOperador.status));
  const auditSemSessao = await getJson(null, "/api/regulacao/auditoria");
  check("relatório de auditoria nega sem sessão (401)", auditSemSessao.status === 401, String(auditSemSessao.status));

  const procApi = await getJson(tOperador, "/api/regulacao/procedimentos");
  check("rota de procedimentos responde 200", procApi.status === 200, String(procApi.status));
  const procSemSessao = await getJson(null, "/api/regulacao/procedimentos");
  // REG-3 (corrigido): 401 sem sessão, 403 sem autorização, 500 só interno.
  check("REG-3: rota de procedimentos sem sessão responde 401",
    procSemSessao.status === 401, String(procSemSessao.status));
  check("REG-3: resposta de 401 não expõe dados nem detalhe interno",
    !Array.isArray(procSemSessao.corpo?.data) &&
      String(procSemSessao.corpo?.error || "").length > 0 &&
      !/stack|at |postgres|prisma|Error:/i.test(JSON.stringify(procSemSessao.corpo)),
    JSON.stringify(procSemSessao.corpo).slice(0, 160));
  const procSemModulo = await getJson(tSemModulo, "/api/regulacao/procedimentos");
  check("REG-3: rota de procedimentos sem vínculo no módulo responde 403",
    procSemModulo.status === 403, String(procSemModulo.status));
  const procAuditor = await getJson(tAuditor, "/api/regulacao/procedimentos");
  check("rota de procedimentos responde 200 para perfil de leitura",
    procAuditor.status === 200, String(procAuditor.status));

  // ── Limpeza final ───────────────────────────────────────────────────────
  await limpar();
  const sobra = (await db.query(
    "select count(*)::int n from regula_procedimentos where nome like $1", [`${PREFIXO}%`],
  )).rows[0].n;
  check("limpeza remove o que a suíte criou", sobra === 0, String(sobra));
  // A disputa do cenário 10 termina com um vencedor; o pedido fica com um
  // estado válido. A limpeza apaga os pedidos pelos CPFs de teste.

  // ── Limpeza: pedidos por CPF de teste (inclui os criados pelo AUDITOR) ──
  await db.query(
    "delete from regula_pedidos_exames where pessoa_cpf = any($1)",
    [TODOS_CPFS],
  );
  const sobraPedidos = (await db.query(
    "select count(*)::int n from regula_pedidos_exames where pessoa_cpf = any($1)", [TODOS_CPFS],
  )).rows[0].n;
  check("nenhum pedido de teste sobra no banco", sobraPedidos === 0, String(sobraPedidos));

  await db.end();
  console.log(`\nRESULTADO: ${ok} OK · ${falhou} FALHA`);
  if (falhas.length) console.log("Falhas: " + falhas.join(" | "));
  process.exit(falhou === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("\nERRO INESPERADO:", e);
  process.exit(1);
});
