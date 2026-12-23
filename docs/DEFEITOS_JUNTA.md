# Defeitos da Junta Reguladora — situação

Suíte: `scripts/testes/integracao/junta.test.mjs` (`npm run test:integracao:junta`)
Execução: banco `integrasaude_test` (5434), servidor de integração 3100.
Resultado atual: **99 OK · 0 FALHA**.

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

## JUN-1 — `deleteRegistro` de serviços/especialidades exige permissão inexistente — **ABERTO (proposta)**

- **Situação:** `src/app/junta-reguladora/servicosActions.js` (`deleteRegistro`)
  exige `servicos:excluir`, que **não existe** no catálogo do módulo JUNTA
  (`servicos: [V, C, E, EXP, "inativar", "importar"]`) nem no pacote de nenhum
  perfil. Ninguém — nem o ADMINISTRADOR — exclui serviço ou especialidade.
- **Interface:** o botão "Excluir" existe em `CatalogoServicosJunta.js`
  (formulário em edição) e **não funciona** (sempre recusado pela guarda).
- **Regra de negócio:** a inativação (`servicos:inativar`) é o mecanismo
  previsto de descontinuação e funciona; a exclusão definitiva não tem
  consumidor legítimo comprovado e **não foi criada permissão nova**.
- **Integridade:** `junta_servicos` → `junta_especialidades`,
  `junta_paciente_servicos`, `junta_atendimentos` e `junta_agendamentos` têm
  FK `ON DELETE CASCADE`. Excluir um serviço **apagaria** atendimentos e
  agendamentos históricos. `junta_especialidades` não tem FK para atendimento
  (a coluna é texto), então excluir especialidade não remove histórico.
- **Proposta (a autorizar antes de implementar):**
  1. Retirar o botão "Excluir" do catálogo da Junta (a inativação fica como
     único caminho), **ou**
  2. Se a exclusão definitiva for desejada: criar a permissão nominal
     `servicos:excluir` no catálogo (somente ADMINISTRADOR), bloquear a
     exclusão de serviço que tenha atendimentos/agendamentos/vínculos e manter
     a exclusão de especialidade apenas quando não houver uso.
  - Nenhuma das duas foi implementada: aguarda decisão.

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
