-- ═══════════════════════════════════════════════════════════════════════════
-- Integridade final da esporotricose
-- ─────────────────────────────────────────────────────────────────────────
-- 1) Relatórios de visita: a FK ccz_esporotricose_relatorios.visita_id →
--    ccz_esporotricose_visitas usava ON DELETE CASCADE, apagando o relatório
--    junto com a visita. Passa a ON DELETE RESTRICT: excluir uma visita com
--    relatório falha no banco. ON UPDATE CASCADE é preservado.
--
--    Fluxos legítimos conferidos:
--    - exclusão de visita pelo salvamento: só visita marcada com `remover` e
--      já validada na aplicação como SEM relatório;
--    - exclusão do registro principal: continua removendo as visitas em
--      cascata (FK visitas → ccz_esporotricose permanece CASCADE) e, com ela,
--      os relatórios. Nenhum fluxo depende da cascata visita → relatório.
--
-- 2) animal_id obrigatório em ccz_esporotricose: o schema Prisma já declara a
--    coluna como obrigatória e o cadastro do caso exige animal. Sem valor
--    padrão, sem preenchimento automático e sem exclusão de registros: a
--    instrução falha se existir qualquer NULL.
--
--    ccz_denuncias NÃO entra aqui: a denúncia aceita animal não identificado
--    (a interface tem "Limpar" e a action grava `animalId || null`). A coluna
--    permanece NULLABLE, com ON DELETE RESTRICT quando houver vínculo.
--
-- Execução atômica, com limites de espera para não ficar presa em locks.
-- Nenhum dado é apagado e nenhuma outra cascata é tocada.
-- ═══════════════════════════════════════════════════════════════════════════

BEGIN;

SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '120s';

-- 1) CASCADE → RESTRICT (preserva ON UPDATE CASCADE)
ALTER TABLE "ccz_esporotricose_relatorios"
  DROP CONSTRAINT IF EXISTS "ccz_esporotricose_relatorios_visita_id_fkey",
  ADD CONSTRAINT "ccz_esporotricose_relatorios_visita_id_fkey"
    FOREIGN KEY ("visita_id") REFERENCES "ccz_esporotricose_visitas"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- 2) animal_id obrigatório apenas na esporotricose (sem DEFAULT, sem backfill)
ALTER TABLE "ccz_esporotricose"
  ALTER COLUMN "animal_id" SET NOT NULL;

COMMIT;
