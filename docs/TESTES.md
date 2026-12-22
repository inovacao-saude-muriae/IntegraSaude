# Testes e verificação automatizada

## Comandos

| Comando | O que roda | Precisa de banco? |
|---|---|---|
| `npm run check` | ESLint, `prisma validate`, testes unitários, diagnóstico de migrações, proteção de migração, artefatos sensíveis | não |
| `npm run check:completo` | o acima + build de produção | não |
| `npm test` | `lib-excel`, `lib-datas`, importação de pacientes, ficha de fiscalização | não |
| `npm run test:integracao:verificar` | confere que o alvo é `127.0.0.1:5434/integrasaude_test` | sim |
| `npm run test:integracao:preparar` | aplica as migrações no 5434 e valida estrutura | sim |
| `npm run test:integracao:servidor` | sobe o servidor de integração em `localhost:3100` | sim |
| `npm run test:integracao:tutores` | Pessoa Central e vínculo tutor | sim |
| `npm run test:integracao:animais` | CCZ animais | sim |
| `npm run test:integracao:integridade` | integridade de animais | sim |
| `npm run test:integracao:esporotricose` | esporotricose e relatórios | sim |
| `npm run test:integracao:regulacao` | Regulação: pedidos, liberação, cotas, catálogos, permissões, auditoria, concorrência, consulta e rotas | sim |
| `npm run test:integracao:negativos` | guarda de migração (não abre banco) | não |
| `npm run test:integracao:diagnostico` | classificação de migrações (não abre banco) | não |
| `node scripts/testes/limites-importacao.mjs` | limites de arquivo em importações | não |
| `npm run test:integracao:autenticacao` | suíte de autenticação no navegador real (Playwright): login, primeiro acesso, logout, sessão revogada, vínculo retirado, redefinição de senha | sim |
| `npm run test:integracao:rate-limit` | rate limit persistente: repetidas, simultâneas, reinício, multi-instância, desbloqueio, NAT, IP forjado, banco fora, limpeza | sim |
| `npm run test:mfa` | regras puras do segundo fator (lib-mfa) | não |
| `node --env-file=.env.test scripts/testes/integracao/mfa.test.mjs` | suíte do MFA ponta a ponta: login em duas etapas, replay, recuperação, concorrência, disputa entre administradores, auditoria | sim |

`npm run check` encerra com código 1 em qualquer falha — é a barreira que
impede commit de árvore quebrada.

## Verificação em duas etapas — suíte `mfa.test.mjs`

**50 verificações, 0 falha** (resultado final do Lote E, 2026-12-21), todas no
banco de teste (`127.0.0.1:5434`), com Playwright para os caminhos de
navegador.

- **Login em duas etapas**: senha correta **não** cria sessão; o código cria.
- **Anti-replay**: o mesmo código é recusado na segunda tentativa, inclusive
  com duas requisições simultâneas (uma só é aceita).
- **Sessão sem segundo fator** (`mfa_verificado = false`): página operacional
  vai para `/configurar-mfa`, API responde **403** e a operação disparada pela
  própria página não é executada.
- **Disputa entre administradores** (bloco 10): duas sessões independentes,
  requisições disparadas no mesmo instante com `node:http`. Resultado medido:

  | | valor |
  |---|---|
  | administradores efetivos antes | `mfa.par1`, `mfa.par2` |
  | respostas HTTP | **200 / 403** |
  | administradores efetivos depois | `mfa.par1` |

  A suíte exige que **não** sejam `200/200`, que a recusa seja de regra de
  negócio (403/409, nunca 500) e que sobre pelo menos um administrador. No
  bloco 10b — exatamente dois administradores efetivos, sessões reais e
  requisições no mesmo instante — a resposta medida foi **200 / 403** com
  exatamente um administrador efetivo restante, mantendo perfil
  `ADMINISTRADOR` e `usuarios:editar`.

- **Autorização (bloco 10c)**: conta sem permissão de gestão recebe **403**
  com sessão viva (a recusa é da autorização); permissão concedida durante a
  sessão responde **200** e, revogada no banco, a mesma sessão volta a **403**.
- **Auditoria**: os eventos de MFA registram login/ip e **nunca** o código ou o
  segredo.

## Suíte de integração da Regulação — `regulacao.test.mjs`

Criada em 22/12/2026 (branch `test/regulacao-integracao`), no mesmo padrão
das suítes anteriores: servidor de integração em `localhost:3100`, banco
`integrasaude_test` (5434), sessão JWT real e RBAC real, Server Actions
chamadas pelo HTTP (`Next-Action`).

**71 verificações: 69 OK · 2 falhas registradas (defeitos, não corrigidos).**

Cenários: criação de pedido e vínculo com a Pessoa Central; disponibilidade do
procedimento (inativo e tipo de exame inativo); segundo pedido igual sem
sobrescrita; liberação com cota, competência, valor congelado e médico;
retorno a "Aguardando" limpando a liberação; troca para procedimento inativo
recusada; cancelamento com motivo mínimo, preservação do registro e histórico;
exclusão só com `novo_pedido:excluir`; cotas financeiras por
categoria/competência (normalização de valor, atualização em vez de duplicar,
valor negativo recusado); catálogos (médico/UBS em CAIXA ALTA, UF maiúscula,
procedimento); permissões (sem módulo, sem sessão, AUDITOR, OPERADOR sem
permissão de admin); auditoria de CRIAR/LIBERAR/CANCELAR/EXCLUIR/SALVAR;
duas liberações simultâneas do mesmo pedido (sem 500 e com estado coerente);
consulta (`getPedidosExames`), cotas, dados auxiliares, relatório de auditoria
(200/403/401) e rotas `/api/regulacao/*`.

### Defeitos encontrados (registrados, não corrigidos)

| Código | Onde | O que acontece | Impacto |
|---|---|---|---|
| **REG-1** | `getPedidosExames` (mapeamento) | pedido com status `Cancelado` no banco aparece na consulta como se estivesse no estado anterior (`Liberado`) | a tela mostra o pedido cancelado como liberado; o registro e o histórico estão corretos no banco |
| **REG-2** | `createPedidoExame` e `releasePaciente` | guarda é `requireAcessoModulo` (qualquer vínculo ativo do módulo), não `requirePermissao(..., "novo_pedido", "criar"/"editar")` — o perfil AUDITOR (somente leitura) cria e libera pedidos | perfil de leitura ganha poder de escrita na fila e na liberação |
| **REG-3** | rota `GET /api/regulacao/procedimentos` | sem sessão responde **500** com `{ success:false, error:"Sessão inválida ou expirada." }`, em vez de 401 | erro de autorização chega como falha de servidor (sem exposição de dados) |

Os três são observados pela suíte: REG-1 e REG-2 em verificações que falham
até a correção; REG-3 em nota registrada na saída (a verificação aceita
qualquer 4xx/5xx sem dados). Nenhuma correção foi aplicada — decisão do
usuário.

## Regras

- **Não afirme que testou o que não executou.** Distinga verificações
  executadas de configurações apenas preparadas.
- **Contagem de verificações não é cobertura.** 414 verificações aprovadas não
  significam 414 comportamentos cobertos, e a maior parte está concentrada no
  CCZ.
- **Teste que pula cenário não conta.** Se um cenário depende de estado criado
  por outro, garanta a pré-condição explicitamente.
- **Expectativa obsoleta não é defeito de código.** Quando a regra mudou por
  migração aprovada, atualize a expectativa — e registre o motivo.
- **Não altere teste para esconder defeito.** Se o código está errado, corrija o
  código.
- Dados de teste são **fictícios** e a suíte apaga o que criou.

## Massa de teste

Cada suíte usa um prefixo próprio (ex.: `ANM-ZZ-FISC-<sufixo>`) e, no início,
remove apenas o resíduo de execuções anteriores com o mesmo prefixo.

## Estado atual (2026-12-16)

Executado e aprovado:

- `npm run check` — ESLint 0 erros (3 avisos `react-hooks/exhaustive-deps`
  pré-existentes), `prisma validate` válido, testes unitários OK, 40
  verificações de diagnóstico, 18 de proteção, 0 artefatos sensíveis.
- Suítes de integração no 5434: 414 OK / 0 falha
  (integridade 77, tutores 42, animais 96, esporotricose 181, proteção 18).
- `lib-rate-limit` 25 OK (regra pura: janela, bloqueio progressivo com teto,
  normalização de IP, NAT, IP forjado, erro de banco não libera).
- `test:integracao:rate-limit` 14 OK (persistência real no PostgreSQL).
- `test:integracao:autenticacao` 25 OK (Playwright, Chromium), estável em três
  execuções seguidas.

Playwright está instalado **como devDependency, apenas para testes**: `npm
test` não carrega navegador. Continua não existindo percentual de cobertura de
código; não invente esse número.

## Proteção do administrador inicial (testes)

Provado por execução real no 5434 antes e depois da correção:

1. `bootstrap:admin` com senha **forte** grava `primeiro_acesso = true` e um
   registro `BOOTSTRAP` em `audit_logs` com `user_cpf = sistema:bootstrap-admin`.
2. `DELETE /api/gerenciamento/usuarios/<cpf>/acessos?modulo=GESTAO` no único
   administrador devolve **409** e o vínculo permanece ativo.
3. `redefinir-senha-admin` com `--confirmar-banco=<nome>`: `primeiro_acesso`
   volta a `true`, sessões anteriores apagadas, vínculos preservados, registro
   `RECUPERACAO_SENHA` gravado, nenhuma senha em `audit_logs`.
4. Último administrador: desativar a própria conta, rebaixar o perfil, remover
   as permissões de gestão e dois `DELETE` simultâneos do vínculo GESTAO
   devolvem **409** e o vínculo permanece; com outro administrador ativo a
   remoção é permitida (**200**).
5. IP não forjável: com o servidor sem proxy declarado, o `x-forwarded-for`
   enviado pelo cliente é descartado e nenhum balde é criado com o IP forjado.

## Integração contínua

`.github/workflows/verificacao.yml` — **preparado, nunca executado** (sem acesso
ao GitHub Actions a partir desta máquina). Quatro jobs: verificações rápidas,
integração com `postgres:18-alpine` efêmero, detecção de segredos (gitleaks) e
auditoria de dependências informativa. Nenhum deploy.

## Pendência de CI (2026-12-16)

O run `49902049447` (commit `4b19ed3`) fechou com **3 de 5 jobs aprovados**
(`Verificações rápidas`, `Detecção de segredos`, `Auditoria de dependências`).
Os dois jobs de integração pararam em **`Initialize containers`**, antes de
qualquer código rodar:

```
docker pull postgres:18-alpine
Error response from daemon: authentication required - incorrect username or password
```

O run imediatamente anterior (`49862024147`) aprovou os cinco jobs com a mesma
configuração, e o repositório/organização **não tem segredo de registro
Docker**. Quatro reprocessamentos seguidos falharam no mesmo ponto: é
indisponibilidade do Docker Hub, não defeito do projeto. As mesmas suítes foram
executadas localmente e aprovadas (seção acima). Nova tentativa de reprocessar
os jobs pendentes fica em aberto.

## Integração contínua — run 10 (commit `fa3094d`, 2026-12-21)

GitHub Actions, workflow "Verificação", run **50877637661**: **success**, os
cinco jobs concluídos com sucesso.

| Job | Resultado |
|---|---|
| Verificações rápidas (ESLint, prisma validate, unitários, migrações, build) | success |
| Integração (banco descartável) | success |
| Integração (servidor HTTP: autenticação, tutores, animais, integridade, esporotricose) | success |
| Detecção de segredos (gitleaks) | success |
| Auditoria de dependências (npm audit, informativo) | success |

A execução anterior (run 9, `bae03d3`) falhou apenas no job de servidor HTTP:
`.env.test.example` não define `MFA_CHAVE_CIFRA` e o cadastro do segundo fator
falha fechado. O passo "Gerar segredo de teste" do job passou a gerar a chave
(32 bytes em base64, por execução, nunca impressa) — correção em
`fa3094d`.

## Encerramento do Lote E (2026-12-21)

| Verificação | Resultado |
|---|---|
| `mfa.test.mjs` | **50 OK · 0 FALHA** |
| `test:integracao:autenticacao` | **27 OK / 0 FALHA** (antes e depois do build) |
| `test:integracao:rate-limit` | **14 OK / 0 FALHA** (antes e depois do build) |
| `npm run check` | ✔ aprovado |
| `npm run build` | ✔ |
| `npx eslint` nos arquivos alterados | 0 erros |

Suítes aprovadas em rodadas anteriores e não repetidas no encerramento:
`lib-excel` 28 · `lib-datas` 79 · `lib-env` 15 · `lib-rate-limit` 25 ·
`limites-importacao` 30 · `lib-mfa` 28 · `lib-permissions` 11 ·
`diagnosticoMigracoes` 48 · `protecaoMigracao` 18 · `pessoaTutor` 42 ·
`animais` 96 · `esporotricose` 181 · `integridadeAnimais` 77.

## O que ainda falta

- Testes de autenticação, sessão, revogação e RBAC por módulo.
- Testes dos demais módulos (Regulação, Junta, Farmácia Judicial, Processos).
- Executar o workflow de CI pela primeira vez e corrigir o que falhar.
- Verificação de segredos no **conteúdo** dos arquivos versionados
  (`verificarArtefatosSensiveis.mjs` confere nome; o gitleaks, quando rodar,
  cobre o histórico).
- Testes de UI: dependem de Playwright, que não está instalado.
