# Privilégios padrão para tabelas e sequências criadas pelo usuário de migração

**Status:** **APLICADO** no DEV (5433) e no TEST (5434) em 23/12/2026, com
autorização do usuário. Script de provisionamento: `scripts/banco/privilegiosPadrao.sql`.

## 1. Problema comprovado

A tabela `farmacia_baixas_estoque` (migração `20261222120000_farmacia_gestao_estoque`)
nasceu no `integrasaude_dev` **sem ACL** (`relacl` nulo). As outras 56 tabelas do
schema `public` têm `integrasaude_app=arwd`. Resultado observado: a aplicação
recebia `permission denied for table farmacia_baixas_estoque`.

Causas, verificadas no banco:

| Verificação | Resultado |
|---|---|
| `select count(*) from pg_default_acl` | `0` — não existia privilégio padrão configurado |
| Dono das 57 tabelas | `integrasaude_migracao` (todas) |
| Grants de `integrasaude_app` nas tabelas irmãs | `DELETE, INSERT, SELECT, UPDATE` |
| Grants de `integrasaude_app` nas sequências | `USAGE, SELECT, UPDATE` (antes) |
| Privilégios em funções (`proacl`) | nulo — as funções do schema são `SECURITY DEFINER`/executadas pelo dono |

Ou seja: os GRANTs existentes foram concedidos **manualmente**, tabela a tabela,
em algum momento; sem `ALTER DEFAULT PRIVILEGES`, toda tabela nova nasce sem
acesso para o usuário da aplicação e o defeito volta a cada migração que cria
objeto.

## 2. O que foi aplicado

Um comando por ambiente, **fora de migração** (o histórico de migrações e seus
checksums não são tocados), executado como o usuário dono dos objetos:

```sql
-- Tabelas: SELECT/INSERT/UPDATE/DELETE — sem TRUNCATE, REFERENCES, TRIGGER.
ALTER DEFAULT PRIVILEGES FOR ROLE <usuario_migracao> IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO <usuario_app>;

-- Sequências: USAGE (nextval) + SELECT — SEM UPDATE (setval).
ALTER DEFAULT PRIVILEGES FOR ROLE <usuario_migracao> IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO <usuario_app>;
```

Onde `<usuario_migracao>` / `<usuario_app>` são os papéis de cada ambiente
(`integrasaude_migracao` / `integrasaude_app` no DEV; `integrasaude_test` /
`integrasaude_test_app` no TEST), conforme `scripts/ambiente/ambientes.mjs`.

Notas de desenho (critérios revisados com o usuário):

- `FOR ROLE <usuario_migracao>` — vale só para objetos criados **por esse
  papel**, que é quem roda `migracao:*` e é dono das tabelas. Restrito ao
  schema `public`.
- **Sequências sem `UPDATE`.** `setval` não tem necessidade comprovada: a
  aplicação nunca reposiciona sequência; quem define o saldo é o `INSERT`
  (`INSERT ... RETURNING`). O `UPDATE` que existia nas sequências foi **revogado**
  nos dois ambientes (DEV: `REVOKE UPDATE ON ALL SEQUENCES ... FROM integrasaude_app`;
  TEST: `... FROM integrasaude_test_app`). Conferido: `has_sequence_privilege(..., 'UPDATE') = f`.
- **Sem** `TRUNCATE`, `REFERENCES`, `TRIGGER`, sem DDL, sem `GRANT OPTION`, sem
  acesso a outros schemas.

## 3. Auditoria e históricos: permissões mais restritas

`ALTER DEFAULT PRIVILEGES` não distingue nome de tabela. A restrição é
aplicada **por objeto**, e a lista revisada em 23/12/2026 é esta (DEV e TEST):

| Tabela | `integrasaude_app` tem | Por quê |
|---|---|---|
| `audit_logs` | `INSERT, SELECT, UPDATE` | a consolidação de `NEGAR` repetidos em `src/lib/auth.js` faz `UPDATE`; **sem `DELETE`** |
| `auditoria_unificacoes` | `INSERT, SELECT, UPDATE` | histórico; **sem `DELETE`** |
| `regula_pedidos_historico` | `INSERT, SELECT, UPDATE` | histórico; **sem `DELETE`** |
| `farmacia_baixas_estoque` | `INSERT, SELECT` | movimentação de estoque imutável; **sem `DELETE` nem `UPDATE`** |
| `farmacia_ajustes_estoque` | `INSERT, SELECT` | movimentação de estoque imutável; **sem `DELETE` nem `UPDATE`** |

Nenhum desses ajustes usa objeto novo: foram `REVOKE`/`GRANT` sobre tabelas
existentes. O código confere: `farmacia_baixas_estoque` recebe só `INSERT`
(`src/app/camara-tecnica/farmacia-judicial/actions.js`, `salvarBaixaEstoque`) e
`farmacia_ajustes_estoque` só `INSERT` (`ajusteEstoque.create`).

Regra para tabela nova de auditoria/histórico: depois que a migração a cria,
`REVOKE DELETE ON TABLE public.<tabela> FROM <usuario_app>` (e `REVOKE UPDATE`
também, se for imutável). O `DEFAULT PRIVILEGE` já concedeu o DML comum.

## 4. Provisionamento — sem intervenção manual

1. `scripts/banco/separarUsuarios.sql` — a **etapa 2** já traz o bloco de
   privilégios padrão (embutido, idempotente, e guardado por existência do
   papel, para servir DEV/TEST/homolog/produção). Criar um ambiente novo com o
   script sai completo: tabela criada por migração já nasce acessível.
2. `scripts/banco/privilegiosPadrao.sql` — script avulso, idempotente, para
   aplicar/reparar em um ambiente já existente:

```bash
docker exec -i <container> psql -U <usuario_migracao> -d <banco> \
  -v ON_ERROR_STOP=1 \
  -v usuario_app=integrasaude_app \
  -v usuario_migracao=integrasaude_migracao \
  -f scripts/banco/privilegiosPadrao.sql
```

## 5. Verificação feita

Com o **usuário real da aplicação**, nos dois ambientes:

| Verificação | Resultado |
|---|---|
| `has_table_privilege(app, tabela, SELECT/INSERT/UPDATE/DELETE)` em tabela nova criada pelo usuário de migração | `t` |
| `has_table_privilege(app, tabela, TRUNCATE)` e `REFERENCES` | `f` |
| `has_sequence_privilege(app, seq, USAGE)` / `UPDATE` | `t` / `f` |
| `CREATE TABLE` como a aplicação | **negado** (`permission denied for schema public`) |
| `ALTER TABLE` / `DROP TABLE` como a aplicação | **negado** (`must be owner of table`) |
| `TRUNCATE` como a aplicação | **negado** (`permission denied`) |
| `setval(...)` como a aplicação | **negado** (`permission denied for sequence`) |
| `DELETE FROM audit_logs` como a aplicação | **negado** (`permission denied for table audit_logs`) |

Teste de ponta a ponta: uma tabela `_prova_mig` criada pelo usuário de
migração recebeu `INSERT`/`SELECT`/`DELETE` da aplicação e foi removida em
seguida; `_prova_app` (tentativa da aplicação criar tabela) foi negada.

## 6. O que NÃO foi feito

- Não altera migrações, checksums nem `_prisma_migrations`.
- Não corrige as 12 divergências de checksum do DEV (assunto de
  `docs/MIGRACOES_DIVERGENCIAS_5433.md`, aguardando autorização).
- Não toca `integrasaude_admin`, não cria papéis novos em homolog/produção e
  não mexe em 5435.
- Não configura nada de VPS/infraestrutura remota.

## 7. Risco e reversão

`ALTER DEFAULT PRIVILEGES` só afeta objetos **futuros**. Reverter é executar
`ALTER DEFAULT PRIVILEGES FOR ROLE <usuario_migracao> IN SCHEMA public REVOKE ...`
(ou `ALTER DEFAULT PRIVILEGES ... FOR ROLE ... IN SCHEMA public` sem concessão).
O risco de integridade é baixo — o acesso concedido é o mesmo DML que a
aplicação já exercia; o risco real é o oposto: esquecer o comando e repetir o
incidente da `farmacia_baixas_estoque` na próxima tabela.
