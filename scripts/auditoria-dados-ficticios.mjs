// AUDITORIA (somente leitura) dos dados fictícios do banco de desenvolvimento.
// Não executa DELETE, UPDATE, TRUNCATE nem migração. Uso: node scripts/auditoria-dados-ficticios.mjs

import { config } from "dotenv";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import fs from "node:fs";

config({ path: ".env.local", quiet: true });
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const dir = `${process.env.TEMP}/auditoria-ficticios`;
fs.mkdirSync(dir, { recursive: true });

const q = async (sql, ...a) =>
  (await prisma.$queryRawUnsafe(sql, ...a)).map((r) =>
    Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "bigint" ? Number(v) : v])),
  );
const n = async (sql, ...a) => (await q(sql, ...a))[0]?.n ?? 0;

const out = { geradoEm: new Date().toISOString(), tabelas: [], candidatos: {}, orfaos: {} };

// ── 1. Inventário por tabela ────────────────────────────────────────────────
// `teste` = condição que identifica registro fictício; `null` = nada a testar.
const TABELAS = [
  ["Pessoa Central", "pessoa", `cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)'`],
  ["Pessoa Central", "pessoa_endereco", `pessoa_cpf IN (SELECT cpf FROM pessoa WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)')`],
  ["Regulação", "regula_pedidos_exames", `pessoa_cpf IN (SELECT cpf FROM pessoa WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)')`],
  ["Regulação", "regula_pedidos_historico", `pedido_id IN (SELECT id FROM regula_pedidos_exames WHERE pessoa_cpf IN (SELECT cpf FROM pessoa WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)'))`],
  ["Regulação", "regula_medicos", `nome ~* '(TESTE|FICTIC|ZZ)' OR crm ~* '(TESTE|000000)'`],
  ["Regulação", "regula_ubs", `nome ~* '(TESTE|FICTIC|ZZ)' OR cnes ~* '^(0+|9{6,})$'`],
  ["Regulação", "regula_procedimentos", `nome ~* '(TESTE|FICTIC|ZZ)'`],
  ["Regulação", "regula_cotas_financeiras", null],
  ["Farmácia Judicial", "farmacia_pacientes", `pessoa_cpf IN (SELECT cpf FROM pessoa WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)')`],
  ["Farmácia Judicial", "farmacia_tratamentos_pacientes", `paciente_pasta IN (SELECT numero_pasta FROM farmacia_pacientes WHERE pessoa_cpf IN (SELECT cpf FROM pessoa WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)'))`],
  ["Farmácia Judicial", "farmacia_dispensacoes_medicamentos", `paciente_pasta IN (SELECT numero_pasta FROM farmacia_pacientes WHERE pessoa_cpf IN (SELECT cpf FROM pessoa WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)'))`],
  ["Farmácia Judicial", "farmacia_lotes_medicamentos", `numero_lote ~* '(TESTE|FICTIC|ZZ)'`],
  ["Farmácia Judicial", "farmacia_ajustes_estoque", `justificativa ~* '(TESTE|FICTIC|ZZ)'`],
  ["Farmácia Judicial", "farmacia_medicamentos", `nome ~* '(TESTE|FICTIC|ZZ)'`],
  ["Processos Judiciais", "processos_judiciais", `pessoa_cpf IN (SELECT cpf FROM pessoa WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)')`],
  ["Processos Judiciais", "processos_bloqueios", `processo_id IN (SELECT id FROM processos_judiciais WHERE pessoa_cpf IN (SELECT cpf FROM pessoa WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)'))`],
  ["Processos Administrativos", "rota_processos", `pessoa_cpf IN (SELECT cpf FROM pessoa WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)') OR numero_processo ~* '(TESTE|ZZ)'`],
  ["Processos Administrativos", "rota_insumos", `rota_id IN (SELECT id FROM rota_processos WHERE pessoa_cpf IN (SELECT cpf FROM pessoa WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)') OR numero_processo ~* '(TESTE|ZZ)')`],
  ["Junta Reguladora", "junta_pacientes", `pessoa_cpf IN (SELECT cpf FROM pessoa WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)')`],
  ["Junta Reguladora", "junta_paciente_servicos", `paciente_junta_id IN (SELECT id FROM junta_pacientes WHERE pessoa_cpf IN (SELECT cpf FROM pessoa WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)'))`],
  ["Junta Reguladora", "junta_atendimentos", `paciente_junta_id IN (SELECT id FROM junta_pacientes WHERE pessoa_cpf IN (SELECT cpf FROM pessoa WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)'))`],
  ["Junta Reguladora", "junta_agendamentos", `paciente_junta_id IN (SELECT id FROM junta_pacientes WHERE pessoa_cpf IN (SELECT cpf FROM pessoa WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)'))`],
  ["Junta Reguladora", "junta_servicos", `nome ~* '(TESTE|FICTIC|ZZ)'`],
  ["CCZ", "ccz_tutores", `pessoa_cpf IN (SELECT cpf FROM pessoa WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)')`],
  ["CCZ", "ccz_animais", `pessoa_cpf IN (SELECT cpf FROM pessoa WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)') OR nome ~* '(TESTE|ZZ|FICTIC)'`],
  ["CCZ", "ccz_procedimentos", `animal_id IN (SELECT id FROM ccz_animais WHERE pessoa_cpf IN (SELECT cpf FROM pessoa WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)') OR nome ~* '(TESTE|ZZ|FICTIC)')`],
  ["CCZ", "ccz_leishmaniose", `animal_id IN (SELECT id FROM ccz_animais WHERE pessoa_cpf IN (SELECT cpf FROM pessoa WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)') OR nome ~* '(TESTE|ZZ|FICTIC)')`],
  ["CCZ", "ccz_esporotricose", `animal_id IN (SELECT id FROM ccz_animais WHERE pessoa_cpf IN (SELECT cpf FROM pessoa WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)') OR nome ~* '(TESTE|ZZ|FICTIC)')`],
  ["CCZ", "ccz_fichas_grs", `animal_id IN (SELECT id FROM ccz_animais WHERE pessoa_cpf IN (SELECT cpf FROM pessoa WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)') OR nome ~* '(TESTE|ZZ|FICTIC)')`],
  ["CCZ", "ccz_denuncias", `animal_id IN (SELECT id FROM ccz_animais WHERE pessoa_cpf IN (SELECT cpf FROM pessoa WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)') OR nome ~* '(TESTE|ZZ|FICTIC)')`],
  ["CCZ", "ccz_termos_internacao", `animal_id IN (SELECT id FROM ccz_animais WHERE pessoa_cpf IN (SELECT cpf FROM pessoa WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)') OR nome ~* '(TESTE|ZZ|FICTIC)')`],
  ["Gerenciamento", "users", `cpf LIKE '910000%' OR cpf LIKE '999%' OR nome ~* '(TESTE|ZZ)'`],
  ["Gerenciamento", "user_acessos", `user_cpf IN (SELECT cpf FROM users WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome ~* '(TESTE|ZZ)')`],
  ["Gerenciamento", "user_sessions", `user_id IN (SELECT cpf FROM users WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome ~* '(TESTE|ZZ)')`],
  ["Gerenciamento", "audit_logs", `user_cpf LIKE '910000%' OR user_cpf LIKE '999%' OR user_nome ~* '(TESTE|ZZ|DIAG|TST)'`],
];

for (const [modulo, tabela, cond] of TABELAS) {
  const total = await n(`SELECT count(*)::int n FROM ${tabela}`);
  const teste = cond ? await n(`SELECT count(*)::int n FROM ${tabela} WHERE ${cond}`) : 0;
  out.tabelas.push({ modulo, tabela, total, teste, preservar: total - teste, revisar: 0 });
}

// ── 2. Candidatos com identificação para conferência ───────────────────────
out.candidatos.pessoas = await q(
  `SELECT cpf, nome_completo, situacao FROM pessoa
   WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)' ORDER BY cpf`,
);
out.candidatos.animais = await q(
  `SELECT a.id, a.nome, a.especie, a.pessoa_cpf FROM ccz_animais a
   LEFT JOIN pessoa p ON p.cpf = a.pessoa_cpf
   WHERE a.pessoa_cpf LIKE '910000%' OR a.pessoa_cpf LIKE '999%'
      OR p.nome_completo ~* '(TESTE|ZZTESTE|FICTIC)' OR a.nome ~* '(TESTE|ZZ|FICTIC)' ORDER BY a.id`,
);
out.candidatos.tutores = await q(
  `SELECT t.pessoa_cpf, p.nome_completo FROM ccz_tutores t
   LEFT JOIN pessoa p ON p.cpf = t.pessoa_cpf
   WHERE t.pessoa_cpf LIKE '910000%' OR t.pessoa_cpf LIKE '999%'
      OR p.nome_completo ~* '(TESTE|ZZTESTE|FICTIC)' ORDER BY t.pessoa_cpf`,
);
out.candidatos.processos = await q(
  `SELECT j.id, j.numero_processo, j.numero_pasta, j.status, j.pessoa_cpf FROM processos_judiciais j
   LEFT JOIN pessoa p ON p.cpf = j.pessoa_cpf
   WHERE j.pessoa_cpf LIKE '910000%' OR j.pessoa_cpf LIKE '999%'
      OR p.nome_completo ~* '(TESTE|ZZTESTE|FICTIC)' ORDER BY j.id`,
);
out.candidatos.rota = await q(
  `SELECT r.id, r.numero_processo, r.numero_pasta, r.pessoa_cpf FROM rota_processos r
   LEFT JOIN pessoa p ON p.cpf = r.pessoa_cpf
   WHERE r.pessoa_cpf LIKE '910000%' OR r.pessoa_cpf LIKE '999%'
      OR p.nome_completo ~* '(TESTE|ZZTESTE|FICTIC)' OR r.numero_processo ~* '(TESTE|ZZ)' ORDER BY r.id`,
);
out.candidatos.regulacao = await q(
  `SELECT e.id, e.pessoa_cpf, e.status, e.data_solicitacao FROM regula_pedidos_exames e
   LEFT JOIN pessoa p ON p.cpf = e.pessoa_cpf
   WHERE e.pessoa_cpf LIKE '910000%' OR e.pessoa_cpf LIKE '999%'
      OR p.nome_completo ~* '(TESTE|ZZTESTE|FICTIC)' ORDER BY e.id`,
);
out.candidatos.junta = await q(
  `SELECT jp.id, jp.pessoa_cpf FROM junta_pacientes jp
   LEFT JOIN pessoa p ON p.cpf = jp.pessoa_cpf
   WHERE jp.pessoa_cpf LIKE '910000%' OR jp.pessoa_cpf LIKE '999%'
      OR p.nome_completo ~* '(TESTE|ZZTESTE|FICTIC)' ORDER BY jp.id`,
);
out.candidatos.farmacia = await q(
  `SELECT fp.numero_pasta, fp.pessoa_cpf, fp.status FROM farmacia_pacientes fp
   LEFT JOIN pessoa p ON p.cpf = fp.pessoa_cpf
   WHERE fp.pessoa_cpf LIKE '910000%' OR fp.pessoa_cpf LIKE '999%'
      OR p.nome_completo ~* '(TESTE|ZZTESTE|FICTIC)' ORDER BY fp.numero_pasta`,
);
out.candidatos.users = await q(
  `SELECT cpf, nome, ativo FROM users
   WHERE cpf LIKE '910000%' OR cpf LIKE '999%' OR nome ~* '(TESTE|ZZ)' ORDER BY cpf`,
);
out.candidatos.auditoria = await q(
  `SELECT user_cpf, user_nome, count(*)::int n FROM audit_logs
   WHERE user_cpf LIKE '910000%' OR user_cpf LIKE '999%' OR user_nome ~* '(TESTE|ZZ|DIAG|TST)'
   GROUP BY 1,2 ORDER BY n DESC`,
);

// ── 3. Órfãos: auditoria de CPF de teste sem usuário correspondente ────────
out.orfaos.auditoriaSemUsuario = await n(
  `SELECT count(*)::int n FROM audit_logs a
   WHERE (a.user_cpf LIKE '910000%' OR a.user_cpf LIKE '999%')
     AND NOT EXISTS (SELECT 1 FROM users u WHERE u.cpf = a.user_cpf)`,
);

// ── 4. Preservados: catálogos e o que não é teste ──────────────────────────
out.preservados = {
  medicamentos: await n(`SELECT count(*)::int n FROM farmacia_medicamentos`),
  lotesEntrada: await n(`SELECT count(*)::int n FROM farmacia_lotes_medicamentos`),
  dispensacoes: await n(`SELECT count(*)::int n FROM farmacia_dispensacoes_medicamentos`),
  ajustesEstoque: await n(`SELECT count(*)::int n FROM farmacia_ajustes_estoque`),
  medicos: await n(`SELECT count(*)::int n FROM regula_medicos`),
  ubs: await n(`SELECT count(*)::int n FROM regula_ubs`),
  procedimentos: await n(`SELECT count(*)::int n FROM regula_procedimentos`),
  tiposExame: await n(`SELECT count(*)::int n FROM regula_tipo_exame`),
  servicosJunta: await n(`SELECT count(*)::int n FROM junta_servicos`),
  especialidadesJunta: await n(`SELECT count(*)::int n FROM junta_especialidades`),
  pessoas: await n(`SELECT count(*)::int n FROM pessoa`),
  users: await n(`SELECT count(*)::int n FROM users`),
  auditoriaTotal: await n(`SELECT count(*)::int n FROM audit_logs`),
};

// ── 5. Pessoas restantes (para conferir preservação) ──────────────────────
out.pessoasRestantes = await q(`SELECT cpf, nome_completo, situacao FROM pessoa ORDER BY cpf`);
out.usersRestantes = await q(`SELECT cpf, nome, ativo FROM users ORDER BY cpf`);

const arquivo = `${dir}/auditoria-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
fs.writeFileSync(arquivo, JSON.stringify(out, null, 1));
console.log(`Relatório: ${arquivo}`);
console.log(JSON.stringify(out.tabelas, null, 0));
console.log("ORFAOS", out.orfaos.auditoriaSemUsuario);
console.log("PRESERVADOS", JSON.stringify(out.preservados));
await prisma.$disconnect();
