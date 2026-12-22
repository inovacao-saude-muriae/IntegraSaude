-- Farmácia Judicial — gestão de estoque: baixas por lote e estoque mínimo.
--
-- 1) farmacia_medicamentos.estoque_minimo: NULL = sem mínimo configurado
--    (nenhum limite arbitrário). Só o valor explícito classifica "estoque baixo".
-- 2) farmacia_baixas_estoque: movimentação própria de SAÍDA do lote (vencimento,
--    avaria, perda/extravio, recolhimento, outros). Não exclui o lote e não
--    simula dispensação; o saldo do lote passa a ser
--    qtd_inicial − dispensações − baixas.

ALTER TABLE "public"."farmacia_medicamentos"
  ADD COLUMN IF NOT EXISTS "estoque_minimo" integer;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'farmacia_medicamentos_estoque_minimo_check'
  ) THEN
    ALTER TABLE "public"."farmacia_medicamentos"
      ADD CONSTRAINT "farmacia_medicamentos_estoque_minimo_check"
      CHECK ("estoque_minimo" IS NULL OR "estoque_minimo" >= 0);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "public"."farmacia_baixas_estoque" (
  "id"                SERIAL PRIMARY KEY,
  "lote_medicamento_id" integer NOT NULL,
  "medicamento_id"    integer NOT NULL,
  "quantidade"        integer NOT NULL,
  "motivo"            varchar(30) NOT NULL,
  "justificativa"     varchar(500) NOT NULL,
  "saldo_anterior"    integer NOT NULL,
  "saldo_posterior"   integer NOT NULL,
  "responsavel"       varchar(150),
  "created_at"        timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "farmacia_baixas_estoque_quantidade_check" CHECK ("quantidade" > 0),
  CONSTRAINT "farmacia_baixas_estoque_saldo_posterior_check" CHECK ("saldo_posterior" >= 0),
  CONSTRAINT "farmacia_baixas_estoque_lote_fkey"
    FOREIGN KEY ("lote_medicamento_id") REFERENCES "public"."farmacia_lotes_medicamentos"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "farmacia_baixas_estoque_medicamento_fkey"
    FOREIGN KEY ("medicamento_id") REFERENCES "public"."farmacia_medicamentos"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "idx_baixas_lote" ON "public"."farmacia_baixas_estoque"("lote_medicamento_id");
CREATE INDEX IF NOT EXISTS "idx_baixas_medicamento" ON "public"."farmacia_baixas_estoque"("medicamento_id");
