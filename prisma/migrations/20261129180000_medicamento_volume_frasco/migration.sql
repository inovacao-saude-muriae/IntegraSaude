-- Volume do frasco (mL) para medicamentos do tipo "Frasco".
-- Campo OPCIONAL e separado da concentração (`dosagem`): um medicamento
-- "Dipirona 500 mg" em frasco de 100 mL tem as duas informações.
-- NULL = volume ainda não informado (registros legados e importações).
ALTER TABLE public.farmacia_medicamentos
  ADD COLUMN IF NOT EXISTS volume_frasco_ml INTEGER;

-- Só aceita inteiro positivo quando informado.
ALTER TABLE public.farmacia_medicamentos
  DROP CONSTRAINT IF EXISTS chk_farmacia_medicamentos_volume_frasco;
ALTER TABLE public.farmacia_medicamentos
  ADD CONSTRAINT chk_farmacia_medicamentos_volume_frasco
  CHECK (volume_frasco_ml IS NULL OR volume_frasco_ml > 0);

COMMENT ON COLUMN public.farmacia_medicamentos.volume_frasco_ml IS
  'Volume do frasco em mL (tipo Frasco). NULL = pendente de complementação cadastral.';
