// Contagem de migrações esperada, lida dos arquivos locais.
// Um número fixo vira falha falsa a cada migração nova; a referência correta
// é o diretório prisma/migrations.
import { readdirSync } from "node:fs";

export function migracoesLocais() {
  return readdirSync("prisma/migrations", { withFileTypes: true }).filter((d) =>
    d.isDirectory(),
  ).length;
}
