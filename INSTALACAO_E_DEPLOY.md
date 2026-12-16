# INSTALACAO_E_DEPLOY

Guia para instalar o IntegraSaúde em uma VPS nova. Os comandos vêm do `package.json` e dos scripts do repositório. **Itens marcados "recomendação" não estão automatizados no repositório** (não há Dockerfile da aplicação, nem pipeline de CI/CD, nem unidade systemd versionada).

Nunca registre valores reais de senhas, `JWT_SECRET` ou `DATABASE_URL` em documentos, tickets ou commits.

## 1. Requisitos
- Linux (recomendação: Ubuntu LTS), 2 vCPU / 4 GB RAM, disco para banco e backups.
- **Node.js >= 20.19** (`engines`) e npm.
- **PostgreSQL 16** (versão usada em desenvolvimento).
- Git. Cliente `pg_dump`/`psql`.
- Recomendação: Nginx (ou similar) com HTTPS na frente da aplicação; gerenciador de processos (systemd ou PM2); firewall liberando só 80/443 e SSH. O PostgreSQL **não** deve ficar exposto à internet.

## 2. PostgreSQL
Instalação local no servidor ou Docker (`docker-compose.yml` do repositório sobe `postgres:16` com banco `integrasaude`, porta host 5433 — **é configuração de desenvolvimento; troque a senha em produção**).

Criação manual (substitua os valores):
```sql
CREATE ROLE integrasaude_app LOGIN PASSWORD '<senha-forte>';
CREATE DATABASE integrasaude OWNER integrasaude_app;
```
O usuário precisa poder criar objetos (migrações criam tabelas, enums, função e trigger).

## 3. Código e dependências
```bash
git clone https://github.com/inovacao-saude-muriae/IntegraSaude.git
cd IntegraSaude
npm ci          # ou npm install
```

## 4. Variáveis de ambiente
Copie `.env.example` para `.env.local` (ou `.env`; `prisma.config.js` e os scripts leem `.env.local` primeiro e depois `.env`). **Não versionar.**

| Variável | Obrigatória | Uso |
|---|---|---|
| `DATABASE_URL` | sim | `postgresql://usuario:senha@host:porta/integrasaude` (validada em `src/lib/env.js`; deve começar com `postgresql://`) |
| `DIRECT_URL` | opcional | conexão direta para o Prisma CLI (lida em `prisma.config.js`) |
| `JWT_SECRET` | sim | segredo de assinatura da sessão; mínimo recomendado 32 caracteres. Gerar: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `GESTOR_LOGIN` | para o bootstrap | login institucional do administrador, formato `nome.sobrenome` (padrão `admin.sistema`; fallback `GESTOR_CPF`) |
| `GESTOR_NOME` | opcional | nome exibido do administrador |
| `GESTOR_SENHA` | para o bootstrap | senha **individual** usada **somente na criação** da conta. Mínimo 8, com maiúscula, minúscula, número e especial |
| `GESTOR_USERNAME` | opcional | username histórico do gestor |
| `NODE_ENV` | produção | `production` (ativa cookie `secure`) |
| `PORT` | opcional | consta no `.env.example`, mas `npm start` usa a porta padrão do Next; passe `-p` se necessário |

`BASE_URL` e `OUT_DIR` aparecem apenas em scripts de teste.

## 5. Migrações (instalação nova)
```bash
npx prisma generate
npm run migracao:teste          # ambiente de testes (127.0.0.1:5434)
npm run migracao:desenvolvimento # banco de desenvolvimento
```
- O comando **autorizado** é `npm run migracao:*`. Ele passa pela guarda de
  ambiente (`scripts/migracao/guardaMigracao.mjs`), confere o destino e só
  então aplica. `npx prisma migrate deploy` **direto é bloqueado de propósito**
  e falha sem sequer informar a porta do banco — ver `docs/BANCO_DE_DADOS.md`.
- O procedimento aplica as **65 migrações** em ordem e **não** apaga dados.
- Antes de aplicar, ele compara os diretórios de `prisma/migrations/` com o
  histórico do banco e classifica cada migração (aplicada, pendente,
  revertida, com falha, checksum divergente, arquivo ausente). Falha,
  divergência ou arquivo ausente **bloqueiam** a aplicação.
- `--seco` mostra o diagnóstico sem aplicar nada.
- **Não use** `npm run db:reset` (apaga o banco) nem `npm run db:push`
  (removidos). `db:migrate` falha de propósito: migração direta é recusada.
- Em banco antigo com histórico divergente, a migração `20261109120000_baseline_alinhar_historico` já trata o alinhamento. Não reordene migrações.

## 6. Administrador inicial (bootstrap)
Defina `GESTOR_LOGIN`, `GESTOR_NOME` e `GESTOR_SENHA` no `.env.local` e execute **uma** das opções:
```bash
npm run db:seed      # prisma db seed -> prisma/seed.js (usa prisma/bootstrapAdmin.js)
npm run db:admin     # node scripts/provisionar-admin-inicial.mjs --gravar
```
Para simular sem gravar: `node scripts/provisionar-admin-inicial.mjs` (sem `--gravar`).

Comportamento:
- Cria a conta técnica (`tipo_conta = TECNICA`, sem CPF, sem Pessoa Central) com vínculo `ADMINISTRADOR/TODOS` em **cada um dos 6 módulos**.
- **Idempotente**: reexecutar não altera conta existente (senha, vínculos, permissões intactos).
- Se `GESTOR_SENHA` for pública/fraca, a **troca de senha no primeiro acesso é obrigatória**.
- Depois do primeiro login, a senha atual é a que o administrador definiu; **`GESTOR_SENHA` não a representa mais**. Remova a senha do `.env.local` ou guarde-o com permissão restrita (`chmod 600`).

Recuperar acesso (esqueceu a senha do administrador):
```bash
echo "<nova-senha>" | node scripts/redefinir-senha-admin.mjs            # simulação
echo "<nova-senha>" | node scripts/redefinir-senha-admin.mjs --gravar    # grava
# --login <login> para outra conta técnica; recusa banco diferente de "integrasaude"
```
Atenção ao histórico do shell ao digitar a senha.

Ambiente antigo com a conta `00000000000`: `node scripts/converter-admin-tecnico.mjs` (simulação) e depois `--gravar`, após backup.

## 7. Build e execução
```bash
npm run build
npm start              # next start (porta 3000 por padrão)
```
Recomendação: executar como serviço (systemd/PM2) com `NODE_ENV=production`, reiniciar em falha, e Nginx como proxy reverso com TLS apontando para a porta da aplicação. Em desenvolvimento: `npm run dev` (escuta em `0.0.0.0:3000` com `--turbo`).

Verificação pós-instalação: abrir `/login`; entrar com o administrador; conferir `/gerenciamento/usuarios` e a criação de um usuário de teste; rodar `npm run lint`.

## 8. Atualização de versão
```bash
git pull
npm ci
npx prisma generate
npx prisma migrate deploy
npm run build
# reiniciar o serviço
```
**Sempre faça backup antes** de `migrate deploy`. Migrações novas só adicionam; revise o SQL antes.

## 9. Backup e restauração
Scripts PowerShell (Windows) em `scripts/`: `backup-database.ps1`, `restore-database.ps1`, `list-backups.ps1` (ver `scripts/README-BACKUP.md`). Na VPS Linux, use `pg_dump`/`pg_restore` diretamente:
```bash
pg_dump -Fc -h <host> -U <usuario> -d integrasaude -f integrasaude-$(date +%F).dump
# restaurar em banco VAZIO (nunca sobre produção sem decisão explícita):
pg_restore -h <host> -U <usuario> -d integrasaude_restaurado --no-owner integrasaude-AAAA-MM-DD.dump
```
- A pasta `backups/` é ignorada pelo Git. Guarde cópias fora do servidor, criptografadas: o banco contém dados de saúde (LGPD).
- Recomendação: rotina diária agendada (cron) e teste periódico de restauração.

## 10. Segurança operacional
- `.env.local` com permissão restrita; **nunca** commitar nem imprimir.
- Troque as credenciais padrão do `docker-compose.yml` fora do desenvolvimento.
- Cookie de sessão `httpOnly`, `secure` em produção (exige HTTPS). Sessão de 8 horas.
- Limitação de tentativas de login em memória do processo (5/min e bloqueio de 30 min após 10 falhas); com várias instâncias, cada uma conta separadamente.
- Não use dados reais em ambiente de desenvolvimento e **não rode** `scripts/zerar-banco-desenvolvimento.mjs`, `limpar-*.mjs` ou `db:reset` em produção.

## 11. Scripts úteis (leia antes de rodar)
| Script | Finalidade |
|---|---|
| `scripts/provisionar-admin-inicial.mjs` | cria o administrador (idempotente) |
| `scripts/redefinir-senha-admin.mjs` | redefine senha do administrador |
| `scripts/converter-admin-tecnico.mjs` | converte conta legada em técnica |
| `scripts/completar-acessos-admin.mjs` | completa vínculos do administrador |
| `scripts/inserir-servicos-junta.mjs` | cadastra serviços/especialidades da Junta (idempotente) |
| `scripts/inserir-medicamentos-lista.mjs`, `importar-entradas-estoque.mjs` | cargas da Farmácia (idempotentes) |
| `scripts/zerar-banco-desenvolvimento.mjs`, `limpar-*.mjs` | **destrutivos**, só em desenvolvimento |
