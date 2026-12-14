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
ALTER TABLE "processos_judiciais" ALTER COLUMN "criado_por"         TYPE VARCHAR(50);
ALTER TABLE "processos_judiciais" ALTER COLUMN "atualizado_por"     TYPE VARCHAR(50);
ALTER TABLE "processos_bloqueios" ALTER COLUMN "criado_por"         TYPE VARCHAR(50);

ALTER TABLE "regula_pedidos_historico" ALTER COLUMN "usuario_cpf"   TYPE VARCHAR(50);

-- ─────────────────────────────────────────────────────────────────────────────
-- NOTA (correção de histórico): as quatro colunas de `ccz_fichas_grs` e
-- `rota_processos` foram MOVIDAS para a migração
-- `20261210190000_rastreabilidade_tabelas_tardias`, porque estas tabelas só
-- são criadas por migrações POSTERIORES a esta (`20261128160000_ccz_ficha_grs`
-- e `20261129120000_rota_processos_administrativos`). Mantê-las aqui quebrava
-- qualquer instalação limpa com `42P01 relation does not exist`.
-- O resultado final é o mesmo: as quatro colunas terminam em VARCHAR(50).
-- ─────────────────────────────────────────────────────────────────────────────
