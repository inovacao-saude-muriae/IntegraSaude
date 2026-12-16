-- Controle persistente de tentativas de login.
--
-- Substitui o Map em memória de src/app/actions/auth.js: o contador vive no
-- banco, então sobrevive a reinício e vale para todas as instâncias.
-- Nunca guarda senha, token ou hash — apenas contagem por chave.

-- CreateEnum
CREATE TYPE "TipoBaldeTentativa" AS ENUM ('IP', 'CONTA', 'IP_CONTA');

-- CreateTable
CREATE TABLE "tentativas_login" (
    "id" UUID NOT NULL,
    "chave" VARCHAR(160) NOT NULL,
    "tipo" "TipoBaldeTentativa" NOT NULL,
    "ip" VARCHAR(45),
    "login" VARCHAR(120),
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "janela_inicio" TIMESTAMPTZ(6) NOT NULL,
    "bloqueado_ate" TIMESTAMPTZ(6),
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tentativas_login_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_tentativas_login_bloqueio" ON "tentativas_login"("bloqueado_ate");

-- CreateIndex
CREATE INDEX "idx_tentativas_login_atualizado" ON "tentativas_login"("atualizado_em");

-- CreateIndex
CREATE UNIQUE INDEX "uq_tentativas_login_chave" ON "tentativas_login"("chave");
