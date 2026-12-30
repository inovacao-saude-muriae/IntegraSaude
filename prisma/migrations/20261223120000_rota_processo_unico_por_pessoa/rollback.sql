-- Rollback de ROT-3: remove apenas o índice criado pela migração.
DROP INDEX IF EXISTS "public"."uq_rota_processo_pessoa_numero";
