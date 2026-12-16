# Contenção do PostgreSQL e rotação de credenciais

Procedimento pronto para execução **mediante autorização**. Nada deste
documento foi aplicado nos bancos permanentes.

## O que está exposto hoje

Levantamento feito em 2026-12-16, sem alterar nada:

| Item | Situação |
|---|---|
| Publicação de portas do `integrasaude_db` | `0.0.0.0:5433` e `[::]:5433` |
| Alcance pela rede local | **sim** — `192.168.0.215:5433` aceita conexão |
| Senha do `docker-compose.yml` | **válida** no banco atual |
| Usuário `admin` | superusuário, com `CREATEDB` e `CREATEROLE` |
| `ssl` | `off` |
| `listen_addresses` | `*` |
| `pg_hba.conf` | loopback em `trust`; rede externa em `scram-sha-256` |
| Credencial usada pela aplicação (`.env.local`) | `admin` (superusuário) |

**Risco**: qualquer máquina da rede local que alcance a porta 5433 e conheça a
senha do repositório entra como superusuário. `trust` no loopback significa que
qualquer processo da máquina entra sem senha.

## O que já está corrigido no repositório

- `docker-compose.yml` não tem mais senha literal: exige
  `${POSTGRES_USER}` e `${POSTGRES_PASSWORD}` do `.env` (não versionado). Sem
  elas o compose **recusa subir** — verificado: `docker compose config` falha
  com "required variable POSTGRES_PASSWORD is missing a value".
- `docker-compose.yml` publica em `127.0.0.1:5433:5432`, como o de testes já
  fazia na 5434.
- `scripts/banco/separarUsuarios.sql` cria os três usuários com privilégio
  mínimo. Validado em banco descartável (postgres:16, porta 5447, já removido):
  - `integrasaude_migracao` aplica as 65 migrações e é dono do banco;
  - `integrasaude_app` faz `SELECT`/`INSERT`/`UPDATE`/`DELETE`, e recebe
    **`permission denied`** em `CREATE TABLE`, `CREATE DATABASE`,
    `CREATE ROLE` e `TRUNCATE`;
  - nenhum dos dois é superusuário, tem `CREATEDB` ou `CREATEROLE`.

## Procedimento — Fase A: fechar a porta

Impacto: **o container é recriado**; o volume `integrasaude_data` é preservado,
não há perda de dados. A aplicação em execução perde a conexão por alguns
segundos e reconecta.

Pré-requisito: `docker-compose.yml` novo (já no repositório) e `.env` com
`POSTGRES_USER`/`POSTGRES_PASSWORD` iguais aos do banco atual.

```bash
cd "C:/Users/Jefinny/Documents/10. IntegraSaude"

# 1. Backup antes de qualquer coisa
docker exec integrasaude_db pg_dump -U admin -d integrasaude -Fc \
  > "C:/Users/Jefinny/Documents/backups-integrasaude/integrasaude_dev_pre_contencao.dump"

# 2. Confirmar que o compose resolve as variáveis
docker compose config --quiet

# 3. Recriar apenas o container (o volume fica)
docker compose up -d --force-recreate

# 4. Conferir: deve mostrar 127.0.0.1:5433 apenas
docker ps --filter name=integrasaude_db --format "{{.Ports}}"

# 5. Confirmar que a rede local NÃO alcança mais
#    (esperado: falha de conexão)
```

Recuperação em caso de falha: `docker compose down` (sem `-v`, que apagaria o
volume) e `docker compose up -d` com o arquivo anterior, guardado por
`git stash` ou `git show HEAD~1:docker-compose.yml`.

## Procedimento — Fase B: rotacionar a senha do administrador

A senha do repositório é pública. Trocar `POSTGRES_PASSWORD` no compose **não**
altera um volume já inicializado — a senha é definida na criação do cluster.

```bash
# 1. Nova senha, gerada localmente (não usar a do repositório)
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"

# 2. Trocar por dentro do container (nunca por psql de fora, nunca em log)
docker exec -i integrasaude_db psql -U admin -d integrasaude -c \
  "ALTER ROLE admin WITH PASSWORD '<nova-senha>'"

# 3. Atualizar .env e .env.local (ambos não versionados)
#    DATABASE_URL / DIRECT_URL passam a usar a nova senha.

# 4. Reiniciar a aplicação e confirmar que conecta.
```

## Procedimento — Fase C: separar usuários

Ordem importa: os usuários precisam existir antes de a migração rodar como
`integrasaude_migracao`, e os privilégios de dados são concedidos **depois**,
pelo próprio dono das tabelas.

```bash
# 1. Etapa 1 como administrador: cria os usuários e transfere a posse
docker exec -i integrasaude_db psql -U admin -d integrasaude -v ON_ERROR_STOP=1 \
  -v etapa=1 -v senha_app='<senha-app>' -v senha_migracao='<senha-migracao>' \
  < scripts/banco/separarUsuarios.sql

# 2. Aplicar as migrações como integrasaude_migracao
#    (usar o procedimento protegido; nunca `prisma migrate deploy` direto)

# 3. Etapa 2 como integrasaude_migracao (dono): concede DML à aplicação
docker exec -i integrasaude_db psql -U integrasaude_migracao -d integrasaude \
  -v ON_ERROR_STOP=1 -v etapa2=1 < scripts/banco/separarUsuarios.sql

# 4. .env.local passa a usar integrasaude_app para DATABASE_URL
#    e integrasaude_migracao para DIRECT_URL.
```

Ordem inversa (grants antes das migrações) faz as tabelas novas nascerem sem
privilégio para a aplicação — foi reproduzido no banco descartável.

## O que ainda depende de autorização

- Recriar o container `integrasaude_db` (Fase A).
- Executar `ALTER ROLE` no banco permanente (Fase B).
- Criar os usuários e transferir a posse do banco (Fase C).

Nenhuma dessas operações foi executada.
