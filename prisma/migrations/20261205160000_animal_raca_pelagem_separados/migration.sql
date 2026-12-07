-- Raça e Pelagem passam a ser campos separados.
-- A coluna antiga (raca_pelagem) guardava os dois valores juntos: o conteúdo
-- é preservado em `raca` e `pelagem` nasce vazio, para preenchimento.
ALTER TABLE "ccz_animais" ADD COLUMN "raca" VARCHAR(100);
ALTER TABLE "ccz_animais" ADD COLUMN "pelagem" VARCHAR(100);

UPDATE "ccz_animais" SET "raca" = "raca_pelagem" WHERE "raca_pelagem" IS NOT NULL;

ALTER TABLE "ccz_animais" DROP COLUMN "raca_pelagem";
