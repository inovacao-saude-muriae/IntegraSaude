# Defeitos — Processos Administrativos (Rota)

Levantamento por leitura de código + inspeção do schema no banco de testes
(`integrasaude_test`, 5434).

**Estado desta rodada:** ROT-1, ROT-2, ROT-5 e ROT-6 **corrigidos**; ROT-3 e ROT-4
**investigados e propostos** (sem implementação, aguardando avaliação); ROT-7 segue
apenas documentado. Suíte nova: `scripts/testes/integracao/rota.test.mjs`
(`npm run test:integracao:rota`) — **83 OK · 0 FALHA**.

---

## ROT-1 — Pessoa inativa/falecida/unificada pode receber vínculo na EDIÇÃO — **CRÍTICO** — ✅ CORRIGIDO

- **Onde:** `rota/actions.js` (`salvarRota`).
- **Correção aplicada:** `salvarRota` lê o titular atual (`pessoaCpf` do registro)
  e só chama `exigirPessoaAptaParaVinculo(info.cpf)` quando `!id` (criação) **ou**
  quando o titular muda (`trocouTitular`). A decisão continua sendo da função única
  da Pessoa Central (nada foi duplicado). A edição de registro histórico cujo
  titular já é falecido/inativo/unificado, **sem** troca de titular, segue permitida.
  Quando há troca de titular válida, a auditoria grava `pacienteCpfAnterior`.
- **Coberto por:** bloco 2 da suíte (recusa em criação e em edição para FALECIDO,
  unificado e INATIVO legado; edição do mesmo titular e de histórico permitidas).

## ROT-2 — `buscarPacientesRota` não exige permissão de funcionalidade — **ALTO** — ✅ CORRIGIDO

- **Onde:** `rota/actions.js` (`buscarPacientesRota`).
- **Correção aplicada:** a action exige
  `requirePermissao(MODULOS.PROCESSOS, FUNCIONALIDADE, "visualizar")` num `try/catch`
  próprio **antes** da consulta — a negativa devolve `{ success:false, error, status }`
  (não uma lista vazia). O `SELECT` mantém **somente** os campos consumidos pelo
  formulário (`cpf, cns, nomeCompleto, situacao, sexo, dataNascimento, nomeMae,
  telefone, ubsReferencia, logradouro, numero, complemento, bairro, cidade, uf, cep`).
  A tentativa negada é auditada pelo `registrarAcessoNegado` do próprio guard
  (`acao = 'NEGAR'`, `entidade = 'Permissao:PROCESSOS:rota:visualizar'`), sem dados
  pessoais nos detalhes. Falha de banco devolve 500 com mensagem genérica.
- **Coberto por:** bloco 7 da suíte (sem sessão, sem vínculo, vínculo inativo,
  perfil AUDITOR/OPERADOR, campos devolvidos, auditoria `NEGAR` sem dado sensível).

## ROT-3 — Duplicidade de processo: **proposta** (sem implementação)

**Investigação (medida na suíte, bloco 8):** hoje o mesmo `(pessoa_cpf,
numero_processo)` pode ser gravado **duas vezes**, e o mesmo `numero_processo` pode
existir em pacientes diferentes — não há verificação em `salvarRota` nem índice no
banco (`rota_processos` tem só `idx_rota_pessoa`, `idx_rota_pasta_id`,
`idx_rota_letra`, `idx_rota_cadastro`). A pasta, ao contrário, já é protegida: uma
por CPF (`rota_pastas.pessoa_cpf` único) e número único (`rota_pastas.numero`
único), com 409 nos dois conflitos e `pg_advisory_xact_lock` na criação concorrente.

**Comparação com os Processos Judiciais:** lá `numeroProcesso` é **único global** —
`criarProcesso` faz `findUnique({ where: { numeroProcesso } })` e recusa com 409
("Já existe um processo com este número."); `editarProcesso` recusa com 409 ("Já
existe outro processo com este número."). No Judiciário o número do processo é a
identidade do processo, não uma etiqueta por paciente.

**Regra de negócio da Rota (a decisão é sua):** a Rota tem `numero_processo` **e**
`numero_pasta` — a pasta é a identidade do vínculo do paciente (1 por CPF) e o
processo é o documento que tramita. Um mesmo paciente pode legitimamente ter vários
registros na **mesma pasta** com **números de processo diferentes** (é o que a suíte
exercita: `PROC-01` e `PROC-02` na `PASTA-01`). O que não tem justificativa é o
**mesmo número de processo duas vezes para o mesmo paciente**.

| Alternativa | Regra | Prós | Contras |
|---|---|---|---|
| **A — unicidade por (pessoa_cpf, numero_processo)** | 409 ao repetir o par no mesmo paciente; o mesmo número em outro paciente continua aceito | preserva o uso atual; impede só a duplicidade real | o número do processo deixa de identificar o processo entre pacientes |
| **B — unicidade global do numero_processo** (paridade com Judiciais) | 409 se o número já existe em qualquer paciente | alinha a Rota ao Judiciário; número vira identidade | quebra registros legados se houver número repetido entre pacientes; muda o comportamento atual |
| **C — só aplicação (sem índice)** | 409 conferido em `salvarRota` antes de gravar | sem migração | concorrência pode furar a checagem |

**Recomendação:** **A + índice UNIQUE parcial** `(pessoa_cpf, numero_processo)` na
mesma migração autorizada — a checagem de aplicação dá a mensagem amigável (409) e o
índice fecha a janela de concorrência. A alternativa B só se a regra de negócio for
"o número do processo é único no município". **Nada foi criado nesta etapa** (índice,
constraint ou migração) — aguardando sua avaliação.

## ROT-4 — Alteração do titular: **proposta** (sem implementação)

**Investigação:** na edição, `salvarRota` chama `resolverPasta(tx, info.numeroPasta,
info.cpf)` com o CPF **novo** e grava `pessoaCpf: info.cpf` + `pastaId: pasta.id`. Se
o operador trocar o paciente no formulário:

- o registro **migra de pessoa e de pasta**;
- a **pasta antiga fica órfã** (sem processos) e não é excluída — a regra vigente de
  não excluir pasta automaticamente foi preservada;
- a auditoria (agora com `pacienteCpfAnterior` quando há troca) registra a troca, mas
  não impede;
- com ROT-1 corrigido, a troca só é aceita para pessoa **apta** — o que impede trocar
  para falecido/inativo/unificado, mas **não** impede trocar para outra pessoa ativa.

**Comparação com os Processos Judiciais:** lá a troca de titular exige
`dados.confirmarTrocaPaciente === true`; sem isso `editarProcesso` recusa com 409, e a
UI mostra um diálogo `useConfirm` antes de reenviar com a confirmação.

| Alternativa | Regra | Prós | Contras |
|---|---|---|---|
| **A — bloquear a troca** | editar com CPF diferente do atual → 409 | histórico intacto; nenhuma pasta órfã | impede corrigir cadastro errado (exige novo registro + cancelamento do antigo) |
| **B — exigir confirmação explícita** (paridade com Judiciais) | `confirmarTrocaPaciente === true` + diálogo na UI; sem isso 409 | permite a correção legítima com intenção declarada | exige mudança de UI (`useConfirm`) |
| **C — permitir e registrar** (estado atual + auditoria) | troca livre, auditoria com `pacienteCpfAnterior` | zero atrito | pasta órfã; histórico muda de titular sem barreira |

**Recomendação:** **B** — paridade com os Processos Judiciais, reaproveitando o
`useConfirm` já existente; e, na mesma linha, **não** excluir a pasta antiga (regra
vigente preservada) registrando na auditoria `pacienteCpfAnterior` **e**
`pastaAnterior`. **Nada disso foi implementado** — a única mudança aplicada nesta
rodada foi o registro de `pacienteCpfAnterior` na auditoria quando a troca ocorre
(ROT-1). Aguardando sua avaliação.

## ROT-5 — `resumoRota` usa apenas `requireAcessoModulo` e não a funcionalidade `rota` — **BAIXO** — CORRIGIDO

- **Onde:** `rota/actions.js` (`resumoRota`).
- **Correção aplicada:** `requirePermissao(MODULOS.PROCESSOS, FUNCIONALIDADE, "visualizar")`
  dentro de `try/catch` com o helper `responder`, devolvendo `{ success:true, total }`.
- **Observação medida na suíte:** a action não é consumida por nenhuma tela; sem
  chamada no cliente o Next não a publica no manifest e ela **não é acionável por
  HTTP** (inalcançável enquanto não houver consumidor). O guard está no código e é
  exercitado pelo teste da função; um consumidor futuro a tornará publicável já
  protegida.

## ROT-6 — `salvarRota` engole o erro e devolve 400 sem status — **BAIXO** — CORRIGIDO

- **Onde:** `rota/actions.js`.
- **Correção aplicada:** helper `responder(erro, mensagemPadrao = "Erro ao processar a
  solicitação.")` centraliza o contrato `{ success, error, status }`:
  `status = Number(erro?.status) || 500`; `status >= 500` → `console.error("[Rota] erro:", erro)`
  e mensagem **genérica** (nunca `error.message`); abaixo de 500 devolve a mensagem
  de negócio do guard. Aplicado em `obterPastaRota`, `salvarRota`, `obterRota`,
  `resumoRota`, `obterBairrosRota`, `listarRotas` e `dadosExportacaoRota` (os dois
  últimos preservando a forma da resposta: `bairros: []`, `registros: []`, `total: 0`, …).
  O import de `requireAcessoModulo` saiu do arquivo.

## ROT-7 — Sem proteção de histórico na reescrita de insumos — **BAIXO / informativo**

- **Onde:** `rota/actions.js:259-262` (`deleteMany` + `createMany`).
- **Causa:** a lista de insumos é substituída a cada edição; `rota_insumos` tem
  `ON DELETE CASCADE` a partir de `rota_processos`.
- **Efeito:** não há histórico de versões da lista de insumos (só o estado vigente);
  a auditoria registra a lista nova. Se o requisito for histórico de insumos, falta
  tabela de versões — não existe hoje. Registrado como lacuna de requisito, não
  como defeito de código.

---

## Matriz de cobertura — Rota (após a suíte `rota.test.mjs`)

| Área | Coberto hoje | Lacuna |
|---|---|---|
| Validação de campos (demanda, entrega 1–20, letra A–Z, insumos) | bloco 1 | diagnóstico > 500 e nome de insumo > 150 não exercitados |
| Pessoa Central: FALECIDO/INATIVO/unificado em criação **e edição** (ROT-1) | bloco 2 | CPF provisório ("T…") — coberto via `pessoaCentral` |
| Pasta por pessoa (409 nos dois conflitos, número único, não transferível) | bloco 3 | — |
| Cadastro/edição com insumos reescritos na mesma transação e rollback | bloco 4 | — |
| Filtros (paciente, processo, pasta, demanda, rota, bairro, insumo, diagnóstico, vazio) | bloco 5 | filtro por período (`dataInicio`/`dataFim`) e paginação > 100 não exercitados |
| Detalhe (`obterRota` + 404) e bairros (`obterBairrosRota`) | bloco 5 | — |
| Exportação (registros + insumos; OPERADOR negado; AUDITOR permitido) | bloco 6 | geração do arquivo Excel (client-side) não exercitada |
| RBAC das 8 actions: sem sessão, sem vínculo, vínculo inativo, perfil, autorizado | bloco 7 | — |
| `buscarPacientesRota`: guarda, campos devolvidos, auditoria `NEGAR` (ROT-2) | bloco 7 | — |
| `resumoRota` (ROT-5) | bloco 7 | não acionável por HTTP (sem consumidor) |
| Duplicidade e concorrência (ROT-3 medido) | bloco 8 | — |
| Auditoria CRIAR/EDITAR/EXPORTAR/NEGAR e ausência de dado sensível | bloco 9 | — |
| Rota de página protegida | bloco 10 | — |
| Unificação EMPI migra registro/pasta | `pessoaCentral` | — |

**Resultado:** `npm run test:integracao:rota` — **83 OK · 0 FALHA** (banco 5434,
servidor 3100, build de produção). Registrada no CI (`verificacao.yml`, job
`Integração (servidor HTTP)`, sem `|| true`).

