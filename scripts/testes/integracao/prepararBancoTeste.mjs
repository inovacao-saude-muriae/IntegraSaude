// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — preparação do banco de TESTES
// ─────────────────────────────────────────────────────────────────────────
// Aplica as migrações existentes EXCLUSIVAMENTE no banco de testes
// (localhost:5434/integrasaude_test), depois de a guarda confirmar o alvo.
//
// Uso:  node scripts/testes/integracao/prepararBancoTeste.mjs
//
// O que faz:
//   1. Valida o ambiente de testes (guarda) — aborta se algo não bater.
//   2. Confirma que o banco de testes responde e é o alvo esperado.
//   3. Executa `prisma migrate deploy` com DATABASE_URL/DIRECT_URL de teste,
//      sobrescrevendo qualquer valor herdado de .env.local.
//
// O que NUNCA faz:
//   • `prisma migrate reset`, `db push` ou drop de banco;
//   • conexão com o banco de desenvolvimento (5433) ou remoto;
//   • semeadura de dados reais.
// ═══════════════════════════════════════════════════════════════════════════

import { spawnSync } from "node:child_process";
import { exigirAmbienteDeTeste, descreverAlvo, exigirIdentidadeDoAlvo, ErroGuardaAmbiente } from "./guardaAmbienteTeste.mjs";
import { exigirContainerDeTeste } from "./conferirContainerTeste.mjs";

async function principal() {
  const alvo = exigirAmbienteDeTeste();
  console.log(`✔ Ambiente de testes confirmado: ${alvo}`);

  // Etapa obrigatória: o alvo em localhost:5434 tem de ser o container de
  // testes (Docker). Sem isso, não há migração.
  try {
    if (process.env.INTEGRASAUDE_SEM_CONTAINER === "1") {
      // Integração contínua: o PostgreSQL é um serviço do job, não um
      // container Docker do projeto. Dispensa EXPLÍCITA; a identidade SQL
      // logo abaixo continua obrigatória.
      console.log("✔ Container dispensado (INTEGRASAUDE_SEM_CONTAINER=1)");
    } else {
      const container = exigirContainerDeTeste();
      console.log(
        `✔ Container de testes confirmado: ${container.imagem} · ${container.mapeamento.join(", ")}`,
      );
    }
  } catch (erro) {
    console.error(erro.message);
    process.exitCode = 1;
    return;
  }

  // Confirma que o servidor do banco de testes está de pé antes de migrar.
  const { Client } = await import("pg");
  const cliente = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
  try {
    await cliente.connect();
    const identidade = await exigirIdentidadeDoAlvo((sql) => cliente.query(sql).then((r) => r.rows));
    console.log(
      `✔ Alvo confirmado: ${identidade.banco} · porta interna ${identidade.porta} · usuário ${identidade.usuario} · fuso ${identidade.fuso}`,
    );
  } catch (erro) {
    if (erro instanceof ErroGuardaAmbiente) throw erro;
    console.error(
      `\n✖ Não foi possível conectar ao banco de testes em ${descreverAlvo()}.\n` +
        `   Suba o container de testes (docker compose -f docker-compose.test.yml up -d)\n` +
        `   e tente novamente.\n   Detalhe: ${erro.message}\n`,
    );
    process.exitCode = 1;
    return;
  } finally {
    await cliente.end().catch(() => {});
  }

  // Único caminho de migração: scripts/migracao/migrar.mjs, que valida o
  // ambiente declarado, as duas URLs, a identidade SQL e o container.
  // `prisma migrate deploy` direto é recusado pelo prisma.migracao.config.js.
  const resultado = spawnSync(
    process.execPath,
    ["--env-file=.env.test", "scripts/migracao/migrar.mjs", "--ambiente=teste"],
    { stdio: "inherit", shell: false, env: { ...process.env } },
  );
  if (resultado.status !== 0) {
    console.error("\n✖ `prisma migrate deploy` falhou. Nenhum dado foi alterado além das migrações.");
    process.exitCode = 1;
    return;
  }
  console.log(`\n✔ Migrações aplicadas no banco de testes (${descreverAlvo()}).`);
}

principal().catch((erro) => {
  console.error(erro.message || erro);
  process.exitCode = 1;
});
