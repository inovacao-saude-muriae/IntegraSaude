#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — VERIFICAÇÃO CENTRAL
// ─────────────────────────────────────────────────────────────────────────
// Reúne as verificações locais que NÃO dependem de banco, para serem rodadas
// antes de qualquer commit:
//
//   node scripts/verificar.mjs          verificações rápidas
//   node scripts/verificar.mjs --completo  inclui build de produção
//
// O que NÃO entra aqui: tudo o que abre conexão com banco (suítes de
// integração, migrações). Isso é `npm run check:integracao`, que exige o
// ambiente descartável e nunca toca nos bancos permanentes.
//
// Qualquer falha encerra com código de saída 1.
// ═══════════════════════════════════════════════════════════════════════════

import { spawnSync } from "node:child_process";

const completo = process.argv.includes("--completo");

const etapas = [
  {
    nome: "ESLint",
    comando: ["npx", "eslint", "."],
  },
  {
    nome: "Prisma validate",
    comando: ["npx", "prisma", "validate"],
    // O aviso de `driverAdapters` deprecado não é falha.
    aceitarSaida: (r) => r.status === 0,
  },
  {
    nome: "Testes unitários (lib-datas)",
    comando: ["node", "scripts/testes/lib-datas.mjs"],
  },
  {
    nome: "Testes unitários (lib-excel)",
    comando: ["node", "scripts/testes/lib-excel.mjs"],
  },
  {
    nome: "Segurança do JWT_SECRET (lib-env)",
    comando: ["node", "scripts/testes/lib-env.mjs"],
  },
  {
    nome: "Regras de MFA/TOTP (lib-mfa)",
    comando: ["node", "scripts/testes/lib-mfa.mjs"],
  },
  {
    nome: "Contexto de autorização (lib-permissions)",
    comando: ["node", "scripts/testes/lib-permissions.mjs"],
  },
  {
    nome: "Regra de rate limit de login (lib-rate-limit)",
    comando: ["node", "scripts/testes/lib-rate-limit.mjs"],
  },
  {
    nome: "Guardas de ambiente (dev/test/homolog/prod)",
    comando: ["node", "scripts/testes/ambiente.mjs"],
  },
  {
    nome: "Limites de importação",
    comando: ["node", "scripts/testes/limites-importacao.mjs"],
  },
  {
    nome: "Diagnóstico de migrações",
    comando: ["node", "scripts/testes/integracao/diagnosticoMigracoes.test.mjs"],
  },
  {
    nome: "Proteção de migração (testes negativos)",
    comando: ["npm", "run", "test:integracao:negativos"],
  },
  {
    nome: "Artefatos sensíveis versionados",
    comando: ["node", "scripts/verificarArtefatosSensiveis.mjs"],
  },
];

if (completo) {
  etapas.push({
    nome: "Build de produção",
    comando: ["npm", "run", "build"],
  });
}

const resultados = [];
let falhou = false;

for (const etapa of etapas) {
  console.log(`\n── ${etapa.nome} ──`);
  const inicio = Date.now();
  const r = spawnSync(etapa.comando[0], etapa.comando.slice(1), {
    stdio: "inherit",
    shell: true,
  });
  const ok = etapa.aceitarSaida ? etapa.aceitarSaida(r) : r.status === 0;
  const segundos = ((Date.now() - inicio) / 1000).toFixed(1);
  resultados.push({ nome: etapa.nome, ok, segundos });
  if (!ok) {
    falhou = true;
    console.log(`\n⛔ Falhou: ${etapa.nome} (${segundos}s)`);
    break;
  }
}

console.log("\n══ Resumo da verificação ══");
for (const r of resultados) {
  console.log(`  ${r.ok ? "✔" : "✖"} ${r.nome} (${r.segundos}s)`);
}
if (falhou) {
  console.log("\n✖ Verificação reprovada.\n");
  process.exitCode = 1;
} else {
  console.log("\n✔ Verificação aprovada.\n");
}
