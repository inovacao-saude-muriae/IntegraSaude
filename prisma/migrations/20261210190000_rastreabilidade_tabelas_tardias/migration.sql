-- ─────────────────────────────────────────────────────────────────────────────
-- Rastreabilidade (11 → 50) das tabelas criadas DEPOIS da migração
-- `20261128130100_rastreabilidade_usuario_50`
-- ─────────────────────────────────────────────────────────────────────────────
-- As quatro colunas abaixo estavam naquela migração, mas suas tabelas só são
-- criadas posteriormente, o que quebrava instalações limpas com
-- `42P01 relation does not exist`. Foram movidas para cá, depois da criação.
--
-- `responsavel_cpf` e `criado_por`/`atualizado_por` guardam o identificador
-- interno do usuário (`users.id`), que para a conta técnica é o login
-- institucional. Nenhum valor é reescrito: apenas o limite de tamanho muda.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE "ccz_fichas_grs" ALTER COLUMN "criado_por"      TYPE VARCHAR(50);
ALTER TABLE "ccz_fichas_grs" ALTER COLUMN "responsavel_cpf" TYPE VARCHAR(50);

ALTER TABLE "rota_processos" ALTER COLUMN "criado_por"      TYPE VARCHAR(50);
ALTER TABLE "rota_processos" ALTER COLUMN "atualizado_por"  TYPE VARCHAR(50);
