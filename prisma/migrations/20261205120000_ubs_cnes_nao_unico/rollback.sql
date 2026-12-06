-- Reverte para CNES único. Falha se já existirem CNES repetidos: nesse caso,
-- limpe os duplicados antes de rodar.
DROP INDEX IF EXISTS "idx_ubs_cnes";
ALTER TABLE "regula_ubs" ADD CONSTRAINT "regula_ubs_cnes_key" UNIQUE ("cnes");
