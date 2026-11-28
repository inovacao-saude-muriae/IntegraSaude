-- Unicidade do catálogo de medicamentos: NOME + CONCENTRAÇÃO.
-- Tipo de apresentação e volume do frasco NÃO entram na chave.
-- Concentração vazia também participa: dois registros com o mesmo nome e
-- concentração vazia são duplicados.
-- Antes de criar o índice, verifica conflitos e ABORTA a migração sem
-- excluir, mesclar ou alterar nenhum registro.

DO $$
DECLARE
  conflitos INTEGER;
  detalhe  TEXT;
BEGIN
  SELECT count(*), string_agg(nome_norm || ' [' || dos_norm || '] → ' || ids, '; ')
    INTO conflitos, detalhe
  FROM (
    SELECT upper(regexp_replace(btrim(nome), '\s+', ' ', 'g')) AS nome_norm,
           upper(regexp_replace(btrim(coalesce(dosagem, '')), '\s+', ' ', 'g')) AS dos_norm,
           string_agg(id::text, ', ' ORDER BY id) AS ids
    FROM public.farmacia_medicamentos
    GROUP BY 1, 2
    HAVING count(*) > 1
  ) t;

  IF conflitos > 0 THEN
    RAISE EXCEPTION
      'Existem % combinação(ões) nome+concentração duplicada(s) em farmacia_medicamentos. Resolva antes de aplicar a restrição: %',
      conflitos, detalhe;
  END IF;
END $$;

-- Índice único funcional: nome em caixa alta, espaços normalizados e
-- concentração normalizada (vazia quando nula).
CREATE UNIQUE INDEX IF NOT EXISTS uq_farmacia_medicamentos_nome_concentracao
  ON public.farmacia_medicamentos (
    upper(regexp_replace(btrim(nome), '\s+', ' ', 'g')),
    upper(regexp_replace(btrim(coalesce(dosagem, '')), '\s+', ' ', 'g'))
  );
