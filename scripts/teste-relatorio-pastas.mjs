// ═══════════════════════════════════════════════════════════════════════════
// RELATÓRIO GERAL — número de pasta de cada módulo vem da fonte do módulo.
//
// Banco: PostgreSQL de DESENVOLVIMENTO (host 5433). Dentro do container o
// processo escuta 5432 — por isso a porta é conferida no HOST, via
// DATABASE_URL, e a identidade do banco é conferida no servidor (nome do
// banco + conjunto de migrações aplicadas). Dados FICTÍCIOS (prefixo TSTRG).
//
// A cópia em .tmp-relatorio só resolve o alias "@/" — o código é o do projeto.
// ═══════════════════════════════════════════════════════════════════════════
import fs from "node:fs";
import { Client } from "pg";
import { carregarIdentificacao, montarRelatorio } from "../.tmp-relatorio/lib/relatorioGeral.mjs";

const CPF = "91000000981";
const PFX = "TSTRG";
const PASTA_FARMACIA = `${PFX}-FJ`;
const PASTA_PJ = `${PFX}-PJ`;
const PASTA_ROTA = `${PFX}-RT`;
const BANCO = "integrasaude_dev";

const env = {};
for (const l of fs.readFileSync(".env.local", "utf8").split(/\r?\n/)) {
  const m = l.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
  if (!m) continue;
  let v = m[2].trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    v = v.slice(1, -1);
  }
  env[m[1]] = v;
}
process.env.DATABASE_URL = env.DATABASE_URL;

const db = new Client({ connectionString: env.DATABASE_URL });
await db.connect();

let ok = 0;
let falhas = 0;
const check = (nome, cond, extra = "") => {
  if (cond) { ok += 1; console.log(`  OK    ${nome}`); }
  else { falhas += 1; console.log(`  FALHA ${nome} ${extra}`); }
};

// ── Identidade do banco ────────────────────────────────────────────────────
// Porta do HOST: é o que o app usa para chegar ao banco de desenvolvimento.
const portaHost = new URL(env.DATABASE_URL).port;
check("DATABASE_URL aponta para a porta 5433 do host", portaHost === "5433", `porta ${portaHost}`);
// Porta INTERNA do container: informativa (o processo escuta 5432 lá dentro).
const interna = (await db.query("SELECT inet_server_port() AS p")).rows[0].p;
console.log(`  nota  porta interna do servidor: ${interna}`);

const identidade = (await db.query(
  "SELECT current_database() AS banco, current_user AS usuario",
)).rows[0];
check("servidor é o banco de desenvolvimento", identidade.banco === BANCO, identidade.banco);
check("conexão usa o usuário do ambiente", identidade.usuario === "admin", identidade.usuario);

// Estrutura que só existe no banco de desenvolvimento já migrado.
const migracoes = (await db.query(
  `SELECT migration_name AS nome FROM _prisma_migrations
    WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`,
)).rows.map((r) => r.nome);
check("migrações aplicadas incluem a pasta dos Processos Judiciais",
  migracoes.includes("20261210120000_pasta_processos_judiciais"));
check("migrações aplicadas incluem a pasta da Rota",
  migracoes.includes("20261210160000_pasta_rota"));
check("migração da proteção da pasta da Farmácia está aplicada",
  migracoes.some((n) => n.startsWith("20261204170000_")));
const tabelas = (await db.query(
  `SELECT table_name AS t FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name IN ('processos_pastas','rota_pastas','farmacia_pacientes')`,
)).rows.map((r) => r.t);
check("as três entidades de pasta existem", tabelas.length === 3, tabelas.join(","));

// ── Dados fictícios ────────────────────────────────────────────────────────
async function limpar() {
  await db.query("DELETE FROM farmacia_tratamentos_pacientes WHERE paciente_pasta = $1", [PASTA_FARMACIA]).catch(() => {});
  await db.query("DELETE FROM farmacia_pacientes WHERE pessoa_cpf = $1", [CPF]);
  await db.query("DELETE FROM processos_judiciais WHERE pessoa_cpf = $1", [CPF]);
  await db.query("DELETE FROM processos_pastas WHERE pessoa_cpf = $1", [CPF]);
  await db.query("DELETE FROM rota_insumos WHERE rota_id IN (SELECT id FROM rota_processos WHERE pessoa_cpf = $1)", [CPF]);
  await db.query("DELETE FROM rota_processos WHERE pessoa_cpf = $1", [CPF]);
  await db.query("DELETE FROM rota_pastas WHERE pessoa_cpf = $1", [CPF]);
  await db.query("DELETE FROM pessoa WHERE cpf = $1", [CPF]);
}

await limpar();

// A coluna legada `pessoa.numero_pasta` foi removida: a pessoa nasce sem pasta.
await db.query(
  `INSERT INTO pessoa (cpf,nome_completo,sexo,data_nascimento,nome_mae,telefone,situacao,ativo)
   VALUES ($1,'TESTE Relatorio Pastas','Feminino','1990-01-01','Mae Teste','32999990000','ATIVO',true)`,
  [CPF],
);
await db.query(
  `INSERT INTO farmacia_pacientes (numero_pasta,pessoa_cpf,numero_processo,status,created_at)
   VALUES ($1,$2,'80000093-11.2026.8.13.0439','ATIVO',now())`,
  [PASTA_FARMACIA, CPF],
);
const pjId = (await db.query(
  "INSERT INTO processos_pastas (numero,pessoa_cpf) VALUES ($1,$2) RETURNING id", [PASTA_PJ, CPF],
)).rows[0].id;
await db.query(
  `INSERT INTO processos_judiciais
     (pessoa_cpf,numero_processo,numero_pasta,pasta_id,especialidade_nome,procedimento_nome,status,created_at,updated_at)
   VALUES ($1,'80000094-11.2026.8.13.0439',$2,$3,'Especialidade Teste','Procedimento Teste','ATIVO',now(),now())`,
  [CPF, PASTA_PJ, pjId],
);
const rotaId = (await db.query(
  "INSERT INTO rota_pastas (numero,pessoa_cpf) VALUES ($1,$2) RETURNING id", [PASTA_ROTA, CPF],
)).rows[0].id;
await db.query(
  `INSERT INTO rota_processos
     (pessoa_cpf,numero_processo,numero_pasta,pasta_id,demanda,diagnostico,entrega_dias,rota,bairro,created_at,updated_at)
   VALUES ($1,'80000095-11.2026.8.13.0439',$2,$3,'ADMINISTRATIVO','Diagnostico teste',5,'A','Centro',now(),now())`,
  [CPF, PASTA_ROTA, rotaId],
);

// ── Pastas no relatório ────────────────────────────────────────────────────
const identificacao = await carregarIdentificacao(CPF);
check("identificação é carregada", Boolean(identificacao));
check("identificação mostra a pasta da Farmácia", identificacao?.numeroPasta === PASTA_FARMACIA, identificacao?.numeroPasta);
check("identificação não repete a pasta de outro módulo",
  ![PASTA_PJ, PASTA_ROTA].includes(identificacao?.numeroPasta), identificacao?.numeroPasta);

const relatorio = await montarRelatorio(CPF, { FARMACIA: true, PROCESSOS: true, ROTA: true });
check("relatório é montado", Boolean(relatorio));

const farm = relatorio?.modulos?.FARMACIA;
check("Farmácia Judicial usa a pasta da Farmácia", farm?.pasta === PASTA_FARMACIA, farm?.pasta);

const pj = relatorio?.modulos?.PROCESSOS;
check("Processos Judiciais usam a pasta do módulo", pj?.itens?.[0]?.subtitulo === `Pasta ${PASTA_PJ}`, pj?.itens?.[0]?.subtitulo);

const rota = relatorio?.modulos?.ROTA;
check("Processos Administrativos usam a pasta do módulo", rota?.itens?.[0]?.subtitulo === `Pasta ${PASTA_ROTA}`, rota?.itens?.[0]?.subtitulo);

check("os três números são distintos entre si", new Set([PASTA_FARMACIA, PASTA_PJ, PASTA_ROTA]).size === 3);
check("nenhum módulo repete a pasta de outro",
  new Set([farm?.pasta, pj?.itens?.[0]?.subtitulo, rota?.itens?.[0]?.subtitulo]).size === 3);

await limpar();
console.log(`\n${ok} OK · ${falhas} FALHA(S)`);
await db.end();
process.exit(falhas === 0 ? 0 : 1);
