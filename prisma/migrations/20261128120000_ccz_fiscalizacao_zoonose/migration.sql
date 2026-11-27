-- Ficha de Fiscalização (CCZ > Zoonoses): fiscalização de zoonose informada
-- livremente pelo profissional, em tabela PRÓPRIA (não se mistura com
-- ccz_leishmaniose nem com ccz_esporotricose).

CREATE TABLE "ccz_fiscalizacoes" (
    "id" VARCHAR(50) NOT NULL,
    "zoonose" VARCHAR(120) NOT NULL,
    "animal_id" VARCHAR(50) NOT NULL,
    "pessoa_cpf" VARCHAR(11),
    "data_fiscalizacao" DATE NOT NULL,
    "responsavel_cpf" VARCHAR(11) NOT NULL,
    "responsavel_nome" VARCHAR(150) NOT NULL,
    "responsavel_cargo" VARCHAR(150),
    "tutor_nome" VARCHAR(150),
    "tutor_cpf" VARCHAR(14),
    "tutor_endereco" VARCHAR(400),
    "tutor_telefone" VARCHAR(30),
    "tutor_bairro" VARCHAR(100),
    "animal_nome" VARCHAR(100),
    "animal_especie" VARCHAR(50),
    "animal_sexo" VARCHAR(20),
    "animal_idade" VARCHAR(50),
    "animal_raca_pelagem" VARCHAR(100),
    "animal_identificacao" VARCHAR(20),
    "apresenta_lesoes" VARCHAR(20),
    "quais_lesoes" TEXT,
    "em_tratamento" VARCHAR(20),
    "tratamento_inicio" DATE,
    "profissional_ref" VARCHAR(200),
    "medicamentos" TEXT,
    "posologia_correta" VARCHAR(20),
    "interrupcao" VARCHAR(20),
    "interrupcao_motivo" TEXT,
    "retorno_veterinario" VARCHAR(20),
    "retorno_data" DATE,
    "coleira_repelente" VARCHAR(20),
    "coleira_troca" VARCHAR(100),
    "produtos_higiene" TEXT,
    "frequencia_higiene" VARCHAR(100),
    "acesso_area_rural" VARCHAR(20),
    "deslocamento" VARCHAR(20),
    "deslocamento_quando" VARCHAR(150),
    "outros_animais" VARCHAR(20),
    "outros_animais_desc" TEXT,
    "outros_com_lesoes" VARCHAR(20),
    "outros_com_lesoes_desc" TEXT,
    "pessoas_com_lesoes" VARCHAR(20),
    "pessoas_com_lesoes_desc" TEXT,
    "pessoas_orientadas" VARCHAR(20),
    "pessoas_orientadas_desc" TEXT,
    "condicoes_sanitarias" VARCHAR(20),
    "condicoes_obs" TEXT,
    "risco_disseminacao" VARCHAR(20),
    "risco_saude_publica" VARCHAR(20),
    "risco_descricao" TEXT,
    "orient_zoonose" VARCHAR(20),
    "orient_tratamento" VARCHAR(20),
    "orient_coleira" VARCHAR(20),
    "orient_novas_lesoes" VARCHAR(20),
    "orient_obrigacoes" VARCHAR(20),
    "comprometimento" VARCHAR(20),
    "conduta_tutor" VARCHAR(30),
    "situacao_geral" VARCHAR(80),
    "enc_acompanhamento" BOOLEAN NOT NULL DEFAULT false,
    "enc_notificacao" BOOLEAN NOT NULL DEFAULT false,
    "enc_ministerio_publico" BOOLEAN NOT NULL DEFAULT false,
    "enc_outras_medidas" BOOLEAN NOT NULL DEFAULT false,
    "enc_outras_descricao" TEXT,
    "coordenador_nome" VARCHAR(150),
    "coordenador_cargo" VARCHAR(150),
    "situacao_caso" VARCHAR(20) NOT NULL DEFAULT 'EM_ACOMPANHAMENTO',
    "desfecho" VARCHAR(20),
    "data_encerramento" DATE,
    "justificativa_encerramento" TEXT,
    "encerrado_por_cpf" VARCHAR(11),
    "encerrado_por_nome" VARCHAR(150),
    "encerrado_em" TIMESTAMPTZ(6),
    "criado_por" VARCHAR(11),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "ccz_fiscalizacoes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ccz_fiscalizacoes_equipe" (
    "id" VARCHAR(50) NOT NULL,
    "fiscalizacao_id" VARCHAR(50) NOT NULL,
    "ordem" INTEGER NOT NULL DEFAULT 0,
    "nome" VARCHAR(150) NOT NULL,
    "cargo" VARCHAR(150),
    "usuario_cpf" VARCHAR(11),
    "nao_removivel" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "ccz_fiscalizacoes_equipe_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ccz_fiscalizacoes_veterinarios" (
    "id" VARCHAR(50) NOT NULL,
    "fiscalizacao_id" VARCHAR(50) NOT NULL,
    "ordem" INTEGER NOT NULL DEFAULT 0,
    "nome" VARCHAR(150) NOT NULL,
    "registro" VARCHAR(50),
    "cargo" VARCHAR(150),
    "principal" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "ccz_fiscalizacoes_veterinarios_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "idx_fiscalizacao_animal" ON "ccz_fiscalizacoes"("animal_id");
CREATE INDEX "idx_fiscalizacao_data" ON "ccz_fiscalizacoes"("data_fiscalizacao");
CREATE INDEX "idx_fiscalizacao_zoonose" ON "ccz_fiscalizacoes"("zoonose");
CREATE INDEX "idx_fiscalizacao_equipe" ON "ccz_fiscalizacoes_equipe"("fiscalizacao_id");
CREATE INDEX "idx_fiscalizacao_vet" ON "ccz_fiscalizacoes_veterinarios"("fiscalizacao_id");

ALTER TABLE "ccz_fiscalizacoes"
  ADD CONSTRAINT "ccz_fiscalizacoes_animal_id_fkey" FOREIGN KEY ("animal_id")
  REFERENCES "ccz_animais"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ccz_fiscalizacoes_equipe"
  ADD CONSTRAINT "ccz_fiscalizacoes_equipe_fiscalizacao_id_fkey" FOREIGN KEY ("fiscalizacao_id")
  REFERENCES "ccz_fiscalizacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ccz_fiscalizacoes_veterinarios"
  ADD CONSTRAINT "ccz_fiscalizacoes_veterinarios_fiscalizacao_id_fkey" FOREIGN KEY ("fiscalizacao_id")
  REFERENCES "ccz_fiscalizacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
