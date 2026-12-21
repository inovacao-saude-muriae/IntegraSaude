# Ambientes e processo de publicação

Documento de referência para a **organização dos quatro ambientes** do
IntegraSaúde e para o **processo de publicação**. A configuração vive em um
único lugar: `scripts/ambiente/ambientes.mjs`.

> **Escopo desta etapa.** Entregue: configuração centralizada dos quatro
> ambientes, guardas contra operação no ambiente errado, modelos de variáveis
> sem credenciais, padronização dos comandos npm, testes automatizados e esta
> documentação. **Não** faz parte desta etapa: renomear bancos existentes,
> executar migrações, criar branches, configurar deploys ou alterar
> funcionalidades. Isso exige autorização própria, em etapa separada.

## Os quatro ambientes

| Ambiente | Onde roda | PostgreSQL | Banco | Porta | Dados | Backup | Migração |
|---|---|---|---|---|---|---|---|
| Desenvolvimento (`dev`) | máquina local | 18 | `integrasaude_dev` | 5433 (loopback) | desenvolvimento | opcional | `npm run migracao:dev` |
| Testes (`test`) | máquina local | 18 | `integrasaude_test` | 5434 (loopback) | **fictícios** | nenhum | `npm run migracao:teste` |
| Homologação (`homolog`) | VPS (remoto) | 18 | `integrasaude_homolog` | 5432, **sem exposição pública** | **fictícios ou anonimizados** | obrigatório | `npm run migracao:homolog` |
| Produção (`prod`) | VPS (remoto) | 18 | `integrasaude_prod` | 5432, **sem exposição pública** | reais | **externo e cifrado** | `npm run migracao:producao -- --confirmar-banco=integrasaude_prod` |

Regras fixas (todas conferidas por `npm run ambiente:testar`):

- **Mesma versão do PostgreSQL nos quatro ambientes**: `POSTGRES_VERSAO = "18"`
  em `scripts/ambiente/ambientes.mjs`, usado pelos containers
  (`docker-compose.yml`, `docker-compose.test.yml`) e pela guarda.
- **`integrasaude_dev` é o nome definitivo** do banco de desenvolvimento; a
  guarda recusa o nome antigo `integrasaude`.
- **Credenciais exclusivas por ambiente**: usuário de migração próprio
  (`integrasaude_migracao` em dev/homolog/prod) diferente do usuário da
  aplicação (`integrasaude_app`), e `JWT_SECRET` / `MFA_CHAVE_CIFRA` próprios
  em cada arquivo de ambiente.
- **Homologação e produção são remotas**: o host não está no repositório —
  vem de `INTEGRASAUDE_HOST_AMBIENTE` no arquivo de ambiente do servidor. Um
  alvo local com ambiente remoto declarado é recusado.
- **Migração dentro da VPS**, sem porta pública do PostgreSQL: a guarda só
  aceita o host declarado pelo servidor, nunca `127.0.0.1`/`localhost`.
- **Produção exige backup externo e cifrado** antes de migrar e confirmação
  explícita do banco na linha de comando.
- **Homologação recebe apenas dados fictícios ou anonimizados.**

## Arquivos de ambiente (modelos, sem credenciais)

| Arquivo | Ambiente | Observação |
|---|---|---|
| `.env.example` | desenvolvimento (`.env.local`) | já existia; atualizado para `integrasaude_dev` e porta 5433 |
| `.env.test.example` | testes (`.env.test`) | já existia |
| `.env.homolog.example` | homologação (`.env.homolog`) | **novo**; preenchido só no servidor |
| `.env.production.example` | produção (`.env.production`) | **novo**; preenchido só no servidor |

Nenhum arquivo preenchido é versionado — `npm run check` reprova
`.env*` que não seja `.example` (`scripts/verificarArtefatosSensiveis.mjs`).

Variáveis de identificação e proteção (todas vazias nos modelos):

- `INTEGRASAUDE_AMBIENTE` — `DEV | TEST | HOMOLOG | PROD`; define o emissor do
  autenticador (MFA) e o selo visual na interface.
- `INTEGRASAUDE_HOST_AMBIENTE` — host interno do servidor (homolog/prod).
- `INTEGRASAUDE_BACKUP_DIR`, `INTEGRASAUDE_BACKUP_EXTERNO`,
  `INTEGRASAUDE_BACKUP_CHAVE` — backup (produção).
- `INTEGRASAUDE_CONFIRMAR_BANCO` — usado só pelo procedimento, via
  `--confirmar-banco=...`; nunca vem do arquivo.

## Guardas

### Configuração central — `scripts/ambiente/ambientes.mjs`

Tabela única dos quatro ambientes (`AMBIENTES`), versão do PostgreSQL,
aliases dos nomes antigos (`teste`, `desenvolvimento`) e helpers puros
(`ehLocal`, `exigeBackup`, `exigeBackupExternoCifrado`, `ehNaoProdutivo`).

### Guarda de alvo — `scripts/ambiente/guardasAmbiente.mjs`

Funções puras, sem conexão: `analisarUrl`, `descreverAlvo`,
`validarAlvoDoAmbiente`, `exigirAlvoDoAmbiente`. Recusam (fail-closed):

1. ambiente desconhecido ou não declarado;
2. `DATABASE_URL` e `DIRECT_URL` apontando para alvos diferentes;
3. banco ou porta diferentes do ambiente declarado;
4. host local em ambiente remoto, ou host remoto em ambiente local;
5. host diferente do declarado pelo servidor;
6. usuário diferente do usuário de migração (o da aplicação não faz DDL);
7. produção sem `INTEGRASAUDE_CONFIRMAR_BANCO` igual ao nome do banco.

A senha nunca é impressa: `descreverAlvo` mostra só `host:porta/banco`.

### Guardas já existentes, reaproveitadas

- `scripts/migracao/guardaMigracao.mjs` — passou a **derivar** a tabela
  `AMBIENTES` de `scripts/ambiente/ambientes.mjs` (não há segunda regra),
  ganhou as entradas `homolog` e `prod`, mantém a proibição da porta 5435 e a
  exigência de identidade SQL/container.
- `scripts/testes/integracao/guardaAmbienteTeste.mjs` — inalterada; continua
  sendo a guarda do ambiente de testes (5434, `integrasaude_test`).
- `scripts/migracao/migrar.mjs` — passou a ler `INTEGRASAUDE_HOST_AMBIENTE` do
  arquivo de ambiente e a aceitar `--confirmar-banco=<banco>` (produção).

### Verificação de ambiente

```
npm run ambiente:listar                                  # os quatro ambientes
npm run ambiente:verificar -- --ambiente=dev             # valida o alvo atual
npm run ambiente:testar                                  # 48 provas das guardas
```

`ambiente:verificar` é somente leitura: não conecta, não grava, não migra.

## Comandos npm padronizados

| Comando | O que faz |
|---|---|
| `npm run ambiente:listar` | lista os quatro ambientes |
| `npm run ambiente:verificar -- --ambiente=<x>` | valida o alvo declarado |
| `npm run ambiente:testar` | testes das guardas de ambiente |
| `npm run migracao:dev` | migra `integrasaude_dev` (5433) — equivale a `migracao:desenvolvimento` |
| `npm run migracao:teste` | migra `integrasaude_test` (5434) |
| `npm run migracao:homolog` | migra `integrasaude_homolog` (VPS) |
| `npm run migracao:producao -- --confirmar-banco=integrasaude_prod` | migra `integrasaude_prod` (VPS) |

`npm run migracao:desenvolvimento` foi mantido como nome antigo. Os comandos
`migracao:*` continuam passando pelo procedimento protegido: `npx prisma
migrate deploy` direto é bloqueado de propósito.

## Processo de publicação (etapas seguintes — não executadas aqui)

1. **Branches**: `main` = produção; `develop` = integração; `homolog` dispara
   publicação em homologação.
2. **Homologação**: publicação automática por workflow ao integrar em
   `homolog`, com migração rodando **dentro** da VPS (sem expor o PostgreSQL).
3. **Produção**: somente por disparo manual, com aprovação obrigatória
   (GitHub `environment: production` + required reviewers) e tag de release
   `vAAAA.MM.DD-n`. Publica-se a **mesma versão aprovada em homologação**.
4. **Migração**: sempre com backup prévio; aborta se o backup falhar.
   `_prisma_migrations` é a fonte de verdade. Nunca `migrate reset` nem
   `db push`.
5. **Rollback de versão**: link `current` → release anterior (o banco não
   volta; migração é aditiva). Rollback de banco só por restore do dump
   pré-migração, com confirmação digitada.
6. **Verificação de limitações do plano GitHub**: confirmar, antes de
   configurar, o que o plano atual permite em proteção de branches, ambientes
   protegidos e aprovação de deploys (branch protection e environments com
   required reviewers dependem do plano).
7. **Identificação visual dos ambientes não produtivos**: selo na interface
   (`ehNaoProdutivo`), alimentado por `INTEGRASAUDE_AMBIENTE`.

## Testes

```
node scripts/testes/ambiente.mjs          # 48 provas, sem banco e sem rede
node scripts/testes/integracao/protecaoMigracao.test.mjs   # 18 provas (migração)
```

Ambos entram em `npm run check` (o primeiro também em `npm test`).
