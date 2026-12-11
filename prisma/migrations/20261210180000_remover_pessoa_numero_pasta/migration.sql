-- ═══════════════════════════════════════════════════════════════════════════
-- REMOÇÃO DA COLUNA LEGADA `pessoa.numero_pasta`
-- ─────────────────────────────────────────────────────────────────────────
-- A pasta passou a pertencer à pessoa DENTRO de cada módulo:
--   Farmácia Judicial       → farmacia_pacientes.numero_pasta
--   Processos Judiciais     → processos_pastas.numero
--   Processos Administrativos → rota_pastas.numero
--
-- Antes de remover, a migração verifica se há valor legado sem pasta
-- correspondente nos Processos Judiciais. Divergência INTERROMPE a migração,
-- sem apagar nada: o dado precisa ser decidido, não descartado.
-- ═══════════════════════════════════════════════════════════════════════════

DO $$
DECLARE
  v_orfaos INTEGER;
  v_exemplo TEXT;
BEGIN
  SELECT count(*) INTO v_orfaos
    FROM pessoa p
   WHERE p.numero_pasta IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM processos_pastas pp
        WHERE pp.pessoa_cpf = p.cpf
          AND pp.numero = p.numero_pasta
     );

  IF v_orfaos > 0 THEN
    SELECT string_agg(p.cpf || ' (' || p.numero_pasta || ')', ', ')
      INTO v_exemplo
      FROM (
        SELECT cpf, numero_pasta
          FROM pessoa p
         WHERE p.numero_pasta IS NOT NULL
           AND NOT EXISTS (
             SELECT 1 FROM processos_pastas pp
              WHERE pp.pessoa_cpf = p.cpf
                AND pp.numero = p.numero_pasta
           )
         ORDER BY cpf
         LIMIT 10
      ) p;

    RAISE EXCEPTION
      'Migração interrompida: % pessoa(s) com numero_pasta legado sem pasta nos Processos Judiciais. Nada foi apagado. Exemplos: %',
      v_orfaos, v_exemplo;
  END IF;
END $$;

-- Índice de unicidade da coluna legada.
DROP INDEX IF EXISTS "uq_pessoa_numero_pasta";

-- Coluna legada.
ALTER TABLE "pessoa" DROP COLUMN IF EXISTS "numero_pasta";
