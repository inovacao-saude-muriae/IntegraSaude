-- Raça e Pelagem separados nas fichas que guardam o snapshot do animal.
--
-- A migração 20261205160000 separou raça e pelagem apenas em `ccz_animais`.
-- `ccz_fiscalizacoes` e `ccz_leishmaniose` continuaram com a coluna única
-- `animal_raca_pelagem`, enquanto o schema Prisma (e as telas: histórico do
-- animal, detalhe da consulta, PDF) já liam `animalRaca` e `animalPelagem`.
-- Resultado: toda gravação falhava com "Erro ao processar a solicitação." e
-- o histórico não exibia raça nem pelagem.
--
-- Aditiva: nada é apagado. O conteúdo da coluna antiga é preservado em
-- `animal_raca` e `animal_pelagem` nasce vazio.
ALTER TABLE "ccz_fiscalizacoes" ADD COLUMN "animal_raca" VARCHAR(100);
ALTER TABLE "ccz_fiscalizacoes" ADD COLUMN "animal_pelagem" VARCHAR(100);
UPDATE "ccz_fiscalizacoes" SET "animal_raca" = "animal_raca_pelagem" WHERE "animal_raca_pelagem" IS NOT NULL;
ALTER TABLE "ccz_fiscalizacoes" DROP COLUMN "animal_raca_pelagem";

ALTER TABLE "ccz_leishmaniose" ADD COLUMN "animal_raca" VARCHAR(100);
ALTER TABLE "ccz_leishmaniose" ADD COLUMN "animal_pelagem" VARCHAR(100);
UPDATE "ccz_leishmaniose" SET "animal_raca" = "animal_raca_pelagem" WHERE "animal_raca_pelagem" IS NOT NULL;
ALTER TABLE "ccz_leishmaniose" DROP COLUMN "animal_raca_pelagem";
