# Defeitos — Processos Administrativos (Rota)

Levantamento por leitura de código + inspeção do schema no banco de testes
(`integrasaude_test`, 5434). **Nenhuma correção aplicada** — aguardando avaliação.

---

## ROT-1 — Pessoa inativa/falecida/unificada pode receber vínculo na EDIÇÃO — **CRÍTICO**

- **Onde:** `rota/actions.js:224-225` (`salvarRota`, bloco `if (id)`).
- **Causa:** `if (!id) await exigirPessoaAptaParaVinculo(info.cpf);` — a regra central
  só roda em registro novo. Na edição (`id` presente), a pessoa é apenas procurada
  (`prisma.pessoa.findUnique`) e sua `situacao`/`unificadoEmCpf` **não** é conferida.
- **Efeito:** editar um registro existente e trocar o paciente para uma pessoa
  `FALECIDO`, `INATIVO` legada ou **absorvida por unificação** (`unificadoEmCpf`
  preenchido) grava o vínculo sem erro. Basta chamar a action com `id` e o CPF da
  pessoa — o backend aceita. É a mesma classe de defeito que a regra central
  corrigiu nos demais módulos, e que aqui sobrevive no caminho de edição.
- **Alcance:** `rota_processos.pessoa_cpf` e `rota_pastas` (a pasta da pessoa pode
  ser criada por esse caminho).
- **Correção sugerida (a autorizar):** validar a pessoa com
  `exigirPessoaAptaParaVinculo(info.cpf)` **também** na edição — a pessoa-alvo do
  registro é um vínculo; a regra central é a única fonte. Alternativa (se a edição
  de registro antigo de pessoa falecida precisar continuar): permitir apenas quando
  a pessoa **não mudou** em relação ao registro atual, conferindo
  `atual.pessoaCpf === info.cpf`.

## ROT-2 — `buscarPacientesRota` não exige permissão de funcionalidade — **ALTO**

- **Onde:** `rota/actions.js:152-188`.
- **Causa:** a action só lê o banco; não chama `requirePermissao(PROCESSOS, "rota", …)`
  nem `requireAcessoModulo`. Qualquer sessão autenticada (inclusive sem vínculo ao
  módulo PROCESSOS) pode chamar a Server Action e obter nome completo, CNS, sexo,
  data de nascimento, nome da mãe, telefone, endereço e UBS das pessoas.
- **Efeito:** enumeração de dados pessoais e de saúde (LGPD) por qualquer usuário
  logado, sem auditoria. As demais actions da Rota (inclusive `listarRotas` e
  `obterBairrosRota`) exigem `PROCESSOS · rota · visualizar`.
- **Correção sugerida:** `await requirePermissao(MODULOS.PROCESSOS, FUNCIONALIDADE, "visualizar")`
  no início da action, como nas demais. Observar que o `catch` da action devolve
  lista vazia em erro (fail-open na interface), então a guarda deve ficar fora do
  `try` que engole o erro, ou o retorno de erro deve ser preservado.

## ROT-3 — Duplicidade de processo/pasta não é impedida — **ALTO**

- **Onde:** `rota/actions.js` (`salvarRota`) e schema (`rota_processos`).
- **Causa:** não há verificação de duplicidade por `(pessoa_cpf, numero_processo)`
  nem índice UNIQUE no banco; `resolverPasta` só impede número de pasta repetido
  entre CPFs diferentes e pasta duplicada para a mesma pessoa.
- **Efeito:** dois cadastros do mesmo número de processo para o mesmo paciente
  (ou dois números de processo diferentes para a mesma pasta — que é o mesmo
  vínculo de pasta, então passa) são aceitos. O mesmo número de processo pode
  aparecer em CPFs diferentes sem qualquer aviso.
- **Correção sugerida:** verificar duplicidade por `(pessoa_cpf, numero_processo)`
  antes de criar (409 com mensagem clara). O índice UNIQUE no banco exigiria
  migração autorizada — registrar como pendência se a regra for só de aplicação.

## ROT-4 — Edição não confere o registro alvo e aceita troca de paciente sem revalidar pasta — **MÉDIO**

- **Onde:** `rota/actions.js:241-264`.
- **Causa:** na edição, `resolverPasta(tx, info.numeroPasta, info.cpf)` é chamado
  com o CPF **novo** do payload; o registro existente é atualizado com
  `pessoaCpf: info.cpf` e `pastaId: pasta.id`. Se o operador trocar o paciente no
  formulário, o registro migra de pessoa e de pasta, e a pasta antiga fica órfã
  (sem processos) sem qualquer auditoria do desvínculo.
- **Efeito:** o registro histórico muda de titular por edição; não há registro
  explícito de qual pasta/pessoa o registro tinha antes (a auditoria guarda
  `pacienteCpf` novo apenas).
- **Correção sugerida:** ou bloquear a troca de paciente na edição (mais seguro para
  histórico), ou registrar na auditoria o `pacienteCpfAnterior`/`pastaAnterior` e
  impedir que a pasta antiga fique sem dono.

## ROT-5 — `resumoRota` usa apenas `requireAcessoModulo` e não a funcionalidade `rota` — **BAIXO**

- **Onde:** `rota/actions.js:558-561`.
- **Causa:** `requireAcessoModulo(MODULOS.PROCESSOS)` — qualquer vínculo ao módulo
  obtém a contagem total de registros, mesmo sem `rota · visualizar`.
- **Efeito:** vazamento de contagem para usuário sem a funcionalidade (hoje a
  action não é usada pela tela; risco latente).
- **Correção sugerida:** trocar por `requirePermissao(MODULOS.PROCESSOS, "rota", "visualizar")`.

## ROT-6 — `salvarRota` engole o erro e devolve 400 sem status; `exigirPessoaAptaParaVinculo` perde a mensagem amigável — **BAIXO**

- **Onde:** `rota/actions.js:349-353` (catch) e o uso de `exigirPessoaAptaParaVinculo`.
- **Causa:** o `catch` devolve `{ success:false, error: error.message }`; para
  CPF provisório/inativo/falecido a mensagem vem do guard, mas o status HTTP fica
  400 (a interface só mostra `error`). Não é bloqueante; a mensagem chega.
- **Efeito:** nenhum funcional comprovado; anotado para padronizar com as demais
  actions do módulo (que usam `falha(...)` com status).

## ROT-7 — Sem proteção de histórico na reescrita de insumos — **BAIXO / informativo**

- **Onde:** `rota/actions.js:259-262` (`deleteMany` + `createMany`).
- **Causa:** a lista de insumos é substituída a cada edição; `rota_insumos` tem
  `ON DELETE CASCADE` a partir de `rota_processos`.
- **Efeito:** não há histórico de versões da lista de insumos (só o estado vigente);
  a auditoria registra a lista nova. Se o requisito for histórico de insumos, falta
  tabela de versões — não existe hoje. Registrado como lacuna de requisito, não
  como defeito de código.

---

## Matriz de cobertura — Rota

| Área | Coberto hoje | Lacuna |
|---|---|---|
| Validação de campos (demanda, entrega 1–20, letra A–Z, tamanhos, insumos) | nada | sim |
| Duplicidade de processo/pasta | nada | sim (ROT-3) |
| Pasta por pessoa (409 conflito, número único, não transferível) | nada | sim |
| Edição (dados + insumos na mesma transação) | nada | sim |
| Filtros, paginação (100/página), detalhe | nada | sim |
| Exportação Excel (2 abas, filtros, auditoria EXPORTAR) | nada | sim |
| RBAC por funcionalidade (V/C/E/EXP por perfil; sem sessão; sem módulo) | nada | sim (ROT-2) |
| Autorização no backend (chamada direta às actions) | nada | sim |
| Auditoria CRIAR/EDITAR/EXPORTAR | nada | sim |
| Concorrência (dois cadastros simultâneos, mesma pasta, mesmo processo) | nada | sim |
| Pessoa Central: falecido/inativo/unificado em criação **e edição** | só criação (via `pessoaCentral`) | edição (ROT-1) |
| Unificação EMPI migra registro/pasta | sim (`pessoaCentral`) | — |
| Integridade transacional (rollback ao falhar insumo) | nada | sim |

## Proposta de suíte de integração — `scripts/testes/integracao/rota.test.mjs`

Espelha o padrão de `processos.test.mjs` (Server Actions reais por HTTP, sessão JWT
real, RBAC real, banco 5434, limpeza só do que criou; prefixo `TST-ROTA-`, faixa de
CPFs reservada).

1. **Validação**: campos obrigatórios; demanda fora do domínio; entrega 0/21;
   letra fora de A–Z; diagnóstico > 500; insumo sem nome/quantidade 0/repetido.
2. **Pessoa Central**: pessoa inexistente (404); CPF provisório recusado; INATIVO
   legado recusado; FALECIDO recusado; unificado recusado — **em criação e em
   edição** (cobre ROT-1).
3. **Pasta**: primeira pasta criada; segundo registro com a mesma pasta; conflito
   409 de número já usado por outro CPF; 409 de pessoa com pasta e número diferente;
   pasta não transferível.
4. **Cadastro e edição**: criação com insumos; edição altera campos e reescreve
   insumos; edição com insumo inválido não grava nada (rollback); auditoria
   CRIAR/EDITAR.
5. **Consulta**: filtros por paciente/processo/pasta/demanda/diagnóstico/entrega/
   rota/bairro/insumo/período; paginação; detalhe (`obterRota`) com insumos;
   `obterPastaRota`; `obterBairrosRota`.
6. **Exportação**: `dadosExportacaoRota` respeita filtros, devolve registros e
   insumos, audita EXPORTAR; perfil sem `exportar` recusado.
7. **RBAC**: sem sessão (todas as actions recusadas); sem módulo; OPERADOR sem
   `exportar`; AUDITOR sem `criar`/`editar`; ADMINISTRADOR completo; `NEGAR`
   auditado nas tentativas negadas.
8. **Duplicidade e concorrência**: dois cadastros simultâneos com a mesma pasta;
   mesmo número de processo para o mesmo paciente (ROT-3).
9. **Auditoria**: CRIAR, EDITAR, EXPORTAR e NEGAR em `audit_logs`.
10. **Página/rota**: `/camara-tecnica/processos-administrativos/rota` sem sessão é
    protegida (redirect/401); com sessão sem módulo é negada.

Estimativa: ~70–90 verificações. Nada disso roda hoje; a suíte seria registrada em
`package.json` (`test:integracao:rota`) e no job `Integração (servidor HTTP)` do CI.
