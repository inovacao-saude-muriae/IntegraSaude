// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — TESTES DO DIAGNÓSTICO DE MIGRAÇÕES
// ─────────────────────────────────────────────────────────────────────────
// Testa a classificação pura (sem banco, sem rede, sem escrever arquivo):
// os casos são montados em memória a partir dos arquivos reais do repositório.
//
// Execução: node scripts/testes/integracao/diagnosticoMigracoes.test.mjs
// Não toca em nenhum banco.
// ═══════════════════════════════════════════════════════════════════════════

import {
  checksumDoArquivo,
  diagnosticar,
  lerMigracoesLocais,
  podeAplicar,
  descreverDiagnostico,
} from "../../migracao/diagnosticoMigracoes.mjs";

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

// ── Base real, só de leitura ───────────────────────────────────────────────
const { locais, semArquivo } = lerMigracoesLocais();
const nomes = [...locais.keys()];
const [n1, n2, n3] = nomes;

/** Linha de histórico concluída e íntegra. */
function aplicada(nome, checksum = locais.get(nome)) {
  return {
    migration_name: nome,
    checksum,
    started_at: new Date("2026-12-01T10:00:00Z"),
    finished_at: new Date("2026-12-01T10:00:05Z"),
    rolled_back_at: null,
    logs: null,
  };
}

/** Linha de histórico que falhou e não foi revertida. */
function falhada(nome, logs = "ERROR: relation already exists") {
  return {
    migration_name: nome,
    checksum: locais.get(nome),
    started_at: new Date("2026-12-01T11:00:00Z"),
    finished_at: null,
    rolled_back_at: null,
    logs,
  };
}

/** Linha de histórico revertida explicitamente. */
function revertida(nome) {
  return {
    migration_name: nome,
    checksum: locais.get(nome),
    started_at: new Date("2026-12-01T12:00:00Z"),
    finished_at: null,
    rolled_back_at: new Date("2026-12-01T12:01:00Z"),
    logs: null,
  };
}

function diag(historico) {
  return diagnosticar({ locais, semArquivo, historico });
}

console.log("\n1. Banco atualizado: tudo aplicado, checksums iguais");
{
  const d = diag(nomes.map((n) => aplicada(n)));
  check("nenhuma pendente", d.pendentes.length === 0);
  check("nenhuma falha", d.falhas.length === 0);
  check("nenhuma divergência", d.divergentes.length === 0);
  check("todas contadas como aplicadas", d.aplicadas.length === nomes.length);
  check("pode aplicar (nada a fazer)", podeAplicar(d) === true);
}

console.log("\n2. Uma migração pendente (nunca tentada)");
{
  const d = diag(nomes.slice(0, -1).map((n) => aplicada(n)));
  check("exatamente 1 pendente", d.pendentes.length === 1);
  check("é a última, a que não tem histórico", d.pendentes[0]?.nome === nomes.at(-1));
  check("pode aplicar", podeAplicar(d) === true);
}

console.log("\n3. Duas migrações pendentes");
{
  const d = diag(nomes.slice(0, -2).map((n) => aplicada(n)));
  check("exatamente 2 pendentes", d.pendentes.length === 2);
  check(
    "são as duas últimas",
    d.pendentes.map((p) => p.nome).join() === nomes.slice(-2).join(),
  );
}

console.log("\n4. Migração nunca tentada — o defeito original");
{
  // Cenário exato que a versão anterior reportava como "nada a aplicar":
  // histórico completo menos uma, e nenhuma linha com finished_at nulo.
  const historico = nomes.slice(0, -1).map((n) => aplicada(n));
  const temLinhaSemFinished = historico.some((l) => !l.finished_at);
  check("o histórico simulado NÃO tem linha com finished_at nulo", temLinhaSemFinished === false);
  const d = diag(historico);
  check("mesmo assim a pendente é detectada", d.pendentes.length === 1);
}

console.log("\n5. Migração com falha");
{
  const historico = [...nomes.slice(0, -1).map((n) => aplicada(n)), falhada(nomes.at(-1))];
  const d = diag(historico);
  check("1 falha registrada", d.falhas.length === 1);
  check("não é classificada como pendente", d.pendentes.length === 0);
  check("o log da falha é preservado", /relation already exists/.test(d.falhas[0]?.erro ?? ""));
  check("diagnóstico bloqueia a aplicação", podeAplicar(d) === false);
}

console.log("\n6. Migração revertida");
{
  const historico = [...nomes.slice(0, -1).map((n) => aplicada(n)), revertida(nomes.at(-1))];
  const d = diag(historico);
  check("1 revertida", d.revertidas.length === 1);
  check("não conta como falha", d.falhas.length === 0);
  check("não conta como pendente", d.pendentes.length === 0);
  check("pode reaplicar", podeAplicar(d) === true);
}

console.log("\n7. Checksum divergente em migração aplicada");
{
  const historico = nomes.map((n) => aplicada(n));
  historico[0] = aplicada(nomes[0], "0".repeat(64));
  const d = diag(historico);
  check("1 divergência", d.divergentes.length === 1);
  check("identifica a migração certa", d.divergentes[0]?.nome === nomes[0]);
  check("mostra os dois checksums", d.divergentes[0]?.banco !== d.divergentes[0]?.arquivo);
  check("diagnóstico bloqueia a aplicação", podeAplicar(d) === false);
}

console.log("\n8. Arquivo de migração ausente");
{
  // Histórico com uma migração que não existe em disco.
  const historico = [...nomes.map((n) => aplicada(n)), aplicada("29990101000000_inexistente")];
  const d = diag(historico);
  check("1 ausente", d.ausentes.length === 1);
  check("é a inventada", d.ausentes[0]?.nome === "29990101000000_inexistente");
  check("diagnóstico bloqueia a aplicação", podeAplicar(d) === false);
}

console.log("\n9. Destino não autorizado");
{
  // A recusa do destino é da guarda (testada em protecaoMigracao.test.mjs).
  // Aqui se confirma que o diagnóstico não abre conexão nem aceita ambiente
  // pelo processo: ele recebe as linhas prontas, não lê URL.
  const fonte = (await import("node:fs")).readFileSync(
    new URL("../../migracao/diagnosticoMigracoes.mjs", import.meta.url),
    "utf8",
  );
  check("o módulo não importa `pg`", !/from ["']pg["']/.test(fonte));
  check("o módulo não lê variável de ambiente", !/process\.env/.test(fonte));
  check("o módulo não escreve arquivo", !/writeFileSync|appendFileSync|unlink/.test(fonte));
}

console.log("\n10. Histórico com múltiplas tentativas do mesmo nome");
{
  // Caso real do banco de desenvolvimento: duas falhas e depois a aplicação.
  const historico = [
    ...nomes.slice(0, -1).map((n) => aplicada(n)),
    { ...falhada(nomes.at(-1)), started_at: new Date("2026-11-29T08:00:00Z") },
    { ...falhada(nomes.at(-1)), started_at: new Date("2026-11-29T09:00:00Z") },
    { ...aplicada(nomes.at(-1)), started_at: new Date("2026-11-30T08:00:00Z") },
  ];
  const d = diag(historico);
  check("a última tentativa vence: conta como aplicada", d.aplicadas.some((a) => a.nome === nomes.at(-1)));
  check("não fica como falha", d.falhas.length === 0);
  check("não fica como pendente", d.pendentes.length === 0);
  check("pode aplicar", podeAplicar(d) === true);
}

console.log("\n11. Diretório sem migration.sql");
{
  const d = diagnosticar({ locais, semArquivo: ["29990101000000_vazio"], historico: [] });
  check("reporta o diretório sem arquivo", d.semArquivo.length === 1);
  check("diagnóstico bloqueia a aplicação", podeAplicar(d) === false);
}

console.log("\n12. Checksum calculado igual ao registrado pelo Prisma");
{
  // O Prisma grava sha256 do arquivo. Se o cálculo divergir, TODA migração
  // apareceria como divergente — por isso o teste confere a base real.
  const primeiro = nomes[0];
  const esperado = checksumDoArquivo(`prisma/migrations/${primeiro}/migration.sql`);
  check("sha256 do arquivo confere com o lido em disco", esperado === locais.get(primeiro));
  check("é um sha256 em hexadecimal", /^[0-9a-f]{64}$/.test(esperado));
}

console.log("\n13. Descrição legível");
{
  const d = diag([...nomes.slice(0, -2).map((n) => aplicada(n)), falhada(nomes.at(-1))]);
  const texto = descreverDiagnostico(d);
  check("mostra o total de migrações locais", texto.includes(`Migrações locais: ${nomes.length}`));
  check("distingue pendentes de falhas", texto.includes("Pendentes") && texto.includes("Com falha"));
}

// ═══════════════════════════════════════════════════════════════════════════
// REGRESSÃO — BANCO VAZIO (instalação nova)
// ─────────────────────────────────────────────────────────────────────────
// Defeito real: o job de integração contínua falhou com
//   ⛔ Não foi possível diagnosticar as migrações:
//      relation "_prisma_migrations" does not exist
// porque o diagnóstico consultava a tabela sem conferir se ela existe.
// Banco vazio é o caso LEGÍTIMO de instalação nova: todas as migrações
// locais estão pendentes e a aplicação deve ser liberada.
// ═══════════════════════════════════════════════════════════════════════════

console.log("\nBanco vazio (instalação nova)");
{
  // `locais` (Map) e `semArquivo` já vêm do escopo do arquivo.
  const total = locais.size;

  // Histórico vazio é o que o banco sem `_prisma_migrations` produz.
  const d = diagnosticar({ locais, semArquivo, historico: [] });

  check("banco vazio: todas as locais ficam pendentes", d.pendentes.length === total, `(${d.pendentes.length} de ${total})`);
  check("banco vazio: nenhuma é considerada aplicada", d.aplicadas.length === 0);
  check("banco vazio: nenhuma falha", d.falhas.length === 0);
  check("banco vazio: nenhum divergente", d.divergentes.length === 0);
  check("banco vazio: nenhum ausente", d.ausentes.length === 0);
  check("banco vazio: aplicação é liberada", podeAplicar(d) === true);
  check("banco vazio: a contagem não é zero", total > 0);

  const texto = descreverDiagnostico(d);
  check("banco vazio: a descrição menciona pendentes", /pendente/i.test(texto));
}

console.log(`\n${ok} OK / ${falhou} FALHA`);
if (falhou) {
  console.log(`Falhas: ${falhas.join(" | ")}`);
  process.exitCode = 1;
}
