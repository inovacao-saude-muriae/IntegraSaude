ALTER TABLE public.regula_pedidos_exames DROP CONSTRAINT IF EXISTS chk_pedidos_valor;
ALTER TABLE public.regula_pedidos_exames DROP COLUMN IF EXISTS valor;
