# Definition of Done

Uma tarefa só está concluída quando **todos os itens aplicáveis** estão
cumpridos. Item não aplicável é classificado como tal, com justificativa — nunca
silenciado.

## Regra de negócio

- [ ] A regra foi lida no código, não presumida pela documentação.
- [ ] Nenhuma regra de negócio mudou sem autorização explícita.
- [ ] A alteração respeita as particularidades do módulo (Regulação, Junta,
  Farmácia Judicial, Processos, CCZ, Gestão Geral).

## Código

- [ ] Compatível com `ARQUITETURA_DO_PROJETO.md`.
- [ ] Componente, helper e CSS existentes foram reaproveitados.
- [ ] Sem cópia paralela de lógica compartilhada.
- [ ] Sem refatoração fora do escopo pedido.

## Segurança

- [ ] Validação de entrada no backend.
- [ ] Autenticação verificada no backend.
- [ ] Permissão verificada no backend (`requirePermissao`), não só na interface.
- [ ] Sem segredo, CPF, CNS ou token em código, log, commit ou relatório.
- [ ] Operação relevante registrada em auditoria.

## Dados

- [ ] Integridade referencial preservada.
- [ ] Histórico preservado; inativar em vez de excluir.
- [ ] Transação quando há mais de uma gravação dependente.
- [ ] `schema.prisma` + migração + banco coerentes.
- [ ] Migração incremental e idempotente, válida em banco novo e existente.
- [ ] Migração aplicada **não** foi editada.
- [ ] Datas passam por `src/lib/datas/diaLocal.js`.

## Testes

- [ ] Caminho de sucesso.
- [ ] Caminho de falha.
- [ ] Autorização negada.
- [ ] Regressão do defeito, quando for correção.
- [ ] Teste demonstra o defeito **antes** da correção, quando possível.
- [ ] Nenhum cenário pulado silenciosamente.

## Verificação

- [ ] `npm run check` aprovado.
- [ ] Suítes de integração do módulo aprovadas (quando houver banco).
- [ ] `npm run build` aprovado.
- [ ] Interface validada em navegador real, quando a tarefa é de UI.

## Entrega

- [ ] Documentação afetada atualizada (`docs/`).
- [ ] Riscos e pendências registrados em `docs/RISCOS_E_PENDENCIAS.md`.
- [ ] Commit pequeno, com finalidade única e mensagem que explica o **porquê**.
- [ ] Relatório breve: causa, solução, arquivos, testes executados, resultados,
  riscos remanescentes, hash do commit.
- [ ] Nada foi declarado sem evidência.
