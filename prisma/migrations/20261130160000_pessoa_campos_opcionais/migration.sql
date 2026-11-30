-- Pessoa Central: somente o CPF é obrigatório. Nome, sexo, nascimento, nome da
-- mãe e telefone passam a aceitar NULL (importação de planilha com campos
-- vazios). Nenhum registro existente é alterado.
ALTER TABLE public.pessoa ALTER COLUMN nome_completo DROP NOT NULL;
ALTER TABLE public.pessoa ALTER COLUMN sexo DROP NOT NULL;
ALTER TABLE public.pessoa ALTER COLUMN data_nascimento DROP NOT NULL;
ALTER TABLE public.pessoa ALTER COLUMN nome_mae DROP NOT NULL;
ALTER TABLE public.pessoa ALTER COLUMN telefone DROP NOT NULL;

COMMENT ON COLUMN public.pessoa.nome_completo IS 'NULL = não informado na importação.';
COMMENT ON COLUMN public.pessoa.data_nascimento IS 'NULL = não informada na importação.';
