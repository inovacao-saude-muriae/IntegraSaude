# Defeitos — Processos Administrativos (Rota)

Levantamento por leitura de código + inspeção do schema no banco de testes
(`integrasaude_test`, 5434).

**Estado desta rodada (encerramento):** ROT-1, ROT-2, ROT-3, ROT-4, ROT-5 e ROT-6
**corrigidos**; ROT-7 segue apenas documentado (lacuna de requisito). Suíte:
`scripts/testes/integracao/rota.test.mjs` (`npm run test:integracao:rota`) —
**110 OK · 0 FALHA**. Migração `20261223120000_rota_processo_unico_por_pessoa`
**aplicada no banco de testes (5434)** com autorização expressa; nada foi aplicado
no 5433 nem no 5435.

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

## ROT-3 — Duplicidade de processo — **ALTO** — ✅ CORRIGIDO (alternativa A)

- **Regra adotada (alternativa A, autorizada):** unicidade do par
  `(pessoa_cpf, numero_processo)`. A mesma pessoa pode ter **vários** processos
  (números diferentes); o mesmo número em **outro** paciente continua aceito.
- **Normalização (fonte única dos dois lados):** trim + sequências de espaço
  colapsadas em um espaço — `normalizarNumeroProcesso()` no JS
  (`/[ \t\n\r\f\v]+/g`) e `regexp_replace(btrim(numero_processo), '\s+', ' ', 'g')`
  no índice. **Só o espaço ASCII** é colapsado (o `\s` do JS pegaria NBSP, que o
  `\s` do PostgreSQL não pega — por isso a classe explícita no JS). **Maiúsculas e
  minúsculas são diferentes** (`dup-01` ≠ `DUP-01`) — regra atual, documentada.
- **Aplicação:** dentro da transação de `salvarRota`,
  `pg_advisory_xact_lock(chaveDoProcesso(cpf, numero))` + `conferirProcessoDuplicado`
  → 409 `"Esta pessoa já possui o processo <n> na Rota dos Processos Administrativos…"`.
- **Banco:** migração `20261223120000_rota_processo_unico_por_pessoa` —
  `CREATE UNIQUE INDEX uq_rota_processo_pessoa_numero ON rota_processos (pessoa_cpf,
  regexp_replace(btrim(numero_processo), '\s+', ' ', 'g'))` (+ `COMMENT ON INDEX`).
  Índice por **expressão** (não `@@unique`), registrado em comentário no
  `prisma/schema.prisma`. Nada é excluído/reescrito: duplicidade legada faria a
  criação falhar e a migração inteira reverter.
- **Verificações executadas (5434):** 0 duplicidades e 0 números com espaço/vazio
  antes de aplicar; índice bloqueia `INSERT` duplicado diretamente no PostgreSQL
  (`23505`); migrações aplicadas do zero em banco descartável (70 migrações, índice
  presente); 110 OK na suíte.
- **Coberto por:** bloco 8 da suíte (par aceito, duplicidade 409, recusa não grava,
  espaços nas pontas/repetidos e tabulação = mesmo número, caixa diferente aceita,
  mesmo número em outro paciente, vazio recusado, vários números na mesma pessoa,
  edição para número já possuído 409, edição mantendo o próprio número, concorrência
  do par e da pasta).

## ROT-4 — Alteração do titular — **ALTO** — ✅ CORRIGIDO (alternativa B)

- **Regra adotada (alternativa B, autorizada):** a troca do paciente vinculado exige
  **confirmação explícita no backend** (`dados.confirmarTrocaPaciente === true`); sem
  ela, 409 `"A troca do paciente vinculado precisa ser confirmada explicitamente."`.
- **UI:** `CadastroProcessoRota.js` usa `useConfirm` e abre o diálogo "Trocar o
  paciente vinculado" quando `Boolean(form.id) && form.pessoaCpf !==
  registroInicial.pessoaCpf`; só então reenvia com `confirmarTrocaPaciente = true`.
- **Preservação:** a **pasta anterior não é excluída** (regra vigente preservada) e
  a transação devolve `{ registro, pastaAnterior }`; a auditoria grava
  `pacienteCpfAnterior`, `pacienteNomeAnterior`, `pastaAnterior`, `numeroPastaAnterior`
  e `responsavelCpf`. Insumos reescritos na **mesma transação** (atomicidade).
- **Elegibilidade:** o novo titular continua passando pela função única da Pessoa
  Central (`exigirPessoaAptaParaVinculo`); a recusa virou **400** com a mensagem de
  negócio (antes o `Error` sem `status` caía em 500).
- **Coberto por:** bloco 8b da suíte (sem confirmação 409 e nada muda; com
  confirmação muda titular/pasta e reescreve insumos; pasta anterior preservada;
  falecido recusado mesmo com confirmação; AUDITOR sem `editar`; concorrência de duas
  trocas → um titular e sem insumo duplicado; rollback com insumo inválido; auditoria
  de titular anterior/novo/pasta/responsável; recusa não grava `EDITAR`).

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

