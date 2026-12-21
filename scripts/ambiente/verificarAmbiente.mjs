#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — VERIFICAÇÃO DO AMBIENTE (somente leitura)
// ═══════════════════════════════════════════════════════════════════════════
// Mostra o ambiente resolvido e recusa qualquer divergência de alvo.
// Não conecta ao banco, não grava, não migra, não imprime senha.
//
// Uso:
//   npm run ambiente:verificar -- --ambiente=dev
//   npm run ambiente:verificar -- --ambiente=test
//   npm run ambiente:verificar -- --ambiente=homolog
//   npm run ambiente:verificar -- --ambiente=prod
//   npm run ambiente:verificar                (lista os quatro ambientes)
// ═══════════════════════════════════════════════════════════════════════════

import {
  AMBIENTES,
  ORDEM_AMBIENTES,
  POSTGRES_VERSAO,
  descreverAmbiente,
} from "./ambientes.mjs";
import { analisarUrl, validarAlvoDoAmbiente } from "./guardasAmbiente.mjs";

const arg = process.argv.find((a) => a.startsWith("--ambiente="));
const nome = arg ? arg.slice("--ambiente=".length).trim() : "";

function listar() {
  console.log(`\n── Ambientes IntegraSaúde · PostgreSQL ${POSTGRES_VERSAO} ──\n`);
  for (const chave of ORDEM_AMBIENTES) {
    const d = AMBIENTES[chave];
    console.log(`  • ${descreverAmbiente(chave)}`);
    console.log(
      `    ${d.remoto ? "VPS (remoto)" : "máquina local"} · ${d.permanente ? "permanente" : "descartável"} · ` +
        `migração ${d.migravel ? "permitida" : "proibida"} · dados: ${d.dados} · backup: ${d.backup}`,
    );
  }
  console.log("\n  Verifique um alvo: npm run ambiente:verificar -- --ambiente=<dev|test|homolog|prod>\n");
}

function verificar(alvo) {
  const definicao = AMBIENTES[alvo];
  if (!definicao) {
    console.error(`\n⛔ Ambiente desconhecido: "${alvo}". Aceitos: ${ORDEM_AMBIENTES.join(", ")}.\n`);
    process.exitCode = 1;
    return;
  }

  console.log(`\n── Verificação do ambiente "${alvo}" ──\n`);
  console.log(`  • ${descreverAmbiente(alvo)}`);

  const urls = { DATABASE_URL: process.env.DATABASE_URL, DIRECT_URL: process.env.DIRECT_URL };
  if (!urls.DATABASE_URL) {
    console.log("  • DATABASE_URL não definida neste processo: nada a validar.");
    console.log(`  • Esperado: banco ${definicao.banco} · porta ${definicao.porta} · usuário ${definicao.usuarioMigracao}\n`);
    return;
  }

  const a = analisarUrl(urls.DATABASE_URL);
  if (typeof a === "string") {
    console.error(`  ✖ DATABASE_URL: ${a}\n`);
    process.exitCode = 1;
    return;
  }
  console.log(`  • Alvo informado: ${a.host}:${a.porta}/${a.banco} · usuário ${a.usuario}`);

  const r = validarAlvoDoAmbiente(alvo, urls);
  if (!r.ok) {
    console.error(`\n⛔ ALVO DIVERGENTE — operação recusada.\n   ${r.erro}\n`);
    process.exitCode = 1;
    return;
  }
  console.log(`  ✔ Alvo confere com o ambiente "${alvo}" (nenhuma conexão foi aberta).\n`);
}

if (!nome) listar();
else verificar(nome);
