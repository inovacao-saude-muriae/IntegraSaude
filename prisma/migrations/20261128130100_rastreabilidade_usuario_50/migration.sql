-- ─────────────────────────────────────────────────────────────────────────────
-- Alargamento das colunas de rastreabilidade de usuário (11 → 50)
-- ─────────────────────────────────────────────────────────────────────────────
-- As colunas abaixo guardam o identificador INTERNO do usuário (`users.id`),
-- que para a conta técnica é o login institucional. Nenhum valor é reescrito:
-- apenas o limite de tamanho muda. Sem FK — são referências históricas.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE "ccz_leishmaniose"        ALTER COLUMN "encerrado_por_cpf" TYPE VARCHAR(50);
ALTER TABLE "ccz_leishmaniose"        ALTER COLUMN "criado_por"         TYPE VARCHAR(50);
ALTER TABLE "ccz_leishmaniose_equipe" ALTER COLUMN "usuario_cpf"        TYPE VARCHAR(50);

ALTER TABLE "ccz_fiscalizacoes"        ALTER COLUMN "encerrado_por_cpf" TYPE VARCHAR(50);
ALTER TABLE "ccz_fiscalizacoes"        ALTER COLUMN "criado_por"         TYPE VARCHAR(50);
ALTER TABLE "ccz_fiscalizacoes_equipe" ALTER COLUMN "usuario_cpf"        TYPE VARCHAR(50);

ALTER TABLE "ccz_esporotricose"   ALTER COLUMN "encerrado_por_cpf" TYPE VARCHAR(50);
ALTER TABLE "ccz_fichas_grs"       ALTER COLUMN "criado_por"         TYPE VARCHAR(50);
ALTER TABLE "ccz_fichas_grs"       ALTER COLUMN "responsavel_cpf"    TYPE VARCHAR(50);

ALTER TABLE "processos_judiciais" ALTER COLUMN "criado_por"         TYPE VARCHAR(50);
ALTER TABLE "processos_judiciais" ALTER COLUMN "atualizado_por"     TYPE VARCHAR(50);
ALTER TABLE "processos_bloqueios" ALTER COLUMN "criado_por"         TYPE VARCHAR(50);

ALTER TABLE "regula_pedidos_historico" ALTER COLUMN "usuario_cpf"   TYPE VARCHAR(50);

ALTER TABLE "rota_processos"      ALTER COLUMN "criado_por"         TYPE VARCHAR(50);
ALTER TABLE "rota_processos"      ALTER COLUMN "atualizado_por"     TYPE VARCHAR(50);
