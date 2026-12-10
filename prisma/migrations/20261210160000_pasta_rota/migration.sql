-- ═══════════════════════════════════════════════════════════════════════════
-- PASTA POR PESSOA NA ROTA (PROCESSOS ADMINISTRATIVOS)
-- ─────────────────────────────────────────────────────────────────────────
-- Pessoa Central → PastaRota → processos administrativos.
-- O número pertence à pessoa DENTRO deste módulo: é independente do número
-- de `pessoa.numero_pasta`, dos Processos Judiciais e da Farmácia Judicial.
--
-- Migração ADITIVA e validada: aborta diante de vínculo ambíguo (mesma pasta
-- em CPFs diferentes, ou CPF com pastas diferentes). Sem ON CONFLICT DO
-- NOTHING — divergência interrompe a migração.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS "rota_pastas" (
  "id"         SERIAL PRIMARY KEY,
  "numero"     VARCHAR(50) NOT NULL,
  "pessoa_cpf" VARCHAR(11) NOT NULL,
  "criado_por" VARCHAR(50),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

-- Um número de pasta tem um único titular e cada pessoa tem uma única pasta.
CREATE UNIQUE INDEX IF NOT EXISTS "uq_pasta_rota_numero"
  ON "rota_pastas" ("numero");
CREATE UNIQUE INDEX IF NOT EXISTS "uq_pasta_rota_pessoa"
  ON "rota_pastas" ("pessoa_cpf");

ALTER TABLE "rota_pastas"
  DROP CONSTRAINT IF EXISTS "fk_pasta_rota_pessoa";
ALTER TABLE "rota_pastas"
  ADD CONSTRAINT "fk_pasta_rota_pessoa"
  FOREIGN KEY ("pessoa_cpf") REFERENCES "pessoa"("cpf")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Validação dos vínculos existentes ────────────────────────────────────
DO $$
DECLARE
  v_ambiguidade TEXT;
BEGIN
  SELECT string_agg(x.descricao, ' | ') INTO v_ambiguidade
  FROM (
    SELECT 'pasta ' || numero_pasta || ' usada por ' || count(DISTINCT pessoa_cpf)::text ||
           ' CPFs' AS descricao
      FROM rota_processos
     GROUP BY numero_pasta
    HAVING count(DISTINCT pessoa_cpf) > 1
    UNION ALL
    SELECT 'CPF ' || pessoa_cpf || ' com ' || count(DISTINCT numero_pasta)::text ||
           ' pastas' AS descricao
      FROM rota_processos
     GROUP BY pessoa_cpf
    HAVING count(DISTINCT numero_pasta) > 1
  ) x;

  IF v_ambiguidade IS NOT NULL THEN
    RAISE EXCEPTION 'Migração interrompida: vínculos de pasta ambíguos na Rota — %', v_ambiguidade;
  END IF;
END $$;

-- ── Cópia dos vínculos existentes (pasta vigente do registro) ────────────
INSERT INTO "rota_pastas" ("numero", "pessoa_cpf", "criado_por")
SELECT DISTINCT ON (r.pessoa_cpf)
       r.numero_pasta, r.pessoa_cpf, r.criado_por
  FROM "rota_processos" r
 ORDER BY r.pessoa_cpf, r.created_at;

-- ── Vínculo dos registros à pasta (coluna nova; a antiga permanece) ──────
ALTER TABLE "rota_processos"
  ADD COLUMN IF NOT EXISTS "pasta_id" INTEGER;

UPDATE "rota_processos" r
   SET "pasta_id" = p.id
  FROM "rota_pastas" p
 WHERE p.pessoa_cpf = r.pessoa_cpf
   AND p.numero = r.numero_pasta
   AND r."pasta_id" IS NULL;

-- Nenhum registro pode ficar sem pasta: se ficou, os dados divergiram.
DO $$
DECLARE
  v_orfaos INTEGER;
BEGIN
  SELECT count(*) INTO v_orfaos FROM "rota_processos" WHERE "pasta_id" IS NULL;
  IF v_orfaos > 0 THEN
    RAISE EXCEPTION 'Migração interrompida: % registro(s) de Rota sem pasta vinculada', v_orfaos;
  END IF;
END $$;

ALTER TABLE "rota_processos"
  DROP CONSTRAINT IF EXISTS "fk_rota_pasta";
ALTER TABLE "rota_processos"
  ADD CONSTRAINT "fk_rota_pasta"
  FOREIGN KEY ("pasta_id") REFERENCES "rota_pastas"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "idx_rota_pasta_id"
  ON "rota_processos" ("pasta_id");
