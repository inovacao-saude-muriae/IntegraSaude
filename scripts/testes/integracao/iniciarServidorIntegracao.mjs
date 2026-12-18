// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — INICIALIZAÇÃO GUARDADA DO SERVIDOR DE INTEGRAÇÃO
// ─────────────────────────────────────────────────────────────────────────
// Único caminho autorizado para subir o servidor Next.js de integração.
// `next start` direto NÃO valida nada; este script valida antes.
//
// Uso:  npm run test:integracao:servidor
//
// Ordem obrigatória (aborta na primeira falha):
//   1. guarda de ambiente (marcador, NODE_ENV, host, porta externa 5434,
//      banco integrasaude_test, DIRECT_URL coerente, conexão ≠ dev);
//   2. conferência do container de testes pelo Docker (imagem, mapeamento
//      127.0.0.1:5434 -> 5432, healthcheck);
//   3. identidade SQL do alvo (banco, porta interna 5432, usuário, fuso);
//   4. só então `next start` com NODE_ENV=production e as variáveis de teste
//      passadas explicitamente ao processo filho.
//
// Não migra, não grava, não limpa. Não usa `next dev`.
// ═══════════════════════════════════════════════════════════════════════════

import { spawn } from "node:child_process";
import {
  exigirAmbienteDeTeste,
  descreverAlvo,
  analisarUrl,
  exigirIdentidadeDoAlvo,
  ErroGuardaAmbiente,
} from "./guardaAmbienteTeste.mjs";
import { exigirContainerDeTeste } from "./conferirContainerTeste.mjs";

async function principal() {
  // 1. Guarda de ambiente.
  let alvo;
  try {
    alvo = exigirAmbienteDeTeste();
  } catch (erro) {
    console.error(erro.message);
    process.exitCode = 1;
    return;
  }
  console.log(`✔ Ambiente de testes confirmado: ${alvo}`);

  const analisado = analisarUrl(process.env.DATABASE_URL);
  if (typeof analisado === "string") {
    console.error(`⛔ ${analisado}`);
    process.exitCode = 1;
    return;
  }

  // 2. Container de testes (Docker).
  let container;
  try {
    container = exigirContainerDeTeste();
  } catch (erro) {
    console.error(erro.message);
    process.exitCode = 1;
    return;
  }
  console.log(`✔ Container confirmado: ${container.imagem} · ${container.mapeamento.join(", ")}`);

  // 3. Identidade SQL do alvo — somente leitura.
  const { Client } = await import("pg");
  const cliente = new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 5000,
  });
  try {
    await cliente.connect();
    const identidade = await exigirIdentidadeDoAlvo((sql) =>
      cliente.query(sql).then((r) => r.rows),
    );
    console.log(
      `✔ Alvo SQL confirmado: ${identidade.banco} · porta interna ${identidade.porta} · ` +
        `usuário ${identidade.usuario} · fuso ${identidade.fuso}`,
    );
  } catch (erro) {
    console.error(`\n⛔ ${erro.message}\n   Servidor NÃO iniciado.\n`);
    process.exitCode = 1;
    return;
  } finally {
    await cliente.end().catch(() => {});
  }

  // 4. Servidor, com NODE_ENV=production e variáveis de teste explícitas.
  const porta = process.env.PORT || "3100";
  console.log(`\n▶ Iniciando servidor de integração em http://localhost:${porta} (production)\n`);

  // `node server.mjs`: o servidor carimba o IP do socket em `x-forwarded-for`
  // e descarta o cabeçalho enviado pelo cliente (ver server.mjs). `next start`
  // aceitaria o cabeçalho do cliente e o rate limit por IP seria forjável.
  const filho = spawn(process.execPath, ["server.mjs"], {
    stdio: "inherit",
    shell: process.platform === "win32",
    env: {
      ...process.env,
      NODE_ENV: "production",
      DATABASE_URL: process.env.DATABASE_URL,
      DIRECT_URL: process.env.DIRECT_URL || process.env.DATABASE_URL,
      PORT: String(porta),
      JWT_SECRET: process.env.JWT_SECRET,
      INTEGRASAUDE_AMBIENTE_TESTE: "1",
      // Sem estas duas o servidor sobe sem conseguir cifrar/decifrar o
      // segredo TOTP (o cadastro de MFA falha fechado) e o emissor sai
      // errado no aplicativo autenticador.
      MFA_CHAVE_CIFRA: process.env.MFA_CHAVE_CIFRA,
      INTEGRASAUDE_AMBIENTE: process.env.INTEGRASAUDE_AMBIENTE || "TEST",
    },
  });
  filho.on("exit", (codigo) => {
    process.exitCode = codigo ?? 0;
  });
}

principal().catch((erro) => {
  console.error(erro instanceof ErroGuardaAmbiente ? erro.message : erro);
  process.exitCode = 1;
});
