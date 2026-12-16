-- ═══════════════════════════════════════════════════════════════════════════
-- IntegraSaúde — SEPARAÇÃO DE USUÁRIOS DO BANCO
-- ─────────────────────────────────────────────────────────────────────────
-- Três usuários com papéis distintos, em vez de um superusuário fazendo tudo:
--
--   integrasaude_app       — a aplicação. DML nas tabelas. NÃO faz DDL,
--                            não cria banco, não cria usuário, não é super.
--   integrasaude_migracao  — o procedimento de migração. Faz DDL, é DONO do
--                            banco e das tabelas. NÃO é superusuário.
--   (administração)        — usuário de bootstrap do container, usado só para
--                            criar os dois acima e rotinas de manutenção.
--
-- O script é dividido em dois papéis porque cada um só pode fazer a sua parte:
--
--   ETAPA 1 — como ADMINISTRADOR: cria os usuários e transfere a posse do
--             banco. É o único passo que precisa de CREATEROLE.
--   ETAPA 2 — como integrasaude_migracao (dono): concede os privilégios de
--             dados. Precisa ser o dono para o ALTER DEFAULT PRIVILEGES valer
--             para as tabelas que ele mesmo criou.
--
-- Idempotente: pode ser executado mais de uma vez. Não altera dados.
-- As senhas NÃO ficam neste arquivo: vêm de `-v` na linha de comando.
--
-- Procedimento completo em docs/BACKUP_E_RECUPERACAO.md.
-- ═══════════════════════════════════════════════════════════════════════════

\set ON_ERROR_STOP on

\if :{?etapa2}
\else
  \if :{?etapa}
  \else
    \echo 'Informe a etapa: -v etapa=1 (administrador) ou -v etapa2=1 (migracao)'
    \quit 1
  \endif
\endif

-- ═══════════════════════════════════════════════════════════════════════════
-- ETAPA 1 — ADMINISTRADOR
-- ═══════════════════════════════════════════════════════════════════════════
\if :etapa

-- ── Papéis de privilégio (sem LOGIN: são grupos) ───────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'integrasaude_leitura') THEN
    CREATE ROLE integrasaude_leitura NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'integrasaude_dml') THEN
    CREATE ROLE integrasaude_dml NOLOGIN;
  END IF;
END
$$;

-- ── Usuários de login (sem senha; a senha vem na etapa 1b) ─────────────────
SELECT CASE
         WHEN :'senha_app' = '' THEN
           (SELECT 1 FROM (SELECT 'senha_app não informada: use -v senha_app=...'::text AS erro) x WHERE false)
         ELSE 1
       END AS senha_app_ok \gset

SELECT CASE
         WHEN :'senha_migracao' = '' THEN
           (SELECT 1 FROM (SELECT 'senha_migracao não informada: use -v senha_migracao=...'::text AS erro) x WHERE false)
         ELSE 1
       END AS senha_migracao_ok \gset

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'integrasaude_app') THEN
    CREATE ROLE integrasaude_app LOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'integrasaude_migracao') THEN
    CREATE ROLE integrasaude_migracao LOGIN;
  END IF;
END
$$;

ALTER ROLE integrasaude_app LOGIN PASSWORD :'senha_app';
ALTER ROLE integrasaude_migracao LOGIN PASSWORD :'senha_migracao';

-- Nem a aplicação nem a migração administram o cluster.
ALTER ROLE integrasaude_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE integrasaude_migracao NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

GRANT integrasaude_leitura TO integrasaude_dml;
GRANT integrasaude_dml TO integrasaude_app;

-- ── Posse do banco e do schema ─────────────────────────────────────────────
-- O usuário de migração vira dono: pode criar e alterar tabelas e continua
-- sem privilégios de cluster.
ALTER DATABASE :DBNAME OWNER TO integrasaude_migracao;
ALTER SCHEMA public OWNER TO integrasaude_migracao;

\echo ''
\echo '── Etapa 1 concluída ──'
SELECT rolname AS usuario, rolsuper AS super, rolcreatedb AS cria_banco,
       rolcreaterole AS cria_usuario, rolcanlogin AS pode_logar
FROM pg_roles
WHERE rolname IN ('integrasaude_app', 'integrasaude_migracao', 'integrasaude_leitura', 'integrasaude_dml')
ORDER BY rolname;

\echo 'Agora aplique as migrações e execute a etapa 2 como integrasaude_migracao.'

\endif

-- ═══════════════════════════════════════════════════════════════════════════
-- ETAPA 2 — INTEGRASAUDE_MIGRACAO (dono das tabelas)
-- ═══════════════════════════════════════════════════════════════════════════
\if :{?etapa2}

-- Leitura: tudo do schema público.
GRANT USAGE ON SCHEMA public TO integrasaude_leitura;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO integrasaude_leitura;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO integrasaude_leitura;

-- Escrita: leitura + DML. Sem DDL. (A concessão do papel em si é feita
-- na etapa 1: só quem tem ADMIN OPTION no papel pode concedê-lo.)
GRANT INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO integrasaude_dml;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO integrasaude_dml;

-- Objetos futuros herdam os mesmos privilégios. Vale para o que o usuário
-- ATUAL criar: por isso esta etapa roda como o dono das tabelas.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO integrasaude_leitura;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT INSERT, UPDATE, DELETE ON TABLES TO integrasaude_dml;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO integrasaude_dml;

-- A aplicação não cria objetos no schema.
REVOKE CREATE ON SCHEMA public FROM integrasaude_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

\echo ''
\echo '── Etapa 2 concluída ──'
SELECT count(*) AS tabelas_com_leitura
FROM information_schema.table_privileges
WHERE grantee = 'integrasaude_dml' AND privilege_type = 'SELECT';

\endif
