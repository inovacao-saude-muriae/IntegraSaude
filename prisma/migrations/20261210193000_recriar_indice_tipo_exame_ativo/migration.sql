-- ─────────────────────────────────────────────────────────────────────────────
-- Recria o índice `idx_regula_tipo_exame_ativo` quando ele estiver ausente.
-- ─────────────────────────────────────────────────────────────────────────────
-- A migração `20261117120000_regula_tipo_exame_ativo` já criava este índice com
-- `CREATE INDEX IF NOT EXISTS`, mas o índice foi removido manualmente em algum
-- ambiente e, por ser idempotente, nunca voltou a ser criado. Esta migração
-- corrige a divergência.
--
-- Só cria índice: não altera tabelas, colunas, constraints nem dados.
-- `IF NOT EXISTS` mantém a instrução segura onde o índice já existe.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS "idx_regula_tipo_exame_ativo"
  ON "regula_tipo_exame" ("ativo");
