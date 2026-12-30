# Cobertura de testes por módulo — levantamento (21/12/2026)

Levantamento **por leitura** (scripts de teste existentes, `docs/TESTES.md`,
`docs/RISCOS_E_PENDENCIAS.md`, `package.json` e a árvore de `src/app`). Nada
foi executado nesta etapa, nada foi alterado. Base: branch `develop`
(`de40322`).

**Aviso de leitura:** quantidade de verificações não é percentual de cobertura.
Não existe medida de cobertura de código no projeto (sem Vitest/istanbul); os
números abaixo são verificações aprovadas em execuções anteriores, não
cobertura de linhas.

## O que existe hoje

### Suítes automatizadas (`scripts/testes`)

| Suíte | Verificações | Banco | Escopo |
|---|---|---|---|
| `lib-excel` | 28 | não | planilha: leitura, limites |
| `lib-datas` | 79 | não | datas de calendário |
| `lib-env` | 15 | não | variáveis de ambiente |
| `lib-rate-limit` | 25 | não | regra pura do rate limit de login |
| `limites-importacao` | 30 | não | limites de arquivo nas importações |
| `lib-mfa` | 28 | não | regras puras do segundo fator |
| `lib-permissions` | 11 | não | permissões (RBAC) |
| `ambiente` | 48 | não | guardas de ambiente dev/test/homolog/prod |
| `diagnosticoMigracoes` | 48 | não | classificação de migrações |
| `protecaoMigracao` | 18 | não | guarda de migração (negativos) |
| `pessoaCentral` | 197 | sim (5434) | Pessoa Central: cadastro, CNS, unificação EMPI (+ rollback no serviço), situação cadastral e elegibilidade central, edição parcial, proteção do absorvido, importação, auditoria, permissões |
| `pessoaTutor` | 42 | sim (5434) | Pessoa Central e vínculo tutor (CCZ) |
| `animais` | 96 | sim | CCZ animais: vínculo, edição, exclusão, auditoria, rota DELETE |
| `esporotricose` | 181 | sim | CCZ esporotricose: caso, visitas, retornos, encerramento, reabertura, transações |
| `integridadeAnimais` | 77 | sim | constraints e integridade de `ccz_animais` |
| `autenticacao-navegador` | 27 | sim (Playwright) | login, primeiro acesso, logout, sessão revogada, usuário desativado, permissão em sessão, último administrador, redefinição de senha |
| `rateLimitPersistente` | 14 | sim | rate limit no PostgreSQL: repetidas, simultâneas, reinício, desbloqueio, NAT, IP forjado, limpeza |
| `mfa` | 50 | sim (Playwright) | MFA ponta a ponta: login em duas etapas, anti-replay, recuperação, concorrência, disputa entre administradores, autorização, auditoria |
| `regulacao` | 92 (92 OK) | sim (5434) | Regulação: pedido, Pessoa Central, liberação, cota, atualização, cancelamento, exclusão, cotas financeiras, catálogos, permissões, auditoria, concorrência, consulta e rotas; regressões REG-1, REG-2 e REG-3 |
| `junta` | 98 (98 OK) | sim (5434) | Junta Reguladora: paciente da Junta e vínculo com a Pessoa Central, serviços/especialidades com inativação hierárquica, atendimentos, agendamentos, consulta/filtros/escopo por serviço, prontuário unificado, dashboard, segurança (sessão/módulo/rota), autorização por funcionalidade, concorrência, auditoria; JUN-2 corrigido |
| `processos` | 140 (140 OK) | sim (5434) | Processos Judiciais: catálogo próprio (especialidades, procedimentos, vínculo N:N), cadastro/edição/exclusão de processo, pasta do módulo, Pessoa Central, filtros e busca, catálogo em uso (inativar/reativar), bloqueio judicial completo (criar, editar, excluir, permissões, auditoria), permissões, concorrência, auditoria; PROC-1, PROC-2 e OBS-PROC-2 corrigidos |
| `farmacia` | 149 (149 OK) | sim (5434) | Farmácia Judicial: pacientes, processos, medicamentos, lotes, entradas, dispensação (FEFO, vencido), ajustes, relatórios, permissões, auditoria, concorrência; REG-FAR-1 e REG-FAR-2; gestão de estoque (baixa por lote, estoque mínimo, alertas de vencimento, indicadores, saldo físico × disponível) |

Também existem **71 scripts de navegador** em `scripts/viss-*.mjs`
(verificação visual/regressão de telas: importações, fichas do CCZ, PDFs,
padronização de botões, dashboards). São roteiros de inspeção executados
manualmente durante cada entrega — **não** fazem parte de `npm test` nem do CI
e não têm asserção de cobertura por módulo. `npm run test:navegador` executa
apenas dois deles (`viss-pacientes-importacao`, `viss-ccz-ficha-fiscalizacao`).

### Lacunas já registradas (não repetir a análise)

- `docs/TESTES.md`: "testes de autenticação, sessão, revogação e RBAC por
  módulo; testes dos demais módulos (Regulação, Junta, Farmácia Judicial,
  Processos); testes de UI" — o item de autenticação/RBAC foi coberto no Lote E
  (suítes acima); **os módulos de negócio continuam sem cobertura**.
- `docs/RISCOS_E_PENDENCIAS.md`: "testes concentrados no CCZ; Regulação, Junta,
  Farmácia Judicial, Processos e autenticação têm pouca ou nenhuma cobertura de
  integração" — a parte de autenticação está resolvida.
- Sem cobertura de código mensurável.

## Matriz de cobertura por módulo

Legenda: **C** = coberto por suíte automatizada com asserção; **P** = parcial
(parte do fluxo coberta, ou só verificação visual manual); **N** = não testado.

| Módulo | Funcionalidades existentes | Cobertura automatizada | Situação |
|---|---|---|---|
| **Autenticação / sessão** | login, primeiro acesso, troca de senha, logout, revogação de sessão, usuário desativado, redefinição de senha, último administrador | `autenticacao-navegador` (27), `mfa` (50), `rateLimitPersistente` (14) | **C** |
| **MFA / segundo fator** | cadastro, login em duas etapas, anti-replay, recuperação, disputa entre administradores | `lib-mfa` (28), `mfa` (50) | **C** |
| **RBAC / permissões** | perfis, módulos, permissões, escopo por serviço (Junta), autorização de rotas | `lib-permissions` (11), blocos de autorização em `autenticacao-navegador` e `mfa` | **P** (regra pura coberta; autorização por módulo em telas/actions, não) |
| **Pessoa Central** | cadastro, busca, duplicidade, unificação EMPI (+ rollback no serviço), situação cadastral (filtro ATIVO, elegibilidade central), edição parcial, exclusão bloqueada do absorvido, permissões, importação, auditoria, CNS validado no backend | `pessoaCentral` (197 — 197 OK · 0 FALHA), `pessoaTutor` (42) | **C** (PES-1 corrigido em `fcba401`; regras de situação, edição e proteção do absorvido encerradas — ver `docs/ENCERRAMENTO_PESSOA_CENTRAL.md`) |
| **CCZ — animais** | cadastro, edição, vínculo com tutor, exclusão e histórico | `animais` (96), `integridadeAnimais` (77) | **C** |
| **CCZ — tutores** | cadastro, vínculo, exclusão bloqueada por animal | `pessoaTutor` (42) | **C** |
| **CCZ — esporotricose** | caso, visitas, retornos, encerramento, reabertura, transações | `esporotricose` (181) | **C** |
| **CCZ — denúncias** | cadastro (animal opcional), arquivamento, consulta, PDF | nenhuma suíte | **N** |
| **CCZ — leishmaniose** | caso, acompanhamento, encerramento, termo | nenhuma suíte | **N** |
| **CCZ — fiscalização / ficha GRS** | ficha de fiscalização, ficha GRS, numeração, PDF | `viss-ccz-ficha-fiscalizacao` (visual manual; 8 falhas registradas) | **P/N** |
| **CCZ — procedimentos / agenda / termos** | procedimentos, agenda de retornos, termos | nenhuma suíte (só `viss-ccz-*` visual) | **N** |
| **CCZ — importação de animais** | planilha de animais | `ccz-importacao-planilha` (script auxiliar, não está em `npm test`) | **P** |
| **Regulação** | pedidos de exame, fila de espera, liberados, edição, cancelamento, procedimentos, médicos, UBS, cotas e planejamento financeiro, dashboard, auditoria, importações (pedidos, financeiro, procedimentos) | `regulacao` (92) — pedido, liberação, cota, cancelamento, exclusão, catálogos, permissões, auditoria, concorrência, consulta e rotas reais; regressões REG-1, REG-2 e REG-3 | **P** (núcleo de pedidos coberto; importações, planejamento por cidade e dashboard gerencial ainda não) |
| **Junta Reguladora** | pacientes, serviços/especialidades, pedidos, atendimento, prontuário, agenda, escopo por serviço | `junta` (98) — paciente/EMPI, catálogo com inativação hierárquica, atendimentos, agendamentos, filtros e escopo por serviço, autorização por funcionalidade (agendas:criar/excluir), prontuário, dashboard, segurança, concorrência e auditoria | **P** (núcleo coberto; JUN-1 e JUN-2 corrigidos) |
| **Farmácia Judicial** | pacientes judiciais, processos, medicamentos, estoque, entradas, dispensação, relatórios, dashboard, importações | `farmacia` (149) — pacientes, processos, medicamentos, lotes, entradas, dispensação, ajustes, baixa de estoque, estoque mínimo, alertas, permissões, auditoria e concorrência | **P** (núcleo coberto; relatórios, dashboard e importações ainda não) |
| **Processos Judiciais** | processos, edição, bloqueio judicial, especialidades, dashboard | `processos` (140) — catálogo próprio, cadastro/edição/exclusão, pasta, filtros, permissões, concorrência, auditoria e bloqueio (criar/editar/excluir/listar); indicador de bloqueios do dashboard conferido por delta antes/depois da exclusão | **P** (núcleo coberto; importação do catálogo e os demais indicadores do dashboard ainda não testados) |
| **Processos Administrativos (Rota)** | rota, bloqueio, consulta | `rota` (110) — validação, Pessoa Central em criação e edição (ROT-1), pasta (409), cadastro/edição com insumos e rollback, filtros, detalhe, bairros, exportação, RBAC das 8 actions (ROT-2/ROT-5), duplicidade e concorrência do par (ROT-3, com índice UNIQUE no banco), troca de titular com confirmação e rollback (ROT-4), auditoria, rota protegida | **P** |
| **Gestão Geral / Gerenciamento** | usuários e acessos, catálogos (exames/procedimentos, serviços/especialidades, medicamentos, médicos, UBS), relatórios gerais, termos, auditoria | `lib-permissions` (11) e `autenticacao-navegador` (blocos de acesso/permissão) | **P** (gestão de acessos pelo fluxo de login; catálogos e relatórios não) |
| **Importações (planilhas)** | limites, leitura, prévia, importação de pacientes/médicos/UBS/medicamentos/pedidos/financeiro | `lib-excel` (28), `limites-importacao` (30) | **P** (regra e limites; cada importação de ponta a ponta, não) |
| **Relatórios e PDFs** | relatório geral, PDFs do CCZ, histórico do animal, comprovantes | nenhuma suíte (só `viss-*` visuais) | **N** |
| **Infraestrutura / banco** | migrações, guardas de ambiente, artefatos sensíveis | `ambiente` (48), `diagnosticoMigracoes` (48), `protecaoMigracao` (18) | **C** |

## Pendências organizadas por prioridade

### P1 — módulos de negócio sem nenhuma suíte (maior risco)

1. **Regulação** — 27 server actions, o módulo com mais regra de negócio
   (pedidos, fila, liberação, cotas financeiras, planejamento). **Suíte
   `regulacao` criada em 22/12/2026** (92 verificações, todas OK). Os defeitos
   REG-1, REG-2 e REG-3 foram corrigidos e viraram testes de regressão
   (ver `docs/TESTES.md`). Restam: importações (pedidos, financeiro,
   procedimentos), planejamento por cidade, dashboard gerencial,
   `searchPessoa`/`createPessoa`/`updatePessoa` e os catálogos de médicos e
   UBS (`createMedico`/`updateMedico`/`deleteMedico`, `createUbs`/`updateUbs`/
   `deleteUbs`), `updateBillingDate` e `saveCotaFinanceira` (edição).
2. **Farmácia Judicial** — 35 server actions; estoque, dispensação e cotas
   envolvem dinheiro e medicamento. **Suíte `farmacia` criada em 22/12/2026**
   (145 verificações, todas OK) — inclui REG-FAR-1, REG-FAR-2 e a gestão de
   estoque (baixa, estoque mínimo, alertas). Restam: relatórios, dashboard
   gerencial, importações de estoque/entradas e exclusão de processo.
3. **Junta Reguladora** — 17 actions; pedidos, atendimento, agenda e escopo por
   serviço. Nenhum teste.
4. **Processos Judiciais** — 13 actions; bloqueio judicial e exclusão com
   dependências. Nenhum teste.

### P2 — partes do CCZ e da gestão ainda descobertas

5. **CCZ — denúncias** (cadastro com animal opcional, arquivamento) e
   **leishmaniose** (encerramento, termo).
6. **CCZ — procedimentos, agenda de retornos, termos** e **ficha GRS /
   fiscalização** (8 falhas registradas em `viss-ccz-ficha-fiscalizacao`).
7. **Pessoa Central — inativação e situação cadastral** (regra de bloqueio por
   falecido/inativo).
8. **Gerenciamento — catálogos e relatórios gerais** (inclui o padrão de
   desativação em cascata pai/filho dos três catálogos).
9. **Processos Administrativos (Rota)** — suíte `rota.test.mjs` criada (110 OK) e
   correções ROT-1/2/5/6 aplicadas; ROT-3/ROT-4 em proposta (documento
   `docs/LEVANTAMENTO_ROTA.md` e `docs/DEFEITOS_ROTA.md`).

### P3 — cobertura transversal

10. **Importações de ponta a ponta** (pacientes, médicos, UBS, medicamentos,
    pedidos, financeiro): hoje só regra pura e limites.
11. **Relatórios e PDFs** (conteúdo, não só abrir).
12. **Autorização por módulo em telas e actions** (além do que
    `autenticacao-navegador` cobre em login/sessão).
13. **RBAC com escopo por serviço** (Junta) — regra pura existe, integração não.

### P4 — processo e ferramentas

14. **Percentual de cobertura de código**: não existe; depende de decidir se
    entra ferramenta (Vitest/c8) — fora do escopo desta etapa.
15. **Suítes visuais `viss-*`**: 71 scripts fora do CI; transformar os de maior
    valor em suítes com asserção é trabalho à parte.
16. **`ccz-importacao-planilha.mjs`** não está em `npm test` — decidir se entra.

## Observações

- O **CCZ** é o módulo com cobertura real (animais, tutores, esporotricose,
  integridade), e é o único.
- **Autenticação, sessão, MFA e rate limit** estão cobertos no Lote E e não
  precisam ser refeitos.
- Nenhum número de cobertura de linhas foi medido: não inventar percentual.
- Nada foi alterado em código, banco ou migrações; nenhuma suíte foi executada
  nesta etapa.
