# Proposta — privilégios padrão para tabelas e sequências criadas pelo usuário de migração

**Status:** proposta, aguardando autorização. Nada foi aplicado.

## 1. Problema comprovado

A tabela `farmacia_baixas_estoque` (migração `20261222120000_farmacia_gestao_estoque`)
nasceu no `integrasaude_dev` **sem ACL** (`relacl` nulo). As outras 56 tabelas do
schema `public` têm `integrasaude_app=arwd`. Resultado observado: a aplicação
recebia `permission denied for table farmacia_baixas_estoque`.

Causas, verificadas no banco:

| Verificação | Resultado |
|---|---|
| `select count(*) from pg_default_acl` | `0` — não existe privilégio padrão configurado |
| Dono das 57 tabelas | `integrasaude_migracao` (todas) |
| Grants de `integrasaude_app` nas tabelas irmãs | `DELETE, INSERT, SELECT, UPDATE` |
| Grants de `integrasaude_app` nas sequências | `rwU` (USAGE, SELECT, UPDATE) |
| Privilégios em funções (`proacl`) | nulo — as funções do schema são `SECURITY DEFINER`/executadas pelo dono |

Ou seja: os GRANTs existentes foram concedidos **manualmente**, tabela a tabela,
em algum momento; sem `ALTER DEFAULT PRIVILEGES`, toda tabela nova nasce sem
acesso para o usuário da aplicação e o defeito volta a cada migração que cria
objeto.

Correção aplicada só no DEV (autorizada pelo usuário, fora de migração):

```sql
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.farmacia_baixas_estoque TO integrasaude_app;
GRANT USAGE, SELECT ON SEQUENCE public.farmacia_baixas_estoque_id_seq TO integrasaude_app;
```

Revisão do que foi concedido: exatamente as quatro operações de DML que
`integrasaude_app` já tem nas demais tabelas do módulo, mais `USAGE, SELECT` na
sequência. **Nada além disso**: sem `TRUNCATE`, sem `REFERENCES`, sem `TRIGGER`,
sem DDL, sem `GRANT OPTION`, sem acesso a outras tabelas ou schemas.

## 2. Proposta

Configurar privilégios padrão **por papel que cria objetos** (`integrasaude_migracao`),
no banco de cada ambiente, executados **uma vez** por um script de provisionamento
— nunca dentro de migração (o histórico de migrações e seus checksums não são
tocados):

```sql
-- Executar como integrasaude_migracao (dono dos objetos) no banco do ambiente.
ALTER DEFAULT PRIVILEGES FOR ROLE integrasaude_migracao IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO integrasaude_app;

ALTER DEFAULT PRIVILEGES FOR ROLE integrasaude_migracao IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO integrasaude_app;
```

Notas de desenho:

- `FOR ROLE integrasaude_migracao` — os privilégios padrão valem para objetos
  criados **por esse papel**. É ele que roda `migracao:*` e é dono das 57
  tabelas; o comando precisa ser executado por ele (ou por um membro do papel).
- `IN SCHEMA public` — restringe o efeito ao schema da aplicação; não alcança
  `pg_catalog` nem extensões.
- `USAGE, SELECT, UPDATE` em sequências é o mesmo conjunto que
  `integrasaude_app` já tem hoje nas sequências existentes (`rwU`): `nextval`
  (`USAGE`), leitura (`SELECT`) e `setval` (`UPDATE`).
- **Não** incluir `TRUNCATE`, `REFERENCES`, `TRIGGER`, nem `CREATE` no schema:
  a aplicação não precisa disso e ampliaria a superfície.
- O mesmo bloco deve rodar nos ambientes **TEST (5434)** e **DEV (5433)**; em
  homologação/produção, quando existirem, entra no mesmo provisionamento.

## 3. Onde encaixar (sem tocar migrações)

1. `scripts/banco/separarUsuarios.sql` — já é o modelo de privilégios citado em
   `docs/PADRONIZACAO_BANCOS_LOCAIS.md`; acrescentar o bloco de
   `ALTER DEFAULT PRIVILEGES` com comentário explicando por que é executado uma
   vez e não por migração.
2. Um passo de provisionamento (script npm, ex.: `banco:privilegios-padrao`)
   que roda como `integrasaude_migracao` e é idempotente — repetir o comando não
   altera nada.
3. Documentar em `docs/PADRONIZACAO_BANCOS_LOCAIS.md` (seção 5) e em
   `docs/BANCO_DE_DADOS.md`: "tabela nova criada por migração já nasce acessível
   ao usuário da aplicação; conferir com `has_table_privilege`".
4. Verificação (somente leitura) após aplicar:

```sql
select has_table_privilege('integrasaude_app','public.farmacia_baixas_estoque','SELECT'),
       has_table_privilege('integrasaude_app','public.farmacia_baixas_estoque','INSERT'),
       has_sequence_privilege('integrasaude_app','public.farmacia_baixas_estoque_id_seq','USAGE');
```

## 4. O que a proposta NÃO faz

- Não altera migrações, checksums nem `_prisma_migrations`.
- Não executa SQL estrutural no DEV além dos `GRANT`s já autorizados.
- Não corrige as 12 divergências de checksum do DEV (assunto de
  `docs/MIGRACOES_DIVERGENCIAS_5433.md`, também aguardando autorização).
- Não toca `integrasaude_admin`, não cria papéis novos e não mexe em 5435.

## 5. Risco e reversão

`ALTER DEFAULT PRIVILEGES` só afeta objetos **futuros**; os existentes ficam
como estão. Reverter é executar `ALTER DEFAULT PRIVILEGES ... REVOKE ...`
(ou `DROP OWNED`/`REASSIGN` não são necessários). Como o efeito é apenas ampliar
o acesso de `integrasaude_app` ao mesmo conjunto de DML que ele já exerce, o
risco de integridade é baixo; o risco real é o oposto — esquecer o comando e
repetir o incidente da `farmacia_baixas_estoque` na próxima tabela.
