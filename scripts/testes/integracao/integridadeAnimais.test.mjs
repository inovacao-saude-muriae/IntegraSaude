// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — TESTE DE INTEGRIDADE REFERENCIAL: histórico animal
// ─────────────────────────────────────────────────────────────────────────
// Verifica no nível do PostgreSQL (sem passar pela aplicação) que as sete
// chaves estrangeiras para `ccz_animais` estão em ON DELETE RESTRICT e que
// nenhum histórico é apagado nem órfão.
//
// Uso:  npm run test:integracao:integridade
//       (não precisa do servidor de integração — só do banco de testes)
//
// Cenários:
//   1–7. exclusão direta de animal com cada uma das sete relações → 23503
//   8.    exclusão direta de animal sem histórico → sucesso
//   9.    histórico preservado integralmente após as tentativas bloqueadas
//   10.   relações de segunda ordem preservadas
//   11.   relação animal → tutor preservada (ON DELETE SET NULL)
//   12.   concorrência: procedimento inserido por outra conexão após a
//         verificação e antes do DELETE não se perde
// ═══════════════════════════════════════════════════════════════════════════


import { Client } from "pg";
import { exigirAmbienteDeTeste } from "./guardaAmbienteTeste.mjs";
import { migracoesLocais } from "./contagemMigracoes.mjs";
import { exigirContainerDeTeste } from "./conferirContainerTeste.mjs";

const alvo = exigirAmbienteDeTeste();
const container = exigirContainerDeTeste();

// Faixa reservada 900.000.00x-xx para CPFs fictícios.
const TUTOR = "90000001196";
const TUTOR2 = "90000001277";
const CPFS = [TUTOR, TUTOR2];

const ID = (sufixo) => `TST-INTEG-${sufixo}`;
const ANIMAIS = [
  "PROC",
  "TERMO",
  "FISC",
  "LEISH",
  "GRS",
  "DEN",
  "ESP",
  "LIMPO",
  "CONC",
  "TUTOR",
].map(ID);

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

// Executa um comando e devolve { ok, code, message } — nunca lança.
async function tentar(db, sql, params) {
  try {
    await db.query(sql, params);
    return { ok: true };
  } catch (erro) {
    return { ok: false, code: erro.code, message: erro.message };
  }
}

async function main() {
  console.log(`\nAlvo: ${alvo}`);
  console.log(`Container: ${container.imagem} · ${container.mapeamento.join(", ")}\n`);

  const db = new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 5000,
  });
  await db.connect();

  // ── Identidade e guardas ───────────────────────────────────────────────
  const ident = await db.query(
    "select current_database() db, current_user usr, inet_server_port() porta",
  );
  check(
    `banco conectado = integrasaude_test (${ident.rows[0].db})`,
    ident.rows[0].db === "integrasaude_test",
  );
  check(
    `URL não aponta para a porta de desenvolvimento 5433`,
    !/5433/.test(process.env.DATABASE_URL || ""),
  );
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

  // ── Estado das sete constraints ────────────────────────────────────────
  console.log("\n0. Constraints para ccz_animais");
  const fks = await db.query(
    `select t.relname tabela, c.conname, c.convalidated,
            pg_get_constraintdef(c.oid) def
       from pg_constraint c
       join pg_class t on t.oid = c.conrelid
      where c.contype = 'f' and c.confrelid = 'ccz_animais'::regclass
      order by t.relname, c.conname`,
  );
  const sete = [
    "ccz_procedimentos",
    "ccz_termos_internacao",
    "ccz_fiscalizacoes",
    "ccz_leishmaniose",
    "ccz_fichas_grs",
    "ccz_denuncias",
    "ccz_esporotricose",
  ];
  for (const tabela of sete) {
    const linhas = fks.rows.filter((r) => r.tabela === tabela);
    check(`${tabela}: possui FK para ccz_animais`, linhas.length >= 1);
    check(
      `${tabela}: todas em ON DELETE RESTRICT`,
      linhas.length > 0 && linhas.every((r) => /ON DELETE RESTRICT/.test(r.def)),
      linhas.map((r) => r.def).join(" | "),
    );
    check(
      `${tabela}: ON UPDATE CASCADE preservado`,
      linhas.length > 0 && linhas.every((r) => /ON UPDATE CASCADE/.test(r.def)),
    );
    check(
      `${tabela}: constraints validadas`,
      linhas.length > 0 && linhas.every((r) => r.convalidated === true),
    );
  }
  const tutorFk = await db.query(
    `select pg_get_constraintdef(oid) def from pg_constraint where conname = 'ccz_animais_pessoa_cpf_fkey'`,
  );
  check(
    "ccz_animais.pessoa_cpf → ccz_tutores continua ON DELETE SET NULL",
    /ON DELETE SET NULL/.test(tutorFk.rows[0]?.def || ""),
    tutorFk.rows[0]?.def,
  );

  // ── Limpeza restrita aos identificadores desta suíte ───────────────────
  async function limpar() {
    await db.query("delete from ccz_termos_internacao where animal_id = any($1)", [ANIMAIS]);
    await db.query("delete from ccz_procedimentos where animal_id = any($1)", [ANIMAIS]);
    await db.query("delete from ccz_denuncias where animal_id = any($1)", [ANIMAIS]);
    await db.query("delete from ccz_esporotricose where animal_id = any($1)", [ANIMAIS]);
    await db.query("delete from ccz_leishmaniose where animal_id = any($1)", [ANIMAIS]);
    await db.query("delete from ccz_fiscalizacoes where animal_id = any($1)", [ANIMAIS]);
    await db.query("delete from ccz_fichas_grs where animal_id = any($1)", [ANIMAIS]);
    await db.query("delete from ccz_animais where id = any($1)", [ANIMAIS]);
    await db.query("delete from ccz_tutores where pessoa_cpf = any($1)", [CPFS]);
    await db.query("delete from pessoa_endereco where pessoa_cpf = any($1)", [CPFS]);
    await db.query("delete from pessoa where cpf = any($1)", [CPFS]);
  }
  await limpar();

  // ── Fixtures ───────────────────────────────────────────────────────────
  for (const cpf of CPFS) {
    await db.query(
      `insert into pessoa (cpf, nome_completo, situacao, ativo, sexo, data_nascimento)
       values ($1, $2, 'ATIVO', true, 'Masculino', '1980-01-01')`,
      [cpf, `Tutor Integridade ${cpf.slice(-4)}`],
    );
    await db.query(`insert into ccz_tutores (pessoa_cpf) values ($1)`, [cpf]);
  }
  for (const id of ANIMAIS) {
    const cpf = id === ID("TUTOR") ? TUTOR2 : TUTOR;
    await db.query(
      `insert into ccz_animais (id, especie, sexo, porte, pessoa_cpf) values ($1, 'Cão', 'M', 'Médio', $2)`,
      [id, cpf],
    );
  }

  await db.query(
    `insert into ccz_procedimentos (id, animal_id, tipo, data_procedimento, created_at)
     values ($1, $2, 'Castração', current_date, now())`,
    [ID("PROC-P"), ID("PROC")],
  );
  await db.query(
    `insert into ccz_procedimentos (id, animal_id, tipo, data_procedimento, created_at)
     values ($1, $2, 'Internação', current_date, now())`,
    [ID("TERMO-P"), ID("TERMO")],
  );
  await db.query(
    `insert into ccz_termos_internacao (id, procedimento_id, animal_id, responsavel_nome, data_termo)
     values ($1, $2, $3, 'Responsável Teste', current_date)`,
    [ID("TERMO-T"), ID("TERMO-P"), ID("TERMO")],
  );
  await db.query(
    `insert into ccz_fiscalizacoes
       (id, zoonose, animal_id, data_fiscalizacao, responsavel_cpf, responsavel_nome,
        enc_acompanhamento, enc_notificacao, enc_ministerio_publico, enc_outras_medidas,
        situacao_caso, created_at, updated_at)
     values ($1, 'Esporotricose', $2, current_date, $3, 'Responsável Teste',
             false, false, false, false, 'Em andamento', now(), now())`,
    [ID("FISC-F"), ID("FISC"), TUTOR],
  );
  await db.query(
    `insert into ccz_leishmaniose (id, animal_id, data_fiscalizacao, responsavel_cpf, responsavel_nome, updated_at)
     values ($1, $2, current_date, $3, 'Responsável Teste', now())`,
    [ID("LEISH-L"), ID("LEISH"), TUTOR],
  );
  await db.query(
    `insert into ccz_fichas_grs (id, animal_id, created_at, updated_at)
     values ($1, $2, now(), now())`,
    [ID("GRS-G"), ID("GRS")],
  );
  await db.query(
    `insert into ccz_denuncias (id, animal_id, tipo, "descricao_cao", relato)
     values ($1, $2, 'Mordida', 'Cão de teste', 'Relato de teste')`,
    [ID("DEN-D"), ID("DEN")],
  );
  await db.query(
    `insert into ccz_esporotricose (id, animal_id, "dataVisita") values ($1, $2, current_date)`,
    [ID("ESP-E"), ID("ESP")],
  );
  // Relação de segunda ordem: visita e relatório pendurados na esporotricose.
  await db.query(
    `insert into ccz_esporotricose_visitas (id, esporotricose_id, data)
     values ($1, $2, current_date)`,
    [ID("ESP-V"), ID("ESP-E")],
  );
  console.log("\nFixtures criadas (2 tutores, 10 animais, histórico completo).");

  // ── CENÁRIOS 1–7 — exclusão direta bloqueada pelo PostgreSQL ───────────
  const bloqueios = [
    ["1", "procedimento", ID("PROC")],
    ["2", "termo de internação", ID("TERMO")],
    ["3", "fiscalização", ID("FISC")],
    ["4", "leishmaniose", ID("LEISH")],
    ["5", "Ficha GRS", ID("GRS")],
    ["6", "denúncia", ID("DEN")],
    ["7", "esporotricose", ID("ESP")],
  ];
  for (const [num, nome, id] of bloqueios) {
    console.log(`\n${num}. Exclusão direta de animal com ${nome}`);
    const r = await tentar(db, "delete from ccz_animais where id = $1", [id]);
    check(`bloqueado pelo banco (${nome})`, r.ok === false, r.message);
    check(`SQLSTATE 23001 (restrict_violation) (${nome})`, r.code === "23001", `code=${r.code}`);
    const q = await db.query("select count(*)::int n from ccz_animais where id = $1", [id]);
    check(`animal preservado (${nome})`, q.rows[0].n === 1);
  }

  // ── CENÁRIO 8 — exclusão direta permitida sem histórico ────────────────
  console.log("\n8. Exclusão direta de animal sem histórico");
  const r8 = await tentar(db, "delete from ccz_animais where id = $1", [ID("LIMPO")]);
  check("exclusão aceita", r8.ok === true, r8.message);
  const q8 = await db.query("select count(*)::int n from ccz_animais where id = $1", [ID("LIMPO")]);
  check("animal removido", q8.rows[0].n === 0);

  // ── CENÁRIO 9 — histórico integralmente preservado ─────────────────────
  console.log("\n9. Histórico preservado após as tentativas bloqueadas");
  const contagem = async () => {
    const q = await db.query(
      `select
         (select count(*)::int from ccz_animais where id = any($1)) animais,
         (select count(*)::int from ccz_procedimentos where animal_id = any($1)) procedimentos,
         (select count(*)::int from ccz_termos_internacao where animal_id = any($1)) termos,
         (select count(*)::int from ccz_fiscalizacoes where animal_id = any($1)) fiscalizacoes,
         (select count(*)::int from ccz_leishmaniose where animal_id = any($1)) leishmaniose,
         (select count(*)::int from ccz_fichas_grs where animal_id = any($1)) fichas_grs,
         (select count(*)::int from ccz_denuncias where animal_id = any($1)) denuncias,
         (select count(*)::int from ccz_esporotricose where animal_id = any($1)) esporotricose`,
      [ANIMAIS],
    );
    return q.rows[0];
  };
  const c9 = await contagem();
  check(`animais preservados = 9 (atual: ${c9.animais})`, c9.animais === 9);
  check(`procedimentos preservados = 2 (atual: ${c9.procedimentos})`, c9.procedimentos === 2);
  check(`termos preservados = 1 (atual: ${c9.termos})`, c9.termos === 1);
  check(`fiscalizações preservadas = 1 (atual: ${c9.fiscalizacoes})`, c9.fiscalizacoes === 1);
  check(`leishmaniose preservada = 1 (atual: ${c9.leishmaniose})`, c9.leishmaniose === 1);
  check(`fichas GRS preservadas = 1 (atual: ${c9.fichas_grs})`, c9.fichas_grs === 1);
  check(`denúncias preservadas = 1 (atual: ${c9.denuncias})`, c9.denuncias === 1);
  check(`esporotricose preservada = 1 (atual: ${c9.esporotricose})`, c9.esporotricose === 1);

  // ── CENÁRIO 10 — relações de segunda ordem ─────────────────────────────
  console.log("\n10. Relações de segunda ordem preservadas");
  const v10 = await db.query(
    "select count(*)::int n from ccz_esporotricose_visitas where esporotricose_id = $1",
    [ID("ESP-E")],
  );
  check("visita da esporotricose preservada", v10.rows[0].n === 1);
  const casc = await db.query(
    `select t.relname tabela, pg_get_constraintdef(c.oid) def
       from pg_constraint c join pg_class t on t.oid = c.conrelid
      where c.contype = 'f' and t.relname in
        ('ccz_esporotricose_visitas','ccz_fiscalizacoes_equipe','ccz_leishmaniose_equipe',
         'ccz_termos_internacao')
      order by t.relname`,
  );
  const cascTermo = casc.rows.find((r) => r.tabela === "ccz_termos_internacao");
  check(
    "termo → procedimento continua ON DELETE CASCADE",
    /ON DELETE CASCADE/.test(cascTermo?.def || ""),
    cascTermo?.def,
  );
  const cascVisita = casc.rows.find((r) => r.tabela === "ccz_esporotricose_visitas");
  check(
    "visita → esporotricose continua ON DELETE CASCADE",
    /ON DELETE CASCADE/.test(cascVisita?.def || ""),
    cascVisita?.def,
  );

  // ── CENÁRIO 11 — relação animal → tutor ────────────────────────────────
  console.log("\n11. Relação animal → tutor preservada");
  const r11 = await tentar(db, "delete from ccz_tutores where pessoa_cpf = $1", [TUTOR2]);
  check("exclusão do tutor aceita", r11.ok === true, r11.message);
  const a11 = await db.query(
    "select pessoa_cpf from ccz_animais where id = $1",
    [ID("TUTOR")],
  );
  check("animal preservado", a11.rows.length === 1);
  check(
    "pessoa_cpf do animal anulado pelo SET NULL",
    a11.rows[0]?.pessoa_cpf === null,
    String(a11.rows[0]?.pessoa_cpf),
  );
  const hist11 = await db.query(
    "select count(*)::int n from ccz_animais where id = any($1)",
    [ANIMAIS],
  );
  check(`nenhum animal perdido (${hist11.rows[0].n})`, hist11.rows[0].n === 9);

  // ── CENÁRIO 12 — concorrência ──────────────────────────────────────────
  console.log("\n12. Concorrência: procedimento inserido entre a verificação e o DELETE");
  const outra = new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 5000,
  });
  await outra.connect();
  try {
    // Conexão A simula a verificação da aplicação: nenhum procedimento.
    const verif = await db.query(
      "select count(*)::int n from ccz_procedimentos where animal_id = $1",
      [ID("CONC")],
    );
    check("verificação inicial vê zero procedimentos", verif.rows[0].n === 0);

    // Conexão B insere e confirma o procedimento na janela.
    await outra.query(
      `insert into ccz_procedimentos (id, animal_id, tipo, data_procedimento, created_at)
       values ($1, $2, 'Castração', current_date, now())`,
      [ID("CONC-P"), ID("CONC")],
    );

    // Conexão A tenta excluir: o RESTRICT decide no instante do comando.
    const r12 = await tentar(db, "delete from ccz_animais where id = $1", [ID("CONC")]);
    check("DELETE recusado apesar da verificação anterior", r12.ok === false, r12.message);
    check("SQLSTATE 23001 (restrict_violation) na concorrência", r12.code === "23001", `code=${r12.code}`);

    const q12 = await db.query(
      `select (select count(*)::int from ccz_animais where id = $1) animal,
              (select count(*)::int from ccz_procedimentos where animal_id = $1) procedimento`,
      [ID("CONC")],
    );
    check("animal preservado na concorrência", q12.rows[0].animal === 1);
    check("procedimento inserido na janela preservado", q12.rows[0].procedimento === 1);
  } finally {
    await outra.end();
  }

  // ── Limpeza final ──────────────────────────────────────────────────────
  await limpar();
  const resto = await db.query(
    `select
       (select count(*)::int from ccz_animais where id = any($1)) animais,
       (select count(*)::int from ccz_procedimentos where animal_id = any($1)) procedimentos,
       (select count(*)::int from ccz_termos_internacao where animal_id = any($1)) termos,
       (select count(*)::int from ccz_fiscalizacoes where animal_id = any($1)) fiscalizacoes,
       (select count(*)::int from ccz_leishmaniose where animal_id = any($1)) leishmaniose,
       (select count(*)::int from ccz_fichas_grs where animal_id = any($1)) fichas_grs,
       (select count(*)::int from ccz_denuncias where animal_id = any($1)) denuncias,
       (select count(*)::int from ccz_esporotricose where animal_id = any($1)) esporotricose,
       (select count(*)::int from ccz_esporotricose_visitas where id = $2) visitas,
       (select count(*)::int from pessoa where cpf = any($3)) pessoas,
       (select count(*)::int from ccz_tutores where pessoa_cpf = any($3)) tutores`,
    [ANIMAIS, ID("ESP-V"), CPFS],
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
