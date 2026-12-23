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

-- Leitura: tudo do schema público. O papel `integrasaude_leitura` só existe
-- em ambiente onde a etapa 1 o criou (não existe no DEV nem no TEST de hoje);
-- por isso os comandos ficam guardados por uma checagem do próprio banco.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'integrasaude_leitura') THEN
    EXECUTE 'GRANT USAGE ON SCHEMA public TO integrasaude_leitura';
    EXECUTE 'GRANT SELECT ON ALL TABLES IN SCHEMA public TO integrasaude_leitura';
    EXECUTE 'GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO integrasaude_leitura';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO integrasaude_leitura';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON SEQUENCES TO integrasaude_leitura';
  END IF;
END
$$;

-- Escrita: leitura + DML. Sem DDL. (A concessão do papel em si é feita
-- na etapa 1: só quem tem ADMIN OPTION no papel pode concedê-lo.)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'integrasaude_dml') THEN
    EXECUTE 'GRANT INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO integrasaude_dml';
    EXECUTE 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO integrasaude_dml';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT INSERT, UPDATE, DELETE ON TABLES TO integrasaude_dml';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO integrasaude_dml';
  END IF;
END
$$;

-- A aplicação não cria objetos no schema.
DO $$
DECLARE
  papel text;
BEGIN
  FOREACH papel IN ARRAY ARRAY['integrasaude_app', 'integrasaude_test_app']
  LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = papel) THEN
      EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I', papel);
    END IF;
  END LOOP;
END
$$;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- ── Privilégios padrão (objetos FUTUROS criados pelo usuário de migração) ───
-- Mesmo bloco de `scripts/banco/privilegiosPadrao.sql`, embutido aqui para
-- que a criação de um ambiente novo já saia completa: sem isto, toda tabela
-- criada por migração nasce sem ACL e a aplicação recebe "permission denied"
-- (foi o caso de `farmacia_baixas_estoque` em 22/12/2026).
--
-- Roda como o usuário ATUAL (o dono das tabelas = usuário de migração do
-- ambiente: `integrasaude_migracao` no DEV e `integrasaude_test` no TEST).
-- Tabelas: SELECT/INSERT/UPDATE/DELETE — sem TRUNCATE, REFERENCES, TRIGGER.
-- Os nomes dos papéis variam por ambiente (`integrasaude_app` no DEV,
-- homolog e produção; `integrasaude_test_app` no TEST): cada um é concedido
-- só se existir, para o arquivo servir aos três.
DO $$
DECLARE
  papel text;
BEGIN
  FOREACH papel IN ARRAY ARRAY['integrasaude_app', 'integrasaude_test_app']
  LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = papel) THEN
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public '
                  || 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I', papel);
      -- Sequências: USAGE (nextval) + SELECT — SEM UPDATE (setval): não há
      -- necessidade comprovada; a aplicação nunca reposiciona sequência.
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public '
                  || 'GRANT USAGE, SELECT ON SEQUENCES TO %I', papel);
    END IF;
  END LOOP;
END
$$;
-- Papel de leitura: o ambiente DEV/TEST de hoje NÃO tem `integrasaude_leitura`
-- (só o modelo de `separarUsuarios.sql` prevê o papel). Por isso o bloco só
-- roda quando o papel existir — em ambiente onde a etapa 1 o criou.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'integrasaude_leitura') THEN
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO integrasaude_leitura';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON SEQUENCES TO integrasaude_leitura';
  END IF;
END
$$;
-- Auditoria e históricos: o DEFAULT PRIVILEGE não distingue nome de tabela,
-- então o DELETE é retirado por objeto, quando ele existir:
--   REVOKE DELETE ON TABLE public.<tabela> FROM integrasaude_app;
--   (tabelas imutáveis: REVOKE UPDATE também)
-- Ver a lista revisada em scripts/banco/privilegiosPadrao.sql.

\echo ''
\echo '── Etapa 2 concluída ──'
SELECT count(*) AS tabelas_com_leitura
FROM information_schema.table_privileges
WHERE grantee = 'integrasaude_dml' AND privilege_type = 'SELECT';

\endif
