-- ═══════════════════════════════════════════════════════════════════════════
-- PASTA POR PESSOA NOS PROCESSOS JUDICIAIS
-- ─────────────────────────────────────────────────────────────────────────
-- Pessoa Central → Pasta dos Processos Judiciais → processos → procedimentos.
-- O número da pasta é do MÓDULO: não é o de `pessoa.numero_pasta` (que segue
-- existindo, intocado, para compatibilidade) nem o da Farmácia Judicial.
--
-- Migração ADITIVA e validada: antes de copiar, aborta se houver ambiguidade
-- (mesma pasta em CPFs diferentes, ou CPF com pastas diferentes). Não usa
-- ON CONFLICT DO NOTHING — divergência interrompe a migração.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS "processos_pastas" (
  "id"          SERIAL PRIMARY KEY,
  "numero"      VARCHAR(50) NOT NULL,
  "pessoa_cpf"  VARCHAR(11) NOT NULL,
  "criado_por"  VARCHAR(11),
  "created_at"  TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"  TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

-- Um número de pasta tem um único titular e cada pessoa tem uma única pasta.
CREATE UNIQUE INDEX IF NOT EXISTS "uq_pasta_processo_numero"
  ON "processos_pastas" ("numero");
CREATE UNIQUE INDEX IF NOT EXISTS "uq_pasta_processo_pessoa"
  ON "processos_pastas" ("pessoa_cpf");

ALTER TABLE "processos_pastas"
  DROP CONSTRAINT IF EXISTS "fk_pasta_processo_pessoa";
ALTER TABLE "processos_pastas"
  ADD CONSTRAINT "fk_pasta_processo_pessoa"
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
      FROM processos_judiciais
     GROUP BY numero_pasta
    HAVING count(DISTINCT pessoa_cpf) > 1
    UNION ALL
    SELECT 'CPF ' || pessoa_cpf || ' com ' || count(DISTINCT numero_pasta)::text ||
           ' pastas' AS descricao
      FROM processos_judiciais
     GROUP BY pessoa_cpf
    HAVING count(DISTINCT numero_pasta) > 1
  ) x;

  IF v_ambiguidade IS NOT NULL THEN
    RAISE EXCEPTION 'Migração interrompida: vínculos de pasta ambíguos — %', v_ambiguidade;
  END IF;
END $$;

-- ── Cópia dos vínculos existentes (pasta vigente do processo) ────────────
INSERT INTO "processos_pastas" ("numero", "pessoa_cpf", "criado_por")
SELECT DISTINCT ON (pj.pessoa_cpf)
       pj.numero_pasta, pj.pessoa_cpf, pj.criado_por
  FROM "processos_judiciais" pj
 ORDER BY pj.pessoa_cpf, pj.created_at;

-- ── Vínculo dos processos à pasta (coluna nova; a antiga permanece) ──────
ALTER TABLE "processos_judiciais"
  ADD COLUMN IF NOT EXISTS "pasta_id" INTEGER;

UPDATE "processos_judiciais" pj
   SET "pasta_id" = p.id
  FROM "processos_pastas" p
 WHERE p.pessoa_cpf = pj.pessoa_cpf
   AND p.numero = pj.numero_pasta
   AND pj."pasta_id" IS NULL;

-- Nenhum processo pode ficar sem pasta: se ficou, os dados divergiram.
DO $$
DECLARE
  v_orfaos INTEGER;
BEGIN
  SELECT count(*) INTO v_orfaos FROM "processos_judiciais" WHERE "pasta_id" IS NULL;
  IF v_orfaos > 0 THEN
    RAISE EXCEPTION 'Migração interrompida: % processo(s) sem pasta vinculada', v_orfaos;
  END IF;
END $$;

ALTER TABLE "processos_judiciais"
  DROP CONSTRAINT IF EXISTS "fk_processo_pasta";
ALTER TABLE "processos_judiciais"
  ADD CONSTRAINT "fk_processo_pasta"
  FOREIGN KEY ("pasta_id") REFERENCES "processos_pastas"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "idx_processo_pasta_id"
  ON "processos_judiciais" ("pasta_id");
