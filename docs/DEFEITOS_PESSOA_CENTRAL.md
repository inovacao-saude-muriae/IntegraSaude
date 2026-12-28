# Defeitos e comportamentos — Pessoa Central

Levantamento feito pela suíte `scripts/testes/integracao/pessoaCentral.test.mjs`
(`npm run test:integracao:pessoa-central`), em `integrasaude_test` (porta 5434),
com dados fictícios e limpeza restrita ao que a suíte cria.

**Execução de referência:** `154 OK · 1 FALHA` (a única falha é o defeito
**PES-1**, aberto). Os itens marcados **comportamento** foram verificados e
registrados como regra do sistema, não como defeito.

---

## PES-1 — `criarPessoa` não valida o CNS no backend — **ABERTO (não corrigido)**

- **Onde:** `src/app/gerenciamento/pessoas/actions.js` (`criarPessoa`) →
  `src/lib/pessoa.js` (`normalizarPessoa`, linha 89).
- **Causa:** `normalizarPessoa` apenas recorta os dígitos do CNS
  (`soDigitos(data.cns).slice(0, 15)`) e não chama `validarCNS`
  (`src/lib/validations/cns.js`). A validação existe **só no cliente**
  (`src/components/CadastroPessoas/CadastroPessoas.js:326`) e na importação
  (`src/app/gerenciamento/pessoas/pessoasImportacao.js:35`).
- **Evidência:** `criarPessoa` com `cns: "123456789012345"` devolve
  `{"success": true, "cpf": "91000035140"}` e grava o valor na Pessoa Central.
- **Impacto:** requisição direta à Server Action (ou formulário sem a guarda de
  tela) grava CNS com dígitos verificadores inválidos; a base deixa de ter
  garantia de CNS válido — o mesmo CNS depois bloqueia cadastros legítimos por
  `pessoa_cns_key` UNIQUE.
- **Alcance investigado:**
  - `atualizarPessoa` → `atualizarPessoaTx` usa o mesmo `normalizarPessoa`:
    **também aceita CNS inválido**.
  - `upsertPessoaTx` (usado por módulos que revinculam a pessoa) → idem.
  - Importação já valida (`validarCNS` importado em `pessoasImportacao.js`).
  - `src/lib/validations/cns.js` já é o validador único do sistema (aceita
    definitivo e provisório, e trata CNS vazio como válido por ser opcional).
- **Proposta de correção (não implementada):** validar no `normalizarPessoa`
  quando `data.cns` vier preenchido, reutilizando `validarCNS` e lançando
  `Error("CNS inválido. Verifique os dígitos informados.")`; CNS vazio/ausente
  continua aceito (campo opcional). Um só ponto cobre criar, editar e upsert.

---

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

## Cenários cobertos pela suíte (154 verificações)

1. Cadastro e identificação (CPF oficial, provisório, duplicidade de CPF e CNS,
   validação de CPF, **PES-1**).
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

## Cenários que permanecem sem validação

- Unificação com **rollback** forçado no meio (`hooks.aposMoverPedidos` não é
  exposto pela action — só testável por chamada direta a `unificarPessoas`).
- Regras de tela (componente `CadastroPessoas.js`), inclusive a validação de CNS
  no cliente e o modal de importação.
- Exportação/relatórios que usem pessoa (fora do escopo desta suíte).
- Performance/paginação além do `take: 100` de `listarPessoas`.
