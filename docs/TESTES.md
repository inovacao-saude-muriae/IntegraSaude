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
| `node --env-file=.env.test scripts/testes/integracao/mfa.test.mjs` | suíte do MFA ponta a ponta: login em duas etapas, isolamento do campo de código em relação ao usuário, replay, recuperação, concorrência, disputa entre administradores, auditoria | sim |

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

**92 verificações: 92 OK · 0 falha** (após a correção de REG-1, REG-2 e REG-3).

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

### Defeitos encontrados — corrigidos (viraram testes de regressão)

| Código | Onde | O que acontecia | Correção |
|---|---|---|---|
| **REG-1** | `getPedidosExames` (mapeamento) | pedido com status `Cancelado` no banco aparecia na consulta no estado anterior (`Liberado`) | mapeamento passou a devolver o `status` real do banco; a consulta, o filtro de status e o histórico ficam coerentes |
| **REG-2** | `createPedidoExame`, `updatePedidoExame`, `updateCommunicationDate`, `releasePaciente` | guarda era `requireAcessoModulo` (qualquer vínculo ativo do módulo): o perfil AUDITOR (somente leitura) criava, liberava, editava e atualizava comunicação | cada operação exige a permissão específica do catálogo: `novo_pedido:criar`, `novo_pedido:editar`, `lista_espera:editar`, `liberados:liberar` |
| **REG-3** | rota `GET /api/regulacao/procedimentos` | sem sessão respondia **500** com a mensagem interna em vez de 401 | 401 sem sessão, 403 sem autorização, 500 só para erro interno (mensagem genérica, sem detalhe interno) |

As três correções têm teste permanente na suíte: `REG-1: consulta devolve o
status real do pedido cancelado`, os checks `REG-2: ...` (AUDITOR recusado em
criar/editar/comunicação/liberar, OPERADOR autorizado, perfil de leitura com a
permissão específica consegue criar e não consegue liberar) e `REG-3: ...`
(401/403/200 e ausência de detalhe interno na resposta).

O bloco 8 traz ainda, para **cada uma das quatro operações corrigidas**, o par
"autorizado executa / sem a permissão é recusado" — um usuário criado só para
o bloco recebe as permissões específicas (`novo_pedido:criar`,
`novo_pedido:editar`, `lista_espera:editar`, `liberados:liberar`) e outro só o
vínculo no módulo: `REG-2 createPedidoExame: autorizado cria` /
`... sem novo_pedido:criar é recusado`; `updatePedidoExame: autorizado edita` /
`... sem novo_pedido:editar é recusado`; `updateCommunicationDate: autorizado
atualiza` / `... sem lista_espera:editar é recusado`; `releasePaciente:
autorizado libera` / `... sem liberados:liberar é recusado`. Os dois usuários e
o pedido do bloco são removidos no fim.

**Cobertura que permanece aberta na Regulação** (funcionalidades existentes
sem teste): importação de pedidos (`analisarImportacaoPedidos`,
`importarPedidos`), importação de financeiro e de procedimentos, planejamento
por cidade (`getPlanejamentoCidades`, `savePlanejamentoCidade`), dashboard
gerencial (`obterDashboardGerencial`, `obterFiltrosDashboardRegulacao`),
`searchPessoa`/`searchPessoasAutocomplete`, `createPessoa`, `updatePessoa`,
`createMedico`/`updateMedico`/`deleteMedico`, `createUbs`/`updateUbs`/
`deleteUbs`, `createProcedimento`/`updateProcedimento`/`deleteProcedimento`,
`updateBillingDate`, `saveCotaFinanceira` (edição), a rota
`/api/regulacao/auditoria` em si (o relatório é coberto por Server Action) e os
fluxos de tela (fila, liberados, filtros e exportação).

**Diferença entre defeitos e verificações reprovadas:** os três defeitos são
as causas registradas; as duas verificações reprovadas na primeira execução
eram apenas os dois checks de REG-2 (`AUDITOR não cria pedido` e `AUDITOR não
libera pedido`) — os únicos que falhavam porque o defeito estava no código.
REG-1 já aparecia como check, mas passou a reprovar quando o cenário 4 deixou
de reutilizar um pedido liberado (o pedido cancelado próprio passou a ser
consultado) e REG-3 era só uma NOTA na saída, sem check próprio; agora os três
têm check. Ou seja: 3 defeitos, 2 checks reprovados — REG-1 e REG-3 não
estavam entre os reprovados por acidente de montagem do cenário, não por
estarem corretos.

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

## Gestão de estoque da Farmácia Judicial (2026-12-22)

Branch `feat/farmacia-gestao-estoque` — baixa de estoque por lote, estoque mínimo
por medicamento/concentração, alertas de vencimento e indicadores na página de
estoque. Suíte `scripts/testes/integracao/farmacia.test.mjs` ampliada do bloco 1
ao 12 (antes 93 verificações, agora **145 OK · 0 FALHA**).

| Bloco | Cobertura |
|---|---|
| 12-a | saldo físico (inclui lote vencido) × saldo disponível (exclui vencido) |
| 12-b | baixa recusada sem justificativa, com motivo inválido, quantidade 0 e acima do saldo; recusa não grava |
| 12-c | baixa parcial por avaria grava saldo anterior/posterior, motivo, justificativa, responsável; lote não é excluído |
| 12-d/e | baixa total de lote vencido e motivos `PERDA_EXTRAVIO`, `RECOLHIMENTO`, `OUTROS` |
| 12-f | saldo físico e disponível após as baixas (127) |
| 12-g | estoque mínimo: abaixo (BAIXO), igual (BAIXO), acima (OK), mínimo removido (sem limite), saldo zerado (ZERADO) |
| 12-h | lote zerado não gera alerta de vencimento (situação SEM_SALDO, fora das listas) |
| 12-i | validade hoje, no limite de 30 dias e em 31 dias; prazo configurável (60 dias) |
| 12-j | permissões: OPERADOR sem `baixa_estoque:gerenciar` e sem `estoque_minimo:gerenciar` recusado; AUDITOR recusado na baixa e liberado na leitura |
| 12-k | isolamento entre lotes e entre concentrações diferentes |
| 12-l | baixas simultâneas do mesmo lote: uma só consome o saldo; saldo nunca negativo |
| 12-m | baixa simultânea com dispensação do mesmo lote |
| 12-n | auditoria `BAIXAR:BaixaEstoque` e `CONFIGURAR:EstoqueMinimo` |
| 12-o | histórico em `farmacia_baixas_estoque` preservado (motivo, saldos, responsável) |

Resultado: **149 OK · 0 FALHA**, estável em **10 execuções seguidas**.
Correção de código achada pelo CI: `createMedicamento` não recusava nome
vazio (a suíte já afirmava a recusa) — validado em `createMedicamento`.
O cenário 12-m (baixa simultânea com dispensação) foi reescrito: a disputa
anterior era montada em cima de um lote que a dispensação não necessariamente
consumia (FEFO descia para o lote seguinte quando a baixa chegava antes), o que
gerava a falha intermitente — sem defeito no código da Farmácia (as duas
operações são serializadas por `FOR UPDATE` em medicamento → lote e o saldo
nunca ficou negativo). Ver `docs/ENCERRAMENTO_FARMACIA_CONCORRENCIA.md`.

Comandos: `npm run test:integracao:farmacia` (exige servidor de integração na
porta 3100 após `npm run build` e banco 5434). **Ativa no CI**
(`.github/workflows/verificacao.yml`, sem `|| true`).

### Junta Reguladora (`test:integracao:junta`)

10 blocos: paciente da Junta e vínculo com a Pessoa Central, serviços e
especialidades com inativação hierárquica, atendimentos, agendamentos,
consulta/filtros/escopo por serviço, prontuário unificado, dashboard,
segurança (sessão/módulo/rota), concorrência e auditoria.

Resultado: **98 OK · 0 FALHA**. Cobre autorização por funcionalidade
(`agendas:criar`/`agendas:excluir`), escopo por serviço, negativas sem gravação
parcial, inativação preservando histórico e auditoria. Ver
`docs/DEFEITOS_JUNTA.md` (JUN-1 e JUN-2 corrigidos).

Comando: `npm run test:integracao:junta` (servidor 3100 após `npm run build`
e banco 5434).

### Processos Judiciais (`test:integracao:processos`)

11 blocos: catálogo próprio (especialidades, procedimentos, vínculo N:N),
cadastro de processo (obrigatórios, duplicidade, catálogo e vínculo), pasta do
módulo (uma por CPF, número único), Pessoa Central (falecido, unificado,
inexistente), consulta/filtros/busca, edição (troca de paciente, número,
inativação com justificativa e reativação), exclusão (confirmação, bloqueio por
dependência), catálogo em uso (inativar/reativar preserva histórico), segurança
(permissões, perfis, sem módulo, chamadas diretas), concorrência e auditoria.

Resultado: **140 OK · 0 FALHA** (após as correções do **PROC-1**, do
**PROC-2** e da **OBS-PROC-2** — bloqueios agora com visualizar, editar e
excluir pela interface, com permissões, confirmação e auditoria, e o indicador
do dashboard conferido antes/depois da exclusão). Ver
`docs/DEFEITOS_PROCESSOS.md` e `docs/ENCERRAMENTO_PROCESSOS_JUDICIAIS.md`.
Validação visual em `scripts/viss-processos-bloqueio.mjs` (desktop 1440 e
mobile 390).

Comando: `npm run test:integracao:processos` (servidor 3100 após `npm run build`
e banco 5434). **Ativa no CI** (`.github/workflows/verificacao.yml`, sem
`|| true`).

### Processos Administrativos — Rota (`test:integracao:rota`)

10 blocos: validação de campos (demanda, entrega 1–20, letra A–Z, insumos);
Pessoa Central em criação **e edição** (ROT-1: falecido, unificado e INATIVO
legado recusados; edição do mesmo titular e de registro histórico permitidas);
pasta do módulo (uma por CPF, número único, 409 nos dois conflitos); cadastro e
edição com insumos reescritos na mesma transação e rollback; consulta (filtros,
detalhe, 404, bairros); exportação (registros + insumos, perfil); RBAC das 8
Server Actions (sem sessão, sem vínculo, vínculo inativo, OPERADOR/AUDITOR,
autorizado), incluindo a guarda de `buscarPacientesRota` e os campos devolvidos
(ROT-2) e `resumoRota` (ROT-5); duplicidade e concorrência (ROT-3: par
(pessoa, processo) único, normalização de espaços e tabulação, caixa distinta,
mesmo número em outro paciente, concorrência do par e da pasta); troca de titular
(ROT-4: confirmação obrigatória no backend, pasta anterior preservada, insumos na
mesma transação, rollback, concorrência de duas trocas, auditoria do titular
anterior/novo); auditoria (CRIAR, EDITAR, EXPORTAR, NEGAR sem dado sensível);
rota de página protegida.

Resultado: **110 OK · 0 FALHA**. Correções aplicadas: ROT-1, ROT-2, ROT-3, ROT-4,
ROT-5 e ROT-6. ROT-3 tem proteção nas duas camadas (409 na aplicação + índice
UNIQUE `uq_rota_processo_pessoa_numero` pela migração
`20261223120000_rota_processo_unico_por_pessoa`, aplicada no 5434).
Ver `docs/DEFEITOS_ROTA.md` e `docs/LEVANTAMENTO_ROTA.md`.

Comando: `npm run test:integracao:rota` (servidor 3100 após `npm run build` e
banco 5434). **Ativa no CI** (`.github/workflows/verificacao.yml`, sem `|| true`).

**Validação visual (fora do CI):** `npm run test:integracao:rota-dialogo`
(`scripts/testes/integracao/rota-dialogo-troca.mjs`) — login real de conta fictícia
no servidor 3100 + banco 5434; abre a edição pela consulta, troca o paciente e
confirma que o diálogo "Trocar o paciente vinculado" aparece, que a mensagem explica
a troca e que Cancelar mantém o titular. **6 OK · 0 FALHA**.
