# Decisões técnicas

Uma entrada por decisão relevante. Formato: contexto, decisão, consequência.
Quando a decisão mudar, **não apague** a anterior: registre a nova e diga qual
ela substitui.

---

## D-001 — Migração só pelo procedimento protegido

**Data**: 2026-12-15 · **Contexto**: `prisma migrate deploy` executado sem
`--env-file` aplicou migrações no banco errado. O `prisma.config.js` fazia
`dotenv.config({ path: ".env.local" })`, e o `.env.local` aponta para o banco de
desenvolvimento.

**Decisão**: arquitetura em três camadas — `prisma.config.js` sem fallback;
`prisma.migracao.config.js` é o único que fornece URL e exige
`INTEGRASAUDE_MIGRACAO`; `guardaMigracao.mjs` valida URLs, identidade SQL e
container. `npm run db:migrate` falha de propósito.

**Consequência**: migração direta é impossível por acidente. O caminho único é
`npm run migracao:teste` ou `migracao:desenvolvimento`.

---

## D-002 — Pendência de migração é ausência de linha, não `finished_at` nulo

**Data**: 2026-12-16 · **Contexto**: `migrar.mjs` consultava
`_prisma_migrations where finished_at is null` e reportava "nenhuma migração
pendente" com 65 arquivos e 63 aplicadas. O banco de testes ficou duas
migrações atrás.

**Decisão**: `diagnosticoMigracoes.mjs` compara diretório por diretório e
classifica em aplicada, pendente, revertida, com falha, checksum divergente,
histórico sem arquivo e diretório sem `migration.sql`. Falha, divergência e
arquivo ausente bloqueiam.

**Consequência**: a aplicação pode ocorrer; a classificação errada, não.

---

## D-003 — `denuncias.animal_id` é opcional com `RESTRICT`

**Data**: 2026-12-15 · **Contexto**: denúncia de zoonose pode existir sem animal
identificado, mas o histórico não pode sumir quando o animal é apagado.

**Decisão**: `animal_id` NULLABLE + `ON DELETE RESTRICT` + `ON UPDATE CASCADE`.
Não `SET NULL`: perder o vínculo é perder o histórico.

---

## D-004 — Contagem de migrações vem dos arquivos, não de número mágico

**Data**: 2026-12-15 · **Contexto**: quatro suítes verificavam
`Migrações concluídas = 63`; ao acrescentar migrações, passaram a falhar sem
defeito real.

**Decisão**: helper `scripts/testes/integracao/contagemMigracoes.mjs` lê
`prisma/migrations/`.

**Consequência**: acrescentar migração não quebra suíte; remover, sim — que é o
que se quer detectar.

---

## D-005 — Separação de usuários do banco em dois papéis

**Data**: 2026-12-16 · **Contexto**: a aplicação usa `admin`, superusuário com
`CREATEDB` e `CREATEROLE`.

**Decisão**: `integrasaude_app` (DML, sem DDL) e `integrasaude_migracao` (dono,
DDL, sem privilégio de cluster). Script em duas etapas porque só o dono das
tabelas consegue aplicar `ALTER DEFAULT PRIVILEGES` para elas.

**Consequência**: a ordem é obrigatória — usuários, migrações, grants. A ordem
inversa faz as tabelas nascerem sem privilégio para a aplicação (reproduzido em
banco descartável).

---

## D-006 — `docker-compose.yml` sem credencial e só em loopback

**Data**: 2026-12-16 · **Contexto**: o arquivo versionado publicava
`"5433:5432"` e a senha literal do banco, que continuava válida.

**Decisão**: `${POSTGRES_USER}`/`${POSTGRES_PASSWORD}` obrigatórios (o compose
recusa subir sem eles) e `"127.0.0.1:5433:5432"`, como o compose de testes já
fazia.

**Consequência**: o banco deixa de ser alcançável pela rede local. A aplicação
precisa do `.env` local — que não é versionado.

---

## D-007 — Nomes de banco não mudam nesta etapa

**Data**: 2026-12-16 · **Decisão**: a nomenclatura `integrasaude_dev`,
`_test`, `_homolog`, `_prod` fica registrada como alvo, mas renomear banco
existente não entra em etapa de estabilização. Renomear quebra strings de
conexão, dumps e scripts sem ganho de segurança.

**Consequência**: separação real de ambientes acontece por container, porta e
credencial — não por renomeação.
