// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — CONFIGURAÇÃO DE MIGRAÇÃO (único config que fornece URL)
// ─────────────────────────────────────────────────────────────────────────
// Este é o ÚNICO arquivo de configuração do Prisma que entrega uma URL de
// banco para `prisma migrate`. Ele só faz isso quando existe um ambiente de
// migração declarado em `INTEGRASAUDE_MIGRACAO`, e ainda confere, por conta
// própria, que o alvo é o do ambiente declarado.
//
// Sem o marcador, o config NÃO fornece URL: o Prisma CLI falha sozinho e
// nenhuma conexão é aberta. É a barreira contra `npx prisma migrate deploy`
// executado direto, que causou o incidente de migração do banco de
// desenvolvimento (porta 5433).
//
// Uso autorizado (nunca direto):
//   npm run migracao:teste
//   npm run migracao:desenvolvimento
// ═══════════════════════════════════════════════════════════════════════════

import { defineConfig } from "@prisma/config";
import {
  AMBIENTES,
  MARCADOR_MIGRACAO,
  validarUrls,
} from "./scripts/migracao/guardaMigracao.mjs";

const ambiente = String(process.env[MARCADOR_MIGRACAO] ?? "").trim();

/** URL somente quando o ambiente declarado e as URLs conferem. */
function urlDeMigracao(chave) {
  if (!ambiente) return undefined;
  if (!AMBIENTES[ambiente]) return undefined;
  const r = validarUrls(process.env);
  if (r.erro) return undefined;
  return chave === "directUrl" ? r.directUrl : r.databaseUrl;
}

export default defineConfig({
  migrations: {
    seed: "node prisma/seed.js",
  },
  datasource: {
    url: urlDeMigracao("url"),
    directUrl: urlDeMigracao("directUrl"),
  },
});
