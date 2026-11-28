ALTER TABLE public.farmacia_medicamentos
  DROP CONSTRAINT IF EXISTS chk_farmacia_medicamentos_volume_frasco;
ALTER TABLE public.farmacia_medicamentos
  DROP COLUMN IF EXISTS volume_frasco_ml;
