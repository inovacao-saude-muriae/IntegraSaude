-- Valor financeiro EFETIVO do pedido (histórico importado ou valor congelado na
-- liberação). NULL = pedido sem valor próprio: o sistema continua usando
-- `regula_procedimentos.valor`, como antes. Nenhum valor existente é alterado.
ALTER TABLE public.regula_pedidos_exames
  ADD COLUMN IF NOT EXISTS valor NUMERIC(12, 2);

COMMENT ON COLUMN public.regula_pedidos_exames.valor IS
  'Valor financeiro efetivo do pedido. NULL = usar regula_procedimentos.valor.';

-- Só aceita valor não negativo quando informado.
ALTER TABLE public.regula_pedidos_exames
  DROP CONSTRAINT IF EXISTS chk_pedidos_valor;
ALTER TABLE public.regula_pedidos_exames
  ADD CONSTRAINT chk_pedidos_valor CHECK (valor IS NULL OR valor >= 0);
