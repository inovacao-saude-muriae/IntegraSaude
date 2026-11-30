-- Financeiro separado por Tipo de Exame (categoria financeira).
-- `tipo_exame_id` NULL = registro legado/global, mantido como está: nenhum
-- valor existente é redistribuído entre categorias.
ALTER TABLE public.regula_cotas_financeiras
  ADD COLUMN IF NOT EXISTS tipo_exame_id INTEGER;

ALTER TABLE public.regula_planejamento_cidade
  ADD COLUMN IF NOT EXISTS tipo_exame_id INTEGER;

ALTER TABLE public.regula_cotas_financeiras
  DROP CONSTRAINT IF EXISTS fk_cotas_tipo_exame;
ALTER TABLE public.regula_cotas_financeiras
  ADD CONSTRAINT fk_cotas_tipo_exame FOREIGN KEY (tipo_exame_id)
  REFERENCES public.regula_tipo_exame (id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE public.regula_planejamento_cidade
  DROP CONSTRAINT IF EXISTS fk_planejamento_tipo_exame;
ALTER TABLE public.regula_planejamento_cidade
  ADD CONSTRAINT fk_planejamento_tipo_exame FOREIGN KEY (tipo_exame_id)
  REFERENCES public.regula_tipo_exame (id) ON UPDATE CASCADE ON DELETE RESTRICT;

-- Unicidade passa a considerar a categoria. NULLS NOT DISTINCT preserva a
-- unicidade dos registros legados (sem categoria).
DROP INDEX IF EXISTS public.idx_cota_competencia_unica;
CREATE UNIQUE INDEX idx_cota_competencia_unica
  ON public.regula_cotas_financeiras (tipo_exame_id, tipo_cota, mes, ano) NULLS NOT DISTINCT;

DROP INDEX IF EXISTS public.idx_planejamento_cidade_competencia;
CREATE UNIQUE INDEX idx_planejamento_cidade_competencia
  ON public.regula_planejamento_cidade (tipo_exame_id, cidade, ano, mes) NULLS NOT DISTINCT;

CREATE INDEX IF NOT EXISTS idx_cotas_tipo_exame ON public.regula_cotas_financeiras (tipo_exame_id);
CREATE INDEX IF NOT EXISTS idx_planejamento_tipo_exame ON public.regula_planejamento_cidade (tipo_exame_id);

COMMENT ON COLUMN public.regula_cotas_financeiras.tipo_exame_id IS
  'Tipo de Exame (categoria financeira). NULL = registro legado sem categoria.';
COMMENT ON COLUMN public.regula_planejamento_cidade.tipo_exame_id IS
  'Tipo de Exame (categoria financeira). NULL = registro legado sem categoria.';
