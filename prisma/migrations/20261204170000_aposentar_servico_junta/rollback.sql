-- Reversão: recria o enum, a coluna e a chave única antiga.
BEGIN;
CREATE TYPE "ServicoJunta" AS ENUM ('CAEE', 'APAE', 'AMBULATORIO', 'ESPECIALIDADES');
ALTER TABLE "user_acessos" ADD COLUMN "servico_junta" "ServicoJunta";
DROP INDEX IF EXISTS "idx_user_acesso_unico";
CREATE UNIQUE INDEX "idx_user_acesso_unico"
  ON "user_acessos" ("user_cpf", "modulo", "nivel", "servico_junta");
COMMIT;
