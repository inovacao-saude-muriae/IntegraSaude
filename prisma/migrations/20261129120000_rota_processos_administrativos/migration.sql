-- Rota — Processos Administrativos (Câmara Técnica)
-- Tabelas próprias: não se misturam com processos judiciais nem com os
-- medicamentos/dispensações da Farmácia Judicial. O paciente é a Pessoa Central.

CREATE TABLE "rota_processos" (
    "id" SERIAL NOT NULL,
    "pessoa_cpf" VARCHAR(11) NOT NULL,
    "numero_processo" VARCHAR(100) NOT NULL,
    "numero_pasta" VARCHAR(50) NOT NULL,
    "demanda" VARCHAR(20) NOT NULL,
    "diagnostico" VARCHAR(500) NOT NULL,
    "entrega_dias" INTEGER NOT NULL,
    "rota" VARCHAR(1) NOT NULL,
    "bairro" VARCHAR(120) NOT NULL,
    "criado_por" VARCHAR(11),
    "atualizado_por" VARCHAR(11),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rota_processos_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "rota_insumos" (
    "id" SERIAL NOT NULL,
    "rota_id" INTEGER NOT NULL,
    "nome" VARCHAR(150) NOT NULL,
    "quantidade" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rota_insumos_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "idx_rota_pessoa" ON "rota_processos"("pessoa_cpf");
CREATE INDEX "idx_rota_letra" ON "rota_processos"("rota");
CREATE INDEX "idx_rota_cadastro" ON "rota_processos"("created_at");
CREATE INDEX "idx_rota_insumo_rota" ON "rota_insumos"("rota_id");

ALTER TABLE "rota_processos"
  ADD CONSTRAINT "fk_rota_pessoa" FOREIGN KEY ("pessoa_cpf")
  REFERENCES "pessoa"("cpf") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "rota_insumos"
  ADD CONSTRAINT "fk_rota_insumo_rota" FOREIGN KEY ("rota_id")
  REFERENCES "rota_processos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Entrega entre 1 e 20 dias úteis; rota de A a Z; demanda do domínio.
ALTER TABLE "rota_processos"
  ADD CONSTRAINT "ck_rota_entrega" CHECK ("entrega_dias" BETWEEN 1 AND 20),
  ADD CONSTRAINT "ck_rota_letra" CHECK ("rota" ~ '^[A-Z]$'),
  ADD CONSTRAINT "ck_rota_demanda" CHECK ("demanda" IN ('ADMINISTRATIVO', 'JUDICIAL'));

ALTER TABLE "rota_insumos"
  ADD CONSTRAINT "ck_rota_insumo_qtd" CHECK ("quantidade" > 0);
