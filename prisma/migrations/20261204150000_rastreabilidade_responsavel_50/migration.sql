-- ─────────────────────────────────────────────────────────────────────────────
-- Rastreabilidade do responsável técnico (11 → 50)
-- ─────────────────────────────────────────────────────────────────────────────
-- `responsavel_cpf` guarda o identificador INTERNO do usuário (`users.id`), que
-- para a conta técnica é o login institucional ("admin.sistema", 13 caracteres)
-- e não um CPF. Sem o alargamento, toda gravação feita pela conta técnica falha
-- com "value too long for type character varying(11)".
-- Nenhum valor é reescrito: apenas o limite de tamanho muda. Sem FK — são
-- referências históricas.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE "ccz_fiscalizacoes"  ALTER COLUMN "responsavel_cpf" TYPE VARCHAR(50);
ALTER TABLE "ccz_leishmaniose"   ALTER COLUMN "responsavel_cpf" TYPE VARCHAR(50);
