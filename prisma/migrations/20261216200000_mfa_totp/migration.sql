-- ═══════════════════════════════════════════════════════════════════════════
-- AUTENTICAÇÃO MULTIFATOR (TOTP, RFC 6238)
-- ---------------------------------------------------------------------------
-- Aditiva: só cria o valor de enum e as duas tabelas novas. Nenhuma tabela,
-- coluna ou constraint existente é alterada ou removida.
--
-- O SQL foi escrito à mão (não gerado por `migrate diff`) porque o diff do
-- Prisma 7 compara o schema com o banco e mistura, no mesmo script, diferenças
-- históricas que NÃO fazem parte desta entrega (constraints e índices que
-- existem no banco mas não no schema, defaults divergentes e até `SET NOT NULL`
-- em coluna de outro módulo). Aplicar aquele script mudaria o domínio do
-- Regulação, do CCZ e dos Processos — fora do escopo autorizado.
-- ═══════════════════════════════════════════════════════════════════════════

-- Balde de rate limit do desafio de segundo fator. Por CONTA: o bloqueio do
-- MFA não pode ser provocado por terceiros.
ALTER TYPE "TipoBaldeTentativa" ADD VALUE IF NOT EXISTS 'MFA';

-- Segundo fator de cada conta. O segredo é gravado CIFRADO (AES-256-GCM com
-- chave própria, `MFA_CHAVE_CIFRA`), nunca em claro.
CREATE TABLE "mfa_credenciais" (
    "user_id" VARCHAR(50) NOT NULL,
    "segredo_cifrado" TEXT NOT NULL,
    "chave_versao" VARCHAR(10) NOT NULL DEFAULT 'v1',
    "ultimo_passo" BIGINT,
    "confirmado_em" TIMESTAMPTZ(6),
    "ativo" BOOLEAN NOT NULL DEFAULT false,
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "bloqueado_ate" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "mfa_credenciais_pkey" PRIMARY KEY ("user_id")
);

-- Códigos de recuperação: guardados apenas como hash (SHA-256), de uso único.
CREATE TABLE "mfa_codigos_recuperacao" (
    "id" SERIAL NOT NULL,
    "user_id" VARCHAR(50) NOT NULL,
    "codigo_hash" VARCHAR(64) NOT NULL,
    "usado_em" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "mfa_codigos_recuperacao_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "mfa_codigos_recuperacao_user_id_idx" ON "mfa_codigos_recuperacao"("user_id");

CREATE UNIQUE INDEX "mfa_codigos_recuperacao_user_id_codigo_hash_key" ON "mfa_codigos_recuperacao"("user_id", "codigo_hash");

ALTER TABLE "mfa_credenciais" ADD CONSTRAINT "fk_mfa_credencial_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "mfa_codigos_recuperacao" ADD CONSTRAINT "fk_mfa_recuperacao_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
