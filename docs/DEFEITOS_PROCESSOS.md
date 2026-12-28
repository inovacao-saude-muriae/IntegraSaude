# Defeitos — Processos Judiciais (Câmara Técnica)

Levantamento feito pela suíte `scripts/testes/integracao/processos.test.mjs`
(`npm run test:integracao:processos`), em `integrasaude_test` (porta 5434). O PROC-1 foi corrigido com autorização do
usuário; os itens abertos aguardam avaliação.

Estado da execução: **137 OK · 0 FALHA** (após as correções do PROC-1, do
PROC-2 e da OBS-PROC-2). Os três itens estão fechados; o que resta aberto é o
escopo ainda não coberto (importação do catálogo e dashboard).

---

## PROC-1 — `exigirPessoa` seleciona `pessoa.numeroPasta`, coluna inexistente — **CORRIGIDO**

- **Onde:** `src/app/camara-tecnica/processos/actions.js:157-169` (`exigirPessoa`).
- **Causa:** o `select` do Prisma pede `numeroPasta: true` em `prisma.pessoa`,
  mas a coluna **não existe** em `pessoa` (conferido em
  `information_schema.columns`: `numero_pasta` existe apenas em
  `farmacia_pacientes`, `processos_judiciais` e `rota_processos`). O número da
  pasta do módulo vive em `processos_pastas.numero` (modelo
  `PastaProcessoJudicial`).
- **Efeito comprovado:** a consulta falha antes de qualquer regra de negócio:

  ```
  Invalid `prisma.pessoa.findUnique()` invocation:
    select: { cpf: true, nomeCompleto: true, situacao: true,
              unificadoEmCpf: true, numeroPasta: true }
    ~~~~~~~~~~~  Unknown field `numeroPasta` for select statement on model `Pessoa`
  ```

  O `responder()` devolve `{ success: false, error: ... }`, então a falha aparece
  na tela como erro genérico. **Toda** operação que passa por `exigirPessoa`
  deixa de funcionar: `criarProcesso`, `editarProcesso` e `criarBloqueio`.
- **Alcance:** `exigirPessoa` é chamada em `criarProcesso` (487),
  `editarProcesso` (578) e `criarBloqueio` (1008). `listarProcessos`,
  `obterProcesso` e as consultas do catálogo **não** passam por ela e funcionam
  (a suíte confirma).
- **Não é migração pendente:** as 69 migrações locais estão aplicadas e
  registradas no `_prisma_migrations` do 5434, sem pendência ou falha. O campo
  foi removido do modelo `Pessoa` em etapa anterior e o `select` ficou órfão.
- **Correção sugerida (a autorizar):** retirar `numeroPasta: true` do `select`
  de `exigirPessoa` — a pasta já é lida de `processos_pastas` em `resolverPasta`
  e em `obterPastaDoProcessoJudicial`. Nenhuma migração necessária.
- **Correção aplicada** (autorizada pelo usuário, branch
  `test/processos-judiciais-integracao`): removida a linha `numeroPasta: true`
  do `select` de `exigirPessoa` (`src/app/camara-tecnica/processos/actions.js`).
  Nenhuma coluna, tabela ou migração foi criada. O número da pasta continua
  sendo lido de `processos_pastas` (`resolverPasta` e
  `obterPastaDoProcessoJudicial`), e os três consumidores de `exigirPessoa`
  (`criarProcesso`, `editarProcesso`, `criarBloqueio`) não usam o campo
  removido — usam `cpf`, `nomeCompleto`, `situacao` e `unificadoEmCpf`.
- **Verificação da suíte:** `PROC-1: pessoa não tem numero_pasta (correção não
  criou coluna)` e os blocos 2 a 7 (cadastro, edição, bloqueio, pasta,
  vínculos, exclusão).

## PROC-2 — `editarProcesso` chama `resolverCatalogos` sem `edicao: true` — **CORRIGIDO**

- **Onde:** `src/app/camara-tecnica/processos/actions.js:582-585`.
- **Causa:** `resolverCatalogos` tem a exceção para o item **já gravado** no
  processo (mesmo inativado depois, para preservar o histórico), mas ela só
  vale quando a opção `edicao: true` é passada. `criarProcesso` passa
  `{ edicao: true }`; `editarProcesso` **não passa**. A exceção nunca se
  aplica.
- **Efeito comprovado:** com a especialidade ou o procedimento do processo
  inativados depois do cadastro, **qualquer edição do processo é recusada**
  com `Especialidade inativa. Selecione outra para novos cadastros.` (400) —
  inclusive alterar apenas a justificativa, o número ou reativar o processo.
  O vínculo gravado permanece intacto no banco.
- **Impacto:** processo cuja especialidade/procedimento foi inativado fica
  **somente-leitura na prática** (consulta e bloqueio funcionam; edição e
  inativação pela tela não).
- **Correção sugerida (a autorizar):** passar `{ edicao: true }` na chamada de
  `editarProcesso` e fazer `resolverCatalogos` aceitar o item inativo **somente
  quando ele for o já gravado no processo** (comparar com o registro atual),
  recusando a troca para outro item inativo. Nenhuma migração necessária.
- **Correção aplicada** (autorizada pelo usuário, branch
  `test/processos-judiciais-integracao`):
  1. `resolverCatalogos` passou a receber `{ edicao, processoAtual }` e a
     exceção do modo de edição vale **somente** para o item que está gravado no
     processo (`processoAtual.especialidadeId` / `processoAtual.procedimentoId`,
     lidos do banco por `exigirProcesso`), nunca pelo que o frontend enviou.
  2. `editarProcesso` passa `{ edicao: true, processoAtual: atual }`.
  3. Novos vínculos com itens inativos continuam recusados; a compatibilidade
     especialidade × procedimento e as demais regras permanecem.
  Nenhuma coluna, tabela ou migração foi criada.
- **Verificação da suíte (8 cenários):** manter a especialidade inativa já
  gravada é aceito e o vínculo preservado; trocar para especialidade inativa em
  processo que não a possui é recusado; outro campo (situação) é editável com o
  item inativo gravado; trocar para procedimento inativo em processo sem esse
  vínculo é recusado; manter o procedimento inativo já gravado é aceito;
  cadastro novo com especialidade ou procedimento inativo continua recusado.

## OBS-PROC-2 — exclusão e edição de bloqueio não existiam pela interface — **CORRIGIDO**

- **Onde:** `src/app/camara-tecnica/processos/bloqueio/BloqueioJudicial.js`
  (`abrirEdicao` linha 265 e `remover` linha 298) e
  `src/app/camara-tecnica/processos/actions.js:1198` (`excluirBloqueio`).
- **Confirmado na INTERFACE REAL** (`scripts/viss-processos-bloqueio.mjs`,
  login pela tela + TOTP, banco de desenvolvimento, nenhum dado criado):
  a tela de bloqueio tem **somente** as abas “Novo Bloqueio” e “Consultar
  Bloqueios”; a consulta lista os registros e o clique na linha abre o detalhe
  **somente leitura** (`Fechar`). **Não existe botão de Excluir nem de Editar**
  em nenhum ponto da tela — os botões visíveis são apenas `Regulação`,
  `Câmara Técnica`, `Junta Reguladora`, `CCZ`, `Gerenciamento`, `Recolher
  menu`, `Novo Bloqueio`, `Consultar Bloqueios`, `Filtrar`, `Limpar filtros`,
  `← Anterior`, `Próxima →` e `Fechar`.
- **Causa:** `remover()` e `abrirEdicao()` são funções **sem gatilho** — não
  são chamadas por nenhum elemento da tela. As flags `podeEditar` e
  `podeExcluir` recebidas de `bloqueio/page.js` também não são usadas na
  renderização (só `podeCriar`). Como o cliente nunca referencia
  `excluirBloqueio`, a action **não entra no `server-reference-manifest`**
  (12 exports de `processos/actions`, sem ela) — a ausência no manifest é
  **consequência**, não causa: não há falha de build nem de exportação.
- **Impacto:** exclusão de bloqueio judicial não funciona pela interface; a
  auditoria `EXCLUIR:ProcessoBloqueio` não é produzível por HTTP. `editarBloqueio`
  está no manifest e funciona quando chamada diretamente (coberto pela suíte),
  mas a tela também não a oferece.
- **Regras da exclusão conferidas antes de expor o botão:** `excluirBloqueio`
  exige `processo_judicial:excluir` (backend) e `confirmado: true`; o bloqueio
  é registro filho do processo (`fk_processo_bloqueio_processo`, sem filhos
  próprios), então a exclusão não arrasta nada e o processo permanece; o
  efeito financeiro é a saída do valor do somatório de bloqueios (indicador
  "Valor total" da consulta e indicadores do dashboard de Processos, ambos
  calculados no banco); a rastreabilidade é preservada por
  `audit_logs` — `EXCLUIR:ProcessoBloqueio` grava processo, número do processo,
  pasta, CPF, data, valor e usuário responsável. A `observacao` não vai para o
  log porque `CHAVES_SENSIVEIS` filtra campos livres (LGPD). Portanto a
  exclusão definitiva está de acordo com a regra existente — nenhuma regra
  financeira foi alterada.
- **Correção aplicada** (autorizada pelo usuário, PR #8):
  `bloqueio/BloqueioJudicial.js` ganhou a coluna **Ações** na tabela
  Consultar Bloqueios, com `BotaoEditar` (componente compartilhado, abre o
  formulário `editando` já existente) e o botão Excluir
  (`confirmar()` + `remover()`), ambos condicionados a
  `podeEditar`/`podeExcluir` vindos de `bloqueio/page.js`. As mesmas ações
  aparecem no detalhe do bloqueio (antes somente leitura). O `clique` na célula
  de ações não abre o detalhe (`stopPropagation`). Após editar ou excluir, a
  consulta é refeita (`consultar(filtros)`), atualizando tabela, contagem e
  "Valor total". Estado `excluindoId` evita duplo clique. CSS: classes
  `colAcoes`, `celulaAcoes`, `acoesLinha` em
  `ConsultarProcessosJudiciais.module.css`.
- **Consequência no manifest:** com o cliente consumindo a action,
  `excluirBloqueio` passou a constar do `server-reference-manifest` (13 exports
  de `processos/actions`) e é acionável por HTTP.
- **Verificação visual:** `scripts/viss-processos-bloqueio.mjs` — desktop
  1440 e mobile 390 (com a coluna Ações alcançada pela rolagem horizontal da
  tabela): **VALIDACAO VISUAL OK**, botões Editar/Excluir na linha e no detalhe.
- **Cobertura nova na suíte (18 verificações):** exclusão sem confirmação
  recusada; AUDITOR, OPERADOR e usuário sem módulo não excluem; sem sessão
  recusada; bloqueio permanece após todas as tentativas indevidas; exclusão
  confirmada pelo ADMIN aceita; bloqueio sai do banco; processo íntegro;
  auditoria `EXCLUIR:ProcessoBloqueio` com valor, processo, paciente e data,
  usuário responsável, e sem cópia da observação; `listarBloqueios` reflete a
  exclusão (total 0 e valor total zerado). `editarBloqueio` continua coberto
  (grava data, valor e observação; recusa valor zero; AUDITOR não edita;
  OPERADOR edita; sem sessão recusado; auditoria `EDITAR:ProcessoBloqueio`).

## Observações sem defeito

- **Catálogo do módulo:** as actions `criarEspecialidadeProcesso`,
  `criarProcedimentoProcesso`, `definirProcedimentosDaEspecialidade` e
  `listarCatalogoProcessos` existem no arquivo mas **não são consumidas pelo
  cliente** — por isso não entram no `server-reference-manifest` e não são
  acionáveis por HTTP. A tela usa `salvarRegistroCatalogo`,
  `getCatalogoProcessosData`, `obterCatalogoParaFormulario`,
  `obterCatalogoParaFiltros` e `alterarSituacao*`. A suíte cobre as acionáveis.
- **Duplicidade de especialidade:** `salvarRegistroCatalogo` com o mesmo nome
  **reaproveita** a especialidade existente (idempotente, não cria duplicata);
  o vínculo N:N repetido é recusado com 409.
- **Pasta do módulo:** uma por CPF, número único, sem transferência entre
  titulares; o número não muda pelo processo.
- **Pessoa Central:** o módulo não altera `pessoa` — apenas aponta o CPF.
- **Guardas genéricas:** nenhuma operação de Processos usa
  `requireAcessoModulo`/`requireAdminModulo`; todas as 28 checagens passam por
  `requirePermissao(MODULOS.PROCESSOS, …)` (por funcionalidade e permissão).
- **Concorrência:** dois cadastros simultâneos com o mesmo número de processo
  resultam em **um** registro (o segundo recebe 409); a pasta é serializada por
  `pg_advisory_xact_lock`.

## Funcionalidades ainda não testadas

- **Bloqueios judiciais:** `criarBloqueio`, `editarBloqueio`,
  `excluirBloqueio`, `verificarDependenciasProcesso` e `listarBloqueios` são
  exercitados; a interface oferece visualizar, editar e excluir.
- **Importação do catálogo** (`analisarImportacaoCatalogoProcessos`,
  `importarCatalogoProcessos`).
- **Dashboard de Processos** (`obterDashboardProcessos`,
  `obterCatalogoDashboardProcessos`).
- **Processos Administrativos › Rota** (outro módulo do Câmara Técnica) — fora
  do escopo autorizado.
