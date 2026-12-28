# Encerramento — Processos Judiciais

Data: 2026-12-22
Branch: `test/processos-judiciais-integracao` → PR #8 (merge em `develop`)
Base anterior: `develop` = `b2689a2` (encerramento da Junta Reguladora)

---

## 1. Escopo entregue

O módulo **Processos Judiciais** (Câmara Técnica) passou a ter:

- **Catálogo próprio** — especialidades e procedimentos do módulo, com vínculo
  N:N (`processos_especialidade_procedimento`), nome-chave único por
  `chaveDoNome`, inativação/reativação preservando histórico e bloqueio de
  novos vínculos com itens inativos.
- **Cadastro, edição e exclusão de processo** — Pessoa Central como fonte única
  (o módulo nunca altera `pessoa`; falecido e unificado recusados em cadastro
  novo), pasta do módulo em `processos_pastas` (uma por CPF, número único,
  serialização por `pg_advisory_xact_lock`), `criarProcesso` sempre nasce
  `ATIVO`, `editarProcesso` exige `confirmarTrocaPaciente` e justificativa de
  inativação (15–500), `semAlteracoes` quando nada muda, exclusão barrada por
  dependências (`verificarDependenciasProcesso`) com 409 e sem cascata.
- **Bloqueio judicial completo** — criar, **editar** e **excluir** pela
  interface, com permissões (`processo_judicial:editar` / `:excluir`),
  confirmação explícita (`confirmado: true`), auditoria
  (`EXCLUIR:ProcessoBloqueio` com o registro completo) e atualização da tabela,
  da contagem e do "Valor total".
- **Dashboard de Processos** — 8 cards e 6 painéis no padrão do Dashboard da
  Regulação, com indicadores derivados no banco (valor total, médio e máximo
  dos bloqueios, ticket médio, processos sem bloqueio, faixas de valor, maior
  bloqueio, dias até o 1º bloqueio, idade média dos ativos, pacientes
  recorrentes).
- **Segurança** — RBAC por funcionalidade em todas as 28 checagens
  (`requirePermissao(MODULOS.PROCESSOS, …)`), sem guarda genérica no módulo;
  nenhuma permissão concedida automaticamente; auditoria em `audit_logs`.

Nenhuma migração foi criada e nenhuma regra financeira foi alterada.

---

## 2. Defeitos e observações do módulo — todos fechados

| Item | Situação | Resumo |
|---|---|---|
| **PROC-1** | Corrigido (`0510316`) | `exigirPessoa` selecionava `numeroPasta`, coluna inexistente em `prisma.pessoa`. Erro `Unknown field numeroPasta for select statement on model Pessoa`. Removida a linha; a pasta continua vindo de `processos_pastas` (`resolverPasta` / `obterPastaDoProcessoJudicial`). |
| **PROC-2** | Corrigido (`ac96e9a`) | Editar processo com especialidade/procedimento inativo já vinculado era recusado. `resolverCatalogos` passou a receber `{ edicao, processoAtual }`; a exceção vale **somente** para os ids lidos do banco em `exigirProcesso` (nunca do frontend). `criarProcesso` continua sem `edicao`; inativo em cadastro novo e troca para inativo não vinculado continuam recusados. 8 cenários de regressão. |
| **OBS-PROC-2** | Corrigido (`1706629`) | `abrirEdicao()` e `remover()` existiam mas não tinham gatilho: a tela não oferecia Editar nem Excluir. Coluna **Ações** na tabela Consultar Bloqueios (`BotaoEditar` + Excluir com confirmação), condicionada a `podeEditar`/`podeExcluir`; mesmas ações no detalhe do bloqueio; clique na célula não abre o detalhe; `consultar(filtros)` refaz tabela, contagem e valor total; `excluindoId` evita duplo clique. `excluirBloqueio` entrou no `server-reference-manifest` (13 exports de `processos/actions`). |

### Regras da exclusão de bloqueio (conferidas antes de expor o botão)

- Backend exige `processo_judicial:excluir` e `confirmado: true`
  (`Confirme a exclusão do bloqueio.`).
- O bloqueio é registro filho do processo (`fk_processo_bloqueio_processo`,
  `ON DELETE RESTRICT`) e **nenhuma tabela o referencia** — excluir não arrasta
  nada e o processo permanece íntegro.
- **Efeito financeiro:** o valor sai do somatório de bloqueios — o "Valor
  total" da consulta (`listarBloqueios`) e os indicadores do dashboard
  (`SUM(b.valor)`, `AVG`, `MAX`, valor por procedimento e evolução mensal).
  Verificado por delta na suíte: o dashboard cai exatamente o valor excluído e
  perde 1 bloqueio e 1 processo com bloqueio.
- **Rastreabilidade:** `audit_logs` grava `EXCLUIR:ProcessoBloqueio` com
  processo, número do processo, pasta, CPF do paciente, data do bloqueio, valor
  e usuário responsável.
- **Observação não integra a auditoria:** `observacao` é campo livre e está na
  lista `CHAVES_SENSIVEIS` de `src/lib/audit.js`
  (`/senha|hash|token|secret|foto|base64|imagem|jwt|justificativa|observacao|observação|relato|descricaoLivre/i`),
  que descarta a chave antes de gravar o log (política de proteção de campos
  sensíveis / LGPD). A suíte afirma explicitamente
  `!('observacao' in detalhes)`.

---

## 3. Validação

| Verificação | Resultado |
|---|---|
| Suíte `processos` (5434) | **140 OK · 0 FALHA** |
| Suíte `farmacia` (5434) | **149 OK · 0 FALHA** — 10 execuções seguidas |
| Suíte `junta` | 98 OK · 0 FALHA |
| Suíte `regulacao` | 92 OK · 0 FALHA |
| `npm run check` (ESLint, prisma validate, unitários, proteção de migração, artefatos sensíveis) | aprovado |
| `npm run build` | OK |
| Validação visual `scripts/viss-processos-bloqueio.mjs` | **VALIDACAO VISUAL OK** — desktop 1440 e mobile 390 (botões Editar/Excluir na linha e no detalhe; coluna Ações alcançada pela rolagem horizontal da tabela) |
| GitHub Actions — PR #8 | **5/5 jobs verdes**, incluindo `Integração (servidor HTTP)` com a suíte da Farmácia |

### Cobertura nova da suíte `processos` (140 verificações)

- **PROC-2:** manter especialidade inativa já gravada (aceito, vínculo
  preservado), trocar para inativa não vinculada (recusado, processo
  inalterado), outro campo editável com item inativo gravado, trocar para
  procedimento inativo sem vínculo (recusado), manter procedimento inativo
  (aceito), cadastro novo com especialidade ou procedimento inativo (recusado).
- **`editarBloqueio`:** grava data, valor (`2000,75` → `2000.75`) e observação;
  recusa valor zero e mantém o último válido; AUDITOR não edita; OPERADOR
  edita; sem sessão recusado; auditoria `EDITAR:ProcessoBloqueio`.
- **`excluirBloqueio`:** sem confirmação recusada; AUDITOR, OPERADOR e usuário
  sem módulo não excluem; sem sessão recusada; bloqueio permanece após todas as
  tentativas indevidas; exclusão confirmada pelo ADMIN aceita; bloqueio sai do
  banco; processo íntegro; auditoria `EXCLUIR:ProcessoBloqueio` com valor,
  processo, paciente, data e usuário, sem cópia da observação;
  `listarBloqueios` com total 0 e valor total zerado; dashboard cai
  exatamente o valor excluído.

---

## 4. Farmácia Judicial — concorrência baixa × dispensação

Investigação e encerramento em `docs/ENCERRAMENTO_FARMACIA_CONCORRENCIA.md`.
Resumo: **não há defeito no código** — a falha intermitente estava na
**montagem do teste** (a dispensação seguia FEFO e descia para o lote seguinte
quando a baixa chegava antes, produzindo duas saídas legítimas). As asserções
da regra foram mantidas e a leitura da disputa foi corrigida para conferir
saldo do lote, ausência de movimentação parcial e ausência de consumo duplicado.
`test:integracao:farmacia` passou a ser executada obrigatoriamente no CI.

---

## 5. Funcionalidades ainda não testadas (registradas)

Mantidas na matriz `docs/COBERTURA_DE_TESTES.md` (classificação **P** parcial,
**N** não testado):

- **Processos Judiciais:** importação do catálogo (`ImportarCatalogoModal`) e
  dashboard gerencial (só os indicadores de bloqueio — valor total, total de
  bloqueios e processos com bloqueio — foram exercitados, por delta; os
  demais painéis e filtros seguem sem cobertura).
- **Farmácia Judicial:** relatórios, dashboard gerencial e importações.
- **Regulação:** importações (pedidos, financeiro, procedimentos), planejamento
  por cidade e dashboard gerencial.
- **CCZ:** fiscalização / ficha GRS (8 falhas registradas em
  `viss-ccz-ficha-fiscalizacao`), procedimentos, agenda e termos.
- **Relatórios e PDFs** gerais.
- **71 scripts `viss-*`** (navegador, fora do CI).

---

## 6. Pendências preservadas (fora do escopo deste encerramento)

- 12 divergências de checksum em `_prisma_migrations` do 5433
  (`docs/MIGRACOES_DIVERGENCIAS_5433.md`) — aguarda autorização.
- Migração `20261215140000_denuncias_animal_opcional_corretiva` nunca tentada
  no 5433 (`ccz_denuncias.animal_id` segue `NOT NULL`).
- 3 linhas de falha histórica no `_prisma_migrations` do 5433.
- FKs `ON DELETE CASCADE` da Junta — troca para `RESTRICT` exige migração
  futura autorizada.
- Segurança (Fases A/B/C), `ssl = off`/`trust`, `xlsx` 0.18.5, `dompurify` via
  `jspdf`.
- Qualidade: 4 falhas em `scripts/viss-pacientes-importacao.mjs`;
  medicamentos fictícios com vínculo não removível; `ModalTrocarSenha` sem
  ponto de montagem; warnings `react-hooks/exhaustive-deps`; 2 registros
  legados "INATIVO"; conta `02404067028`; "Dados do Paciente" no PDF da Junta;
  `ESP-MWV5ACBY` com desfecho `NULL`; `FichaEsporotricose`/`EsporotricoseLista`
  antigos.
- `git status` mantém `M src/app/ccz/denunciasActions.js` (CRLF) fora dos
  commits.
- Nada foi promovido para `homolog` ou `main`; 5433 e 5435 não foram tocados;
  nenhuma configuração de VPS.
