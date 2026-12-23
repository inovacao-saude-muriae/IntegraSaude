# Banco de dados

PostgreSQL com Prisma. Este documento cobre **estrutura, ambientes, migrações e
proteções**. O mapa de tabelas e relações está em `MAPA_DO_BANCO.md`.

## Ambientes

| Ambiente | Container | Endereço | Banco | Uso |
|---|---|---|---|---|
| Desenvolvimento | `integrasaude-dev` (postgres:18, volume `integrasaude_dev_data`) | `127.0.0.1:5433` | `integrasaude_dev` | uso local |
| Teste | `integrasaude-postgres-test` (postgres:18) | `127.0.0.1:5434` | `integrasaude_test` | suítes de integração |
| Homologação | VPS (sem porta pública) | interno | `integrasaude_homolog` | dados fictícios/anonimizados |
| Produção | VPS (sem porta pública) | interno | `integrasaude_prod` | dados reais, backup externo cifrado |

Os quatro ambientes usam a **mesma versão do PostgreSQL (18)** e estão
definidos em um único lugar: `scripts/ambiente/ambientes.mjs`. O banco de
desenvolvimento tem nome definitivo `integrasaude_dev` (o antigo
`integrasaude` é recusado pela guarda). A porta 5435 continua proibida para
migração. O procedimento completo está em `docs/AMBIENTES_E_PUBLICACAO.md`.

Desenvolvimento (padronizado em 21/12/2026): container `integrasaude-dev`
(`postgres:18`, volume novo `integrasaude_dev_data` em `/var/lib/postgresql`),
publicado só em `127.0.0.1:5433`; usuários separados — `integrasaude_admin`
(administração), `integrasaude_migracao` (dono do schema, DDL) e
`integrasaude_app` (só DML, usado pela aplicação). O container anterior
`orion_db` (`postgres:16`) e o volume `orion_orion_data` foram **preservados**
(parado, sem remoção) como ponto de recuperação.

## Migrações — procedimento único

**Nunca execute `npx prisma migrate deploy` diretamente.** Ele é bloqueado de
propósito: `prisma.config.js` não fornece URL, e `prisma.migracao.config.js`
exige a variável `INTEGRASAUDE_MIGRACAO`, declarada só pelo procedimento
protegido.

```
npm run migracao:teste -- --seco   # diagnóstico, sem aplicar
npm run migracao:teste             # aplica no 5434
npm run migracao:desenvolvimento   # aplica no 5433
```

O procedimento, em `scripts/migracao/`:

1. **`guardaMigracao.mjs`** — resolve o ambiente, valida `DATABASE_URL` e
   `DIRECT_URL` (mesmo host, porta e banco; porta do ambiente certo),
   confere a identidade SQL por dentro da conexão (banco, porta, usuário,
   fuso) e o mapeamento de portas do container. Falha fechado.
2. **`diagnosticoMigracoes.mjs`** — compara os diretórios locais com o
   histórico de `_prisma_migrations` e classifica cada migração:

   | Situação | Significado | Aplica? |
   |---|---|---|
   | aplicada | linha concluída e checksum igual | não |
   | pendente | diretório sem nenhuma linha no histórico | **sim** |
   | revertida | última tentativa com `rolled_back_at` | **sim** |
   | com falha | linha sem `finished_at` e sem rollback | **bloqueia** |
   | checksum divergente | linha concluída com hash diferente do arquivo | **bloqueia** |
   | histórico sem arquivo | linha no banco, diretório ausente | **bloqueia** |
   | diretório sem `migration.sql` | defeito do repositório | **bloqueia** |

   A comparação é nome por nome e checksum por checksum, nunca por contagem.
   Quando há várias linhas para o mesmo nome, a **última tentativa** decide.
3. **`migrar.mjs`** — orquestra: arquivo de ambiente → guarda → diagnóstico →
   `prisma migrate deploy` com o config de migração. `--seco` para no
   diagnóstico.

### Regras de migração

- Migração aplicada **não é editada**. Corrija com migração nova e idempotente.
- `_prisma_migrations` **não é manipulado** à mão.
- `db push`, `migrate reset` e `db:reset` foram removidos.
- Divergência de checksum em migração aplicada **não** é "versão antiga
  equivalente": é bloqueio até análise.
- Preserve o histórico. Prefira inativar a excluir.

## Integridade

Cada relação tem justificativa própria; `RESTRICT`, `CASCADE` e `SET NULL` não
são regra universal. Exemplos decididos:

- `ccz_denuncias.animal_id` — **opcional**, `ON DELETE RESTRICT`: a denúncia
  existe sem animal identificado, mas um animal com denúncia não é apagado.
- `ccz_esporotricose.animal_id` — **obrigatório**, `ON DELETE RESTRICT`.
- `ccz_relatorios.visita_id` — `ON DELETE RESTRICT`: o relatório é histórico.

## Privilégios

A aplicação **não** usa superusuário em ambiente regularizado. O script
`scripts/banco/separarUsuarios.sql` cria:

- `integrasaude_app` — `SELECT`/`INSERT`/`UPDATE`/`DELETE`; sem DDL, sem
  `CREATEDB`, sem `CREATEROLE`, sem `TRUNCATE`.
- `integrasaude_migracao` — dono do banco, aplica DDL; sem privilégios de
  cluster.

Ordem de execução e procedimento completo: `docs/BACKUP_E_RECUPERACAO.md`.

**Privilégios padrão (aplicado em 23/12/2026).** Tabela/sequência criada por
migração já nasce com acesso para a aplicação — sem GRANT manual:

```sql
ALTER DEFAULT PRIVILEGES FOR ROLE <usuario_migracao> IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO <usuario_app>;
ALTER DEFAULT PRIVILEGES FOR ROLE <usuario_migracao> IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO <usuario_app>;
```

Sem `UPDATE` em sequências (`setval` não é usado pela aplicação) e sem `DELETE`
em auditoria/históricos (`audit_logs`, `auditoria_unificacoes`,
`regula_pedidos_historico`, `farmacia_baixas_estoque`, `farmacia_ajustes_estoque`).
O bloco está em `scripts/banco/separarUsuarios.sql` (etapa 2) e em
`scripts/banco/privilegiosPadrao.sql`; detalhes e verificação em
`docs/PROPOSTA_PRIVILEGIOS_PADRAO.md`.

Conferência rápida (somente leitura):

```sql
select has_table_privilege('integrasaude_app','public.<tabela>','SELECT'),
       has_table_privilege('integrasaude_app','public.<tabela>','DELETE');
```

## Verificação

- `npm run migracao:teste -- --seco` — diagnóstico do ambiente de teste.
- `npm run test:integracao:diagnostico` — 40 verificações da classificação.
- `npm run test:integracao:negativos` — 18 verificações da guarda.
- `npm run test:integracao:preparar` — aplica as migrações no 5434 e confere
  tabelas, FKs e colunas críticas.
