-- ═══════════════════════════════════════════════════════════════════════════
-- IntegraSaúde — PRIVILÉGIOS PADRÃO PARA OBJETOS CRIADOS PELO USUÁRIO DE MIGRAÇÃO
-- ─────────────────────────────────────────────────────────────────────────
-- Por que existe: sem ALTER DEFAULT PRIVILEGES, toda tabela criada por uma
-- migração nasce SEM ACL — e a aplicação (usuário `*_app`) recebe
-- "permission denied" na primeira leitura. Foi o que aconteceu com
-- `farmacia_baixas_estoque` (migração 20261222120000_farmacia_gestao_estoque).
--
-- O que faz: os objetos FUTUROS criados pelo usuário de migração no schema
-- `public` passam a herdar o acesso de DML que a aplicação já exerce.
-- Não toca em objeto existente, não altera migração, não mexe em checksum
-- nem em `_prisma_migrations`.
--
-- Escopo e limites (decididos com o usuário):
--   • TABELAS — SELECT, INSERT, UPDATE, DELETE. Sem TRUNCATE, REFERENCES,
--     TRIGGER, sem DDL. A aplicação continua sem criar/alterar objetos.
--   • SEQUÊNCIAS — USAGE (nextval) + SELECT. SEM UPDATE (setval): não há
--     necessidade comprovada; a aplicação nunca reposiciona sequência.
--   • AUDITORIA E HISTÓRICOS — não recebem DELETE (ver bloco abaixo).
--
-- Execute UMA vez por ambiente, conectado como o usuário de MIGRAÇÃO
-- (é ele o dono dos objetos; `FOR ROLE` precisa ser quem cria). Idempotente.
--
-- Parâmetros:
--   -v usuario_app=integrasaude_app           (usuário da aplicação)
--   -v usuario_migracao=integrasaude_migracao (dono dos objetos)
--   -v usuario_leitura=integrasaude_leitura   (opcional; só se o papel existir)
-- ═══════════════════════════════════════════════════════════════════════════

\set ON_ERROR_STOP on

\if :{?usuario_app}
\else
  \echo 'Informe o usuário da aplicação: -v usuario_app=integrasaude_app'
  \quit 1
\endif

\if :{?usuario_migracao}
\else
  \echo 'Informe o usuário de migração: -v usuario_migracao=integrasaude_migracao'
  \quit 1
\endif

-- ── Tabelas: o mesmo DML que a aplicação já exerce nas tabelas existentes ──
-- SELECT/INSERT/UPDATE/DELETE — sem TRUNCATE, sem REFERENCES, sem TRIGGER.
ALTER DEFAULT PRIVILEGES FOR ROLE :"usuario_migracao" IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"usuario_app";

-- ── Sequências: USAGE (nextval) + SELECT ───────────────────────────────────
-- SEM UPDATE (setval): não há necessidade comprovada — a aplicação nunca
-- reposiciona sequência; quem define o saldo é o INSERT/INSERT ... RETURNING.
ALTER DEFAULT PRIVILEGES FOR ROLE :"usuario_migracao" IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO :"usuario_app";

-- ── Leitura (quando o papel existir no ambiente) ───────────────────────────
-- `integrasaude_leitura` não existe no DEV nem no TEST hoje; o bloco só roda
-- se o papel tiver sido criado (procedimento `separarUsuarios.sql`).
\if :{?usuario_leitura}
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'usuario_leitura') THEN
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT SELECT ON TABLES TO %I',
      :'usuario_migracao', :'usuario_leitura');
  END IF;
END
$$;
\else
\echo 'Sem -v usuario_leitura: papel de leitura não configurado neste ambiente.'
\endif

-- ── Auditoria e históricos de movimentação: sem DELETE ─────────────────────
-- ALTER DEFAULT PRIVILEGES não distingue nome de tabela, então a regra é
-- aplicada POR OBJETO no momento em que ele é criado (ou depois, por REVOKE).
-- A lista abaixo é a revisada no DEV/TEST em 23/12/2026:
--
--   audit_logs                 — INSERT, SELECT, UPDATE (a consolidação de
--                                NEGAR repetidos em src/lib/auth.js faz UPDATE)
--   auditoria_unificacoes      — INSERT, SELECT, UPDATE
--   regula_pedidos_historico   — INSERT, SELECT, UPDATE
--   farmacia_baixas_estoque    — INSERT, SELECT   (movimentação imutável)
--   farmacia_ajustes_estoque   — INSERT, SELECT   (movimentação imutável)
--
-- Procedimento ao criar uma tabela de auditoria/histórico nova:
--   REVOKE DELETE ON TABLE public.<tabela> FROM :"usuario_app";
--   (e, se a tabela for imutável, REVOKE UPDATE também)
-- Nada além disso é necessário: o DEFAULT PRIVILEGE já concedeu o DML comum.

-- ── A aplicação não cria objetos no schema ─────────────────────────────────
REVOKE CREATE ON SCHEMA public FROM :"usuario_app";
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

\echo ''
\echo '── Privilégios padrão configurados ──'
SELECT r.rolname AS dono,
       d.defaclobjtype AS objeto,
       a.grantee::regrole AS beneficiario,
       a.privilege_type AS privilegio
FROM pg_default_acl d
JOIN pg_roles r ON r.oid = d.defaclrole
CROSS JOIN LATERAL aclexplode(d.defaclacl) a
WHERE r.rolname = :'usuario_migracao'
ORDER BY objeto, beneficiario, privilegio;
