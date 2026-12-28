# Defeitos da Junta Reguladora — situação

Suíte: `scripts/testes/integracao/junta.test.mjs` (`npm run test:integracao:junta`)
Execução: banco `integrasaude_test` (5434), servidor de integração 3100.
Resultado atual: **98 OK · 0 FALHA** (JUN-1 e JUN-2 corrigidos).

## JUN-2 — AUDITOR (somente consulta) gravava atendimento e agendamento — **CORRIGIDO**

- **Causa:** `registrarAtendimentoServico`, `criarAgendamentoJunta` e
  `excluirAgendamentoJunta` autorizavam apenas pelo **escopo do serviço**
  (`requireEscritaServicoJuntaPorNome`), sem checar a permissão da
  funcionalidade. O AUDITOR (`agendas: [V, EXP]`) gravava dados operacionais.
- **Correção (`src/app/junta-reguladora/actions.js`):**
  - `registrarAtendimentoServico` → `requirePermissao(JUNTA, "agendas", "criar")`
  - `criarAgendamentoJunta` → `requirePermissao(JUNTA, "agendas", "criar")`
  - `excluirAgendamentoJunta` → `requirePermissao(JUNTA, "agendas", "excluir")`
  - A verificação de serviço (`requireEscritaServicoJuntaPorNome`) foi
    **preservada cumulativamente**: agora exige módulo + serviço ativo +
    permissão da funcionalidade.
- **Catálogo:** nenhuma permissão nova — usa `agendas:criar` e `agendas:excluir`
  já existentes (pacote ADMINISTRADOR `[V,C,E,X]`, OPERADOR `[V,C,E]`,
  AUDITOR `[V,EXP]`).
- **Testes que comprovam:** AUDITOR recusado no atendimento e no agendamento;
  negativa sem gravação parcial; OPERADOR com permissão mas sem acesso ao
  serviço recusado; OPERADOR do serviço B não altera registro do A; ADMINISTRADOR
  exclui agendamento; OPERADOR não exclui (permissão nominal).

## JUN-1 — exclusão definitiva de serviços/especialidades — **CORRIGIDO (opção 1)**

- **Causa:** `servicosActions.js` (`deleteRegistro`) exigia `servicos:excluir`,
  permissão inexistente no catálogo do módulo JUNTA — a exclusão era
  inalcançável e o botão "Excluir" da UI sempre falhava. As FKs de
  `junta_especialidades`, `junta_paciente_servicos`, `junta_atendimentos` e
  `junta_agendamentos` são `ON DELETE CASCADE`: apagar um serviço apagaria o
  histórico.
- **Decisão (opção 1, aprovada pelo usuário):** a exclusão definitiva foi
  **removida** da aplicação; a descontinuação é feita **somente por
  inativação**.
- **O que mudou:**
  - `src/app/junta-reguladora/CatalogoServicosJunta.js`: botão "Excluir",
    `deleteConfig` e o modal de confirmação de exclusão foram retirados.
  - `src/app/junta-reguladora/servicosActions.js`: `deleteRegistro` foi
    removida (sem consumidores legítimos restantes — único consumidor era o
    botão acima); `updateRegistro` deixou de apagar especialidade quando o
    nome vem vazio.
  - Cadastro, edição, inativação e reativação preservados; sem permissão nova
    no catálogo; sem alteração de schema/migrações.
- **Outro caminho de exclusão:** não existe. `deleteRegistro` não é mais
  exportada (fora do `server-reference-manifest`), não há rota de API que
  apague `junta_servicos`/`junta_especialidades` e o único `prisma.*.delete`
  restante no módulo é o de **agendamento** (`excluirAgendamentoJunta`).
- **Consultas históricas:** serviço/especialidade inativos permanecem no
  catálogo (`getServicosData` traz `servicoAtivo`/`especialidadeAtivo`) e nos
  atendimentos/agendamentos já gravados.
- **Risco registrado (sem alteração de schema):** as FKs `ON DELETE CASCADE`
  seguem no banco — um `DELETE` direto na base ainda apagaria histórico. Ver
  `docs/RISCOS_E_PENDENCIAS.md`.
- **Testes:** `JUN-1 a Server Action deleteRegistro foi removida`,
  `JUN-1 especialidade permanece no banco`, `JUN-1 serviço permanece no banco`,
  `JUN-1 serviço inativo permanece disponível na consulta do catálogo`.
- **Validação visual:** `scripts/viss-junta-catalogo-servicos.mjs` (login real
  + TOTP) — catálogo sem botão "Excluir", formulário em edição sem "Excluir",
  capturas desktop 1440 e mobile 390. `RESULTADO: VALIDACAO VISUAL OK`.

## Observações sem defeito

- `listarPacientesJunta` não está registrada no `server-reference-manifest` do
  build (importada sem chamada no cliente): não é acionável por HTTP. A leitura
  equivalente usada é `getPacientesPorServico`.
- `buscarPessoaExistente` sem vínculo com o módulo lança 403 e não devolve
  dados; a negativa é registrada pelas guardas de rota/permissão.
- Concorrência: não há UNIQUE de vaga em `junta_agendamentos`; dois agendamentos
  simultâneos no mesmo horário persistem sem corromper o banco. Regra não
  definida — não tratado como defeito.
- Inativação de serviço/especialidade preserva históricos (atendimentos e
  agendamentos continuam no banco); serviço inativado recusa novo atendimento
  e novo agendamento.
