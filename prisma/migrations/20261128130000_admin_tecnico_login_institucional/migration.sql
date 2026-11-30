-- ─────────────────────────────────────────────────────────────────────────────
-- Administrador Técnico do Sistema — login institucional `nome.sobrenome`
-- ─────────────────────────────────────────────────────────────────────────────
-- Objetivo: separar a conta TÉCNICA de administração das contas PESSOAIS.
--
--   * users.id          → identificador INTERNO (PK e alvo das FKs). Preserva o
--                         valor atual (CPF das contas pessoais), de modo que
--                         nenhum valor de FK precisa ser reescrito.
--   * users.cpf         → CPF pessoal, agora NULLABLE e UNIQUE. NULL apenas na
--                         conta técnica (não há CPF fictício).
--   * users.login       → identificador de autenticação, UNIQUE e NOT NULL.
--                         CPF nas contas pessoais; `nome.sobrenome` na técnica.
--   * users.tipo_conta  → PESSOA | TECNICA. Nunca editável pela interface.
--
-- Compatível com banco existente e com banco novo (idempotente por natureza:
-- as colunas nascem já no estado final). Nenhum dado é apagado.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. Enum do tipo de conta -----------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'TipoConta') THEN
    CREATE TYPE "TipoConta" AS ENUM ('PESSOA', 'TECNICA');
  END IF;
END
$$;

-- 2. users: renomeia a PK `cpf` → `id` (valores preservados) -------------------
ALTER TABLE "users" RENAME COLUMN "cpf" TO "id";
-- O tipo acompanha o RENAME: alarga para o identificador interno.
ALTER TABLE "users" ALTER COLUMN "id" TYPE VARCHAR(50);

-- 3. users: novas colunas ------------------------------------------------------
ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "cpf" VARCHAR(11),
  ADD COLUMN IF NOT EXISTS "login" VARCHAR(50),
  ADD COLUMN IF NOT EXISTS "tipo_conta" "TipoConta" NOT NULL DEFAULT 'PESSOA';

-- 4. Backfill: toda conta existente é PESSOA e autentica pelo próprio CPF ------
UPDATE "users"
   SET "cpf"   = "id",
       "login" = COALESCE(NULLIF("username", ''), "id")
 WHERE "cpf" IS NULL;

-- 5. users: login passa a ser obrigatório --------------------------------------
ALTER TABLE "users" ALTER COLUMN "login" SET NOT NULL;

-- 6. users: índices e integridade ---------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS "users_cpf_key"   ON "users" ("cpf");
CREATE UNIQUE INDEX IF NOT EXISTS "users_login_key" ON "users" ("login");

-- CPF é obrigatório para conta pessoal e proibido para conta técnica.
ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "users_cpf_por_tipo";
ALTER TABLE "users"
  ADD CONSTRAINT "users_cpf_por_tipo" CHECK (
    ("tipo_conta" = 'PESSOA'  AND "cpf" IS NOT NULL) OR
    ("tipo_conta" = 'TECNICA' AND "cpf" IS NULL)
  );

-- 7. FKs dependentes: alargamento das colunas para o novo identificador --------
--    (ON UPDATE CASCADE já existe; nada é reescrito.)
ALTER TABLE "user_sessions"         ALTER COLUMN "user_id"       TYPE VARCHAR(50);
ALTER TABLE "user_acessos"          ALTER COLUMN "user_cpf"      TYPE VARCHAR(50);
ALTER TABLE "user_acessos"          ALTER COLUMN "atualizado_por" TYPE VARCHAR(50);
ALTER TABLE "pessoa"                ALTER COLUMN "unificado_por_usuario_id" TYPE VARCHAR(50);
ALTER TABLE "auditoria_unificacoes" ALTER COLUMN "usuario_id"    TYPE VARCHAR(50);

-- 8. auditoria: identificador interno alargado + login institucional -----------
ALTER TABLE "audit_logs" ALTER COLUMN "user_cpf" TYPE VARCHAR(50);
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "user_login" VARCHAR(50);
