# Encerramento — Correções da Junta Reguladora (PR #7)

Documento de transferência. **Etapa ENCERRADA.**

- PR **#7** mergeado em `develop` em **`6aae5f3`** (`Merge pull request #7 from
  inovacao-saude-muriae/test/junta-integracao`), merge commit `--no-ff`
  aprovado pelo usuário após o CI verde.
- `origin/develop` = `6aae5f3`; branch local `develop` sincronizada.
- `main` e `homolog` **não** foram tocados — permanecem em `42d787a`.
- Bancos 5433 e 5435 não tocados; nenhuma migração criada ou alterada; nada de
  VPS.

---

## 1. O que foi entregue

| Peça | Onde |
|---|---|
| Autorização por funcionalidade (JUN-2) | `src/app/junta-reguladora/actions.js` — `requirePermissao(JUNTA, "agendas", "criar")` em `registrarAtendimentoServico` e `criarAgendamentoJunta`; `"excluir"` em `excluirAgendamentoJunta`, cumulativo com `requireEscritaServicoJuntaPorNome` |
| Remoção da exclusão definitiva (JUN-1, opção 1) | `CatalogoServicosJunta.js` (botão "Excluir", `deleteConfig` e modal retirados); `servicosActions.js` (`deleteRegistro` removida; `updateRegistro` não apaga especialidade) |
| Suíte de integração | `scripts/testes/integracao/junta.test.mjs` (`npm run test:integracao:junta`) — **98 OK · 0 FALHA** |
| Validação visual | `scripts/viss-junta-catalogo-servicos.mjs` — login real pela tela + TOTP; `VALIDACAO VISUAL OK` |
| CI | `.github/workflows/verificacao.yml` passa a rodar `test:integracao:junta` |
| Documentação | `docs/DEFEITOS_JUNTA.md`, `docs/TESTES.md`, `docs/COBERTURA_DE_TESTES.md`, `docs/RISCOS_E_PENDENCIAS.md` |

Nenhuma permissão nova no catálogo; nenhuma alteração de schema.

## 2. Commits do PR #7 (em `develop`)

| Commit | Assunto |
|---|---|
| `8d87e16` | fix(junta): exige permissão de funcionalidade na escrita de atendimento e agendamento (JUN-2) |
| `9c1b232` | test(junta): suíte de integração da Junta Reguladora |
| `cef3932` | docs(junta): documenta correção JUN-2, situação JUN-1 e integra a suíte ao CI |
| `2e16e9e` | fix(junta): remove a exclusão definitiva de serviços e especialidades (JUN-1, opção 1) |
| `1013302` | test(junta): cobre a remoção da exclusão definitiva e valida o catálogo visualmente |
| `362cce8` | docs(junta): encerra JUN-1, registra risco das FKs `ON DELETE CASCADE` |
| `6aae5f3` | merge do PR #7 em `develop` |

## 3. CI — cinco jobs aprovados

Execução **52321279851**, commit **`362cce8`** (último commit do PR #7):
`Integração (banco descartável)`, `Verificações rápidas`, `Integração (servidor
HTTP)`, `Detecção de segredos`, `Auditoria de dependências` — **5/5 `success`**.

O workflow roda em `pull_request` para `develop` e em `push` para `main`; o
merge commit `6aae5f3` não dispara nova execução, por desenho do arquivo.
Todos os cinco checks obrigatórios da proteção de `develop` estavam verdes no
commit de topo do PR antes do merge.

## 4. Por que 99 → 98 verificações (nenhuma cobertura perdida)

A verificação `JUN-1 deleteRegistro recusa excluir serviço sem vínculos` foi
**removida** porque o que ela afirmava deixou de existir: `deleteRegistro` foi
retirada da aplicação (não é mais exportada, não está no
`server-reference-manifest`). Não havia como manter um teste de "recusa" para
uma action que não existe.

O que ficou no lugar (bloco 2 da suíte):

- `JUN-1 a Server Action deleteRegistro foi removida (não acionável por HTTP)`
- `JUN-1 especialidade permanece no banco (sem exclusão definitiva)`
- `JUN-1 serviço permanece no banco (sem exclusão definitiva)`
- `JUN-1 serviço inativo permanece disponível na consulta do catálogo`

As verificações de segurança do módulo continuam todas presentes: AUDITOR
recusado no atendimento e no agendamento, negativa sem gravação parcial,
OPERADOR com escrita mas sem acesso ao serviço recusado, OPERADOR do serviço B
não altera registro do A, serviço inativado recusa novo atendimento e novo
agendamento, ADMINISTRADOR exclui agendamento, OPERADOR não exclui agendamento
(`agendas:excluir` é nominal), rota de serviços 401/403/200, Server Action sem
sessão recusada, auditoria de `NEGAR`.

## 5. Pendências preservadas

- **Integridade referencial (risco registrado, sem alteração de schema):** as
  FKs `ON DELETE CASCADE` de `junta_especialidades`, `junta_paciente_servicos`,
  `junta_atendimentos` e `junta_agendamentos` para `junta_servicos` continuam no
  banco. A aplicação não exclui mais serviço/especialidade, mas um `DELETE`
  direto na base ainda apagaria o histórico. Avaliar troca para `RESTRICT` em
  etapa futura, com migração própria e autorização — ver
  `docs/RISCOS_E_PENDENCIAS.md`.
- Demais pendências de `docs/RISCOS_E_PENDENCIAS.md` (segurança, migrações do
  5433, qualidade) seguem como estavam.

## 6. Estado do repositório

- `develop` local e `origin/develop` em `6aae5f3`.
- `main` e `homolog` em `42d787a` (intocadas).
- `git status` mantém `M src/app/ccz/denunciasActions.js` (fim de linha
  preexistente), fora de todos os commits.
