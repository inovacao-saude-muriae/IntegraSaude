-- ─────────────────────────────────────────────────────────────────────────────
-- Aposenta o enum ServicoJunta e o vínculo legado (servico_junta, nivel)
-- ─────────────────────────────────────────────────────────────────────────────
-- O escopo por serviço da Junta Reguladora passou a viver em `user_acessos.
-- escopo` + `servicos` (JSON com os ids de `junta_servicos`, fonte dinâmica no
-- banco). O par (`nivel`, `servico_junta`) é herança do modelo antigo:
--   • `servico_junta` nunca mais é escrito nem lido — confirma-se que está
--     vazio antes de remover;
--   • `nivel` era espelho de `perfil` (`ADMIN`/`OPERADOR`) e fazia parte da
--     chave única antiga — preserva-se a coluna apenas para rollback, mas a
--     chave única passa a ser (user_cpf, modulo), que é a regra real.
--
-- Histórico preservado: nenhum vínculo é apagado; só a restrição muda.
-- Reversão: ver rollback.sql nesta pasta.
-- ─────────────────────────────────────────────────────────────────────────────

-- Guarda: se algum vínculo ainda usar servico_junta, a migração para aqui em
-- vez de descartar dado histórico sem aviso.
DO $$
DECLARE usados integer;
BEGIN
  SELECT COUNT(*) INTO usados FROM "user_acessos" WHERE "servico_junta" IS NOT NULL;
  IF usados > 0 THEN
    RAISE EXCEPTION 'Existem % vínculo(s) com servico_junta preenchido; migre o escopo antes.', usados;
  END IF;
END
$$;

DROP INDEX IF EXISTS "idx_user_acesso_unico";
ALTER TABLE "user_acessos" DROP COLUMN IF EXISTS "servico_junta";
DROP TYPE IF EXISTS "ServicoJunta";

CREATE UNIQUE INDEX "idx_user_acesso_unico" ON "user_acessos" ("user_cpf", "modulo");
