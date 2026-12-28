# Defeitos — Processos Judiciais (Câmara Técnica)

Levantamento feito pela suíte `scripts/testes/integracao/processos.test.mjs`
(`npm run test:integracao:processos`), em `integrasaude_test` (porta 5434). O PROC-1 foi corrigido com autorização do
usuário; os itens abertos aguardam avaliação.

Estado da execução: **109 OK · 0 FALHA** (após a correção do PROC-1).
O **PROC-2** está aberto e documentado abaixo; ele não derruba a suíte porque
o teste registra o comportamento atual como defeito comprovado.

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

## PROC-2 — `editarProcesso` chama `resolverCatalogos` sem `edicao: true` — **ABERTO**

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
- **Verificação da suíte:** `PROC-2: edição mantendo especialidade já gravada
  (inativa) é recusada (exceção não se aplica)`.

## OBS-PROC-2 — `excluirBloqueio` existe mas não é acionável por HTTP — **ABERTO (observação)**

- **Onde:** `src/app/camara-tecnica/processos/actions.js:1184`; importada por
  `bloqueio/BloqueioJudicial.js:34` (botão de excluir bloqueio, linha 309).
- **Causa:** a action **não está no `server-reference-manifest`** do build
  (conferido no manifest: `excluirBloqueio` ausente entre os 12 exports de
  `processos/actions`). Chamada direta por HTTP devolve
  `server action "excluirBloqueio" não está no manifest`.
- **Impacto:** a exclusão de bloqueio judicial não funciona pela interface e
  não pode ser exercitada pela suíte; a auditoria `EXCLUIR:ProcessoBloqueio`
  não é produzível por HTTP. As demais operações de bloqueio (criar, editar,
  listar) estão no manifest e funcionam.
- **A investigar (a autorizar):** o motivo de a exportação não entrar no
  manifest — provável causa comum a outras actions do módulo não consumidas
  no cliente; exige reproduzir a chamada pela tela antes de qualquer correção.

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

- **Bloqueios judiciais:** `criarBloqueio`, `verificarDependenciasProcesso` e
  `listarBloqueios` são exercitados; `editarBloqueio` não foi exercitado e
  `excluirBloqueio` não é acionável (OBS-PROC-2).
- **Importação do catálogo** (`analisarImportacaoCatalogoProcessos`,
  `importarCatalogoProcessos`).
- **Dashboard de Processos** (`obterDashboardProcessos`,
  `obterCatalogoDashboardProcessos`).
- **Processos Administrativos › Rota** (outro módulo do Câmara Técnica) — fora
  do escopo autorizado.
