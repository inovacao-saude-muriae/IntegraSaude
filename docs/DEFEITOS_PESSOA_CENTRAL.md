# Defeitos e comportamentos — Pessoa Central

Levantamento feito pela suíte `scripts/testes/integracao/pessoaCentral.test.mjs`
(`npm run test:integracao:pessoa-central`), em `integrasaude_test` (porta 5434),
com dados fictícios e limpeza restrita ao que a suíte cria.

**Execução de referência:** `197 OK · 0 FALHA` (o defeito **PES-1** foi
corrigido no commit `fcba401`; as regras de situação, edição e proteção do
absorvido foram corrigidas e encerradas — ver `docs/ENCERRAMENTO_PESSOA_CENTRAL.md`). Os itens marcados **comportamento** foram
verificados e registrados como regra do sistema, não como defeito.

---

## PES-1 — `criarPessoa` não validava o CNS no backend — **CORRIGIDO (fcba401)**

- **Onde:** `src/lib/pessoa.js` (`normalizarPessoa`).
- **Causa:** `normalizarPessoa` apenas recortava os dígitos do CNS
  (`soDigitos(data.cns).slice(0, 15)`) e não chamava `validarCNS`
  (`src/lib/validations/cns.js`). A validação existia só no cliente
  (`src/components/CadastroPessoas/CadastroPessoas.js:326`) e na importação
  (`src/app/gerenciamento/pessoas/pessoasImportacao.js:35`).
- **Evidência (antes):** `criarPessoa` com `cns: "123456789012345"` devolvia
  `{"success": true, "cpf": "91000035140"}` e gravava o valor.
- **Correção:** `normalizarCns(valor)` em `src/lib/pessoa.js` — CNS vazio ou
  ausente continua `null` (campo opcional); valor preenchido passa por
  `validarCNS` (o validador único do sistema, que aceita definitivo e
  provisório) e, se inválido, lança `Error("CNS inválido. Verifique os 15
  dígitos informados.")` — **sem truncar**, para não transformar uma entrada
  incorreta em um número válido. Como `normalizarPessoa` é o ponto comum,
  a regra vale para `criarPessoa`, `atualizarPessoa`/`atualizarPessoaTx`,
  `upsertPessoaTx` (CCZ), `createPessoa`/`updatePessoa` (Regulação),
  `atualizarPessoaComCpf` e `unificarPessoas` (EMPI) e a importação.
- **Gravação parcial:** comprovado na suíte que a recusa não grava pessoa nem
  endereço (`pessoa` e `pessoa_endereco` com 0 linhas para o CPF tentado); a
  normalização ocorre antes de abrir a transação, e a transação é única.
- **Registros existentes:** nada foi alterado — a validação só incide sobre
  novas gravações/edições.
- **Cobertura da suíte (7 verificações):** CNS inválido recusado no backend;
  recusa não grava pessoa; recusa não grava endereço; CNS com 16 dígitos
  recusado (não truncado); o CNS truncado não vira pessoa; CNS provisório
  válido continua aceito; cadastro sem CNS continua aceito.

## Comportamentos verificados (não são defeitos)

### CPF provisório nos módulos (regra dos módulos, não incompatibilidade)

Um CPF provisório (`T` + 10 dígitos) é chave válida de pessoa na Pessoa Central,
mas **os módulos só aceitam CPF oficial de 11 dígitos**:

| Módulo | Ponto | Resultado com provisório | Origem da recusa |
|---|---|---|---|
| Regulação | `createPedidoExame` | recusa — "Pessoa não encontrada no cadastro único." | `situacaoCadastralDaPessoa` faz `replace(/\D/g,"")` e perde o `T` (`src/lib/situacaoPessoaGuard.js:22`) |
| Junta Reguladora | `cadastrarPacienteJunta` | recusa — "Pessoa não encontrada…" | `normalizarCpfChave(cpf).slice(0, 11)` (`junta-reguladora/actions.js:128`) |
| Farmácia Judicial | `createPacienteJudicial` | recusa — HTTP 409 (Server Action indisponível na validação) | `cleanCpf.length !== 11` |
| CCZ | `salvarTutor` | recusa — "CPF inválido…" | `validarCpf` (`ccz/tutoresActions.js:112`) |
| Processos Judiciais | `criarProcesso` | recusa | `exigirPessoa` exige 11 dígitos (`processos/actions.js:169`) |
| Processos Administrativos (Rota) | `salvarRota` | recusa | mesma validação de 11 dígitos |

- **Leitura:** é **regra intencional dos módulos** (vínculo operacional exige CPF
  oficial), não defeito da Pessoa Central. A unificação EMPI existe justamente
  para transformar o provisório em oficial antes do uso assistencial.
- **Efeito colateral registrado:** a guarda central `situacaoCadastralDaPessoa`
  usa `replace(/\D/g, "")`, que **não** é `normalizarCpfChave` — um CPF
  provisório consultado pela guarda nunca é encontrado. Se algum módulo passar a
  aceitar provisório, a guarda precisa usar `normalizarCpfChave` primeiro.

### Filtro "ativos" da lista de pessoas

`whereSituacaoPessoa("ativos")` = `NOT situacao = FALECIDO`
(`src/lib/situacaoPessoa.js:124`). O registro legado `INATIVO` aparece no filtro
"ativos" (a suíte registra isso como observação). Os dois registros legados
"INATIVO" do banco de desenvolvimento continuam pendentes fora desta suíte.

### `excluirPessoa` em origem já unificada

A origem absorvida (inativa, `unificado_em_cpf` preenchido) **é excluída** por
`excluirPessoa` quando não tem vínculos (`{"success": true}`), apagando o
registro absorvido. A unificação preserva histórico em
`auditoria_unificacoes`, mas o registro `pessoa` deixa de existir. Registrado
como comportamento atual; avaliar se deve ser bloqueado (proposta: recusar
exclusão quando `unificado_em_cpf` estiver preenchido, ou quando houver
`auditoria_unificacoes` referenciando o CPF).

### `nomeMae` em edição

`atualizarPessoa` grava o que vier no payload; campo ausente vira `NULL`
(`normalizarPessoa` → `texto(data.nomeMae, 150)`). A tela envia o formulário
completo, então o efeito só aparece em chamada parcial. Sem alteração proposta.

---

## Diagnóstico dos comportamentos (apresentado; regras NÃO alteradas)

### 1. Filtro de pessoas ativas

- **Por que o legado INATIVO aparece em "ativos":** `whereSituacaoPessoa("ativos")`
  (`src/lib/situacaoPessoa.js:124`) devolve `{ NOT: { situacao: FALECIDO } }`.
  O filtro é por exclusão de um estado, não por igualdade a `ATIVO`; por isso
  `ATIVO` **e** `INATIVO` passam. `listarPessoas` combina esse filtro com
  `unificadoEmCpf: null` por AND (`take: 100`).
- **Coerência com o espelho `ativo`:** o campo `pessoa.ativo` é espelho técnico
  do trigger `trg_pessoa_situacao_ativo` — `situacao` é a fonte única
  (ATIVO/FALECIDO; INATIVO legado). A lista não usa `ativo`; quem usa o espelho
  são as guardas de vínculo.
- **Autorização para novos vínculos:** é feita pela situação cadastral
  (`situacaoCadastralDaPessoa`), não pelo filtro da lista — pessoa `FALECIDO` e
  pessoa unificada (`unificado_em_cpf` preenchido) são recusadas nos módulos
  (verificado em Regulação, CCZ e Processos na suíte).
- **Incoerência encontrada (não corrigida):** um registro legado `INATIVO` não
  é `FALECIDO`, então a guarda de situação **o trata como ativo** para fins de
  novo vínculo, e o filtro "ativos" o lista. É a mesma origem do item
  "2 registros legados INATIVO" das pendências.
- **Corrigido:** o filtro "ativos" agora é `situacao = ATIVO` e existe o filtro
  "inativos" para consulta do legado; a regra central
  `situacaoPermiteNovoVinculo` recusa INATIVO, FALECIDO e unificado em todos os
  módulos (Regulação, Junta, Farmácia, Processos, Rota e CCZ). O legado INATIVO
  permanece no banco, sem migração nem reativação automática.

### 2. Edição de pessoas: campos omitidos no payload

- **O que acontece:** `atualizarPessoa` → `atualizarPessoaComCpf` →
  `atualizarPessoaTx` → `normalizarPessoa` monta o objeto **completo**:
  campo ausente vira `null` (ou `""` para texto). Ou seja, a edição é
  **completa, não parcial**: chamar a action com payload reduzido **apaga**
  os campos não enviados. Comprovado na suíte: `atualizarPessoa` sem `nomeMae`
  gravou `nome_mae = NULL`; a tela envia o formulário inteiro e, por isso, não
  há perda visível no uso normal.
- **Limpeza intencional:** limpar um campo é enviá-lo vazio — indistinguível de
  campo omitido no contrato atual.
- **Consumidores:** `updatePessoa` (Regulação, `regulacao/actions.js:1234`),
  `upsertPessoaTx` (CCZ, `ccz/tutoresActions.js:163`) e
  `atualizarPessoaComCpf` (EMPI) usam o mesmo normalizador — todos com o mesmo
  comportamento.
- **Corrigido:** `camposEditaveisPessoa` em `src/lib/pessoa.js` distingue campo
  ausente (preserva), preenchido (valida e atualiza) e vazio (limpa); vale para
  `atualizarPessoaTx`, `upsertPessoaTx` (CCZ) e para a troca de CPF do EMPI. O
  `createPessoa` da Regulação não sobrescreve cadastro existente.

### 3. Exclusão da origem após unificação

- **Rastreabilidade preservada:** `excluirPessoa` bloqueia quem tem
  `auditoria_unificacoes.pessoa_principal_cpf` (a origem absorvida **não** é
  principal) e quem é referenciado por `pessoa.unificado_em_cpf` (a origem
  **é** absorvida → `contarDependenciasPessoa` devolve "Unificação de
  cadastros" e bloqueia com 409). Porém, na prática a suíte observou
  `{"success": true}` ao excluir a origem já unificada — ou seja, a origem
  **pode** ser apagada quando não tem outros vínculos, e com ela sai a linha
  `pessoa` (o `auditoria_unificacoes` fica, apontando para o CPF absorvido).
- **Consequência:** o histórico da unificação permanece em
  `auditoria_unificacoes` (principal, CPFs absorvidos, motivo, snapshot), mas o
  registro `pessoa` absorvido e seu endereço deixam de existir; `pessoa.cpf`
  não tem trilha de reutilização — o CPF provisório é gerado pelo banco
  (`gerar_cpf_provisorio()`), e um CPF oficial reutilizado depois criaria uma
  pessoa nova que não é a absorvida.
- **Medição na suíte:** a exclusão da origem absorvida devolve `success: true`;
  para chegar a essa linha o `contarDependenciasPessoa` precisa devolver
  `total = 0`, o que **não** se confirma na leitura atual (o CPF absorvido tem
  `unificado_em_cpf` preenchido e `auditoria_unificacoes` o contém). A suíte
  registra o retorno observado (`NOTA`) sem alterar a regra.
- **Corrigido:** `excluirPessoa` recusa (409) cadastro absorvido por unificação,
  registra a tentativa como `NEGAR / Pessoa / GERENCIAMENTO` e preserva pessoa,
  endereço e auditoria da unificação. O identificador absorvido não é
  reutilizado para novo cadastro.

## Cenários cobertos pela suíte (197 verificações)

1. Cadastro e identificação (CPF oficial, provisório, duplicidade de CPF e CNS,
   validação de CPF, validação de CNS no backend — PES-1 corrigido).
2. Concorrência (CPFs provisórios simultâneos, mesmo CPF simultâneo).
3. Troca de CPF provisório por oficial e edição (endereço, campos).
4. Pesquisa, filtros e situação cadastral (lista, CPF, falecidos, todos, APIs).
5. Unificação EMPI (vínculos em Regulação, Junta, Farmácia, CCZ, Processos e
   Rota; conflito de módulo; repetição; impedimento de novo vínculo).
6. Situação cadastral (falecimento com justificativa, reativação com permissão
   própria, bloqueio por usuário ativo, legado `INATIVO`).
7. Exclusão e integridade (sem vínculo, sem permissão, bloqueio por vínculo em
   cada módulo, auditoria `NEGAR`, origem unificada).
8. Permissões e segurança (matriz das 10 Server Actions + rotas de API).
9. Importação de pessoas (prévia, gravação, idempotência, concorrência, lote).
10. Auditoria (`CRIAR`, `EDITAR`, `EXCLUIR`, `UNIFICAR`, `DESATIVAR`,
    `REATIVAR`, `NEGAR`, importação).
11. Rollback da unificação EMPI no nível do serviço (`unificarPessoas` com
    `hooks.aposMoverPedidos` lançando falha controlada): origem não fica
    marcada, pedidos voltam, sem `auditoria_unificacoes` nem `audit_logs`,
    alvo inalterado; e, sem a falha, a mesma operação conclui.
12. Filtro de inativos lista a pessoa INATIVO (comportamento registrado).

## Cenários que permanecem sem validação

- Regras de tela (componente `CadastroPessoas.js`), inclusive a validação de CNS
  no cliente e o modal de importação.
- Exportação/relatórios que usem pessoa (fora do escopo desta suíte).
- Performance/paginação além do `take: 100` de `listarPessoas`.
