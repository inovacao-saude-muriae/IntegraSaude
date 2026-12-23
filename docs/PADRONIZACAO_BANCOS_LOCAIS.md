# Padronização dos bancos locais — procedimento

Estado final desejado:

| Porta | Banco | PostgreSQL | Situação |
|---|---|---|---|
| 5433 | `integrasaude_dev` | 18 | **migrar** (hoje `integrasaude` em `postgres:16`, container `orion_db`) |
| 5434 | `integrasaude_test` | 18 | já conforme — **não tocar** |
| 5435 | — | 16 | container `ccz-homolog` — **intocado** |

> **EXECUTADO em 21/12/2026** com autorização expressa do usuário. O resumo
> do que foi feito está em "Execução" no fim deste documento. O container
> antigo `orion_db` e o volume `orion_orion_data` foram preservados.

## 1. Estado confirmado (somente leitura)

| Item | Valor confirmado |
|---|---|
| `orion_db` | `postgres:16` (PG 16.15), criado 2026-09-21, `0.0.0.0:5433->5432` e `[::]:5433->5432` |
| volume do `orion_db` | `orion_orion_data` → `/var/lib/postgresql/data` (rw) |
| bancos no `orion_db` | `integrasaude` (20 MB, 52 tabelas, 64 migrações aplicadas), `postgres`, `template0/1` |
| roles no `orion_db` | apenas `admin` (superusuário, criado por `POSTGRES_USER`) — **não há** usuário de aplicação nem de migração |
| `integrasaude-postgres-test` | `postgres:18-alpine` (PG 18.7), `127.0.0.1:5434->5432`, volume `integrasaude_test_data` |
| `ccz-homolog` | `postgres:16`, `127.0.0.1:5435->5432`, volume anônimo — **não será tocado** |
| guarda | `guardaMigracao.mjs` já recusa o nome antigo `integrasaude` para o ambiente de desenvolvimento |

## 2. Backup do banco de desenvolvimento — feito e validado

Procedimento (somente leitura sobre o banco):

```
docker exec orion_db pg_dump -U admin -d integrasaude -F c -Z 6 --no-owner --no-acl -f /tmp/integrasaude_dev.dump
docker cp orion_db:/tmp/integrasaude_dev.dump <DESTINO>/integrasaude_dev.dump
docker exec orion_db rm -f /tmp/integrasaude_dev.dump
```

Resultado da execução de hoje:

- arquivo: `%TEMP%/backup-dev-20261221_164328/integrasaude_dev.dump` (4.001.002 bytes)
- SHA-256: `05bc14c11b60a69b40d09f78e16de5fbf4f8b7195aefb09c169801dd43afe738`
- destino **fora do repositório** (o `backups/` do projeto não recebe este arquivo)

Validação da restauração em ambiente descartável:

1. container temporário `integrasaude-valida-backup` (`postgres:18`, `127.0.0.1:5447`), criado só para o teste;
2. `createdb integrasaude_restaurado` + `pg_restore --no-owner --no-acl --exit-on-error` → **RESTORE OK**;
3. conferência: 52 tabelas e 64 migrações concluídas no banco restaurado — **iguais** ao original;
4. comparação tabela a tabela da contagem de colunas (`information_schema.columns`): **0 diferenças** em 52 tabelas;
5. container temporário **removido** ao final. O volume anônimo criado por ele fica órfão (não foi removido — remoção de volume exige autorização).

## 3. Migração PostgreSQL 16 → 18 com volume novo

Princípio: **o volume antigo não é tocado**. A cópia dos dados é feita por
`pg_dump`/`pg_restore`, não por reutilização do diretório de dados (PG 16 e
PG 18 não compartilham formato de `PGDATA`).

1. Confirmar o backup do item 2 e sua restauração validada.
2. Criar o container novo **com outro nome e outro volume**, na mesma porta só
   depois de parar o antigo:
   - imagem `postgres:18`;
   - volume novo `integrasaude_dev_data` → `/var/lib/postgresql` (PGDATA do PG18);
   - `POSTGRES_DB=integrasaude_dev`, `POSTGRES_USER=<admin novo>`, senha própria;
   - `127.0.0.1:5433:5432` (loopback apenas);
   - `TZ=America/Sao_Paulo`, `PGTZ=America/Sao_Paulo`.
3. Restaurar o dump no container novo: `pg_restore -d integrasaude_dev --no-owner --no-acl`.
4. Conferir: 52 tabelas, 64 migrações concluídas, contagem de colunas idêntica.
5. Só então parar `orion_db` (sem `rm`, sem `-v`). O volume `orion_orion_data`
   **permanece** como cópia de segurança do estado anterior.
6. Rodar `npm run migracao:dev -- --seco` para confirmar que a guarda aceita o
   alvo e que nada está pendente.

## 4. Nome `integrasaude_dev` e configurações

- `POSTGRES_DB=integrasaude_dev` no container novo (o nome do banco é o do
  `CREATE DATABASE`, não se renomeia — o banco é recriado com o nome novo).
- `.env.local`: `DATABASE_URL` e `DIRECT_URL` → `127.0.0.1:5433/integrasaude_dev`.
- `docker-compose.yml` já aponta `POSTGRES_DB` para `integrasaude_dev` e usa
  `postgres:18` com o volume em `/var/lib/postgresql` (commit `2711348`).
- `scripts/backup-database.ps1` / `scripts/restore-database.ps1` /
  `scripts/README-BACKUP.md`: ainda trazem host `100.82.145.85`, banco
  `integrasaude` e senha literal — **atualizar na etapa de execução** (remover
  credenciais literais, ler de variável de ambiente, banco `integrasaude_dev`).
- `scripts/zerar-banco-desenvolvimento.mjs` e `scripts/teste-relatorio-pastas.mjs`:
  `AMBIENTE_ESPERADO`/`BANCO` ainda é `integrasaude` — atualizar para
  `integrasaude_dev` junto com a troca.

## 5. Porta 5433 no loopback e separação de usuários

- Publicação: `127.0.0.1:5433:5432` (hoje o `orion_db` publica em `0.0.0.0`).
- Usuários (criados no banco novo, com senhas próprias e não versionadas):
  - `integrasaude_migracao` — dono do schema, DDL (usado só por `migracao:dev`);
  - `integrasaude_app` — só DML (usado pela aplicação em `.env.local`);
  - administração (`admin`/superusuário) — só para manutenção, não usado pela aplicação.
- A guarda de migração já exige `integrasaude_migracao` e recusa o usuário da
  aplicação; `scripts/banco/separarUsuarios.sql` traz o modelo de privilégios.
- **Privilégios padrão (aplicado em 23/12/2026, DEV e TEST):** objeto novo
  criado pelo usuário de migração no schema `public` já nasce acessível à
  aplicação, sem GRANT manual. `scripts/banco/separarUsuarios.sql` (etapa 2) e
  `scripts/banco/privilegiosPadrao.sql` (avulso, idempotente) trazem o bloco:
  tabelas `SELECT/INSERT/UPDATE/DELETE`; sequências `USAGE, SELECT` (**sem
  `UPDATE`/`setval`**); auditoria e históricos **sem `DELETE`** (por objeto:
  `audit_logs`, `auditoria_unificacoes`, `regula_pedidos_historico`,
  `farmacia_baixas_estoque`, `farmacia_ajustes_estoque`). Detalhe e
  verificação: `docs/PROPOSTA_PRIVILEGIOS_PADRAO.md`.

## 6. Compatibilidade verificada

| Item | Situação |
|---|---|
| Prisma 7 + `@prisma/adapter-pg` | compatível com PG 18 (o banco de testes já roda em 18 com as mesmas 68 migrações) |
| Migrações | 64 aplicadas no dev; o diagnóstico compara checksums e não depende da versão do servidor |
| Guardas | `ambiente:testar` (48 provas) e `protecaoMigracao.test.mjs` (18 provas) aprovados; a guarda recusa `integrasaude` e aceita `integrasaude_dev` na 5433 |
| `docker-compose.yml` | já em `postgres:18` com volume `/var/lib/postgresql` |
| Imagem de teste | `postgres:18-alpine` — mesma versão maior (18) |

## 7. Recuperação se a migração falhar

Ordem de reversão (do menos ao mais destrutivo), sempre com autorização:

1. **Voltar ao container antigo**: `docker start orion_db` e parar o novo. O
   volume `orion_orion_data` está intacto — é o estado anterior exato.
2. **Container novo com problema de dados**: descartar apenas o volume novo
   `integrasaude_dev_data` (criado nesta etapa) e repetir o restore do dump.
3. **Dump corrompido**: gerar novo dump do `orion_db` (que continua de pé) e
   repetir o passo 3 do item 3.
4. **Nunca** rodar `docker volume rm` em `orion_orion_data`, `integrasaude_test_data`
   ou no volume do `ccz-homolog`. Nenhum `migrate reset`/`db push`.

Registro do que foi feito: anotar data, SHA-256 do dump, nome do container
novo, volume criado e o resultado das conferências (52 tabelas / 64 migrações).

## 8. O que ainda falta (exige autorização)

- executar os passos 2 a 6 do item 3 (criar container/volume novos, restaurar,
  trocar a porta, parar o `orion_db`);
- atualizar `.env.local` e os scripts com o nome antigo;
- remover credenciais literais dos `.ps1` e do `README-BACKUP.md`;
- remover o volume anônimo órfão deixado pela validação (opcional).


## Execução (21/12/2026)

1. **Backup permanente**: dump copiado para `C:/Users/Jefinny/Documents/integrasaude-backups/`
   (fora do Git) — `integrasaude_dev-20261221_164328.dump` (SHA-256
   `05bc14c1…43afe738`) e o backup final
   `integrasaude_dev-final-20261221_165128.dump` (SHA-256 `bc4c7398…ffd0fef`).
2. **Gravações interrompidas**: sessões abertas encerradas no `orion_db` antes
   do dump final; nenhum servidor de aplicação apontava para a 5433.
3. **Container novo em porta temporária**: `integrasaude-dev18` (`postgres:18`),
   volume exclusivo `integrasaude_dev_data` em `/var/lib/postgresql`,
   `127.0.0.1:5449`, `TZ=America/Sao_Paulo`.
4. **Restauração** (`pg_restore --no-owner --no-acl --exit-on-error`) no banco
   `integrasaude_dev`, com dono `integrasaude_migracao`. Conferência contra o
   original: 698 colunas, 139 índices, 121 constraints (10 CHECK, 59 FK,
   52 PK), 32 sequências, 21 valores de enum, 67 linhas de
   `_prisma_migrations` e contagem de registros das 52 tabelas — **0
   diferenças**. (A contagem de constraints inclui as 301 *not-null*
   constraints, que só existem no PG18; a única diferença textual é a forma
   como o PG18 imprime a expressão do `ck_rota_demanda` — mesma regra.)
5. **Usuários**: `integrasaude_admin` (administração/superusuário),
   `integrasaude_migracao` (dono do schema, DDL), `integrasaude_app`
   (SELECT/INSERT/UPDATE/DELETE e uso de sequências, sem DDL — `create table`
   recusado). Senhas novas, não versionadas.
6. **Troca de porta**: container temporário parado e removido, `orion_db`
   parado (sem remoção), `integrasaude-dev` subiu no volume
   `integrasaude_dev_data` publicado em `127.0.0.1:5433`.
7. **Configurações**: `.env.local` → `integrasaude_app` (aplicação) e
   `integrasaude_migracao` (`DIRECT_URL`); `scripts/backup-database.ps1`,
   `scripts/restore-database.ps1`, `scripts/README-BACKUP.md` sem credencial
   literal e com o banco novo; `zerar-banco-desenvolvimento.mjs` e
   `teste-relatorio-pastas.mjs` com `integrasaude_dev`; `docs/BANCO_DE_DADOS.md`
   atualizado.
8. **Migrações pendentes (diagnóstico, nada aplicado)**: 4 — 
   `20261215140000_denuncias_animal_opcional_corretiva` (devolve
   `ccz_denuncias.animal_id` a aceitar nulo), `20261216190000_rate_limit_persistente`
   (tabela de tentativas de login), `20261216200000_mfa_totp` (enum + tabelas de
   MFA) e `20261216201000_mfa_desafio_usado` (tabela de desafio). Todas
   aditivas/corretivas; nenhuma destrutiva. Nenhuma aplicada: aguardam
   autorização (`npm run migracao:dev`).
9. **Aplicação**: `prisma validate` OK; conexão de leitura pelo usuário
   `integrasaude_app` em `integrasaude_dev`; `npm run dev` subiu e `/login`
   respondeu 200. **MFA não validável ainda**: as tabelas de MFA são criadas
   pela migração pendente do item 8.
10. **Preservado**: `orion_db` (parado, `exited 0`), volume `orion_orion_data`,
    os dois dumps e o volume `integrasaude_test_data`; `ccz-homolog` e o
    container de testes não foram tocados.


## Conclusão (21/12/2026 — segunda etapa)

1. **Identidade confirmada**: `integrasaude_dev`, porta 5433, PostgreSQL 18.7,
   usuário de migração `integrasaude_migracao`; container `integrasaude-dev`
   publicado em `127.0.0.1:5433`.
2. **Backup imediatamente antes das migrações**:
   `integrasaude_dev-pre-migracoes-20261221_170246.dump`
   (SHA-256 `4c436c7a…0c125d3`), restaurado com sucesso em container
   descartável (64 migrações conferidas).
3. **Migrações aplicadas pelo comando protegido** `npm run migracao:dev`:
   `20261215140000_denuncias_animal_opcional_corretiva`,
   `20261216190000_rate_limit_persistente`, `20261216200000_mfa_totp`,
   `20261216201000_mfa_desafio_usado`.
4. **68 migrações concluídas**, nenhuma com falha (3 linhas de tentativa
   antigas já revertidas permanecem no histórico, sem efeito).
5. **Preservação**: 56 tabelas, 1.345 registros, 25 pessoas e 42 animais
   mantidos; constraints c/f/p = 127 (as 6 novas vêm das migrações).
6. **Validação com `integrasaude_app`**: login, troca de senha obrigatória,
   cadastro e uso do MFA (`IntegraSaúde · DEV`), gerenciamento de acessos
   (`/gerenciamento/usuarios`) e leitura/gravação (insert/delete em
   `tentativas_login`) — todos OK. Para isso foram concedidos ao app os
   privilégios nas tabelas criadas pelas migrações novas.
7. **Privilégios do app**: `rolsuper = f`, `rolcreatedb = f`,
   `rolcreaterole = f`, sem `CREATE` no schema; `create table` e `drop table`
   recusados.
8. **DBeaver (dados da conexão, sem senha)**: host `127.0.0.1`, porta `5433`,
   banco `integrasaude_dev`, usuário de leitura/escrita `integrasaude_app`
   (ou `integrasaude_migracao` para DDL), driver PostgreSQL, SSL desabilitado
   (loopback), schema `public`. A senha está no `.env.local` (fora do Git).
9. **Nota operacional**: o `.env.local` passou a conter `MFA_CHAVE_CIFRA`
   (32 bytes base64, exclusiva do ambiente) — sem ela o cadastro de MFA falha
   fechado. O arquivo `.env.migracao.desenvolvimento` (ignorado pelo Git) foi
   criado com o usuário de migração.
