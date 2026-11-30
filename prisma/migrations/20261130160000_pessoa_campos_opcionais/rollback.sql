-- Reversão: preenche os ausentes com marcadores vazios antes de exigir NOT NULL.
UPDATE public.pessoa SET nome_completo = '' WHERE nome_completo IS NULL;
UPDATE public.pessoa SET sexo = 'Masculino' WHERE sexo IS NULL;
UPDATE public.pessoa SET data_nascimento = DATE '1900-01-01' WHERE data_nascimento IS NULL;
UPDATE public.pessoa SET nome_mae = '' WHERE nome_mae IS NULL;
UPDATE public.pessoa SET telefone = '' WHERE telefone IS NULL;
ALTER TABLE public.pessoa ALTER COLUMN nome_completo SET NOT NULL;
ALTER TABLE public.pessoa ALTER COLUMN sexo SET NOT NULL;
ALTER TABLE public.pessoa ALTER COLUMN data_nascimento SET NOT NULL;
ALTER TABLE public.pessoa ALTER COLUMN nome_mae SET NOT NULL;
ALTER TABLE public.pessoa ALTER COLUMN telefone SET NOT NULL;
