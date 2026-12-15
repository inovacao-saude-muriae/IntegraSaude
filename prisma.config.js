// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — Configuração padrão do Prisma (aplicação)
// ─────────────────────────────────────────────────────────────────────────
// Este config serve o Prisma Client e o build. Ele NÃO carrega `.env.local`
// por conta própria: a origem do ambiente é explícita.
//
// Regras:
//   • Desenvolvimento / build: as variáveis vêm do ambiente do processo
//     (Next.js carrega `.env.local` por conta própria) ou de um arquivo
//     declarado em `INTEGRASAUDE_ARQUIVO_ENV`.
//   • Migração: NÃO passa por aqui. Migração usa exclusivamente
//     `prisma.migracao.config.js`, com ambiente declarado em
//     `INTEGRASAUDE_MIGRACAO`. Um comando de migração executado com este
//     arquivo não entrega URL de migração: sem o ambiente declarado, o CLI
//     não tem como conectar a banco algum.
//
// O fallback silencioso para `.env.local` foi removido porque foi ele que, em
// 15/12, fez `npx prisma migrate deploy` migrar o banco de DESENVOLVIMENTO
// (porta 5433) no lugar do banco de testes (porta 5434).
// ═══════════════════════════════════════════════════════════════════════════

import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "@prisma/config";
import dotenv from "dotenv";

/** Carrega um arquivo .env apenas quando ele foi declarado explicitamente. */
function carregarAmbienteDeclarado() {
  const declarado = String(process.env.INTEGRASAUDE_ARQUIVO_ENV ?? "").trim();
  if (!declarado) return null;
  const caminho = path.resolve(process.cwd(), declarado);
  if (!fs.existsSync(caminho)) {
    throw new Error(
      `INTEGRASAUDE_ARQUIVO_ENV aponta para "${declarado}", que não existe. ` +
        `Nada foi carregado: o ambiente precisa ser explícito.`,
    );
  }
  return dotenv.config({ path: caminho, quiet: true });
}

carregarAmbienteDeclarado();

/**
 * A URL só é entregue quando já existe no ambiente do processo. Sem ela, o
 * Prisma Client e o build seguem o caminho normal do Next.js.
 */
export default defineConfig({
  migrations: {
    seed: "node prisma/seed.js",
  },
  datasource: {
    url: process.env.DATABASE_URL || undefined,
    directUrl: process.env.DIRECT_URL || undefined,
  },
});
