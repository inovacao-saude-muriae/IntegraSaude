// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — verificação do ambiente de testes
// ─────────────────────────────────────────────────────────────────────────
// Diagnóstico somente leitura. Não migra, não grava, não limpa.
//
// Uso:  node scripts/testes/integracao/verificarAmbiente.mjs
//
// Confere:
//   • presença e validade de `.env.test` (sem exibir credenciais);
//   • guarda de ambiente (marcador, NODE_ENV, host, porta, banco, não-dev);
//   • se a porta 5434 está respondendo;
//   • se o banco de testes existe e tem as migrações aplicadas;
//   • se o Docker daemon está disponível (informativo).
// ═══════════════════════════════════════════════════════════════════════════

import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { validarAmbiente, descreverAlvo, analisarUrl, PORTA_TESTE, BANCO_TESTE, MARCADOR_AMBIENTE } from "./guardaAmbienteTeste.mjs";

const linhas = [];
const ok = (t) => linhas.push(`  ✔ ${t}`);
const nao = (t) => linhas.push(`  ✖ ${t}`);
const info = (t) => linhas.push(`  • ${t}`);

function lerEnvTeste() {
  const arquivo = path.resolve(process.cwd(), ".env.test");
  if (!fs.existsSync(arquivo)) return null;
  const vars = {};
  for (const linha of fs.readFileSync(arquivo, "utf8").split(/\r?\n/)) {
    if (!linha || linha.trim().startsWith("#")) continue;
    const m = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    vars[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
  return vars;
}

function portaAberta(porta, host = "127.0.0.1", timeout = 1500) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    const fim = (valor) => {
      socket.destroy();
      resolve(valor);
    };
    socket.setTimeout(timeout);
    socket.once("connect", () => fim(true));
    socket.once("timeout", () => fim(false));
    socket.once("error", () => fim(false));
    socket.connect(Number(porta), host);
  });
}

function dockerDisponivel() {
  const r = spawnSync("docker", ["info", "--format", "{{.ServerVersion}}"], { encoding: "utf8" });
  return r.status === 0 ? String(r.stdout).trim() : null;
}

async function principal() {
  console.log("\n── Ambiente de testes IntegraSaúde ──\n");

  // 1. Arquivo de configuração.
  const env = lerEnvTeste();
  if (!env) {
    nao(".env.test ausente — copie de .env.test.example e preencha.");
  } else {
    ok(".env.test presente");
    if (String(env[MARCADOR_AMBIENTE] ?? "") !== "1") {
      nao(`${MARCADOR_AMBIENTE} deve ser 1 no .env.test`);
    } else {
      ok(`${MARCADOR_AMBIENTE}=1`);
    }
    if (String(env.NODE_ENV ?? "") !== "test") nao('NODE_ENV deve ser "test"');
    else ok('NODE_ENV="test"');
  }

  // 2. Guarda de ambiente sobre o que estiver carregado.
  const alvo = env || process.env;
  const falha = validarAmbiente(alvo);
  if (falha) nao(`Guarda: ${falha}`);
  else ok(`Guarda de ambiente aprovada para ${descreverAlvo(alvo)}`);

  const analisado = analisarUrl(alvo.DATABASE_URL);
  if (typeof analisado === "string") nao(analisado);
  else {
    ok(`Alvo: ${analisado.host}:${analisado.porta}/${analisado.banco}`);
    if (analisado.banco !== BANCO_TESTE) nao(`Banco deveria ser ${BANCO_TESTE}`);
  }

  // 3. Porta do banco de testes.
  const aberta = await portaAberta(PORTA_TESTE);
  if (aberta) ok(`Porta ${PORTA_TESTE} respondendo`);
  else info(`Porta ${PORTA_TESTE} fechada — container de testes não iniciado`);

  // 4. Docker (informativo; não inicia nada).
  const versao = dockerDisponivel();
  if (versao) ok(`Docker daemon disponível (v${versao})`);
  else info("Docker daemon indisponível — suba o Docker Desktop para usar o container de testes");

  // 5. Migrações aplicadas (somente leitura).
  if (aberta && env && !falha) {
    const { Client } = await import("pg");
    const cliente = new Client({ connectionString: alvo.DATABASE_URL, connectionTimeoutMillis: 5000 });
    try {
      await cliente.connect();
      const r = await cliente.query("select count(*)::int as total from _prisma_migrations where finished_at is not null and rolled_back_at is null");
      const total = r.rows[0]?.total ?? 0;
      if (total > 0) ok(`Migrações aplicadas no banco de testes: ${total}`);
      else info("Banco de testes sem migrações — rode prepararBancoTeste.mjs");
    } catch (erro) {
      info(`Não foi possível ler _prisma_migrations: ${erro.message}`);
    } finally {
      await cliente.end().catch(() => {});
    }
  } else if (!aberta) {
    info("Migrações não verificadas (banco de testes não está de pé)");
  }

  console.log(linhas.join("\n"));
  console.log("\n── Fim da verificação ──\n");
}

principal().catch((erro) => {
  console.error(erro.message || erro);
  process.exitCode = 1;
});
