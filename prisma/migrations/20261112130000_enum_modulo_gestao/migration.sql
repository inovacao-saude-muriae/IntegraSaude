-- ═══════════════════════════════════════════════════════════════════════════
-- Enum ModuloAcesso: acrescenta o valor 'GESTAO'
-- ─────────────────────────────────────────────────────────────────────────
-- O valor 'GESTAO' passou a ser usado pela migração
-- 20261112140000_gestao_geral_gestor, mas nunca foi criado por migração:
-- no banco de desenvolvimento ele foi adicionado manualmente, e a migração
-- seguinte apenas registrou a nota de que ele "já existia".
--
-- Resultado: em um banco NOVO (instalação em VPS), `prisma migrate deploy`
-- falhava em 20261112140000 com
--   invalid input value for enum "ModuloAcesso": "GESTAO".
--
-- Esta migração fecha a lacuna. É idempotente e roda antes daquela.
-- PostgreSQL 12+ aceita ADD VALUE em transação desde que o valor não seja
-- consumido na mesma transação — é exatamente o caso aqui.
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TYPE "ModuloAcesso" ADD VALUE IF NOT EXISTS 'GESTAO';
