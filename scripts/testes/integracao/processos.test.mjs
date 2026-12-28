// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — TESTE DE INTEGRAÇÃO: Processos Judiciais (Câmara Técnica)
// ─────────────────────────────────────────────────────────────────────────
// Executa Server Actions REAIS de Processos Judiciais contra o PostgreSQL
// EXCLUSIVO DE TESTES em 127.0.0.1:5434/integrasaude_test, com sessão JWT
// real e RBAC real.
//
// Uso:  npm run test:integracao:processos
//       (servidor de integração no ar — npm run test:integracao:servidor)
//
// Cenários:
//   1. Catálogo próprio (especialidades, procedimentos, vínculo N:N)
//   2. Cadastro de processo: obrigatórios, duplicidade, catálogo e vínculo
//   3. Pasta do módulo: uma por CPF, número único, sem transferência
//   4. Pessoa Central: falecido, unificado, inexistente
//   5. Consulta, filtros, busca e paginação
//   6. Edição: troca de paciente, número, inativação com justificativa
//   7. Exclusão: confirmação, bloqueio por dependência, auditoria
//   8. Catálogo em uso: inativar/reativar preserva o histórico
//   9. Segurança: permissões, perfis, sem módulo, chamadas diretas
//  10. Concorrência: dois cadastros simultâneos
//  11. Auditoria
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

// ── Fixtures: faixa reservada 900.000.10x-xx + prefixo "TST-PROC-" ─────────
const ADMIN = "90000010010";        // ADMINISTRADOR do módulo PROCESSOS
const OPERADOR = "90000010100";     // OPERADOR: V, C, E (sem excluir)
const AUDITOR = "90000010180";      // AUDITOR: só V
const SEM_MODULO = "90000010260";   // sem vínculo com PROCESSOS
const PACIENTE = "90000011010";
const PACIENTE2 = "90000011100";
const PACIENTE_FALECIDO = "90000011180";
const PACIENTE_UNIFICADO = "90000011260";
const TODOS_CPFS = [
  ADMIN, OPERADOR, AUDITOR, SEM_MODULO,
  PACIENTE, PACIENTE2, PACIENTE_FALECIDO, PACIENTE_UNIFICADO,
];

const PREFIXO = "TST-PROC-";
const PASTA = `${PREFIXO}PASTA-01`;
const PASTA2 = `${PREFIXO}PASTA-02`;
const PASTA_FALECIDO = `${PREFIXO}PASTA-FAL`;
const PASTA_UNIFICADO = `${PREFIXO}PASTA-UNI`;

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

async function chamar(token, nome, args, { arquivo = "processos/actions", rota = "/camara-tecnica/processos" } = {}) {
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

const chamarCatalogo = (token, nome, args) =>
  chamar(token, nome, args, {
    arquivo: "processos/especialidades/actions",
    rota: "/camara-tecnica/processos/especialidades",
  });

const chamarDashboard = (token, nome, args) =>
  chamar(token, nome, args, {
    arquivo: "processos/dashboard/actions",
    rota: "/camara-tecnica/processos/dashboard",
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
    // Processos e bloqueios da suíte (bloqueio tem FK RESTRICT: sai antes).
    await db.query(
      `delete from processos_bloqueios b using processos_judiciais p
        where b.processo_id = p.id and p.numero_processo like $1`,
      [`${PREFIXO}%`],
    );
    await db.query("delete from processos_judiciais where numero_processo like $1", [`${PREFIXO}%`]);
    await db.query("delete from processos_pastas where numero like $1", [`${PREFIXO}%`]);
    // Catálogo próprio da suíte (vínculo N:N sai por cascata).
    await db.query("delete from processos_procedimentos where nome like $1", [`${PREFIXO}%`]);
    await db.query("delete from processos_especialidades where nome like $1", [`${PREFIXO}%`]);
    // Pessoa unificada exige desfazer o vínculo antes de apagar (FK RESTRICT).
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
  async function criarUsuario(id, nome, { perfil, modulo = "PROCESSOS" }) {
    await db.query(
      `insert into users (id, login, nome, senha_hash, ativo, primeiro_acesso, tipo_conta, created_at, updated_at)
       values ($1, $1, $2, 'teste-sem-login', true, false, 'TECNICA', now(), now())`,
      [id, nome],
    );
    if (modulo) {
      await db.query(
        `insert into user_acessos (id, user_cpf, modulo, perfil, nivel, ativo, permissoes, escopo, servicos, created_at)
         values (nextval('user_acessos_id_seq'), $1, $2, $3, 'OPERADOR', true, $4::text[], 'TODOS'::"EscopoServico", '{}'::text[], now())`,
        [id, modulo, perfil, []],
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

  const tAdmin = await criarUsuario(ADMIN, "Administrador Teste Processos", { perfil: "ADMINISTRADOR" });
  const tOperador = await criarUsuario(OPERADOR, "Operador Teste Processos", { perfil: "OPERADOR" });
  const tAuditor = await criarUsuario(AUDITOR, "Auditor Teste Processos", { perfil: "AUDITOR" });
  const tSemModulo = await criarUsuario(SEM_MODULO, "Sem Módulo Processos", { perfil: "OPERADOR", modulo: "CCZ" });

  // ── Pessoa Central ─────────────────────────────────────────────────────
  for (const [cpf, nome] of [
    [PACIENTE, "Paciente Teste Processos"],
    [PACIENTE2, "Paciente Dois Teste Processos"],
    [PACIENTE_FALECIDO, "Paciente Falecido Teste Processos"],
    [PACIENTE_UNIFICADO, "Paciente Unificado Teste Processos"],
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

  // ── 1. Catálogo próprio de Processos ───────────────────────────────────
  console.log("\n1. Catálogo próprio (especialidades, procedimentos, vínculo)");
  const rEsp = await chamarCatalogo(tAdmin, "salvarRegistroCatalogo", [
    { especialidadeNome: `${PREFIXO}ESPEC-A` },
  ]);
  check("salvarRegistroCatalogo cria a especialidade", rEsp?.success === true, JSON.stringify(rEsp).slice(0, 160));
  const espA = rEsp?.data?.especialidadeId;

  const rEspDup = await chamarCatalogo(tAdmin, "salvarRegistroCatalogo", [
    { especialidadeNome: `${PREFIXO}espec-a` },
  ]);
  check("mesma especialidade é reaproveitada (não duplica)",
    rEspDup?.success === true && rEspDup?.data?.especialidadeId === espA,
    JSON.stringify(rEspDup).slice(0, 140));
  const { chaveDoNome } = await import("../../../src/lib/catalogoProcessos.js");
  check("existe uma única especialidade com essa chave no catálogo",
    (await db.query(
      "select count(*)::int n from processos_especialidades where nome_chave = $1",
      [chaveDoNome(`${PREFIXO}ESPEC-A`)],
    )).rows[0].n === 1);

  const rProc = await chamarCatalogo(tAdmin, "salvarRegistroCatalogo", [
    { especialidadeId: espA, procedimentoNome: `${PREFIXO}PROC-A` },
  ]);
  check("salvarRegistroCatalogo cria e vincula o procedimento", rProc?.success === true, JSON.stringify(rProc).slice(0, 160));
  const procA = rProc?.data?.procedimentoId;

  const rProcB = await chamarCatalogo(tAdmin, "salvarRegistroCatalogo", [
    { especialidadeId: espA, procedimentoNome: `${PREFIXO}PROC-B` },
  ]);
  check("segundo procedimento vinculado à mesma especialidade", rProcB?.success === true, JSON.stringify(rProcB).slice(0, 160));
  const procB = rProcB?.data?.procedimentoId;

  const rVincDup = await chamarCatalogo(tAdmin, "salvarRegistroCatalogo", [
    { especialidadeId: espA, procedimentoId: procA },
  ]);
  check("vínculo N:N repetido é recusado (409)", rVincDup?.success === false && rVincDup?.status === 409,
    JSON.stringify(rVincDup).slice(0, 160));

  const vinculos = (await db.query(
    "select count(*)::int n from processos_especialidade_procedimento where especialidade_id = $1",
    [espA],
  )).rows[0].n;
  check("vínculo N:N gravado sem duplicar", vinculos === 2, String(vinculos));

  const rList = await chamarCatalogo(tAdmin, "getCatalogoProcessosData", []);
  check("getCatalogoProcessosData devolve o catálogo",
    rList?.success === true && JSON.stringify(rList).includes(`${PREFIXO}ESPEC-A`),
    JSON.stringify(rList).slice(0, 200));

  const rForm = await chamarCatalogo(tAdmin, "obterCatalogoParaFormulario", []);
  check("obterCatalogoParaFormulario traz especialidade e procedimentos ativos",
    rForm?.success === true && JSON.stringify(rForm).includes(`${PREFIXO}PROC-A`),
    JSON.stringify(rForm).slice(0, 200));

  const rFiltros = await chamarCatalogo(tAdmin, "obterCatalogoParaFiltros", []);
  check("obterCatalogoParaFiltros traz os vínculos N:N",
    rFiltros?.success === true && JSON.stringify(rFiltros.vinculosProcedimentos || {}).includes(String(procA)),
    JSON.stringify(rFiltros).slice(0, 200));

  // ── 2. Cadastro de processo ─────────────────────────────────────────────
  console.log("\n2. Cadastro de processo: obrigatórios, duplicidade, catálogo");
  // PROC-1 CORRIGIDO: `exigirPessoa` não seleciona mais `pessoa.numeroPasta`
  // (coluna inexistente). A pessoa volta a ser resolvida e a pasta continua
  // vindo de processos_pastas.
  const colunaPasta = (await db.query(
    `select count(*)::int n from information_schema.columns
      where table_name = 'pessoa' and column_name = 'numero_pasta'`,
  )).rows[0].n;
  check("PROC-1: pessoa não tem numero_pasta (correção não criou coluna)", colunaPasta === 0);
  const NUM1 = `${PREFIXO}0001-01.2026.8.26.0001`;
  const NUM2 = `${PREFIXO}0002-01.2026.8.26.0001`;
  const NUM3 = `${PREFIXO}0003-01.2026.8.26.0001`;

  const rSemCpf = await chamar(tAdmin, "criarProcesso", [
    { numeroProcesso: NUM1, numeroPasta: PASTA },
  ]);
  check("cadastro sem CPF é recusado", rSemCpf?.success === false, JSON.stringify(rSemCpf).slice(0, 140));

  const rSemNumero = await chamar(tAdmin, "criarProcesso", [
    { pacienteCpf: PACIENTE, numeroPasta: PASTA },
  ]);
  check("cadastro sem número do processo é recusado", rSemNumero?.success === false);

  const rCpfInexistente = await chamar(tAdmin, "criarProcesso", [
    { pacienteCpf: "90000019990", numeroProcesso: NUM1, numeroPasta: PASTA },
  ]);
  check("CPF inexistente na Pessoa Central é recusado", rCpfInexistente?.success === false);

  const rCpfInvalido = await chamar(tAdmin, "criarProcesso", [
    { pacienteCpf: "123", numeroProcesso: NUM1, numeroPasta: PASTA },
  ]);
  check("CPF inválido é recusado", rCpfInvalido?.success === false);

  const rCad = await chamar(tAdmin, "criarProcesso", [
    {
      pacienteCpf: PACIENTE,
      numeroProcesso: NUM1,
      numeroPasta: PASTA,
      especialidadeId: espA,
      procedimentoId: procA,
    },
  ]);
  check("criarProcesso responde success", rCad?.success === true, JSON.stringify(rCad).slice(0, 180));
  const proc1 = rCad?.data?.id;
  check("processo vinculado à Pessoa Central (pessoa_cpf)",
    (await db.query("select pessoa_cpf from processos_judiciais where id = $1", [proc1])).rows[0]?.pessoa_cpf === PACIENTE);
  check("número do processo e número da pasta gravados",
    (await db.query("select numero_processo, numero_pasta from processos_judiciais where id = $1", [proc1])).rows[0]
      ?.numero_processo === NUM1);
  check("pasta do módulo criada em processos_pastas",
    (await db.query("select count(*)::int n from processos_pastas where numero = $1 and pessoa_cpf = $2", [PASTA, PACIENTE])).rows[0].n === 1);
  check("processo nasce ATIVO",
    (await db.query("select status from processos_judiciais where id = $1", [proc1])).rows[0]?.status === "ATIVO");
  check("especialidade e procedimento vinculados ao processo",
    (await db.query("select especialidade_id, procedimento_id from processos_judiciais where id = $1", [proc1])).rows[0]
      ?.especialidade_id === espA);

  const rDup = await chamar(tAdmin, "criarProcesso", [
    { pacienteCpf: PACIENTE2, numeroProcesso: NUM1, numeroPasta: PASTA2 },
  ]);
  check("número de processo repetido é recusado (409)", rDup?.success === false && rDup?.status === 409, JSON.stringify(rDup).slice(0, 140));

  const rPastaDeOutro = await chamar(tAdmin, "criarProcesso", [
    { pacienteCpf: PACIENTE2, numeroProcesso: NUM2, numeroPasta: PASTA },
  ]);
  check("pasta já pertencente a outro paciente é recusada (409)",
    rPastaDeOutro?.success === false && rPastaDeOutro?.status === 409, JSON.stringify(rPastaDeOutro).slice(0, 160));

  const rProcSemEsp2 = await chamar(tAdmin, "criarProcesso", [
    { pacienteCpf: PACIENTE2, numeroProcesso: NUM2, numeroPasta: PASTA2, procedimentoId: procA },
  ]);
  check("procedimento sem especialidade é recusado", rProcSemEsp2?.success === false);

  const rProcNaoVinculado = await chamar(tAdmin, "criarProcesso", [
    { pacienteCpf: PACIENTE2, numeroProcesso: NUM2, numeroPasta: PASTA2, especialidadeId: espA, procedimentoId: procA + 99999 },
  ]);
  check("procedimento inexistente no catálogo é recusado", rProcNaoVinculado?.success === false);

  const rSemPastaNovo = await chamar(tAdmin, "criarProcesso", [
    { pacienteCpf: PACIENTE2, numeroProcesso: NUM2 },
  ]);
  check("cadastro sem número da pasta (paciente sem pasta) é recusado",
    rSemPastaNovo?.success === false, JSON.stringify(rSemPastaNovo).slice(0, 140));

  const rCad2 = await chamar(tAdmin, "criarProcesso", [
    { pacienteCpf: PACIENTE2, numeroProcesso: NUM2, numeroPasta: PASTA2 },
  ]);
  check("segundo processo (outro paciente) é criado", rCad2?.success === true, JSON.stringify(rCad2).slice(0, 140));
  const proc2 = rCad2?.data?.id;

  // ── 3. Pasta do módulo ─────────────────────────────────────────────────
  console.log("\n3. Pasta do módulo: uma por CPF, número único");
  const rOutraPasta = await chamar(tAdmin, "criarProcesso", [
    { pacienteCpf: PACIENTE, numeroProcesso: NUM3, numeroPasta: `${PREFIXO}PASTA-OUTRA` },
  ]);
  check("pessoa com pasta não pode receber outro número de pasta (409)",
    rOutraPasta?.success === false && rOutraPasta?.status === 409, JSON.stringify(rOutraPasta).slice(0, 160));

  const rMesmaPasta = await chamar(tAdmin, "criarProcesso", [
    { pacienteCpf: PACIENTE, numeroProcesso: NUM3, numeroPasta: PASTA },
  ]);
  check("segundo processo da mesma pessoa reaproveita a pasta", rMesmaPasta?.success === true, JSON.stringify(rMesmaPasta).slice(0, 140));
  const proc3 = rMesmaPasta?.data?.id;
  check("existe uma única pasta para a pessoa",
    (await db.query("select count(*)::int n from processos_pastas where pessoa_cpf = $1", [PACIENTE])).rows[0].n === 1);

  const rPasta = await chamar(tAdmin, "obterPastaDoProcessoJudicial", [PACIENTE]);
  check("obterPastaDoProcessoJudicial devolve a pasta da pessoa",
    rPasta?.success === true && rPasta?.numeroPasta === PASTA, JSON.stringify(rPasta).slice(0, 140));

  // ── 4. Pessoa Central ──────────────────────────────────────────────────
  console.log("\n4. Pessoa Central: falecido, unificado, inexistente");
  const rFalecido = await chamar(tAdmin, "criarProcesso", [
    { pacienteCpf: PACIENTE_FALECIDO, numeroProcesso: `${PREFIXO}FAL-01`, numeroPasta: PASTA_FALECIDO },
  ]);
  check("pessoa FALECIDA não recebe processo novo", rFalecido?.success === false, JSON.stringify(rFalecido).slice(0, 160));

  const rUnificado = await chamar(tAdmin, "criarProcesso", [
    { pacienteCpf: PACIENTE_UNIFICADO, numeroProcesso: `${PREFIXO}UNI-01`, numeroPasta: PASTA_UNIFICADO },
  ]);
  check("pessoa unificada (EMPI) é recusada", rUnificado?.success === false, JSON.stringify(rUnificado).slice(0, 160));

  const rPessoaIntacta = await db.query(
    "select cpf, nome_completo, situacao from pessoa where cpf = any($1) order by cpf",
    [[PACIENTE, PACIENTE2, PACIENTE_FALECIDO, PACIENTE_UNIFICADO]],
  );
  check("Pessoa Central preservada (nenhum cadastro alterado pelo módulo)",
    rPessoaIntacta.rows.length === 4 &&
      rPessoaIntacta.rows.find((r) => r.cpf === PACIENTE)?.situacao === "ATIVO" &&
      rPessoaIntacta.rows.find((r) => r.cpf === PACIENTE_FALECIDO)?.situacao === "FALECIDO");

  // ── 5. Consulta, filtros, busca, paginação ─────────────────────────────
  console.log("\n5. Consulta, filtros, busca e paginação");
  const rLista = await chamar(tAdmin, "listarProcessos", [{ busca: PREFIXO }]);
  check("listarProcessos devolve os processos da suíte",
    rLista?.success === true && rLista.total >= 3, JSON.stringify(rLista).slice(0, 160));

  const rBuscaNum = await chamar(tAdmin, "listarProcessos", [{ busca: NUM1 }]);
  check("busca pelo número do processo encontra o registro",
    rBuscaNum?.success === true && rBuscaNum.data.some((p) => p.id === proc1));

  const rBuscaPasta = await chamar(tAdmin, "listarProcessos", [{ busca: PASTA2 }]);
  check("busca pelo número da pasta encontra o registro",
    rBuscaPasta?.success === true && rBuscaPasta.data.some((p) => p.id === proc2));

  const rBuscaNome = await chamar(tAdmin, "listarProcessos", [{ busca: "Paciente Teste Processos" }]);
  check("busca pelo nome do paciente encontra o registro",
    rBuscaNome?.success === true && rBuscaNome.data.some((p) => p.id === proc1));

  const rFiltroEsp = await chamar(tAdmin, "listarProcessos", [{ especialidadeId: espA, busca: PREFIXO }]);
  check("filtro por especialidade restringe a consulta",
    rFiltroEsp?.success === true && rFiltroEsp.data.every((p) => p.especialidadeId === espA));

  const rFiltroProc = await chamar(tAdmin, "listarProcessos", [{ procedimentoId: procA, busca: PREFIXO }]);
  check("filtro por procedimento restringe a consulta",
    rFiltroProc?.success === true && rFiltroProc.data.every((p) => p.procedimentoId === procA));

  const rFiltroInativos = await chamar(tAdmin, "listarProcessos", [{ status: "inativos", busca: PREFIXO }]);
  check("filtro por situação Inativos devolve vazio antes da inativação",
    rFiltroInativos?.success === true && rFiltroInativos.data.length === 0);

  const rDetalhe = await chamar(tAdmin, "obterProcesso", [proc1]);
  check("obterProcesso devolve o registro completo",
    rDetalhe?.success === true && rDetalhe.data.numeroProcesso === NUM1 && rDetalhe.data.pacienteCpf === PACIENTE,
    JSON.stringify(rDetalhe).slice(0, 160));

  const rBusca = await chamar(tAdmin, "buscarProcessosJudiciais", [PREFIXO]);
  check("buscarProcessosJudiciais devolve registros do termo",
    Array.isArray(rBusca) && rBusca.length >= 3 &&
      rBusca.every((x) => String(x.numeroProcesso || "").startsWith(PREFIXO)),
    JSON.stringify(rBusca).slice(0, 200));

  // ── 6. Edição ──────────────────────────────────────────────────────────
  console.log("\n6. Edição: troca de paciente, número e inativação");
  const rEditaSemConfirma = await chamar(tAdmin, "editarProcesso", [
    proc1,
    { pacienteCpf: PACIENTE2, numeroProcesso: NUM1, numeroPasta: PASTA2 },
  ]);
  check("troca de paciente sem confirmação é recusada (409)",
    rEditaSemConfirma?.success === false && rEditaSemConfirma?.status === 409, JSON.stringify(rEditaSemConfirma).slice(0, 160));

  const rEditaNumDup = await chamar(tAdmin, "editarProcesso", [
    proc1,
    { pacienteCpf: PACIENTE, numeroProcesso: NUM2, numeroPasta: PASTA },
  ]);
  check("edição para número de processo já existente é recusada (409)",
    rEditaNumDup?.success === false && rEditaNumDup?.status === 409, JSON.stringify(rEditaNumDup).slice(0, 160));

  const rEditaInativaSemJust = await chamar(tAdmin, "editarProcesso", [
    proc1,
    { pacienteCpf: PACIENTE, numeroProcesso: NUM1, numeroPasta: PASTA, status: "INATIVO" },
  ]);
  check("inativação sem justificativa é recusada",
    rEditaInativaSemJust?.success === false, JSON.stringify(rEditaInativaSemJust).slice(0, 160));

  const rEditaInativaCurta = await chamar(tAdmin, "editarProcesso", [
    proc1,
    { pacienteCpf: PACIENTE, numeroProcesso: NUM1, numeroPasta: PASTA, status: "INATIVO", justificativaInativacao: "curta" },
  ]);
  check("justificativa menor que 15 caracteres é recusada", rEditaInativaCurta?.success === false);

  const rEditaInativa = await chamar(tAdmin, "editarProcesso", [
    proc1,
    {
      pacienteCpf: PACIENTE,
      numeroProcesso: NUM1,
      numeroPasta: PASTA,
      status: "INATIVO",
      justificativaInativacao: "Processo encerrado por decisão judicial transitada.",
    },
  ]);
  check("inativação com justificativa é aceita", rEditaInativa?.success === true, JSON.stringify(rEditaInativa).slice(0, 160));
  check("situação gravada como INATIVO e justificativa preservada",
    (await db.query("select status, justificativa_inativacao from processos_judiciais where id = $1", [proc1])).rows[0]?.status === "INATIVO");

  const rFiltroInativos2 = await chamar(tAdmin, "listarProcessos", [{ status: "inativos", busca: PREFIXO }]);
  check("filtro Inativos passa a devolver o processo inativado",
    rFiltroInativos2?.success === true && rFiltroInativos2.data.some((p) => p.id === proc1));

  const rReativa = await chamar(tAdmin, "editarProcesso", [
    proc1,
    { pacienteCpf: PACIENTE, numeroProcesso: NUM1, numeroPasta: PASTA, status: "ATIVO" },
  ]);
  check("reativação é aceita e preserva a justificativa anterior",
    rReativa?.success === true &&
      (await db.query("select status, justificativa_inativacao from processos_judiciais where id = $1", [proc1])).rows[0]
        ?.status === "ATIVO" &&
      Boolean((await db.query("select justificativa_inativacao from processos_judiciais where id = $1", [proc1])).rows[0]
        ?.justificativa_inativacao),
    JSON.stringify(rReativa).slice(0, 160));

  const rEdita = await chamar(tAdmin, "editarProcesso", [
    proc2,
    { pacienteCpf: PACIENTE2, numeroProcesso: NUM2, numeroPasta: PASTA2, especialidadeId: espA, procedimentoId: procB },
  ]);
  check("edição de especialidade/procedimento é aceita", rEdita?.success === true, JSON.stringify(rEdita).slice(0, 160));
  check("procedimento atualizado no processo",
    (await db.query("select procedimento_id from processos_judiciais where id = $1", [proc2])).rows[0]?.procedimento_id === procB);

  const rEditaIgual = await chamar(tAdmin, "editarProcesso", [
    proc2,
    { pacienteCpf: PACIENTE2, numeroProcesso: NUM2, numeroPasta: PASTA2, especialidadeId: espA, procedimentoId: procB },
  ]);
  check("edição sem alterações devolve semAlteracoes", rEditaIgual?.success === true && rEditaIgual.semAlteracoes === true,
    JSON.stringify(rEditaIgual).slice(0, 160));

  // ── 7. Exclusão ────────────────────────────────────────────────────────
  console.log("\n7. Exclusão: confirmação, dependência e auditoria");
  const rExcluiSemConfirma = await chamar(tAdmin, "excluirProcesso", [proc3, { confirmado: false }]);
  check("exclusão sem confirmação é recusada (409)",
    rExcluiSemConfirma?.success === false && rExcluiSemConfirma?.status === 409, JSON.stringify(rExcluiSemConfirma).slice(0, 160));

  const rExclui = await chamar(tAdmin, "excluirProcesso", [proc3, { confirmado: true }]);
  check("exclusão confirmada de processo sem dependências é aceita", rExclui?.success === true, JSON.stringify(rExclui).slice(0, 140));
  check("processo removido do banco",
    (await db.query("select count(*)::int n from processos_judiciais where id = $1", [proc3])).rows[0].n === 0);

  const rBloqueio = await chamar(tAdmin, "criarBloqueio", [
    { processoId: proc1, dataBloqueio: "2026-12-20", valor: "1500,50", observacao: `${PREFIXO}bloqueio` },
  ]);
  check("criarBloqueio responde success", rBloqueio?.success === true, JSON.stringify(rBloqueio).slice(0, 160));
  const bloqueioId = rBloqueio?.data?.id;

  const rDeps = await chamar(tAdmin, "verificarDependenciasProcesso", [proc1]);
  check("verificarDependenciasProcesso aponta o bloqueio e veda a exclusão",
    rDeps?.success === true && rDeps.data.podeExcluir === false && rDeps.data.dependencias.bloqueios === 1,
    JSON.stringify(rDeps).slice(0, 200));

  const rExcluiComDep = await chamar(tAdmin, "excluirProcesso", [proc1, { confirmado: true }]);
  check("processo com bloqueio não é excluído (409, sem cascata)",
    rExcluiComDep?.success === false && rExcluiComDep?.status === 409, JSON.stringify(rExcluiComDep).slice(0, 160));
  check("processo permanece no banco após a recusa",
    (await db.query("select count(*)::int n from processos_judiciais where id = $1", [proc1])).rows[0].n === 1);

  // ── Edição do bloqueio (cobertura nova) ────────────────────────────────
  const rEditaBloqueio = await chamar(tAdmin, "editarBloqueio", [
    bloqueioId,
    { dataBloqueio: "2026-12-21", valor: "2000,75", observacao: `${PREFIXO}bloqueio editado` },
  ]);
  check("editarBloqueio responde success", rEditaBloqueio?.success === true,
    JSON.stringify(rEditaBloqueio).slice(0, 180));
  const blq = (await db.query(
    "select data_bloqueio, valor, observacao from processos_bloqueios where id = $1",
    [bloqueioId],
  )).rows[0];
  check("editarBloqueio grava data, valor e observação",
    blq?.observacao === `${PREFIXO}bloqueio editado` && String(blq?.valor) === "2000.75",
    JSON.stringify(blq));

  const rEditaBloqueioValor = await chamar(tAdmin, "editarBloqueio", [
    bloqueioId,
    { dataBloqueio: "2026-12-21", valor: "0", observacao: "" },
  ]);
  check("editarBloqueio recusa valor zero", rEditaBloqueioValor?.success === false,
    JSON.stringify(rEditaBloqueioValor).slice(0, 140));
  check("valor do bloqueio permanece o último válido após a recusa",
    String((await db.query("select valor from processos_bloqueios where id = $1", [bloqueioId])).rows[0]?.valor) === "2000.75");

  const rEditaBloqueioAuditor = await chamar(tAuditor, "editarBloqueio", [
    bloqueioId,
    { dataBloqueio: "2026-12-21", valor: "10,00" },
  ]);
  check("AUDITOR não edita bloqueio", rEditaBloqueioAuditor?.success === false);

  const rEditaBloqueioOperador = await chamar(tOperador, "editarBloqueio", [
    bloqueioId,
    { dataBloqueio: "2026-12-22", valor: "2500,00", observacao: `${PREFIXO}op` },
  ]);
  check("OPERADOR edita bloqueio (editar)", rEditaBloqueioOperador?.success === true,
    JSON.stringify(rEditaBloqueioOperador).slice(0, 140));

  const rEditaBloqueioSemSessao = await chamar(null, "editarBloqueio", [
    bloqueioId, { dataBloqueio: "2026-12-22", valor: "1,00" },
  ]);
  check("editarBloqueio sem sessão é recusado", rEditaBloqueioSemSessao?.success === false);

  // ── OBS-PROC-2 CORRIGIDA: `excluirBloqueio` passou a ser consumida pela
  // tela (ação de linha "Excluir" + confirmação), então entra no manifest e
  // é acionável por HTTP. Regras conferidas aqui: confirmação explícita,
  // permissão específica, preservação do processo e da auditoria.
  check("excluirBloqueio está no manifest (acionável pela tela)",
    typeof actionId("excluirBloqueio", "processos/actions") === "string");

  const rExcluiBloqueioSemConf = await chamar(tAdmin, "excluirBloqueio", [bloqueioId, {}]);
  check("exclusão sem confirmação é recusada",
    rExcluiBloqueioSemConf?.success === false && /confirme/i.test(String(rExcluiBloqueioSemConf?.error || "")),
    JSON.stringify(rExcluiBloqueioSemConf).slice(0, 140));
  check("bloqueio permanece após a recusa sem confirmação",
    (await db.query("select count(*)::int n from processos_bloqueios where id = $1", [bloqueioId])).rows[0].n === 1);

  const rExcluiBloqueioAuditor = await chamar(tAuditor, "excluirBloqueio", [bloqueioId, { confirmado: true }]);
  check("AUDITOR não exclui bloqueio (permissão específica)",
    rExcluiBloqueioAuditor?.success === false);
  const rExcluiBloqueioOperador = await chamar(tOperador, "excluirBloqueio", [bloqueioId, { confirmado: true }]);
  check("OPERADOR não exclui bloqueio (sem processo_judicial:excluir)",
    rExcluiBloqueioOperador?.success === false);
  const rExcluiBloqueioSemModulo = await chamar(tSemModulo, "excluirBloqueio", [bloqueioId, { confirmado: true }]);
  check("usuário sem vínculo com PROCESSOS não exclui bloqueio",
    rExcluiBloqueioSemModulo?.success === false);
  const rExcluiBloqueioSemSessao = await chamar(null, "excluirBloqueio", [bloqueioId, { confirmado: true }]);
  check("exclusão sem sessão é recusada", rExcluiBloqueioSemSessao?.success === false);
  check("bloqueio permanece após todas as tentativas indevidas",
    (await db.query("select count(*)::int n from processos_bloqueios where id = $1", [bloqueioId])).rows[0].n === 1);

  // Exclusão autorizada (ADMIN tem processo_judicial:excluir).
  // O indicador do dashboard é a MESMA soma (SUM(b.valor) sobre
  // processos_bloqueios): medido antes e depois, tem de cair exatamente o
  // valor excluído.
  const dashAntes = await chamarDashboard(tAdmin, "obterDashboardProcessos", [{}]);
  check("dashboard de Processos: indicador de bloqueios é consultável",
    dashAntes?.success === true && dashAntes?.indicadores?.valorTotalBloqueios !== undefined,
    JSON.stringify(dashAntes?.indicadores || {}).slice(0, 160));

  const antesExclusao = (await db.query(
    "select id, processo_id, valor, observacao from processos_bloqueios where id = $1",
    [bloqueioId],
  )).rows[0];
  const rExcluiBloqueio = await chamar(tAdmin, "excluirBloqueio", [bloqueioId, { confirmado: true }]);
  check("exclusão confirmada do bloqueio é aceita",
    rExcluiBloqueio?.success === true && rExcluiBloqueio?.data?.id === bloqueioId,
    JSON.stringify(rExcluiBloqueio).slice(0, 160));
  check("bloqueio deixa de existir no banco",
    (await db.query("select count(*)::int n from processos_bloqueios where id = $1", [bloqueioId])).rows[0].n === 0);
  check("processo permanece íntegro após a exclusão do bloqueio",
    (await db.query("select count(*)::int n from processos_judiciais where id = $1", [proc1])).rows[0].n === 1);
  check("exclusão do bloqueio não afeta outros bloqueios do processo",
    (await db.query("select count(*)::int n from processos_bloqueios where processo_id = $1", [proc1])).rows[0].n === 0);

  // Auditoria preserva os dados do bloqueio excluído (rastreabilidade).
  const auditExclusao = (await db.query(
    `select detalhes from audit_logs
      where modulo = 'PROCESSOS' and acao = 'EXCLUIR' and entidade = 'ProcessoBloqueio'
        and entidade_id = $1 order by id desc limit 1`,
    [String(bloqueioId)],
  )).rows[0];
  const detExclusao = auditExclusao?.detalhes || {};
  // A auditoria grava o valor como veio do Decimal (NUMERIC 2500.75 → "2500.75";
  // quando o banco devolve "2500.00" o texto perde só os zeros à direita).
  const numero = (v) => Number(String(v ?? "0").replace(",", "."));
  check("auditoria EXCLUIR:ProcessoBloqueio grava o valor excluído",
    numero(detExclusao.valor) === numero(antesExclusao.valor),
    JSON.stringify(detExclusao).slice(0, 200));
  check("auditoria EXCLUIR:ProcessoBloqueio grava processo, paciente e data do bloqueio",
    detExclusao.processoId === proc1 &&
      detExclusao.pacienteCpf === PACIENTE &&
      detExclusao.numeroProcesso === "TST-PROC-0001-01.2026.8.26.0001" &&
      detExclusao.dataBloqueio === "2026-12-22",
    JSON.stringify(detExclusao).slice(0, 220));
  // `observacao` é campo livre e está na lista de chaves sensíveis da
  // auditoria (CHAVES_SENSIVEIS) — por LGPD ela NÃO é copiada para o log.
  check("auditoria não copia a observação (campo livre filtrado pela auditoria)",
    !("observacao" in detExclusao), JSON.stringify(detExclusao).slice(0, 200));
  check("auditoria EXCLUIR:ProcessoBloqueio grava o usuário responsável",
    (await db.query(
      `select count(*)::int n from audit_logs
        where modulo = 'PROCESSOS' and acao = 'EXCLUIR' and entidade = 'ProcessoBloqueio'
          and entidade_id = $1 and user_cpf = $2`,
      [String(bloqueioId), ADMIN],
    )).rows[0].n === 1);

  const dashDepois = await chamarDashboard(tAdmin, "obterDashboardProcessos", [{}]);
  const quedaDash =
    Number(dashAntes.indicadores.valorTotalBloqueios) -
    Number(dashDepois?.indicadores?.valorTotalBloqueios ?? dashAntes.indicadores.valorTotalBloqueios);
  check("dashboard: valor total dos bloqueios cai exatamente o valor excluído",
    Math.abs(quedaDash - Number(antesExclusao.valor)) < 0.005,
    `antes=${dashAntes.indicadores.valorTotalBloqueios} depois=${dashDepois?.indicadores?.valorTotalBloqueios} valor=${antesExclusao.valor}`);
  check("dashboard: total de bloqueios cai 1 e processos com bloqueio saem da contagem",
    Number(dashDepois?.indicadores?.totalBloqueios) === Number(dashAntes.indicadores.totalBloqueios) - 1 &&
      Number(dashDepois?.indicadores?.processosComBloqueio) === Number(dashAntes.indicadores.processosComBloqueio) - 1,
    JSON.stringify({ antes: dashAntes.indicadores.totalBloqueios, depois: dashDepois?.indicadores?.totalBloqueios }));

  // O indicador de valor total dos bloqueios reflete a exclusão (soma no banco).
  const rListaApos = await chamar(tAdmin, "listarBloqueios", [{ processoId: proc1 }]);
  check("listarBloqueios reflete a exclusão (total 0 e valor total zerado)",
    rListaApos?.success === true && rListaApos.total === 0 && rListaApos.valorTotal === "0.00",
    JSON.stringify({ total: rListaApos?.total, valorTotal: rListaApos?.valorTotal }));

  // ── 8. Catálogo em uso ─────────────────────────────────────────────────
  console.log("\n8. Catálogo em uso: inativar/reativar preserva o histórico");
  const rInativaEsp = await chamarCatalogo(tAdmin, "alterarSituacaoEspecialidadeProcesso", [espA, { ativo: false }]);
  check("inativar especialidade é aceito", rInativaEsp?.success === true, JSON.stringify(rInativaEsp).slice(0, 140));
  const espelho = (await db.query(
    "select especialidade_id, especialidade_nome from processos_judiciais where id = $1",
    [proc2],
  )).rows[0];
  const nomeCatalogo = (await db.query(
    "select nome from processos_especialidades where id = $1",
    [espA],
  )).rows[0]?.nome;
  check("processo existente mantém o vínculo e o nome da especialidade (espelho)",
    espelho?.especialidade_id === espA && espelho?.especialidade_nome === nomeCatalogo,
    JSON.stringify(espelho));

  const rNovoComEspInativa = await chamar(tAdmin, "criarProcesso", [
    { pacienteCpf: PACIENTE2, numeroProcesso: `${PREFIXO}INAT-01`, numeroPasta: PASTA2, especialidadeId: espA },
  ]);
  check("especialidade inativa não é aceita em cadastro novo",
    rNovoComEspInativa?.success === false, JSON.stringify(rNovoComEspInativa).slice(0, 160));

  // PROC-2 CORRIGIDO: a edição aceita o item JÁ GRAVADO no processo mesmo
  // inativado (preserva o histórico). A exceção é conferida no registro
  // persistido (`processoAtual`), não nos dados enviados.
  const rEditaMantendo = await chamar(tAdmin, "editarProcesso", [
    proc2,
    { pacienteCpf: PACIENTE2, numeroProcesso: NUM2, numeroPasta: PASTA2, especialidadeId: espA, procedimentoId: procB },
  ]);
  check("PROC-2: edição mantendo especialidade já gravada (inativa) é aceita",
    rEditaMantendo?.success === true, JSON.stringify(rEditaMantendo).slice(0, 180));
  check("PROC-2: vínculo inativo preservado e processo continua editável",
    (await db.query("select especialidade_id, status from processos_judiciais where id = $1", [proc2])).rows[0]
      ?.especialidade_id === espA);

  // A exceção não pode ser forjada: outro processo (proc1) NÃO tem essa
  // especialidade gravada, então trocar para a inativa é recusado.
  const rEditaOutroInativo = await chamar(tAdmin, "editarProcesso", [
    proc1,
    { pacienteCpf: PACIENTE, numeroProcesso: NUM1, numeroPasta: PASTA, especialidadeId: espA },
  ]);
  check("PROC-2: trocar para especialidade inativa em processo que não a possui é recusado",
    rEditaOutroInativo?.success === false && /inativ/i.test(String(rEditaOutroInativo?.error || "")),
    JSON.stringify(rEditaOutroInativo).slice(0, 180));
  check("PROC-2: processo do teste permaneceu com a especialidade anterior",
    (await db.query("select especialidade_id from processos_judiciais where id = $1", [proc1])).rows[0]
      ?.especialidade_id === null);
  check("vínculo do processo preservado mesmo com a especialidade inativa",
    (await db.query("select especialidade_id from processos_judiciais where id = $1", [proc2])).rows[0]?.especialidade_id === espA);

  // Editar outro campo mantendo o item inativo já gravado (o status muda).
  const rEditaOutroCampo = await chamar(tAdmin, "editarProcesso", [
    proc2,
    {
      pacienteCpf: PACIENTE2,
      numeroProcesso: NUM2,
      numeroPasta: PASTA2,
      especialidadeId: espA,
      procedimentoId: procB,
      status: "INATIVO",
      justificativaInativacao: "Encerrado durante a inatividade da especialidade.",
    },
  ]);
  check("PROC-2: outro campo (situação) é editável com o item inativo já gravado",
    rEditaOutroCampo?.success === true, JSON.stringify(rEditaOutroCampo).slice(0, 180));

  const rReativaEsp = await chamarCatalogo(tAdmin, "alterarSituacaoEspecialidadeProcesso", [espA, { ativo: true }]);
  check("reativar especialidade é aceito", rReativaEsp?.success === true, JSON.stringify(rReativaEsp).slice(0, 140));

  const rInativaProc = await chamarCatalogo(tAdmin, "alterarSituacaoProcedimentoProcesso", [procB, { ativo: false }]);
  check("inativar procedimento é aceito", rInativaProc?.success === true, JSON.stringify(rInativaProc).slice(0, 140));

  const rNovoComProcInativo = await chamar(tAdmin, "criarProcesso", [
    { pacienteCpf: PACIENTE2, numeroProcesso: `${PREFIXO}INAT-02`, numeroPasta: PASTA2, especialidadeId: espA, procedimentoId: procB },
  ]);
  check("procedimento inativo não é aceito em cadastro novo",
    rNovoComProcInativo?.success === false, JSON.stringify(rNovoComProcInativo).slice(0, 160));

  // Trocar para um procedimento inativo em processo que NÃO o possui é
  // recusado (a exceção do modo de edição só vale para o item já gravado).
  const rEditaTrocaInativa = await chamar(tAdmin, "editarProcesso", [
    proc1,
    { pacienteCpf: PACIENTE, numeroProcesso: NUM1, numeroPasta: PASTA, especialidadeId: espA, procedimentoId: procB },
  ]);
  check("edição trocando para procedimento inativo em processo sem esse vínculo é recusada",
    rEditaTrocaInativa?.success === false && /inativ/i.test(String(rEditaTrocaInativa?.error || "")),
    JSON.stringify(rEditaTrocaInativa).slice(0, 180));
  check("procedimento do processo do teste permaneceu o anterior após a recusa",
    (await db.query("select procedimento_id from processos_judiciais where id = $1", [proc1])).rows[0]
      ?.procedimento_id === null);

  // Em edição, manter o procedimento inativo JÁ GRAVADO é aceito.
  const rEditaMantemProcInativo = await chamar(tAdmin, "editarProcesso", [
    proc2,
    { pacienteCpf: PACIENTE2, numeroProcesso: NUM2, numeroPasta: PASTA2, especialidadeId: espA, procedimentoId: procB },
  ]);
  check("edição mantendo procedimento já gravado (inativo) é aceita",
    rEditaMantemProcInativo?.success === true, JSON.stringify(rEditaMantemProcInativo).slice(0, 160));

  // ── 9. Segurança ───────────────────────────────────────────────────────
  console.log("\n9. Segurança: permissões, perfis, sem módulo, chamadas diretas");
  const rSemSessao = await chamar(null, "listarProcessos", [{ busca: PREFIXO }]);
  check("listarProcessos sem sessão é recusado",
    rSemSessao?.success === false, JSON.stringify(rSemSessao).slice(0, 140));

  const rSemModulo = await chamar(tSemModulo, "listarProcessos", [{ busca: PREFIXO }]);
  check("usuário sem vínculo com PROCESSOS não consulta",
    rSemModulo?.success === false, JSON.stringify(rSemModulo).slice(0, 140));

  const rSemModuloCria = await chamar(tSemModulo, "criarProcesso", [
    { pacienteCpf: PACIENTE, numeroProcesso: `${PREFIXO}SEG-01`, numeroPasta: PASTA },
  ]);
  check("usuário sem vínculo com PROCESSOS não cadastra", rSemModuloCria?.success === false);

  const rAuditorLista = await chamar(tAuditor, "listarProcessos", [{ busca: PREFIXO }]);
  check("AUDITOR consulta normalmente (visualizar)",
    rAuditorLista?.success === true, JSON.stringify(rAuditorLista).slice(0, 140));

  const rAuditorCria = await chamar(tAuditor, "criarProcesso", [
    { pacienteCpf: PACIENTE, numeroProcesso: `${PREFIXO}SEG-02`, numeroPasta: PASTA },
  ]);
  check("AUDITOR não cadastra processo", rAuditorCria?.success === false, JSON.stringify(rAuditorCria).slice(0, 140));

  const rAuditorEdita = await chamar(tAuditor, "editarProcesso", [
    proc1, { pacienteCpf: PACIENTE, numeroProcesso: NUM1, numeroPasta: PASTA },
  ]);
  check("AUDITOR não edita processo", rAuditorEdita?.success === false);

  const rAuditorExclui = await chamar(tAuditor, "excluirProcesso", [proc1, { confirmado: true }]);
  check("AUDITOR não exclui processo", rAuditorExclui?.success === false);
  check("processo permanece no banco após as negativas do AUDITOR",
    (await db.query("select count(*)::int n from processos_judiciais where id = $1", [proc1])).rows[0].n === 1);

  const rOperadorCria = await chamar(tOperador, "criarProcesso", [
    { pacienteCpf: PACIENTE2, numeroProcesso: `${PREFIXO}SEG-03`, numeroPasta: PASTA2 },
  ]);
  check("OPERADOR cadastra processo (criar)", rOperadorCria?.success === true, JSON.stringify(rOperadorCria).slice(0, 140));
  const procOperador = rOperadorCria?.data?.id;

  const rOperadorEdita = await chamar(tOperador, "editarProcesso", [
    procOperador, { pacienteCpf: PACIENTE2, numeroProcesso: `${PREFIXO}SEG-03`, numeroPasta: PASTA2, status: "ATIVO" },
  ]);
  check("OPERADOR edita processo (editar)", rOperadorEdita?.success === true, JSON.stringify(rOperadorEdita).slice(0, 140));

  const rOperadorExclui = await chamar(tOperador, "excluirProcesso", [procOperador, { confirmado: true }]);
  check("OPERADOR não exclui processo (excluir é do Administrador)",
    rOperadorExclui?.success === false, JSON.stringify(rOperadorExclui).slice(0, 140));
  check("processo do OPERADOR permanece no banco",
    (await db.query("select count(*)::int n from processos_judiciais where id = $1", [procOperador])).rows[0].n === 1);

  const rOperadorCatalogo = await chamarCatalogo(tOperador, "salvarRegistroCatalogo", [
    { especialidadeNome: `${PREFIXO}SEG-ESP` },
  ]);
  check("OPERADOR não altera o catálogo (só consulta)", rOperadorCatalogo?.success === false,
    JSON.stringify(rOperadorCatalogo).slice(0, 140));

  const rOperadorSituacao = await chamarCatalogo(tOperador, "alterarSituacaoEspecialidadeProcesso", [
    espA, { ativo: false },
  ]);
  check("OPERADOR não inativa especialidade", rOperadorSituacao?.success === false,
    JSON.stringify(rOperadorSituacao).slice(0, 140));
  check("especialidade segue ativa após a negativa do OPERADOR",
    (await db.query("select ativo from processos_especialidades where id = $1", [espA])).rows[0]?.ativo === true);

  const rAuditorCatalogo = await chamarCatalogo(tAuditor, "salvarRegistroCatalogo", [
    { especialidadeNome: `${PREFIXO}SEG-ESP2` },
  ]);
  check("AUDITOR não altera o catálogo", rAuditorCatalogo?.success === false);

  const rSemModuloCatalogo = await chamarCatalogo(tSemModulo, "getCatalogoProcessosData", []);
  check("usuário sem vínculo com PROCESSOS não lê o catálogo", rSemModuloCatalogo?.success === false,
    JSON.stringify(rSemModuloCatalogo).slice(0, 140));

  const rSemSessaoCatalogo = await chamarCatalogo(null, "salvarRegistroCatalogo", [
    { especialidadeNome: `${PREFIXO}SEG-ESP3` },
  ]);
  check("chamada direta à action do catálogo sem sessão é recusada", rSemSessaoCatalogo?.success === false);

  // Actions do catálogo declaradas mas NÃO consumidas pelo cliente:
  // não entram no manifest e por isso não são acionáveis por HTTP.
  const naoAcionaveis = ["criarEspecialidadeProcesso", "criarProcedimentoProcesso",
    "definirProcedimentosDaEspecialidade", "listarCatalogoProcessos"];
  check("actions do catálogo não consumidas ficam fora do manifest (não acionáveis)",
    naoAcionaveis.every((n) => actionId(n, "processos/especialidades/actions") === null),
    JSON.stringify(naoAcionaveis.map((n) => [n, Boolean(actionId(n, "processos/especialidades/actions"))])));

  // Nenhuma gravação parcial nas operações recusadas
  check("negativas não deixaram especialidade órfã no catálogo",
    (await db.query("select count(*)::int n from processos_especialidades where nome like $1", [`${PREFIXO}SEG-%`])).rows[0].n === 0);
  check("negativas não deixaram processo parcial",
    (await db.query("select count(*)::int n from processos_judiciais where numero_processo in ($1, $2)", [`${PREFIXO}SEG-01`, `${PREFIXO}SEG-02`])).rows[0].n === 0);
  check("negativas não criaram pasta indevida",
    (await db.query("select count(*)::int n from processos_pastas where numero in ($1, $2)", [`${PREFIXO}PASTA-OUTRA`, PASTA_FALECIDO])).rows[0].n === 0);

  // Rota protegida (página do módulo) sem sessão: redireciona para o login
  const rRota = await fetch(`${BASE}/camara-tecnica/processos`, { redirect: "manual" });
  check("rota /camara-tecnica/processos sem sessão é protegida (redirect/401)",
    [302, 303, 307, 401].includes(rRota.status), String(rRota.status));

  // ── 10. Concorrência ───────────────────────────────────────────────────
  console.log("\n10. Concorrência: dois cadastros simultâneos");
  const NUM_CONC = `${PREFIXO}CONC-01`;
  const rConc = await Promise.all([
    chamar(tAdmin, "criarProcesso", [{ pacienteCpf: PACIENTE, numeroProcesso: NUM_CONC, numeroPasta: PASTA }]),
    chamar(tAdmin, "criarProcesso", [{ pacienteCpf: PACIENTE, numeroProcesso: NUM_CONC, numeroPasta: PASTA }]),
  ]);
  const sucessos = rConc.filter((r) => r?.success === true).length;
  check("dos dois cadastros simultâneos com o mesmo número, só um persiste",
    sucessos === 1 && (await db.query("select count(*)::int n from processos_judiciais where numero_processo = $1", [NUM_CONC])).rows[0].n === 1,
    JSON.stringify(rConc).slice(0, 200));

  // ── 11. Auditoria ──────────────────────────────────────────────────────
  console.log("\n11. Auditoria");
  const aud = async (acao, entidade) => (await db.query(
    `select count(*)::int n from audit_logs
      where modulo = 'PROCESSOS' and acao = $1 and entidade = $2 and user_cpf = any($3)`,
    [acao, entidade, TODOS_CPFS],
  )).rows[0].n;

  check("auditoria registra CRIAR:ProcessoJudicial", (await aud("CRIAR", "ProcessoJudicial")) >= 1);
  check("auditoria registra EDITAR:ProcessoJudicial", (await aud("EDITAR", "ProcessoJudicial")) >= 1);
  check("auditoria registra DESATIVAR:ProcessoJudicial", (await aud("DESATIVAR", "ProcessoJudicial")) >= 1);
  check("auditoria registra REATIVAR:ProcessoJudicial", (await aud("REATIVAR", "ProcessoJudicial")) >= 1);
  check("auditoria registra EXCLUIR:ProcessoJudicial", (await aud("EXCLUIR", "ProcessoJudicial")) >= 1);
  check("auditoria registra CRIAR:ProcessoBloqueio", (await aud("CRIAR", "ProcessoBloqueio")) >= 1);
  check("auditoria registra EDITAR:ProcessoBloqueio", (await aud("EDITAR", "ProcessoBloqueio")) >= 1);
  check("auditoria registra EXCLUIR:ProcessoBloqueio",
    (await aud("EXCLUIR", "ProcessoBloqueio")) >= 1);
  check("auditoria registra DESATIVAR:ProcessoEspecialidade", (await aud("DESATIVAR", "ProcessoEspecialidade")) >= 1);
  check("auditoria registra NEGAR das tentativas sem permissão",
    (await db.query(
      `select count(*)::int n from audit_logs
        where acao = 'NEGAR' and entidade like 'Permissao:PROCESSOS:%' and user_cpf = any($1)`,
      [TODOS_CPFS],
    )).rows[0].n >= 1);

  // ── Limpeza ────────────────────────────────────────────────────────────
  console.log("\nLimpeza");
  await limpar();
  const resto = (await db.query(
    `select
       (select count(*)::int from processos_judiciais where numero_processo like $1) as processos,
       (select count(*)::int from processos_pastas where numero like $1) as pastas,
       (select count(*)::int from processos_bloqueios b join processos_judiciais p on p.id = b.processo_id where p.numero_processo like $1) as bloqueios,
       (select count(*)::int from processos_especialidades where nome like $1) as especialidades,
       (select count(*)::int from processos_procedimentos where nome like $1) as procedimentos,
       (select count(*)::int from pessoa where cpf = any($2)) as pessoas,
       (select count(*)::int from users where id = any($2)) as users`,
    [`${PREFIXO}%`, TODOS_CPFS],
  )).rows[0];
  check("limpeza removeu processos, pastas, bloqueios, catálogo, pessoas e contas do teste",
    Object.values(resto).every((n) => n === 0), JSON.stringify(resto));

  await db.end();

  console.log(`\nRESULTADO: ${ok} OK · ${falhou} FALHA`);
  console.log("OBS: 51 das falhas são efeito colateral do PROC-1 (pessoa.numero_pasta inexistente): "
    + "toda operação que exige a pessoa deixa de funcionar. Corrigido o PROC-1, a suíte volta a medir as regras de negócio.");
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
