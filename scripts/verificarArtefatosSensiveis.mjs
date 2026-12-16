#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — ARTEFATOS SENSÍVEIS VERSIONADOS
// ─────────────────────────────────────────────────────────────────────────
// Barreira técnica contra o commit de arquivos que nunca devem entrar no
// repositório: arquivos de ambiente, dumps de banco, backups e chaves.
//
// Lê `git ls-files` e reprova quando encontra:
//   - arquivos `.env*` (exceto os `.example`, que não têm segredo)
//   - dumps e backups (`*.dump`, `*.sql.gz`, `*.bak`, `backup-*`)
//   - chaves privadas e keystores (`*.pem`, `*.key`, `*.p12`, `*.jks`)
//
// Não procura CPF nem conteúdo pessoal: isso é papel dos testes de dados.
// Aqui o alvo é o arquivo que não pode ser versionado.
//
// Saída 1 quando encontra algo.
// ═══════════════════════════════════════════════════════════════════════════

import { spawnSync } from "node:child_process";

const PADROES = [
  { nome: "arquivo de ambiente", regex: /(^|\/)\.env($|\.)/, exceto: /\.example$/ },
  { nome: "dump de banco", regex: /\.(dump|sql\.gz|bak)$/i },
  {
    // Backup de DADOS: planilha ou dump. `backup-database.ps1` é o script que
    // produz o backup, não o backup — não entra nesta regra.
    nome: "backup de dados",
    regex: /(^|\/)backup-[^/]*\.(csv|sql|json|xlsx)$/i,
  },
  { nome: "chave privada", regex: /\.(pem|key|p12|jks)$/i },
  { nome: "credencial", regex: /(^|\/)(credentials|secrets)\.(json|ya?ml)$/i },
];

const r = spawnSync("git", ["ls-files"], { encoding: "utf8" });
if (r.status !== 0) {
  console.error("⛔ Não foi possível listar os arquivos versionados.");
  process.exitCode = 1;
} else {
  const arquivos = r.stdout.split("\n").filter(Boolean);
  const encontrados = [];

  for (const arquivo of arquivos) {
    for (const padrao of PADROES) {
      if (padrao.regex.test(arquivo) && !(padrao.exceto && padrao.exceto.test(arquivo))) {
        encontrados.push({ arquivo, tipo: padrao.nome });
      }
    }
  }

  if (!encontrados.length) {
    console.log(`  ✔ Nenhum artefato sensível versionado (${arquivos.length} arquivos conferidos).`);
  } else {
    console.log("  ✖ Artefatos sensíveis versionados:");
    for (const e of encontrados) console.log(`      - ${e.arquivo}  (${e.tipo})`);
    console.log(
      "\n  Remova do índice com `git rm --cached <arquivo>` e cubra no .gitignore." +
        "\n  O histórico NÃO deve ser reescrito sem autorização expressa.",
    );
    process.exitCode = 1;
  }
}
