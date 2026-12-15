// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — TESTES NEGATIVOS DA PROTEÇÃO DE MIGRAÇÃO
// ─────────────────────────────────────────────────────────────────────────
// Cada teste tenta uma forma de migração indevida e verifica que a guarda
// RECUSA. Nenhum teste abre conexão com banco, nem altera nada: são todos
// provas de recusa (fail-closed).
//
// Uso:  npm run test:integracao:negativos
//
// Casos:
//   1. sem ambiente declarado — `prisma migrate deploy` direto;
//   2. ambiente declarado apontando para a porta 5433 (desenvolvimento);
//   3. DATABASE_URL ausente;
//   4. DIRECT_URL ausente;
//   5. DIRECT_URL apontando para outro alvo;
//   6. ambiente desconhecido;
//   7. usuário da aplicação (não o de migração);
//   8. porta 5435 (homologação);
//   9. `prisma.config.js` sem fallback para `.env.local`;
//  10. barreira final: `npx prisma migrate deploy` sem ambiente falha.
// ═══════════════════════════════════════════════════════════════════════════

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  AMBIENTES,
  MARCADOR_MIGRACAO,
  exigirUrlsDeMigracao,
  resolverAmbiente,
  validarUrls,
} from "../../migracao/guardaMigracao.mjs";

let ok = 0;
let falha = 0;
const problemas = [];

function check(titulo, condicao, detalhe = "") {
  if (condicao) {
    ok += 1;
    console.log(`  ✔ ${titulo}`);
  } else {
    falha += 1;
    problemas.push(titulo);
    console.log(`  ✖ ${titulo}${detalhe ? ` — ${detalhe}` : ""}`);
  }
}

/** Monta um ambiente falso, sem tocar no processo real. */
function ambienteFalso(extra = {}) {
  return {
    [MARCADOR_MIGRACAO]: "teste",
    DATABASE_URL: "postgresql://integrasaude_test:senha@127.0.0.1:5434/integrasaude_test?schema=public",
    DIRECT_URL: "postgresql://integrasaude_test:senha@127.0.0.1:5434/integrasaude_test?schema=public",
    ...extra,
  };
}

console.log("\n── Testes negativos da proteção de migração ──\n");

// 1. Sem ambiente declarado.
console.log("\n1. `prisma migrate deploy` direto, sem ambiente declarado");
{
  const env = ambienteFalso();
  delete env[MARCADOR_MIGRACAO];
  const r = resolverAmbiente(env);
  check("recusa sem INTEGRASAUDE_MIGRACAO", Boolean(r.erro), JSON.stringify(r));
  const v = validarUrls(env);
  check("validação de URLs também recusa", Boolean(v.erro));
  let lancou = false;
  try {
    exigirUrlsDeMigracao(env);
  } catch {
    lancou = true;
  }
  check("exigirUrlsDeMigracao lança sem ambiente declarado", lancou);
}

// 2. Ambiente de teste apontando para a 5433.
console.log("\n2. Ambiente de teste apontando para a porta 5433 (desenvolvimento)");
{
  const env = ambienteFalso({
    DATABASE_URL: "postgresql://integrasaude_test:senha@localhost:5433/integrasaude?schema=public",
    DIRECT_URL: "postgresql://integrasaude_test:senha@localhost:5433/integrasaude?schema=public",
  });
  const v = validarUrls(env);
  check("recusa alvo na porta 5433", Boolean(v.erro) && /5433/.test(v.erro), v.erro || "");
}

// 3. DATABASE_URL ausente.
console.log("\n3. DATABASE_URL ausente");
{
  const env = ambienteFalso();
  delete env.DATABASE_URL;
  const v = validarUrls(env);
  check("recusa sem DATABASE_URL", Boolean(v.erro) && /DATABASE_URL/.test(v.erro), v.erro || "");
}

// 4. DIRECT_URL ausente (sem fallback silencioso).
console.log("\n4. DIRECT_URL ausente");
{
  const env = ambienteFalso();
  delete env.DIRECT_URL;
  const v = validarUrls(env);
  check("recusa sem DIRECT_URL", Boolean(v.erro) && /DIRECT_URL/.test(v.erro), v.erro || "");
}

// 5. DIRECT_URL em outro alvo.
console.log("\n5. DIRECT_URL apontando para outro alvo");
{
  const env = ambienteFalso({
    DIRECT_URL: "postgresql://integrasaude_test:senha@127.0.0.1:5433/integrasaude?schema=public",
  });
  const v = validarUrls(env);
  check("recusa alvos divergentes", Boolean(v.erro) && /diferentes/.test(v.erro), v.erro || "");
}

// 6. Ambiente desconhecido.
console.log("\n6. Ambiente desconhecido");
{
  const env = ambienteFalso({ [MARCADOR_MIGRACAO]: "producao" });
  const v = validarUrls(env);
  check("recusa ambiente não declarado no catálogo", Boolean(v.erro) && /desconhecido/.test(v.erro), v.erro || "");
}

// 7. Usuário da aplicação em vez do usuário de migração.
console.log("\n7. Usuário da aplicação na URL de migração");
{
  const env = ambienteFalso({
    DATABASE_URL: "postgresql://postgres:senha@127.0.0.1:5434/integrasaude_test?schema=public",
    DIRECT_URL: "postgresql://postgres:senha@127.0.0.1:5434/integrasaude_test?schema=public",
  });
  const v = validarUrls(env);
  check("recusa usuário diferente do de migração", Boolean(v.erro) && /usuário/.test(v.erro), v.erro || "");
}

// 8. Porta 5435 (homologação).
console.log("\n8. Porta 5435 (homologação)");
{
  const env = ambienteFalso({
    DATABASE_URL: "postgresql://integrasaude_test:senha@127.0.0.1:5435/integrasaude_test?schema=public",
    DIRECT_URL: "postgresql://integrasaude_test:senha@127.0.0.1:5435/integrasaude_test?schema=public",
  });
  const v = validarUrls(env);
  check("recusa a porta 5435", Boolean(v.erro), v.erro || "");
}

// 9. Config padrão sem fallback para `.env.local`.
console.log("\n9. `prisma.config.js` não carrega `.env.local`");
{
  const fonte = fs.readFileSync(path.resolve(process.cwd(), "prisma.config.js"), "utf8");
  // Procura a CHAMADA de carga do `.env.local`, não a menção no comentário.
  check(
    "não chama dotenv com '.env.local'",
    !/dotenv\.config\(\s*\{\s*path:\s*['\"]\.env\.local/.test(fonte),
  );
  check("exige arquivo declarado em INTEGRASAUDE_ARQUIVO_ENV", /INTEGRASAUDE_ARQUIVO_ENV/.test(fonte));
}

// 10. Barreira final: o CLI sem ambiente falha de verdade.
console.log("\n10. Barreira final — `npx prisma migrate deploy` sem ambiente");
{
  const r = spawnSync("npx", ["prisma", "migrate", "deploy"], {
    encoding: "utf8",
    shell: true,
    env: {
      ...process.env,
      // Sem marcador de migração e sem URL alguma no processo.
      [MARCADOR_MIGRACAO]: "",
      DATABASE_URL: "",
      DIRECT_URL: "",
      INTEGRASAUDE_ARQUIVO_ENV: "",
    },
  });
  const saida = `${r.stdout || ""}${r.stderr || ""}`;
  check("o CLI sai com erro", r.status !== 0, `status=${r.status}`);
  check(
    "a mensagem é de configuração ausente, não de conexão",
    /datasource|url|config/i.test(saida),
    saida.split("\n").filter(Boolean).slice(-3).join(" | "),
  );
  check(
    "nenhuma porta de banco foi mencionada na falha",
    !/543[345]/.test(saida),
    saida.split("\n").filter(Boolean).slice(-3).join(" | "),
  );
}

// Confirmação de que o caminho correto continua válido.
console.log("\n11. O procedimento autorizado continua válido");
{
  const env = ambienteFalso();
  const v = validarUrls(env);
  check("ambiente de teste válido é aceito", !v.erro, v.erro || "");
  check("alvo resolvido é o banco de testes", v.alvo?.banco === AMBIENTES.teste.banco);
  check("porta resolvida é a 5434", v.alvo?.porta === AMBIENTES.teste.porta);
}

console.log(`\n── Resultado: ${ok} OK · ${falha} FALHA ──\n`);
if (falha > 0) {
  console.log("Falhas:");
  for (const p of problemas) console.log(`  • ${p}`);
  process.exitCode = 1;
}
