-- ═══════════════════════════════════════════════════════════════════════════
-- Proteção do histórico animal no PostgreSQL
-- ─────────────────────────────────────────────────────────────────────────
-- As sete relações abaixo apontam para `ccz_animais`. Hoje cinco usam
-- ON DELETE CASCADE (apagariam o histórico) e duas usam ON DELETE SET NULL
-- sobre coluna NOT NULL (regra que nunca funcionou: o PostgreSQL aborta com
-- 23502 antes de anular).
--
-- Todas passam a ON DELETE RESTRICT: excluir um animal falha enquanto existir
-- qualquer registro vinculado. ON UPDATE CASCADE é preservado.
--
-- Nenhum dado é apagado, nenhuma coluna muda de tipo e nenhuma cascata de
-- segunda ordem é tocada. A relação ccz_animais.pessoa_cpf -> ccz_tutores
-- (SET NULL) permanece inalterada.
--
-- Execução atômica: uma única instrução, portanto uma única transação.
-- `lock_timeout` e `statement_timeout` evitam espera indefinida por locks.
-- ═══════════════════════════════════════════════════════════════════════════

BEGIN;

SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '120s';

-- 1) SET NULL sobre coluna NOT NULL → RESTRICT
-- Uma instrução ALTER TABLE por tabela: os nomes das constraints se repetem
-- entre tabelas diferentes (ccz_denuncias também carrega uma FK chamada
-- ccz_esporotricose_animal_id_fkey), e DROP/ADD da mesma constraint na mesma
-- instrução resolve por nome dentro da tabela corrente.
ALTER TABLE "ccz_denuncias"
  DROP CONSTRAINT IF EXISTS "ccz_denuncias_animal_id_fkey",
  ADD CONSTRAINT "ccz_denuncias_animal_id_fkey"
    FOREIGN KEY ("animal_id") REFERENCES "ccz_animais"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ccz_esporotricose"
  DROP CONSTRAINT IF EXISTS "ccz_esporotricose_animal_id_fkey",
  ADD CONSTRAINT "ccz_esporotricose_animal_id_fkey"
    FOREIGN KEY ("animal_id") REFERENCES "ccz_animais"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- 2) CASCADE → RESTRICT
ALTER TABLE "ccz_procedimentos"
  DROP CONSTRAINT IF EXISTS "ccz_procedimentos_animal_id_fkey",
  ADD CONSTRAINT "ccz_procedimentos_animal_id_fkey"
    FOREIGN KEY ("animal_id") REFERENCES "ccz_animais"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ccz_termos_internacao"
  DROP CONSTRAINT IF EXISTS "ccz_termos_internacao_animal_id_fkey",
  ADD CONSTRAINT "ccz_termos_internacao_animal_id_fkey"
    FOREIGN KEY ("animal_id") REFERENCES "ccz_animais"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ccz_fiscalizacoes"
  DROP CONSTRAINT IF EXISTS "ccz_fiscalizacoes_animal_id_fkey",
  ADD CONSTRAINT "ccz_fiscalizacoes_animal_id_fkey"
    FOREIGN KEY ("animal_id") REFERENCES "ccz_animais"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ccz_leishmaniose"
  DROP CONSTRAINT IF EXISTS "ccz_leishmaniose_animal_id_fkey",
  ADD CONSTRAINT "ccz_leishmaniose_animal_id_fkey"
    FOREIGN KEY ("animal_id") REFERENCES "ccz_animais"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ccz_fichas_grs"
  DROP CONSTRAINT IF EXISTS "ccz_fichas_grs_animal_id_fkey",
  ADD CONSTRAINT "ccz_fichas_grs_animal_id_fkey"
    FOREIGN KEY ("animal_id") REFERENCES "ccz_animais"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
