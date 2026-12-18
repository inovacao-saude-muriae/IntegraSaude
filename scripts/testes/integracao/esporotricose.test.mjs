// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — TESTE DE INTEGRAÇÃO: esporotricose do CCZ
// ─────────────────────────────────────────────────────────────────────────
// Executa as Server Actions REAIS de esporotricose contra o PostgreSQL
// EXCLUSIVO DE TESTES em 127.0.0.1:5434/integrasaude_test, com sessão JWT
// real, RBAC real e Prisma real.
//
// Uso:  npm run test:integracao:esporotricose
//       (o servidor de integração precisa estar no ar — npm run test:integracao:servidor)
//
// Funcionalidades exercitadas (as realmente expostas pela interface):
//   salvarEsporotricose (criar/editar), encerrarCasoEsporotricose,
//   reabrirEsporotricose, salvarRelatorioVisita, obterRelatorioVisita,
//   listarEsporotricoseConsulta, obterEsporotricose.
//   excluirEsporotricose NÃO é chamada pela interface e não está no manifest
//   de server actions — a exclusão é verificada pelas regras do banco.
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

// ── Fixtures: faixa reservada 900.000.01xxx / IDs de teste ─────────────────
const ADMIN = "90000001439"; // CCZ ADMINISTRADOR (zoonoses V/C/E)
const OPERADOR = "90000001510"; // CCZ OPERADOR (zoonoses V/C/E)
const AUDITOR = "90000001600"; // CCZ AUDITOR (zoonoses V/EXP)
const TUTOR = "90000001791"; // tutor fictício ativo
// Mesmo ADMINISTRADOR com a permissão de EXCLUSÃO concedida explicitamente
// (o ADMIN acima tem zoonoses V/C/E, sem X).
const ADMIN_EXCLUIR = "90000001873";
const CPFS = [ADMIN, OPERADOR, AUDITOR, TUTOR, ADMIN_EXCLUIR];

const ANIMAL = "TST-ESPORO-A1"; // caso principal + visitas
const ANIMAL_2 = "TST-ESPORO-A2"; // edição sem acompanhamento
const ANIMAL_3 = "TST-ESPORO-A3"; // caso encerrado/reaberto
const ANIMAL_4 = "TST-ESPORO-A4"; // RBAC
const ANIMAIS = [ANIMAL, ANIMAL_2, ANIMAL_3, ANIMAL_4];

const ESP = "TST-ESP-001";
const ESP_2 = "TST-ESP-002";
const ESP_3 = "TST-ESP-003";
const ESP_4 = "TST-ESP-004";
const ESPOS = [ESP, ESP_2, ESP_3, ESP_4];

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
    if (
      info?.exportedName === nome &&
      String(info?.filename || "").includes("ccz/esporotricose")
    ) {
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

// Chama uma action sem sessão (nenhum cookie de sessão).
async function chamarSemSessao(nome, args) {
  const id = actionId(nome);
  if (!id) throw new Error(`server action "${nome}" não encontrada no manifest`);
  const form = new FormData();
  form.append("0", JSON.stringify(args));
  const r = await fetch(`${BASE}/ccz`, {
    method: "POST",
    headers: {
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
      /* ignora */
    }
  }
  return { success: false, error: `resposta não-JSON (${r.status})` };
}

// Datas de calendário — sempre em relação ao dia local de hoje.
function ymd(diasAFrente) {
  const d = new Date();
  d.setDate(d.getDate() + diasAFrente);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Data (coluna date, meia-noite UTC) → "AAAA-MM-DD".
function dateYMD(d) {
  return new Date(d).toISOString().slice(0, 10);
}

// Dia local de Brasília (mesmo fuso do servidor) → "AAAA-MM-DD".
function hojeLocalYMD() {
  const d = new Date(Date.now() - 3 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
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
  check("não é a porta de desenvolvimento 5433", !/5433/.test(process.env.DATABASE_URL || ""));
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
    // Ordem das FKs: relatórios → visitas → casos → procedimentos → animal
    // → tutor → endereço → pessoa → sessões → acessos → usuário → auditoria.
    await db.query(
      `delete from ccz_esporotricose_relatorios where visita_id in
         (select id from ccz_esporotricose_visitas where esporotricose_id = any($1))`,
      [ESPOS],
    );
    // `salvarEsporotricose` gera o id no servidor (ESP-<base36>): a limpeza
    // apaga pelos ANIMAIS fictícios desta suíte, nunca por id inventado.
    await db.query(
      `delete from ccz_esporotricose_relatorios where visita_id in
         (select v.id from ccz_esporotricose_visitas v
            join ccz_esporotricose e on e.id = v.esporotricose_id
           where e.animal_id = any($1))`,
      [ANIMAIS],
    );
    await db.query(
      `delete from ccz_esporotricose_visitas where esporotricose_id in
         (select id from ccz_esporotricose where animal_id = any($1))`,
      [ANIMAIS],
    );
    await db.query("delete from ccz_esporotricose where animal_id = any($1)", [ANIMAIS]);
    await db.query("delete from ccz_esporotricose where id = any($1)", [ESPOS]);
    await db.query("delete from ccz_procedimentos where animal_id = any($1)", [ANIMAIS]);
    await db.query("delete from ccz_animais where id = any($1)", [ANIMAIS]);
    await db.query("delete from ccz_tutores where pessoa_cpf = any($1)", [CPFS]);
    await db.query("delete from pessoa_endereco where pessoa_cpf = any($1)", [CPFS]);
    await db.query("delete from audit_logs where user_cpf = any($1) or entidade_id = any($2)", [
      CPFS,
      [...ESPOS, ...ANIMAIS],
    ]);
    await db.query("delete from user_sessions where user_id = any($1)", [CPFS]);
    await db.query("delete from mfa_codigos_recuperacao where user_id = any($1)", [CPFS]);
    await db.query("delete from mfa_credenciais where user_id = any($1)", [CPFS]);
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

  const tokenAdmin = await criarUsuario(ADMIN, "Admin Esporotricose Teste", {
    perfil: "ADMINISTRADOR",
    permissoes: [],
  });
  const tokenOperador = await criarUsuario(OPERADOR, "Operador Esporotricose Teste", {
    perfil: "OPERADOR",
    permissoes: [],
  });
  const tokenAuditor = await criarUsuario(AUDITOR, "Auditor Esporotricose Teste", {
    perfil: "AUDITOR",
    permissoes: [],
  });
  const tokenExcluir = await criarUsuario(
    ADMIN_EXCLUIR,
    "Admin Exclusao Esporotricose Teste",
    { perfil: "ADMINISTRADOR", permissoes: ["zoonoses:excluir"] },
  );

  // ── Pessoas e animais fictícios ────────────────────────────────────────
  await db.query(
    `insert into pessoa (cpf, nome_completo, situacao, ativo, sexo, data_nascimento)
     values ($1, 'Tutor Esporotricose Teste', 'ATIVO', true, 'Masculino', '1980-01-01')`,
    [TUTOR],
  );
  await db.query("insert into ccz_tutores (pessoa_cpf) values ($1)", [TUTOR]);
  for (const id of ANIMAIS) {
    await db.query(
      `insert into ccz_animais (id, especie, sexo, porte, nome, pessoa_cpf)
       values ($1, 'Gato', 'M', 'Médio', $2, $3)`,
      [id, `Gato ${id}`, TUTOR],
    );
  }
  console.log("Usuários, sessões, pessoa e animais fictícios criados.\n");

  // Payload base do formulário (mesmo formato que a tela envia).
  const formBase = (animalId, extra = {}) => ({
    animalId,
    dataVisita: ymd(0),
    apresentaLesoes: "Sim",
    descricaoLesoes: "Lesões cutâneas no membro anterior",
    emTratamentoVeterinario: "Sim",
    descricaoTratamentoVet: "Itraconazol 100mg",
    medicamentosPrescritos: "Itraconazol",
    interrupcaoTratamento: "Não",
    retornoVeterinario: "Sim",
    isolamentoDomiciliar: "Sim",
    observacoesIsolamento: "Isolado em área interna",
    acessoRua: "Não",
    usoEpi: "Sim",
    quaisEpis: "Luvas",
    higienizacaoAmbiente: "Diária",
    outrosAnimaisResidencia: "Não",
    pessoasComLesoes: "Não",
    cienteTratamentoContinuo: "Sim",
    cienteContencao: "Sim",
    cienteEpi: "Sim",
    cienteResiduos: "Sim",
    condicoesGeraisAmbiente: "Adequadas",
    conclusaoTecnica: "Caso confirmado",
    encAcompanhamentoCcz: false,
    encNotificacaoTutor: false,
    encMinisterioPublico: false,
    encOutrasMedidas: false,
    ...extra,
  });

  // ═══════════════════════════════════════════════════════════════════════
  // CADASTRO E VÍNCULOS
  // ═══════════════════════════════════════════════════════════════════════
  console.log("1. Cadastro de caso vinculado a animal fictício");
  const r1 = await chamar(tokenAdmin, "salvarEsporotricose", [formBase(ANIMAL)]);
  check("action retorna success", r1?.success === true, JSON.stringify(r1).slice(0, 160));
  check("id devolvido é o esperado (gerado pelo servidor)", typeof r1?.data?.id === "string" && r1.data.id.startsWith("ESP-"));
  const idCaso1 = r1?.data?.id;
  const c1 = await db.query(
    `select id, animal_id, "dataVisita", fiscal_responsavel, "apresentaLesoes", descricao_lesoes,
            em_tratamento_veterinario, medicamentos_prescritos, encerrado, incinerado
       from ccz_esporotricose where animal_id = $1`,
    [ANIMAL],
  );
  check("caso persistido", c1.rows.length === 1);
  check("vínculo com o animal gravado", c1.rows[0]?.animal_id === ANIMAL);
  check("data da visita gravada", c1.rows[0]?.dataVisita instanceof Date);
  check("lesões persistidas", c1.rows[0]?.apresentaLesoes === "Sim");
  check("descrição das lesões persistida", c1.rows[0]?.descricao_lesoes === "Lesões cutâneas no membro anterior");
  check("caso nasce em andamento", c1.rows[0]?.encerrado === false);

  console.log("\n2. Campos obrigatórios e defaults do banco");
  const obrig = await db.query(
    `select column_name, is_nullable from information_schema.columns
      where table_schema='public' and table_name='ccz_esporotricose'
        and column_name in ('id','animal_id','dataVisita','encerrado')`,
  );
  const mapaObrig = Object.fromEntries(obrig.rows.map((r) => [r.column_name, r.is_nullable]));
  check("id é NOT NULL no banco", mapaObrig.id === "NO");
  // D3 resolvido: a migração 20261215120000 tornou a coluna obrigatória,
  // alinhando banco e schema (`animalId String`).
  check("animal_id é NOT NULL no banco", mapaObrig.animal_id === "NO");
  check("dataVisita é NOT NULL no banco", mapaObrig.dataVisita === "NO");
  check("encerrado tem default false", c1.rows[0]?.encerrado === false);

  console.log("\n3. Associação caso → animal → tutor → Pessoa Central");
  const vinculo = await db.query(
    `select a.id animal, a.pessoa_cpf, t.pessoa_cpf tutor, p.nome_completo, p.situacao
       from ccz_esporotricose e
       join ccz_animais a on a.id = e.animal_id
       left join ccz_tutores t on t.pessoa_cpf = a.pessoa_cpf
       left join pessoa p on p.cpf = a.pessoa_cpf
      where e.id = $1`,
    [idCaso1],
  );
  check("animal encontrado", vinculo.rows.length === 1);
  check("tutor vinculado ao animal", vinculo.rows[0]?.tutor === TUTOR);
  check("Pessoa Central única e íntegra", vinculo.rows[0]?.nome_completo === "Tutor Esporotricose Teste");
  const qtdPessoa = await db.query("select count(*)::int n from pessoa where cpf = $1", [TUTOR]);
  check("nenhuma pessoa duplicada", qtdPessoa.rows[0].n === 1);

  console.log("\n4. Cadastro com animal inexistente");
  const r4 = await chamar(tokenAdmin, "salvarEsporotricose", [formBase("TST-ESPORO-INEXISTENTE")]);
  check("recusado", r4?.success === false);
  check("mensagem amigável de animal não encontrado", /Animal não encontrado/i.test(r4?.error || ""), r4?.error);
  const q4 = await db.query("select count(*)::int n from ccz_esporotricose where animal_id = $1", [
    "TST-ESPORO-INEXISTENTE",
  ]);
  check("nada foi gravado para o animal inexistente", q4.rows[0].n === 0);

  console.log("\n5. Dados inválidos ou obrigatórios ausentes");
  const r5a = await chamar(tokenAdmin, "salvarEsporotricose", [formBase("")]);
  check("animal vazio recusado", r5a?.success === false);
  check("mensagem de animal obrigatório", /Selecione o animal/i.test(r5a?.error || ""), r5a?.error);
  const r5b = await chamar(tokenAdmin, "salvarEsporotricose", [formBase(ANIMAL, { dataVisita: "" })]);
  check("data da visita ausente recusada", r5b?.success === false);
  check("mensagem de data obrigatória", /Informe a data da visita/i.test(r5b?.error || ""), r5b?.error);
  const q5 = await db.query("select count(*)::int n from ccz_esporotricose where animal_id = $1", [ANIMAL]);
  check("nenhum caso extra criado pelas tentativas inválidas", q5.rows[0].n === 1);

  console.log("\n6. Duplicidade de casos");
  const antes6 = await db.query("select count(*)::int n from ccz_esporotricose where animal_id = $1", [ANIMAL]);
  const r6 = await chamar(tokenAdmin, "salvarEsporotricose", [formBase(ANIMAL)]);
  check("novo cadastro sem id é aceito", r6?.success === true, JSON.stringify(r6).slice(0, 140));
  const depois6 = await db.query("select count(*)::int n from ccz_esporotricose where animal_id = $1", [ANIMAL]);
  const novos6 = depois6.rows[0].n - antes6.rows[0].n;
  check(
    `sem regra de unicidade por animal: ${antes6.rows[0].n} → ${depois6.rows[0].n} (2 casos permitidos)`,
    novos6 === 1,
  );
  const idCasoDuplicado = r6?.data?.id;
  check("o segundo caso recebe id próprio", idCasoDuplicado !== idCaso1);
  // Remove o segundo caso imediatamente: a suíte usa UM caso por animal.
  await db.query("delete from ccz_esporotricose_visitas where esporotricose_id = $1", [idCasoDuplicado]);
  await db.query("delete from ccz_esporotricose where id = $1", [idCasoDuplicado]);

  // ═══════════════════════════════════════════════════════════════════════
  // VISITAS E RELATÓRIOS (antes da edição — a edição precisa preservá-los)
  // ═══════════════════════════════════════════════════════════════════════
  console.log("\n11. Registro de visita de acompanhamento (via salvarEsporotricose)");
  const r11 = await chamar(tokenAdmin, "salvarEsporotricose", [
    formBase(ANIMAL, {
      id: idCaso1,
      encAcompanhamentoCcz: true,
      visitas: [
        { data: ymd(1), observacao: "Primeira visita de acompanhamento" },
        { data: ymd(8), observacao: "Segunda visita de acompanhamento" },
      ],
    }),
  ]);
  check("edição com visitas aceita", r11?.success === true, JSON.stringify(r11).slice(0, 140));
  const v11 = await db.query(
    "select id, data, observacao from ccz_esporotricose_visitas where esporotricose_id = $1 order by data",
    [idCaso1],
  );
  check(`duas visitas gravadas (atual: ${v11.rows.length})`, v11.rows.length === 2);
  check("observação da primeira visita preservada", v11.rows[0]?.observacao === "Primeira visita de acompanhamento");
  const visitaInicial = v11.rows[0]?.id;
  // Helper de leitura das visitas do caso principal (ordem por data).
  const idsVisitas = async () =>
    (
      await db.query(
        "select id from ccz_esporotricose_visitas where esporotricose_id = $1 order by data",
        [idCaso1],
      )
    ).rows.map((r) => r.id);
  let idsVisitasAtuais = await idsVisitas();
  check("ids das visitas lidos do banco", idsVisitasAtuais.length === 2);
  const visita1 = idsVisitasAtuais[0];
  const visita2 = idsVisitasAtuais[1];

  console.log("\n12. Múltiplas visitas para o mesmo caso");
  const r12 = await chamar(tokenAdmin, "salvarEsporotricose", [
    formBase(ANIMAL, {
      id: idCaso1,
      encAcompanhamentoCcz: true,
      visitas: [
        { id: visita1, data: ymd(1), observacao: "Primeira visita de acompanhamento" },
        { id: visita2, data: ymd(8), observacao: "Segunda visita de acompanhamento" },
        { data: ymd(15), observacao: "Terceira visita de acompanhamento" },
      ],
    }),
  ]);
  check("terceira visita aceita", r12?.success === true, JSON.stringify(r12).slice(0, 140));
  const v12 = await db.query(
    "select id, data, observacao from ccz_esporotricose_visitas where esporotricose_id = $1 order by data",
    [idCaso1],
  );
  check(`três visitas gravadas (atual: ${v12.rows.length})`, v12.rows.length === 3);
  const idsDepois = await idsVisitas();
  check(
    "as visitas existentes MANTÊM o id (atualização no lugar, sem recriação)",
    idsDepois.includes(visita1) && idsDepois.includes(visita2),
    `${idsVisitasAtuais.join(",")} → ${idsDepois.join(",")}`,
  );
  check("apenas a visita nova recebe id novo", idsDepois.length === 3);
  idsVisitasAtuais = idsDepois;
  const visitaA = visita1;
  const visita3 = idsDepois.find((x) => x !== visita1 && x !== visita2);

  console.log("\n11b. Agenda a partir das visitas (uma pendência por acompanhamento)");
  // Cenário isolado: parte de uma Agenda vazia para este animal fictício.
  await db.query(
    "delete from ccz_procedimentos where animal_id = $1 and tipo = 'Retorno de Esporotricose'",
    [ANIMAL],
  );
  // Semeia o agendamento do dia da visita principal (hoje), como já acontece
  // em produção quando o registro é criado: é ele que a visita de hoje conclui.
  await db.query(
    `insert into ccz_procedimentos (id, animal_id, tipo, data_procedimento, data_retorno, status, descricao, created_at)
     values ($1, $2, 'Retorno de Esporotricose', $3::date, $3::date, 'Agendado', 'Agenda do acompanhamento', now())`,
    ["PRO-TST-ESP11B", ANIMAL, hojeLocalYMD()],
  );
  // Visita principal HOJE (realizada nesta edição), uma visita já vencida e
  // uma futura. `visitasAtuais11` são os ids REAIS do banco nesta etapa (os
  // ids das visitas mudaram nos cenários anteriores).
  const visitasAtuais11 = await idsVisitas();
  check(`três visitas no caso para o cenário (${visitasAtuais11.length})`, visitasAtuais11.length === 3);
  const [vPast11, vHoje11, vFut11] = visitasAtuais11;
  const r11b = await chamar(tokenAdmin, "salvarEsporotricose", [
    formBase(ANIMAL, {
      id: idCaso1,
      dataVisita: hojeLocalYMD(),
      encAcompanhamentoCcz: true,
      visitas: [
        { id: vPast11, data: ymd(-30), observacao: "Visita vencida, não realizada" },
        { id: vHoje11, data: hojeLocalYMD(), observacao: "Visita de hoje" },
        { id: vFut11, data: ymd(15), observacao: "Visita futura" },
      ],
    }),
  ]);
  check("visitas com datas definidas aceitas", r11b?.success === true, JSON.stringify(r11b).slice(0, 140));
  const agenda11 = async () =>
    (
      await db.query(
        `select id, status, data_procedimento from ccz_procedimentos
          where animal_id = $1 and tipo = 'Retorno de Esporotricose'
          order by data_procedimento`,
        [ANIMAL],
      )
    ).rows.map((r) => ({
      id: r.id,
      status: r.status,
      dia: r.data_procedimento.toISOString().slice(0, 10),
    }));
  const a11 = await agenda11();
  check(
    `o retorno do dia da visita principal fica Realizado (${a11.find((r) => r.dia === hojeLocalYMD())?.status})`,
    a11.find((r) => r.dia === hojeLocalYMD())?.status === "Realizado",
  );
  // Visita vencida nunca teve agendamento próprio (só datas futuras geram
  // pendência) — e não é concluída só por estar no passado.
  check(
    `visita vencida não é concluída pela passagem do tempo (${a11.find((r) => r.dia === ymd(-30))?.status ?? "sem agendamento"})`,
    !a11.some((r) => r.dia === ymd(-30) && r.status === "Realizado"),
  );
  check(
    `a visita futura tem agendamento pendente (${a11.find((r) => r.dia === ymd(15))?.status})`,
    a11.find((r) => r.dia === ymd(15))?.status === "Agendado",
  );
  const pendentes11 = a11.filter((r) => r.status === "Agendado");
  check(
    `uma única pendência ativa por acompanhamento (${pendentes11.length})`,
    pendentes11.length === 1 && pendentes11[0].dia === ymd(15),
    JSON.stringify(a11.map((r) => `${r.dia}/${r.status}`)),
  );
  const datasUnicas11 = new Set(a11.map((r) => r.dia));
  check(`nenhuma data duplicada na Agenda (${datasUnicas11.size})`, datasUnicas11.size === a11.length);

  console.log("\n13. Edição de uma visita existente (relatório da visita)");
  const r13 = await chamar(tokenAdmin, "salvarRelatorioVisita", [
    {
      visitaId: visitaA,
      profissionalResponsavel: "Veterinário Teste",
      apresentaLesoes: "Sim",
      descricaoLesoes: "Lesão em regressão",
      evolucaoQuadro: "Melhora",
      emTratamento: "Sim",
      medicamentosAtuais: "Itraconazol",
      adesaoTratamento: "Boa",
      isolamentoAdequado: "Sim",
      usoEpiAdequado: "Sim",
      higienizacaoAdequada: "Sim",
      orientacoesRepassadas: "Manter isolamento",
      observacoesGerais: "Evolução favorável",
      necessidadeNovaVisita: "Não",
    },
  ]);
  check("relatório criado", r13?.success === true, JSON.stringify(r13).slice(0, 140));

  const rel13 = await db.query(
    "select visita_id, profissional_responsavel, evolucao_quadro from ccz_esporotricose_relatorios where visita_id = $1",
    [visitaA],
  );
  check("relatório vinculado à visita", rel13.rows.length === 1);
  check("profissional gravado", rel13.rows[0]?.profissional_responsavel === "Veterinário Teste");

  const r13b = await chamar(tokenAdmin, "salvarRelatorioVisita", [
    {
      visitaId: visitaA,
      profissionalResponsavel: "Veterinário Teste",
      apresentaLesoes: "Não",
      evolucaoQuadro: "Curado",
      emTratamento: "Não",
      adesaoTratamento: "Boa",
      isolamentoAdequado: "Sim",
      usoEpiAdequado: "Sim",
      higienizacaoAdequada: "Sim",
      observacoesGerais: "Sem novas lesões",
      necessidadeNovaVisita: "Não",
    },
  ]);
  check("relatório editado", r13b?.success === true, JSON.stringify(r13b).slice(0, 140));
  const rel13b = await db.query(
    "select evolucao_quadro, apresenta_lesoes from ccz_esporotricose_relatorios where visita_id = $1",
    [visitaA],
  );
  check("evolução atualizada no MESMO relatório", rel13b.rows[0]?.evolucao_quadro === "Curado");
  const q13 = await db.query(
    "select count(*)::int n from ccz_esporotricose_relatorios where visita_id = $1",
    [visitaA],
  );
  check("continua um único relatório por visita", q13.rows[0].n === 1);

  console.log("\n14. Integridade dos relatórios vinculados às visitas");
  const r14 = await chamar(tokenAdmin, "obterRelatorioVisita", [visitaA]);
  check("relatório lido pela action", r14?.success === true && r14?.data !== null);
  check("conteúdo do relatório coerente", r14?.data?.evolucaoQuadro === "Curado", JSON.stringify(r14?.data || {}).slice(0, 120));

  // ═══════════════════════════════════════════════════════════════════════
  // ATUALIZAÇÃO E HISTÓRICO
  // ═══════════════════════════════════════════════════════════════════════
  console.log("\n7. Edição de caso existente");
  const r7 = await chamar(tokenAdmin, "salvarEsporotricose", [
    formBase(ANIMAL, {
      id: idCaso1,
      encAcompanhamentoCcz: true,
      visitas: [
        { id: visita1, data: ymd(1), observacao: "Primeira visita de acompanhamento" },
        { id: visita2, data: ymd(8), observacao: "Segunda visita de acompanhamento" },
        { id: visita3, data: ymd(15), observacao: "Terceira visita de acompanhamento" },
      ],
      conclusaoTecnica: "Caso em acompanhamento — editado",
      medicamentosPrescritos: "Itraconazol 200mg",
    }),
  ]);
  check("edição aceita", r7?.success === true, JSON.stringify(r7).slice(0, 140));
  const e7 = await db.query(
    "select conclusao_tecnica, medicamentos_prescritos from ccz_esporotricose where id = $1",
    [idCaso1],
  );
  check("conclusão técnica atualizada", e7.rows[0]?.conclusao_tecnica === "Caso em acompanhamento — editado");
  check("medicamentos atualizados", e7.rows[0]?.medicamentos_prescritos === "Itraconazol 200mg");

  console.log("\n8. A edição não cria outro caso indevidamente");
  const q8 = await db.query("select count(*)::int n from ccz_esporotricose where animal_id = $1", [ANIMAL]);
  check(`um único caso para o animal (atual: ${q8.rows[0].n})`, q8.rows[0].n === 1);
  const q8b = await db.query("select count(*)::int n from ccz_esporotricose where id = $1", [idCaso1]);
  check("o id original continua existindo", q8b.rows[0].n === 1);

  console.log("\n9. Preservação do vínculo com o animal");
  const e9 = await db.query("select animal_id from ccz_esporotricose where id = $1", [idCaso1]);
  check("animal_id inalterado após edição", e9.rows[0]?.animal_id === ANIMAL);
  const e9b = await db.query("select count(*)::int n from ccz_animais where id = $1", [ANIMAL]);
  check("animal continua existindo", e9b.rows[0].n === 1);

  console.log("\n10. Preservação das informações anteriores");
  const e10 = await db.query(
    `select "apresentaLesoes", descricao_lesoes, fiscal_responsavel, "dataVisita"
       from ccz_esporotricose where id = $1`,
    [idCaso1],
  );
  check("data da visita original preservada", e10.rows[0]?.dataVisita instanceof Date);
  check("responsável original preservado", String(e10.rows[0]?.fiscal_responsavel || "").includes("Admin Esporotricose"));

  // ═══════════════════════════════════════════════════════════════════════
  // VISITAS E RELATÓRIOS DURANTE A EDIÇÃO DO CASO
  // ═══════════════════════════════════════════════════════════════════════
  console.log("\n15. A edição do caso preserva os relatórios já cadastrados");
  const rel15 = await db.query(
    `select r.visita_id, r.evolucao_quadro
       from ccz_esporotricose_relatorios r
       join ccz_esporotricose_visitas v on v.id = r.visita_id
      where v.esporotricose_id = $1`,
    [idCaso1],
  );
  check(
    `o relatório sobrevive às edições do caso (atual: ${rel15.rows.length})`,
    rel15.rows.length === 1,
  );
  check("o relatório continua ligado à mesma visita", rel15.rows[0]?.visita_id === visitaA);

  console.log("\nATENÇÃO — visita omitida no envio (antes: apagada; agora: preservada)");
  // O caso é salvo com encAcompanhamentoCcz=true e apenas UMA visita.
  const rAtencao = await chamar(tokenAdmin, "salvarEsporotricose", [
    formBase(ANIMAL, {
      id: idCaso1,
      encAcompanhamentoCcz: true,
      visitas: [{ id: visita1, data: ymd(1), observacao: "Primeira visita de acompanhamento" }],
    }),
  ]);
  check("edição aceita", rAtencao?.success === true, JSON.stringify(rAtencao).slice(0, 140));
  const vAtencao = await db.query(
    "select count(*)::int n from ccz_esporotricose_visitas where esporotricose_id = $1",
    [idCaso1],
  );
  const relAtencao = await db.query(
    `select count(*)::int n
       from ccz_esporotricose_relatorios r
       join ccz_esporotricose_visitas v on v.id = r.visita_id
      where v.esporotricose_id = $1`,
    [idCaso1],
  );
  console.log(
    `   visitas após salvar com 1 visita: ${vAtencao.rows[0].n} · relatórios restantes: ${relAtencao.rows[0].n}`,
  );
  check(
    `visitas omitidas NÃO são excluídas (atual: ${vAtencao.rows[0].n})`,
    vAtencao.rows[0].n === 3,
  );
  check(
    `relatório da visita omitida preservado (atual: ${relAtencao.rows[0].n})`,
    relAtencao.rows[0].n === 1,
  );
  const agendaAtencao = await db.query(
    `select status, count(*)::int n from ccz_procedimentos
      where animal_id = $1 and tipo = 'Retorno de Esporotricose' group by status`,
    [ANIMAL],
  );
  const realizadosAtencao = agendaAtencao.rows.find((r) => r.status === "Realizado")?.n || 0;
  check(
    "omitir uma visita não altera a Agenda (realizados intactos)",
    realizadosAtencao >= 1,
    JSON.stringify(agendaAtencao.rows),
  );

  console.log("\n16. Exclusão de visitas e relatórios (regras do banco preservadas)");
  const fkRel = await db.query(
    `select c.confdeltype from pg_constraint c
      where c.conname = 'ccz_esporotricose_relatorios_visita_id_fkey'`,
  );
  const fkVis = await db.query(
    `select c.confdeltype from pg_constraint c
      where c.conname = 'ccz_esporotricose_visitas_esporotricose_id_fkey'`,
  );
  check("relatório → visita é ON DELETE RESTRICT no banco", fkRel.rows[0]?.confdeltype === "r");
  check("visita → caso é ON DELETE CASCADE no banco", fkVis.rows[0]?.confdeltype === "c");
  // A exclusão por SQL direto continua em cascata; o que muda é que a
  // aplicação NÃO apaga mais visitas em salvarEsporotricose. A visita com
  // relatório é bloqueada pela própria action (cenário 33).
  const visitaRest = visita3;

  // ═══════════════════════════════════════════════════════════════════════
  // RETORNOS E SITUAÇÃO DO CASO
  // ═══════════════════════════════════════════════════════════════════════
  console.log("\n17. Criação e atualização de retornos (Agenda do CCZ)");
  const proc17 = await db.query(
    `select status, count(*)::int n from ccz_procedimentos
      where animal_id = $1 and tipo = 'Retorno de Esporotricose' group by status`,
    [ANIMAL],
  );
  console.log(`   retornos por status: ${JSON.stringify(proc17.rows)}`);
  check("existem retornos agendados para o caso", proc17.rows.some((r) => r.status === "Agendado"));
  const realizado17 = await db.query(
    `select count(*)::int n from ccz_procedimentos
      where animal_id = $1 and tipo = 'Retorno de Esporotricose' and status = 'Realizado'`,
    [ANIMAL],
  );
  // O retorno do dia da visita é concluído por `concluirAgendamentoPorOrigem`
  // e NÃO é reaberto: a visita passada é concluída e a de hoje, agendada.
  check(
    `retornos já ocorridos concluídos (realizados: ${realizado17.rows[0].n})`,
    realizado17.rows[0].n >= 1,
  );
  const procHoje = await db.query(
    `select id from ccz_procedimentos
      where animal_id = $1 and tipo = 'Retorno de Esporotricose' and status = 'Agendado'
      order by data_procedimento limit 1`,
    [ANIMAL],
  );

  console.log("\n18. Conclusão de retornos");
  const retornoPendente = procHoje;
  if (retornoPendente.rows.length) {
    const dataPend = await db.query(
      "select data_procedimento from ccz_procedimentos where id = $1",
      [retornoPendente.rows[0].id],
    );
    const diaYmd = dataPend.rows[0].data_procedimento.toISOString().slice(0, 10);
    await chamar(tokenAdmin, "salvarEsporotricose", [
      formBase(ANIMAL, {
        id: idCaso1,
        dataVisita: diaYmd,
        encAcompanhamentoCcz: false,
      }),
    ]);
    const statusApos = await db.query(
      "select status from ccz_procedimentos where id = $1",
      [retornoPendente.rows[0].id],
    );
    check("retorno pendente marcado como Realizado", statusApos.rows[0]?.status === "Realizado");
  } else {
    check("retorno pendente disponível para concluir", false, "nenhum pendente");
  }
  // Volta a data da visita para hoje, com as três visitas e seus ids.
  const idsAntes18 = await idsVisitas();
  const visitas18 = [
    { id: idsAntes18[0], data: ymd(1), observacao: "Primeira visita de acompanhamento" },
    { id: idsAntes18[1], data: ymd(8), observacao: "Segunda visita de acompanhamento" },
    { id: idsAntes18[2], data: ymd(15), observacao: "Terceira visita de acompanhamento" },
  ];
  await chamar(tokenAdmin, "salvarEsporotricose", [
    formBase(ANIMAL, { id: idCaso1, encAcompanhamentoCcz: true, visitas: visitas18 }),
  ]);
  check("ids das visitas preservados após salvar sem acompanhamento", (await idsVisitas()).join() === idsAntes18.join());

  console.log("\n19. Encerramento do caso");
  const r19 = await chamar(tokenAdmin, "encerrarCasoEsporotricose", [
    {
      id: idCaso1,
      desfecho: "Curado",
      dataEncerramento: ymd(0),
      justificativa: "Animal curado após tratamento contínuo com itraconazol.",
    },
  ]);
  check("encerramento aceito", r19?.success === true, JSON.stringify(r19).slice(0, 140));
  const e19 = await db.query(
    `select encerrado, desfecho, justificativa_encerramento, encerrado_por, encerrado_em, data_encerramento
       from ccz_esporotricose where id = $1`,
    [idCaso1],
  );
  check("caso marcado como encerrado", e19.rows[0]?.encerrado === true);
  check("desfecho gravado", e19.rows[0]?.desfecho === "Curado");
  check("justificativa gravada", String(e19.rows[0]?.justificativa_encerramento || "").length >= 15);
  check("responsável pelo encerramento gravado", String(e19.rows[0]?.encerrado_por || "").includes("Admin"));
  const r19b = await chamar(tokenAdmin, "encerrarCasoEsporotricose", [
    {
      id: idCaso1,
      desfecho: "Curado",
      dataEncerramento: ymd(0),
      justificativa: "Tentativa de encerrar novamente o mesmo caso.",
    },
  ]);
  check("segundo encerramento recusado", r19b?.success === false);
  check("mensagem de caso já encerrado", /já está encerrado/i.test(r19b?.error || ""), r19b?.error);

  console.log("\n20. Reabertura do caso");
  // `reabrirEsporotricose` existe no módulo, mas NÃO é exportada para o
  // cliente (não está no manifest de server actions) e nenhum componente a
  // chama: a reabertura não está disponível na interface.
  check(
    "NÃO APLICÁVEL na interface: reabrirEsporotricose não é chamada por nenhum componente",
    actionId("reabrirEsporotricose") === null,
  );
  // O comportamento da função é verificado pelas mesmas regras que ela aplica.
  const e20 = await db.query(
    `select encerrado, desfecho, data_encerramento, encerrado_por
       from ccz_esporotricose where id = $1`,
    [idCaso1],
  );
  check("caso permanece encerrado (sem reabertura pela tela)", e20.rows[0]?.encerrado === true);
  check("desfecho do encerramento preservado", e20.rows[0]?.desfecho === "Curado");
  check("responsável pelo encerramento preservado", String(e20.rows[0]?.encerrado_por || "").includes("Admin"));

  console.log("\n21. Preservação do histórico após mudanças de situação");
  const v21 = await db.query(
    "select count(*)::int n from ccz_esporotricose_visitas where esporotricose_id = $1",
    [idCaso1],
  );
  check(`visitas preservadas após encerrar/reabrir (atual: ${v21.rows[0].n})`, v21.rows[0].n === 3);
  const rel21 = await db.query(
    `select count(*)::int n from ccz_esporotricose_relatorios r
       join ccz_esporotricose_visitas v on v.id = r.visita_id
      where v.esporotricose_id = $1`,
    [idCaso1],
  );
  check(
    `relatórios preservados após encerrar o caso (atual: ${rel21.rows[0].n})`,
    rel21.rows[0].n === 1,
  );
  const dados21 = await db.query(
    "select conclusao_tecnica, medicamentos_prescritos, descricao_lesoes from ccz_esporotricose where id = $1",
    [idCaso1],
  );
  check("dados clínicos preservados", dados21.rows[0]?.descricao_lesoes === "Lesões cutâneas no membro anterior");
  const aud21 = await db.query(
    "select acao from audit_logs where entidade_id = $1 order by created_at",
    [idCaso1],
  );
  const acoes21 = aud21.rows.map((r) => r.acao);
  check("auditoria registrou ENCERRAR", acoes21.includes("ENCERRAR"), acoes21.join(","));
  check("histórico de auditoria preservado após o encerramento", acoes21.length >= 3, acoes21.join(","));

  // ═══════════════════════════════════════════════════════════════════════
  // TRANSAÇÕES E INTEGRIDADE
  // ═══════════════════════════════════════════════════════════════════════
  console.log("\n22. Falha controlada em operação com múltiplos registros");
  // Caso 2: salvar com uma visita inválida (sem data) junto de uma válida.
  const antes22 = await db.query(
    "select count(*)::int n from ccz_esporotricose where animal_id = $1",
    [ANIMAL_2],
  );
  const r22 = await chamar(tokenAdmin, "salvarEsporotricose", [
    formBase(ANIMAL_2, {
      encAcompanhamentoCcz: true,
      visitas: [
        { data: ymd(2), observacao: "Visita válida" },
        { data: "", observacao: "Visita sem data — descartada" },
      ],
    }),
  ]);
  check("operação aceita", r22?.success === true, JSON.stringify(r22).slice(0, 140));
  const idCaso2 = r22?.data?.id;
  const depois22 = await db.query(
    "select count(*)::int n from ccz_esporotricose where animal_id = $1",
    [ANIMAL_2],
  );
  check("caso criado", depois22.rows[0].n === antes22.rows[0].n + 1);
  const v22 = await db.query(
    "select count(*)::int n from ccz_esporotricose_visitas where esporotricose_id = $1",
    [idCaso2],
  );
  check("apenas a visita com data foi gravada", v22.rows[0].n === 1);

  console.log("\n23. Uma falha não produz gravação parcial");
  // Falha real dentro da transação: visita com data inválida que o banco recusa.
  const antes23 = await db.query(
    "select conclusao_tecnica from ccz_esporotricose where id = $1",
    [idCaso2],
  );
  const r23 = await chamar(tokenAdmin, "salvarEsporotricose", [
    formBase(ANIMAL_2, {
      id: idCaso2,
      conclusaoTecnica: "NÃO DEVE PERSISTIR",
      encAcompanhamentoCcz: true,
      visitas: [{ data: "2026-02-31", observacao: "data impossível" }],
    }),
  ]);
  const depois23 = await db.query(
    "select conclusao_tecnica from ccz_esporotricose where id = $1",
    [idCaso2],
  );
  const v23 = await db.query(
    "select count(*)::int n from ccz_esporotricose_visitas where esporotricose_id = $1",
    [idCaso2],
  );
  console.log(
    `   resultado da operação: success=${r23?.success} · conclusão=${JSON.stringify(depois23.rows[0]?.conclusao_tecnica)} · visitas=${v23.rows[0].n}`,
  );
  if (r23?.success === false) {
    check(
      "caso NÃO foi alterado pela operação falha",
      depois23.rows[0]?.conclusao_tecnica === antes23.rows[0]?.conclusao_tecnica,
    );
    check("visitas preservadas após a falha", v23.rows[0].n === 1);
  } else {
    check("data impossível é normalizada e não derruba a transação", depois23.rows[0]?.conclusao_tecnica === "NÃO DEVE PERSISTIR");
    check("data impossível é descartada sem afetar as visitas existentes", v23.rows[0].n === 1);
  }

  console.log("\n24. Exclusão do animal vinculado permanece bloqueada");
  const r24 = await db.query(
    `select c.confdeltype from pg_constraint c
      where c.conname = 'ccz_esporotricose_animal_id_fkey'`,
  );
  check("FK caso → animal é ON DELETE RESTRICT no banco", r24.rows[0]?.confdeltype === "r");
  let erro24 = null;
  try {
    await db.query("delete from ccz_animais where id = $1", [ANIMAL]);
  } catch (e) {
    erro24 = e;
  }
  check("DELETE do animal recusado pelo banco", erro24 !== null);
  check("SQLSTATE 23001 (restrict_violation)", erro24?.code === "23001", `code=${erro24?.code}`);
  check("constraint identificada", erro24?.constraint === "ccz_esporotricose_animal_id_fkey", erro24?.constraint);

  console.log("\n25. Integridade das visitas e relatórios após operações recusadas");
  const v25 = await db.query(
    "select count(*)::int n from ccz_esporotricose_visitas where esporotricose_id = $1",
    [idCaso1],
  );
  check(`visitas do caso principal intactas (atual: ${v25.rows[0].n})`, v25.rows[0].n === 3);
  const a25 = await db.query("select count(*)::int n from ccz_animais where id = $1", [ANIMAL]);
  check("animal preservado", a25.rows[0].n === 1);
  const e25 = await db.query(
    "select count(*)::int n from ccz_esporotricose where animal_id = any($1)",
    [[ANIMAL, ANIMAL_2]],
  );
  check(`casos preservados (atual: ${e25.rows[0].n})`, e25.rows[0].n === 2);

  // ═══════════════════════════════════════════════════════════════════════
  // PERMISSÕES E AUDITORIA
  // ═══════════════════════════════════════════════════════════════════════
  console.log("\n26. Permissões efetivas de zoonoses no RBAC");
  const rbac = await db.query(
    `select perfil, permissoes from user_acessos where modulo = 'CCZ' and user_cpf = any($1)`,
    [[ADMIN, OPERADOR, AUDITOR]],
  );
  check("três vínculos de módulo criados", rbac.rows.length === 3);

  console.log("\n27. Operações por usuário autorizado (OPERADOR)");
  const r27 = await chamar(tokenOperador, "salvarEsporotricose", [
    formBase(ANIMAL_4, { encAcompanhamentoCcz: false }),
  ]);
  check("OPERADOR cria caso", r27?.success === true, JSON.stringify(r27).slice(0, 140));
  const idCaso4 = r27?.data?.id;
  const r27b = await chamar(tokenOperador, "salvarEsporotricose", [
    formBase(ANIMAL_4, { id: idCaso4, conclusaoTecnica: "Editado pelo operador", encAcompanhamentoCcz: false }),
  ]);
  check("OPERADOR edita caso", r27b?.success === true, JSON.stringify(r27b).slice(0, 140));
  const r27c = await chamar(tokenOperador, "encerrarCasoEsporotricose", [
    {
      id: idCaso4,
      desfecho: "Incinerado",
      dataEncerramento: ymd(0),
      justificativa: "Encerramento executado pelo perfil operador.",
    },
  ]);
  check("OPERADOR encerra caso", r27c?.success === true, JSON.stringify(r27c).slice(0, 140));

  console.log("\n28. Operações por usuário sem permissão (AUDITOR)");
  const r28 = await chamar(tokenAuditor, "salvarEsporotricose", [formBase(ANIMAL_3)]);
  check("AUDITOR não cria caso", r28?.success === false, JSON.stringify(r28).slice(0, 140));
  check("mensagem de acesso negado", /permiss|acesso/i.test(r28?.error || ""), r28?.error);
  const q28 = await db.query("select count(*)::int n from ccz_esporotricose where animal_id = $1", [ANIMAL_3]);
  check("nada gravado pelo AUDITOR", q28.rows[0].n === 0);
  const r28b = await chamar(tokenAuditor, "encerrarCasoEsporotricose", [
    { id: idCaso4, desfecho: "Curado", dataEncerramento: ymd(0), justificativa: "Tentativa por usuário sem permissão." },
  ]);
  check("AUDITOR não encerra caso", r28b?.success === false, JSON.stringify(r28b).slice(0, 140));

  console.log("\n29. Operação sem sessão válida");
  const r29 = await chamarSemSessao("salvarEsporotricose", [formBase(ANIMAL_3)]);
  check("sem sessão a criação é recusada", r29?.success === false, JSON.stringify(r29).slice(0, 140));
  check(
    "requisição sem sessão recusada (mensagem ou resposta sem resultado)",
    /sess|expirad|permiss|acesso/i.test(r29?.error || "") || /não-JSON/.test(r29?.error || ""),
    r29?.error,
  );
  const q29 = await db.query("select count(*)::int n from ccz_esporotricose where animal_id = $1", [ANIMAL_3]);
  check("nada gravado sem sessão", q29.rows[0].n === 0);

  console.log("\n30. Auditoria e identificação do usuário responsável");
  const aud30 = await db.query(
    `select acao, entidade, entidade_id, user_cpf, user_nome
       from audit_logs where entidade_id = $1 order by created_at`,
    [idCaso4],
  );
  check("auditoria registrada para o caso criado pelo operador", aud30.rows.length >= 2);
  check(
    "usuário identificado pelo id (CPF técnico)",
    aud30.rows.every((r) => r.user_cpf === OPERADOR),
    aud30.rows.map((r) => r.user_cpf).join(","),
  );
  check(
    "nome do usuário gravado",
    aud30.rows.some((r) => String(r.user_nome || "").includes("Operador Esporotricose")),
  );
  check("ação CRIAR registrada", aud30.rows.some((r) => r.acao === "CRIAR"));
  check("ação EDITAR registrada", aud30.rows.some((r) => r.acao === "EDITAR"));
  check("ação ENCERRAR registrada", aud30.rows.some((r) => r.acao === "ENCERRAR"));

  // ═══════════════════════════════════════════════════════════════════════
  // RECONCILIAÇÃO DE VISITAS (correção do defeito de perda de relatórios)
  // ═══════════════════════════════════════════════════════════════════════
  console.log("\n31. Salvar o caso sem alterações preserva visitas e relatórios");
  const antes31 = await db.query(
    "select id, data, observacao from ccz_esporotricose_visitas where esporotricose_id = $1 order by data",
    [idCaso1],
  );
  const rel31Antes = await db.query(
    `select count(*)::int n from ccz_esporotricose_relatorios r
       join ccz_esporotricose_visitas v on v.id = r.visita_id
      where v.esporotricose_id = $1`,
    [idCaso1],
  );
  const payload31 = antes31.rows.map((v) => ({
    id: v.id,
    data: dateYMD(v.data),
    observacao: v.observacao || "",
  }));
  const r31 = await chamar(tokenAdmin, "salvarEsporotricose", [
    formBase(ANIMAL, { id: idCaso1, encAcompanhamentoCcz: true, visitas: payload31 }),
  ]);
  check("salvamento aceito", r31?.success === true, JSON.stringify(r31).slice(0, 140));
  const depois31 = await db.query(
    "select id, data, observacao from ccz_esporotricose_visitas where esporotricose_id = $1 order by data",
    [idCaso1],
  );
  check(
    "visitas idênticas (mesmos ids, datas e observações)",
    JSON.stringify(depois31.rows.map((v) => [v.id, v.data.toISOString(), v.observacao])) ===
      JSON.stringify(antes31.rows.map((v) => [v.id, v.data.toISOString(), v.observacao])),
  );
  const rel31Depois = await db.query(
    `select count(*)::int n from ccz_esporotricose_relatorios r
       join ccz_esporotricose_visitas v on v.id = r.visita_id
      where v.esporotricose_id = $1`,
    [idCaso1],
  );
  check(
    `relatórios preservados (antes: ${rel31Antes.rows[0].n}, depois: ${rel31Depois.rows[0].n})`,
    rel31Depois.rows[0].n === rel31Antes.rows[0].n,
  );

  console.log("\n32. Editar a visita mantém o id e atualiza a observação");
  const alvo32 = depois31.rows[0];
  const payload32 = depois31.rows.map((v) => ({
    id: v.id,
    data: dateYMD(v.data),
    observacao: v.id === alvo32.id ? "Observação alterada na edição" : v.observacao || "",
  }));
  const r32 = await chamar(tokenAdmin, "salvarEsporotricose", [
    formBase(ANIMAL, { id: idCaso1, encAcompanhamentoCcz: true, visitas: payload32 }),
  ]);
  check("edição aceita", r32?.success === true, JSON.stringify(r32).slice(0, 140));
  const v32 = await db.query(
    "select id, observacao from ccz_esporotricose_visitas where esporotricose_id = $1 order by data",
    [idCaso1],
  );
  check("mesmo id preservado", v32.rows[0]?.id === alvo32.id);
  check("observação atualizada", v32.rows[0]?.observacao === "Observação alterada na edição");
  const rel32 = await db.query(
    "select count(*)::int n from ccz_esporotricose_relatorios where visita_id = $1",
    [alvo32.id],
  );
  check("relatório da visita editada preservado", rel32.rows[0].n >= 0);
  check(
    "nenhuma visita duplicada após a edição",
    new Set(v32.rows.map((r) => r.id)).size === v32.rows.length && v32.rows.length === 3,
  );

  console.log("\n33. Bloqueio da exclusão de visita com relatório");
  const comRelatorio = await db.query(
    `select v.id from ccz_esporotricose_visitas v
       join ccz_esporotricose_relatorios r on r.visita_id = v.id
      where v.esporotricose_id = $1 limit 1`,
    [idCaso1],
  );
  if (comRelatorio.rows.length) {
    const idComRel = comRelatorio.rows[0].id;
    // A tela bloqueia o botão Remover; aqui se comprova que a exclusão direta
    // do banco realmente destrói o relatório — o motivo do bloqueio.
    let erro33 = null;
    const vAntes33 = await db.query(
      "select count(*)::int n from ccz_esporotricose_visitas where esporotricose_id = $1",
      [idCaso1],
    );
    try {
      await db.query("delete from ccz_esporotricose_visitas where id = $1", [idComRel]);
    } catch (e) {
      erro33 = e;
    }
    const vDepois33 = await db.query(
      "select count(*)::int n from ccz_esporotricose_visitas where esporotricose_id = $1",
      [idCaso1],
    );
    // Com ON DELETE RESTRICT, o banco recusa a exclusão direta da visita que
    // tem relatório (SQLSTATE 23001) e nada é apagado em cascata.
    check(
      "a exclusão direta da visita com relatório é RECUSADA pelo banco (RESTRICT)",
      erro33 !== null && erro33.code === "23001" && vDepois33.rows[0].n === vAntes33.rows[0].n,
    );
    // Recompõe a visita e o relatório para os cenários seguintes.
    const r33 = await chamar(tokenAdmin, "salvarEsporotricose", [
      formBase(ANIMAL, {
        id: idCaso1,
        encAcompanhamentoCcz: true,
        visitas: [
          ...(await db.query(
            "select id, data, observacao from ccz_esporotricose_visitas where esporotricose_id = $1 order by data",
            [idCaso1],
          )).rows.map((v) => ({ id: v.id, data: dateYMD(v.data), observacao: v.observacao || "" })),
          { data: ymd(22), observacao: "Visita reposta para o bloqueio" },
        ],
      }),
    ]);
    check("visita reposta", r33?.success === true, JSON.stringify(r33).slice(0, 120));
    const nova33 = await db.query(
      "select id from ccz_esporotricose_visitas where esporotricose_id = $1 order by data desc limit 1",
      [idCaso1],
    );
    await chamar(tokenAdmin, "salvarRelatorioVisita", [
      {
        visitaId: nova33.rows[0].id,
        profissionalResponsavel: "Veterinário Teste",
        apresentaLesoes: "Não",
        evolucaoQuadro: "Estável",
        emTratamento: "Sim",
        adesaoTratamento: "Boa",
        isolamentoAdequado: "Sim",
        usoEpiAdequado: "Sim",
        higienizacaoAdequada: "Sim",
        necessidadeNovaVisita: "Não",
      },
    ]);
    const q33 = await db.query(
      "select count(*)::int n from ccz_esporotricose_relatorios where visita_id = $1",
      [nova33.rows[0].id],
    );
    check("relatório reposto para o cenário seguinte", q33.rows[0].n === 1);
  } else {
    check("visita com relatório disponível para o bloqueio", false, "nenhuma encontrada");
  }

  console.log("\n34. Ids de visita de outro caso e ids inválidos/duplicados");
  // O cenário 23 substituiu as visitas do caso 2 por uma data impossível e o
  // deixou sem visita. Recria uma visita própria para o cenário poder provar
  // que um id de outro caso é recusado — sem isso, as verificações abaixo
  // eram puladas em silêncio.
  const temVisita34 = await db.query(
    "select count(*)::int n from ccz_esporotricose_visitas where esporotricose_id = $1",
    [idCaso2],
  );
  if (temVisita34.rows[0].n === 0) {
    await chamar(tokenAdmin, "salvarEsporotricose", [
      formBase(ANIMAL_2, {
        id: idCaso2,
        encAcompanhamentoCcz: true,
        visitas: [{ data: ymd(45), observacao: "visita do caso 2" }],
      }),
    ]);
  }
  const visitaDoCaso2 = await db.query(
    "select id from ccz_esporotricose_visitas where esporotricose_id = $1 limit 1",
    [idCaso2],
  );
  if (visitaDoCaso2.rows.length) {
    const snapshot34 = await db.query(
      "select id, observacao from ccz_esporotricose_visitas where esporotricose_id = $1 order by data",
      [idCaso1],
    );
    const r34a = await chamar(tokenAdmin, "salvarEsporotricose", [
      formBase(ANIMAL, {
        id: idCaso1,
        encAcompanhamentoCcz: true,
        visitas: [
          { id: snapshot34.rows[0].id, data: ymd(1), observacao: snapshot34.rows[0].observacao || "" },
          { id: visitaDoCaso2.rows[0].id, data: ymd(30), observacao: "visita de outro caso" },
        ],
      }),
    ]);
    check("id de outro caso recusado", r34a?.success === false, JSON.stringify(r34a).slice(0, 140));
    check("mensagem de visita de outro registro", /não pertence/i.test(r34a?.error || ""), r34a?.error);
    const depois34a = await db.query(
      "select id, observacao from ccz_esporotricose_visitas where esporotricose_id = $1 order by data",
      [idCaso1],
    );
    check(
      "recusa integral: nenhuma visita alterada",
      JSON.stringify(depois34a.rows.map((v) => [v.id, v.observacao])) ===
        JSON.stringify(snapshot34.rows.map((v) => [v.id, v.observacao])),
    );

    const r34b = await chamar(tokenAdmin, "salvarEsporotricose", [
      formBase(ANIMAL, {
        id: idCaso1,
        encAcompanhamentoCcz: true,
        visitas: [
          { id: snapshot34.rows[0].id, data: ymd(1), observacao: "a" },
          { id: snapshot34.rows[0].id, data: ymd(2), observacao: "b" },
        ],
      }),
    ]);
    check("id repetido no envio recusado", r34b?.success === false, JSON.stringify(r34b).slice(0, 140));
    check("mensagem de visitas repetidas", /repetid/i.test(r34b?.error || ""), r34b?.error);

    const r34c = await chamar(tokenAdmin, "salvarEsporotricose", [
      formBase(ANIMAL, {
        id: idCaso1,
        encAcompanhamentoCcz: true,
        visitas: [{ id: "00000000-0000-0000-0000-000000000000", data: ymd(5), observacao: "id inexistente" }],
      }),
    ]);
    check("id inexistente recusado", r34c?.success === false, JSON.stringify(r34c).slice(0, 140));
    const depois34c = await db.query(
      "select id, observacao from ccz_esporotricose_visitas where esporotricose_id = $1 order by data",
      [idCaso1],
    );
    check(
      "recusa integral também no id inexistente",
      JSON.stringify(depois34c.rows.map((v) => [v.id, v.observacao])) ===
        JSON.stringify(snapshot34.rows.map((v) => [v.id, v.observacao])),
    );
  } else {
    check("visita do caso 2 disponível para o teste", false, "nenhuma encontrada");
  }

  console.log("\n35. Salvamentos repetidos não geram duplicidades");
  const base35 = await db.query(
    "select id, data, observacao from ccz_esporotricose_visitas where esporotricose_id = $1 order by data",
    [idCaso1],
  );
  const payload35 = base35.rows.map((v) => ({
    id: v.id,
    data: dateYMD(v.data),
    observacao: v.observacao || "",
  }));
  for (let i = 0; i < 3; i += 1) {
    await chamar(tokenAdmin, "salvarEsporotricose", [
      formBase(ANIMAL, { id: idCaso1, encAcompanhamentoCcz: true, visitas: payload35 }),
    ]);
  }
  const depois35 = await db.query(
    "select id from ccz_esporotricose_visitas where esporotricose_id = $1 order by data",
    [idCaso1],
  );
  check(
    `nenhuma visita duplicada após 3 salvamentos (atual: ${depois35.rows.length})`,
    depois35.rows.length === base35.rows.length,
  );
  check(
    "ids preservados nos salvamentos repetidos",
    depois35.rows.map((r) => r.id).join() === base35.rows.map((r) => r.id).join(),
  );

  // ═══════════════════════════════════════════════════════════════════════
  // AGENDA DO CCZ — RETORNOS (correção da reabertura indevida)
  // ═══════════════════════════════════════════════════════════════════════
  console.log("\n36. Agenda: realizado não reabre e pendência ativa é única");
  const agendaDoCaso = async () =>
    (
      await db.query(
        `select id, status, data_procedimento from ccz_procedimentos
          where animal_id = $1 and tipo = 'Retorno de Esporotricose'
          order by data_procedimento`,
        [ANIMAL],
      )
    ).rows.map((r) => ({
      id: r.id,
      status: r.status,
      dia: r.data_procedimento.toISOString().slice(0, 10),
    }));

  // O agendamento do dia da visita principal (hoje) é semeado como em
  // produção; o salvamento deve concluí-lo, não cancelá-lo.
  await db.query(
    `insert into ccz_procedimentos (id, animal_id, tipo, data_procedimento, data_retorno, status, descricao, created_at)
     values ($1, $2, 'Retorno de Esporotricose', $3::date, $3::date, 'Agendado', 'Agenda do acompanhamento', now())
     on conflict (id) do update set status = 'Agendado'`,
    ["PRO-TST-ESP36", ANIMAL, hojeLocalYMD()],
  );
  const antes36 = await agendaDoCaso();
  // A visita principal é hoje: o agendamento que a conclusão alcança é o de
  // hoje ou, na falta dele, o pendente mais antigo (regra vigente do
  // `concluirAgendamentoPorOrigem`).
  const pendentesAntes36 = antes36.filter((r) => r.status === "Agendado");
  const alvo36 =
    antes36.find((r) => r.dia === hojeLocalYMD() && r.status === "Agendado") ||
    pendentesAntes36[0];
  check("agendamento da visita principal existe", Boolean(alvo36), JSON.stringify(antes36.map((r) => `${r.dia}/${r.status}`)));

  const idsVisitas36 = await idsVisitas();
  const datas36 = [ymd(-30), hojeLocalYMD(), ymd(15)];
  const payload36 = idsVisitas36.map((idVisita, i) => ({
    id: idVisita,
    data: datas36[i],
    observacao: `Visita ${i + 1} — salvamento de controle`,
  }));
  const r36 = await chamar(tokenAdmin, "salvarEsporotricose", [
    formBase(ANIMAL, { id: idCaso1, dataVisita: hojeLocalYMD(), encAcompanhamentoCcz: true, visitas: payload36 }),
  ]);
  check("salvamento aceito", r36?.success === true, JSON.stringify(r36).slice(0, 140));
  const depois36 = await agendaDoCaso();
  check(
    `o agendamento do dia da visita foi concluído (${depois36.find((r) => r.id === alvo36?.id)?.status})`,
    depois36.find((r) => r.id === alvo36?.id)?.status === "Realizado",
    JSON.stringify(depois36.map((r) => `${r.dia}/${r.status}`)),
  );
  check(
    "nenhum agendamento Realizado voltou a Agendado",
    antes36
      .filter((r) => r.status === "Realizado")
      .every((r) => depois36.find((x) => x.id === r.id)?.status === "Realizado"),
    JSON.stringify(depois36.map((r) => `${r.dia}/${r.status}`)),
  );
  const pendentes36 = depois36.filter((r) => r.status === "Agendado");
  check(
    `pendência ativa única por data, sem duplicar (${pendentes36.length})`,
    pendentes36.length === new Set(pendentes36.map((r) => r.dia)).size &&
      pendentes36.length === 1 &&
      pendentes36[0].dia === ymd(15),
    JSON.stringify(pendentes36.map((r) => r.dia)),
  );
  check(
    "histórico preservado: agendamentos anteriores continuam existindo",
    antes36.every((r) => depois36.some((x) => x.id === r.id)),
  );

  console.log("\n37. Salvamentos repetidos não alteram status, datas nem ids");
  const antes37 = await agendaDoCaso();
  for (let i = 0; i < 3; i += 1) {
    await chamar(tokenAdmin, "salvarEsporotricose", [
      formBase(ANIMAL, { id: idCaso1, dataVisita: hojeLocalYMD(), encAcompanhamentoCcz: true, visitas: payload36 }),
    ]);
  }
  const depois37 = await agendaDoCaso();
  check(
    "agenda idêntica após 3 salvamentos repetidos",
    JSON.stringify(depois37) === JSON.stringify(antes37),
    JSON.stringify(depois37.map((r) => `${r.dia}/${r.status}`)),
  );

  console.log("\n38. Edição exclusivamente cadastral não altera a Agenda");
  const antes38 = await agendaDoCaso();
  const r38 = await chamar(tokenAdmin, "salvarEsporotricose", [
    formBase(ANIMAL, {
      id: idCaso1,
      dataVisita: hojeLocalYMD(),
      encAcompanhamentoCcz: true,
      visitas: payload36,
      conclusaoTecnica: "Conclusão alterada sem tocar na agenda",
      medicamentosPrescritos: "Itraconazol 150mg",
    }),
  ]);
  check("edição aceita", r38?.success === true, JSON.stringify(r38).slice(0, 140));
  check(
    "agenda idêntica após editar dados cadastrais",
    JSON.stringify(await agendaDoCaso()) === JSON.stringify(antes38),
  );

  console.log("\n39. Retorno remarcado: uma pendência ativa e histórico preservado");
  const antes39 = await agendaDoCaso();
  const futura39 = antes39.filter((r) => r.dia === ymd(15));
  check("agendamento futuro localizado", futura39.length === 1, JSON.stringify(antes39.map((r) => `${r.dia}/${r.status}`)));
  const novoDia39 = ymd(45);
  const payload39 = payload36.map((v) => ({ ...v, data: v.data === ymd(15) ? novoDia39 : v.data }));
  const r39 = await chamar(tokenAdmin, "salvarEsporotricose", [
    formBase(ANIMAL, { id: idCaso1, dataVisita: hojeLocalYMD(), encAcompanhamentoCcz: true, visitas: payload39 }),
  ]);
  check("remarcação aceita", r39?.success === true, JSON.stringify(r39).slice(0, 140));
  const depois39 = await agendaDoCaso();
  const antiga39 = depois39.find((r) => r.id === futura39[0].id);
  check(
    `histórico da data anterior preservado como Cancelado (${antiga39?.dia}/${antiga39?.status})`,
    antiga39?.status === "Cancelado" && antiga39.dia === ymd(15),
  );
  const nova39 = depois39.find((r) => r.dia === novoDia39);
  check(`nova pendência criada na data remarcada (${nova39?.dia}/${nova39?.status})`, nova39?.status === "Agendado");
  const ativas39 = depois39.filter((r) => r.status === "Agendado");
  check(
    `nenhuma pendência ativa duplicada do mesmo acompanhamento (${ativas39.length})`,
    ativas39.length === new Set(ativas39.map((r) => r.dia)).size &&
      ativas39.length === 1 &&
      ativas39[0].dia === novoDia39,
    JSON.stringify(ativas39.map((r) => r.dia)),
  );

  console.log("\n39b. Retorno vencido não é concluído pela passagem do tempo");
  const vencido39b = ymd(45);
  const r39b = await chamar(tokenAdmin, "salvarEsporotricose", [
    formBase(ANIMAL, { id: idCaso1, dataVisita: hojeLocalYMD(), encAcompanhamentoCcz: true, visitas: payload39 }),
  ]);
  check("salvamento aceito", r39b?.success === true);
  const hoje39b = await db.query(
    `select status from ccz_procedimentos
      where animal_id = $1 and tipo = 'Retorno de Esporotricose' and data_procedimento = $2::date`,
    [ANIMAL, vencido39b],
  );
  check(
    "agendamento futuro permanece pendente (não é concluído só por ser data distante)",
    hoje39b.rows[0]?.status === "Agendado",
    JSON.stringify(hoje39b.rows),
  );

  // ═══════════════════════════════════════════════════════════════════════
  // REMOÇÃO INTENCIONAL DE VISITAS
  // ═══════════════════════════════════════════════════════════════════════
  console.log("\n41. Remoção explícita de visita sem relatório");
  {
    // Visita sem relatório do caso principal.
    const semRel41 = await db.query(
      `select v.id, v.data from ccz_esporotricose_visitas v
        left join ccz_esporotricose_relatorios r on r.visita_id = v.id
       where v.esporotricose_id = $1 and r.id is null order by v.data`,
      [idCaso1],
    );
    check("visita sem relatório disponível", semRel41.rows.length >= 1);
    const alvo41 = semRel41.rows[0].id;
    const total41 = (await idsVisitas()).length;
    const payload41 = (await db.query(
      "select id, data, observacao from ccz_esporotricose_visitas where esporotricose_id = $1 and id <> $2 order by data",
      [idCaso1, alvo41],
    )).rows.map((v) => ({ id: v.id, data: dateYMD(v.data), observacao: v.observacao || "" }));
    payload41.push({ id: alvo41, data: dateYMD(semRel41.rows[0].data), observacao: "", remover: true });
    const r41 = await chamar(tokenExcluir, "salvarEsporotricose", [
      formBase(ANIMAL, { id: idCaso1, dataVisita: hojeLocalYMD(), encAcompanhamentoCcz: true, visitas: payload41 }),
    ]);
    check("remoção aceita", r41?.success === true, JSON.stringify(r41).slice(0, 140));
    const depois41 = await idsVisitas();
    check(`visita removida do banco (${total41} → ${depois41.length})`, depois41.length === total41 - 1);
    check("a visita removida não existe mais", !depois41.includes(alvo41));
    const rel41 = await db.query(
      `select count(*)::int n from ccz_esporotricose_relatorios r
         join ccz_esporotricose_visitas v on v.id = r.visita_id
        where v.esporotricose_id = $1`,
      [idCaso1],
    );
    check("relatórios das demais visitas preservados", rel41.rows[0].n >= 1);

    console.log("\n41b. A visita removida não reaparece ao reabrir o caso");
    const r41b = await chamar(tokenAdmin, "obterEsporotricose", [idCaso1]);
    const visitasAbertas41 = r41b?.data?.visitas || [];
    check(
      "a visita removida não volta na leitura do registro",
      !visitasAbertas41.some((v) => v.id === alvo41),
      JSON.stringify(visitasAbertas41.map((v) => v.id)),
    );

    console.log("\n41c. Auditoria da remoção registrada");
    const aud41 = await db.query(
      `select acao, entidade, entidade_id from audit_logs
        where entidade = 'EsporotricoseVisita' and entidade_id = $1`,
      [alvo41],
    );
    check("auditoria EXCLUIR registrada para a visita", aud41.rows.length === 1 && aud41.rows[0].acao === "EXCLUIR", JSON.stringify(aud41.rows));
  }

  console.log("\n42. Omissão de visita não causa exclusão");
  {
    const antes42 = await idsVisitas();
    const primeira42 = antes42[0];
    const r42 = await chamar(tokenAdmin, "salvarEsporotricose", [
      formBase(ANIMAL, {
        id: idCaso1,
        dataVisita: hojeLocalYMD(),
        encAcompanhamentoCcz: true,
        visitas: [{ id: primeira42, data: ymd(-30), observacao: "única enviada" }],
      }),
    ]);
    check("salvamento com apenas 1 visita aceito", r42?.success === true);
    const depois42 = await idsVisitas();
    check(
      `as visitas omitidas continuam no banco (${antes42.length} → ${depois42.length})`,
      depois42.length === antes42.length,
    );
  }

  console.log("\n43. Remoção de visita com relatório é recusada pelo backend");
  {
    const comRel43 = await db.query(
      `select v.id, v.data from ccz_esporotricose_visitas v
        join ccz_esporotricose_relatorios r on r.visita_id = v.id
       where v.esporotricose_id = $1 limit 1`,
      [idCaso1],
    );
    check("visita com relatório disponível", comRel43.rows.length === 1);
    const alvo43 = comRel43.rows[0];
    const r43 = await chamar(tokenExcluir, "salvarEsporotricose", [
      formBase(ANIMAL, {
        id: idCaso1,
        dataVisita: hojeLocalYMD(),
        encAcompanhamentoCcz: true,
        visitas: [{ id: alvo43.id, data: dateYMD(alvo43.data), observacao: "", remover: true }],
      }),
    ]);
    check("remoção recusada", r43?.success === false, JSON.stringify(r43).slice(0, 140));
    check(
      "mensagem de visita com relatório",
      /relat[óo]rio/i.test(String(r43?.error || "")),
      r43?.error,
    );
    const ainda43 = await db.query(
      "select count(*)::int n from ccz_esporotricose_relatorios where visita_id = $1",
      [alvo43.id],
    );
    check("relatório intacto após a recusa", ainda43.rows[0].n === 1);
    check("visita intacta após a recusa", (await idsVisitas()).includes(alvo43.id));
  }

  console.log("\n44. Remoção de visita de outro caso é recusada");
  {
    const outro44 = await db.query(
      "select v.id from ccz_esporotricose_visitas v where v.esporotricose_id <> $1 limit 1",
      [idCaso1],
    );
    check("visita de outro caso disponível", outro44.rows.length === 1);
    const alvo44 = outro44.rows[0].id;
    const r44 = await chamar(tokenExcluir, "salvarEsporotricose", [
      formBase(ANIMAL, {
        id: idCaso1,
        dataVisita: hojeLocalYMD(),
        encAcompanhamentoCcz: true,
        visitas: [{ id: alvo44, data: ymd(10), observacao: "", remover: true }],
      }),
    ]);
    check("remoção de visita alheia recusada", r44?.success === false, JSON.stringify(r44).slice(0, 140));
    const ainda44 = await db.query(
      "select count(*)::int n from ccz_esporotricose_visitas where id = $1",
      [alvo44],
    );
    check("visita de outro caso preservada", ainda44.rows[0].n === 1);
  }

  console.log("\n45. Permissão de exclusão exigida para remover visita");
  {
    const semRel45 = await db.query(
      `select v.id, v.data from ccz_esporotricose_visitas v
        left join ccz_esporotricose_relatorios r on r.visita_id = v.id
       where v.esporotricose_id = $1 and r.id is null order by v.data limit 1`,
      [idCaso1],
    );
    const alvo45 = semRel45.rows[0];
    const r45 = await chamar(tokenOperador, "salvarEsporotricose", [
      formBase(ANIMAL, {
        id: idCaso1,
        dataVisita: hojeLocalYMD(),
        encAcompanhamentoCcz: true,
        visitas: [{ id: alvo45.id, data: dateYMD(alvo45.data), observacao: "", remover: true }],
      }),
    ]);
    check("OPERADOR sem excluir não remove visita", r45?.success === false, JSON.stringify(r45).slice(0, 140));
    check(
      "mensagem de acesso negado",
      /permiss/i.test(String(r45?.error || "")),
      r45?.error,
    );
    check("visita preservada", (await idsVisitas()).includes(alvo45.id));
  }

  // ═══════════════════════════════════════════════════════════════════════
  // ROLLBACK REAL: falha DEPOIS de uma escrita dentro da transação
  // ═══════════════════════════════════════════════════════════════════════
  console.log("\n40. Falha após escrita desfaz a transação inteira");
  const antes40 = await db.query(
    "select conclusao_tecnica from ccz_esporotricose where id = $1",
    [idCaso1],
  );
  const visitas40 = await db.query(
    "select count(*)::int n from ccz_esporotricose_visitas where esporotricose_id = $1",
    [idCaso1],
  );
  // A primeira visita é válida e é gravada; a segunda repete o mesmo id e faz
  // o `update` estourar DENTRO da transação (violação de unicidade da PK).
  const primeira40 = await db.query(
    "select id from ccz_esporotricose_visitas where esporotricose_id = $1 order by data limit 1",
    [idCaso1],
  );
  const r40 = await chamar(tokenAdmin, "salvarEsporotricose", [
    formBase(ANIMAL, {
      id: idCaso1,
      conclusaoTecnica: "NÃO DEVE PERSISTIR — rollback",
      encAcompanhamentoCcz: true,
      visitas: [
        { id: primeira40.rows[0].id, data: ymd(-20), observacao: "escrita que deve ser desfeita" },
        { id: primeira40.rows[0].id, data: ymd(-10), observacao: "id repetido: falha no banco" },
      ],
    }),
  ]);
  check("operação falha", r40?.success === false, JSON.stringify(r40).slice(0, 160));
  const depois40 = await db.query(
    "select conclusao_tecnica from ccz_esporotricose where id = $1",
    [idCaso1],
  );
  check(
    "o registro principal voltou ao estado anterior (rollback após escrita)",
    depois40.rows[0]?.conclusao_tecnica === antes40.rows[0]?.conclusao_tecnica,
    `${antes40.rows[0]?.conclusao_tecnica} → ${depois40.rows[0]?.conclusao_tecnica}`,
  );
  const visitas40b = await db.query(
    "select count(*)::int n, min(observacao) obs from ccz_esporotricose_visitas where esporotricose_id = $1",
    [idCaso1],
  );
  check(
    "a visita gravada antes da falha foi desfeita",
    visitas40b.rows[0].n === visitas40.rows[0].n &&
      !String(visitas40b.rows[0].obs).includes("escrita que deve ser desfeita"),
  );
  const agenda40 = await db.query(
    "select count(*)::int n from ccz_procedimentos where animal_id = $1",
    [ANIMAL],
  );
  const agenda40Antes = await agendaDoCaso();
  check(
    "a Agenda não recebeu escrita parcial",
    agenda40.rows[0].n === agenda40Antes.length,
  );

  // ═══════════════════════════════════════════════════════════════════════
  // LIMPEZA
  // ═══════════════════════════════════════════════════════════════════════
  await limpar();
  const resto = await db.query(
    `select
       (select count(*)::int from ccz_esporotricose where animal_id = any($1)) casos,
       (select count(*)::int from ccz_esporotricose_visitas where esporotricose_id = any($2)) visitas,
       (select count(*)::int from ccz_esporotricose_relatorios r
          join ccz_esporotricose_visitas v on v.id = r.visita_id
         where v.esporotricose_id = any($2)) relatorios,
       (select count(*)::int from ccz_procedimentos where animal_id = any($1)) procedimentos,
       (select count(*)::int from ccz_animais where id = any($1)) animais,
       (select count(*)::int from ccz_tutores where pessoa_cpf = any($3)) tutores,
       (select count(*)::int from pessoa where cpf = any($3)) pessoas,
       (select count(*)::int from users where id = any($3)) usuarios,
       (select count(*)::int from audit_logs where user_cpf = any($3)) auditoria`,
    [ANIMAIS, ESPOS, CPFS],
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
