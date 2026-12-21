# Comandos do dia a dia

Todos os comandos rodam na raiz do projeto. Nunca execute `npx prisma migrate
deploy` diretamente: use `npm run test:integracao:preparar`, que aponta para o
banco de teste e passa pela guarda de migração.

## Desenvolvimento

| Comando | O que faz |
|---|---|
| `npm run dev` | servidor de desenvolvimento |
| `npm run build` | build de produção |
| `npm run check` | ESLint, `prisma validate`, testes unitários, diagnóstico de migrações, proteção de migração, artefatos sensíveis |
| `npm run check:completo` | o acima + build |
| `npm test` | testes que não precisam de banco |
| `npm run test:mfa` | regras puras do segundo fator |

## Ambientes (dev · test · homolog · prod)

| Comando | O que faz |
|---|---|
| `npm run ambiente:listar` | lista os quatro ambientes e suas regras |
| `npm run ambiente:verificar -- --ambiente=<dev\|test\|homolog\|prod>` | valida o alvo atual (somente leitura, sem conexão) |
| `npm run ambiente:testar` | testes das guardas de ambiente (48 provas) |
| `npm run migracao:dev` | migra `integrasaude_dev` (5433) — mesmo efeito de `migracao:desenvolvimento` |
| `npm run migracao:teste` | migra `integrasaude_test` (5434) |
| `npm run migracao:homolog` | migra `integrasaude_homolog` (VPS, host interno) |
| `npm run migracao:producao -- --confirmar-banco=integrasaude_prod` | migra `integrasaude_prod` (VPS, com confirmação) |

Modelos de variáveis: `.env.example` (dev), `.env.test.example` (test),
`.env.homolog.example` (homolog), `.env.production.example` (prod) — nenhum
com credencial. Definição central e regras: `scripts/ambiente/ambientes.mjs` e
`docs/AMBIENTES_E_PUBLICACAO.md`.

## Banco de teste (127.0.0.1:5434)

| Comando | O que faz |
|---|---|
| `npm run test:integracao:verificar` | confirma que o alvo é `127.0.0.1:5434/integrasaude_test` |
| `npm run test:integracao:container` | sobe o container de teste |
| `npm run test:integracao:preparar` | aplica as migrações no 5434 (único caminho autorizado) |
| `npm run test:integracao:servidor` | sobe o servidor de integração em `localhost:3100` |

Os bancos `5433` (desenvolvimento) e `5435` (homologação) **não** são tocados
por nenhum destes comandos.

## Suítes de integração

| Comando | Precisa do servidor em `:3100`? |
|---|---|
| `npm run test:integracao:tutores` | não |
| `npm run test:integracao:animais` | não |
| `npm run test:integracao:esporotricose` | não |
| `npm run test:integracao:integridade` | não |
| `npm run test:integracao:negativos` | não (não abre banco) |
| `npm run test:integracao:diagnostico` | não (não abre banco) |
| `npm run test:integracao:rate-limit` | sim |
| `npm run test:integracao:autenticacao` | sim (Playwright) |
| `node --env-file=.env.test scripts/testes/integracao/mfa.test.mjs` | sim (Playwright) |

## Administração de usuários

| Comando | O que faz |
|---|---|
| `npm run bootstrap:admin` | cria o administrador inicial (interativo, senha oculta) |
| `node scripts/redefinir-senha-admin.mjs --login=<login> --confirmar-banco=<nome>` | redefine a senha e força a troca no próximo acesso |
| `node scripts/redefinir-mfa-admin.mjs --login=<login> --confirmar-banco=<nome>` | apaga o segundo fator do usuário (exige acesso ao terminal; audita `RECUPERACAO_MFA`) |

Os dois scripts de redefinição exigem `--confirmar-banco` com o nome exato do
banco: é a barreira contra executar no ambiente errado.

## Verificação em duas etapas

- A chave de cifra do segredo (`MFA_CHAVE_CIFRA`) é **por ambiente** e não pode
  ser a mesma do `JWT_SECRET`. Gere com
  `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
- `INTEGRASAUDE_AMBIENTE` define o emissor exibido no aplicativo autenticador
  (DEV, TEST, HOMOLOG, PROD).
- Sem a chave, o cadastro e a validação falham de propósito (fail-closed).
