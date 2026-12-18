-- ═══════════════════════════════════════════════════════════════════════════
-- DESAFIO DE SEGUNDO FATOR — uso único
-- ---------------------------------------------------------------------------
-- Entre a senha correta e o código, a sessão NÃO existe: existe um cookie de
-- desafio de 5 minutos. Esta tabela guarda o `jti` de cada desafio já usado,
-- para que o mesmo cookie não libere duas vezes. A chave primária é o próprio
-- `jti`, então duas requisições simultâneas disputam a mesma linha e só uma
-- consegue inserir.
--
-- Aditiva: cria apenas a tabela nova.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE "mfa_desafios_usados" (
    "jti" VARCHAR(64) NOT NULL,
    "user_id" VARCHAR(50) NOT NULL,
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "mfa_desafios_usados_pkey" PRIMARY KEY ("jti")
);

CREATE INDEX "mfa_desafios_usados_criado_em_idx" ON "mfa_desafios_usados"("criado_em");
