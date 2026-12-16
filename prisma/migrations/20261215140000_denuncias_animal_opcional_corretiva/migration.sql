-- ═══════════════════════════════════════════════════════════════════════════
-- Correção: denúncia aceita animal não identificado
-- ─────────────────────────────────────────────────────────────────────────
-- CONTEXTO
-- A migração 20261215120000 tornou `ccz_denuncias.animal_id` NOT NULL. Isso
-- contradiz a regra de negócio do módulo: a denúncia pode ser registrada sem
-- o animal identificado (a interface tem o botão "Limpar" e a action grava
-- `animalId: dados.animalId || null`) e o vínculo pode ser feito depois.
-- Esta migração devolve a coluna ao estado correto.
--
-- 1) `ccz_denuncias.animal_id` volta a aceitar NULL. O vínculo, quando
--    existe, permanece protegido por ON DELETE RESTRICT + ON UPDATE CASCADE:
--    excluir um animal com denúncia vinculada continua bloqueado no banco.
--
-- 2) Constraint excedente em `ccz_denuncias`. A migração
--    20261210200000 recriou a FK de `ccz_esporotricose` com
--    `ADD CONSTRAINT`, e o PostgreSQL aceitou esse nome também em
--    `ccz_denuncias` quando a FK de denúncia estava ausente. Resultado: duas
--    FKs idênticas em `ccz_denuncias` (RESTRICT/RESTRICT), uma delas com o
--    nome da tabela errada.
--
--    A remoção é CONDICIONAL e só acontece quando TODAS as condições valem:
--      • a constraint existe em `ccz_denuncias`;
--      • é chave estrangeira sobre a coluna `animal_id`;
--      • referencia `ccz_animais(id)`;
--      • usa ON DELETE RESTRICT e ON UPDATE CASCADE;
--      • existe a constraint canônica `ccz_denuncias_animal_id_fkey` em
--        `ccz_denuncias`, com a mesma definição.
--    Se a excedente não existir, nada é feito. Se existir com definição
--    inesperada, ou se a canônica estiver ausente, a transação ABORTA.
--    A constraint legítima de `ccz_esporotricose` não é tocada.
--
-- Nada é apagado de dados, nenhum DROP CASCADE, nenhum banco recriado.
-- Execução atômica, com limites de espera para não ficar presa em locks.
-- Idempotente: pode rodar sobre um banco que nunca teve a duplicidade.
-- ═══════════════════════════════════════════════════════════════════════════

BEGIN;

SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '120s';

-- ── 1) animal_id opcional em ccz_denuncias ────────────────────────────────
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'ccz_denuncias'
       AND column_name = 'animal_id'
       AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE "ccz_denuncias" ALTER COLUMN "animal_id" DROP NOT NULL;
  END IF;
END
$$;

-- ── 2) Remoção condicional da constraint excedente ────────────────────────
DO $$
DECLARE
  excedente RECORD;
  canonica RECORD;
  definicao_esperada CONSTANT TEXT :=
    'FOREIGN KEY (animal_id) REFERENCES ccz_animais(id) ON UPDATE CASCADE ON DELETE RESTRICT';
BEGIN
  -- Definição da constraint canônica, se existir.
  SELECT con.oid,
         con.conrelid::regclass::text AS tabela,
         pg_get_constraintdef(con.oid) AS definicao
    INTO canonica
    FROM pg_constraint con
   WHERE con.conname = 'ccz_denuncias_animal_id_fkey'
     AND con.contype = 'f'
     AND con.conrelid = 'public.ccz_denuncias'::regclass;

  -- Definição da constraint excedente, se existir.
  SELECT con.oid,
         con.conrelid::regclass::text AS tabela,
         con.conkey,
         con.confrelid::regclass::text AS referencia,
         con.confdeltype,
         con.confupdtype,
         pg_get_constraintdef(con.oid) AS definicao
    INTO excedente
    FROM pg_constraint con
   WHERE con.conname = 'ccz_esporotricose_animal_id_fkey'
     AND con.contype = 'f'
     AND con.conrelid = 'public.ccz_denuncias'::regclass;

  -- Nada a fazer: a excedente não existe (banco limpo ou já corrigido).
  IF excedente.oid IS NULL THEN
    RAISE NOTICE 'Sem constraint excedente em ccz_denuncias: nada a remover.';
    RETURN;
  END IF;

  -- Existe: todas as condições precisam valer, senão aborta.
  IF excedente.conkey IS DISTINCT FROM ARRAY[
       (SELECT attnum FROM pg_attribute
         WHERE attrelid = 'public.ccz_denuncias'::regclass AND attname = 'animal_id')
     ] THEN
    RAISE EXCEPTION
      'Constraint excedente % em ccz_denuncias não é sobre animal_id. Abortando.',
      'ccz_esporotricose_animal_id_fkey';
  END IF;

  IF excedente.referencia <> 'ccz_animais' THEN
    RAISE EXCEPTION
      'Constraint excedente % em ccz_denuncias referencia %, não ccz_animais. Abortando.',
      'ccz_esporotricose_animal_id_fkey', excedente.referencia;
  END IF;

  IF excedente.confdeltype <> 'r' OR excedente.confupdtype <> 'c' THEN
    RAISE EXCEPTION
      'Constraint excedente % em ccz_denuncias tem ações inesperadas (delete=%, update=%). Abortando.',
      'ccz_esporotricose_animal_id_fkey', excedente.confdeltype, excedente.confupdtype;
  END IF;

  IF canonica.oid IS NULL THEN
    RAISE EXCEPTION
      'A constraint canônica ccz_denuncias_animal_id_fkey não existe em ccz_denuncias. Abortando: sem ela a denúncia ficaria sem proteção.';
  END IF;

  IF canonica.definicao <> excedente.definicao THEN
    RAISE EXCEPTION
      'A constraint canônica difere da excedente (canônica: % | excedente: %). Abortando.',
      canonica.definicao, excedente.definicao;
  END IF;

  IF excedente.definicao <> definicao_esperada THEN
    RAISE EXCEPTION
      'Definição inesperada na excedente: %. Abortando.', excedente.definicao;
  END IF;

  ALTER TABLE "ccz_denuncias"
    DROP CONSTRAINT "ccz_esporotricose_animal_id_fkey";

  RAISE NOTICE 'Constraint excedente removida de ccz_denuncias (canônica preservada).';
END
$$;

COMMIT;
