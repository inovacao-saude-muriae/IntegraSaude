-- CNES deixa de ser único em regula_ubs: duas unidades podem compartilhar o
-- mesmo CNES (e o mesmo nome). O identificador do registro continua sendo o
-- `id`; a unicidade do CNES não é regra de negócio da unidade.
--
-- A restrição pode existir como CONSTRAINT (UNIQUE) ou como índice único
-- solto, dependendo de como foi criada. Derrubamos as duas formas, sem supor
-- nome, para o resultado ser o mesmo em qualquer banco.
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace ns ON ns.oid = rel.relnamespace
    WHERE rel.relname = 'regula_ubs'
      AND ns.nspname = current_schema()
      AND con.contype = 'u'
      AND pg_get_constraintdef(con.oid) = 'UNIQUE (cnes)'
  LOOP
    EXECUTE format('ALTER TABLE regula_ubs DROP CONSTRAINT %I', c.conname);
  END LOOP;

  FOR c IN
    SELECT indexname
    FROM pg_indexes
    WHERE tablename = 'regula_ubs'
      AND schemaname = current_schema()
      AND indexdef LIKE 'CREATE UNIQUE INDEX%'
      AND indexdef LIKE '%(cnes)%'
  LOOP
    EXECUTE format('DROP INDEX %I', c.indexname);
  END LOOP;
END
$$;

-- Índice simples mantém a busca por CNES rápida (busca e importação).
CREATE INDEX IF NOT EXISTS "idx_ubs_cnes" ON "regula_ubs" ("cnes");
