-- Volta CRM/UF/Especialidade a obrigatórios. Falha se houver registro em branco:
-- preencha ou remova esses registros antes de rodar.
UPDATE "regula_medicos" SET "crm" = '' WHERE "crm" IS NULL;
UPDATE "regula_medicos" SET "uf_crm" = 'MG' WHERE "uf_crm" IS NULL;
UPDATE "regula_medicos" SET "especialidade" = '' WHERE "especialidade" IS NULL;
ALTER TABLE "regula_medicos" ALTER COLUMN "crm" SET NOT NULL;
ALTER TABLE "regula_medicos" ALTER COLUMN "uf_crm" SET NOT NULL;
ALTER TABLE "regula_medicos" ALTER COLUMN "especialidade" SET NOT NULL;
