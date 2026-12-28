# Riscos e pendências técnicas

Registro central. Uma linha por item. Quando resolver, marque `[x]` e diga no
commit. Não apague item resolvido: o histórico de risco é informação.

## Abertos — segurança

- [ ] **PostgreSQL 5433 exposto na rede local** com senha que está no
  repositório. Procedimento pronto em `docs/BACKUP_E_RECUPERACAO.md` (Fase A).
  **Aguarda autorização.**
- [ ] **Credencial padrão ainda válida** no banco de desenvolvimento.
  Rotação preparada (Fase B). **Aguarda autorização.**
- [ ] **Aplicação usa superusuário** (`admin`, com `CREATEDB`/`CREATEROLE`) em
  caminho legado. No DEV já roda como `integrasaude_app` (sem superusuário, sem
  DDL — conferido em 23/12/2026). Script pronto e validado em descartável
  (Fase C). **Aguarda autorização.**
- [ ] `ssl = off` no banco de desenvolvimento.
- [ ] `trust` no loopback do `pg_hba.conf`.
- [ ] **`xlsx` 0.18.5** — vulnerabilidade alta, sem correção no npm. **Mitigado
  na borda**: `src/lib/excel/limitesImportacao.js` limita formato, 20 MB,
  50.000 linhas e 30 s em toda importação. A substituição da biblioteca segue
  pendente de aprovação técnica.
- [ ] `dompurify` (via `jspdf`) — alta, geração de PDF no cliente.
- [ ] Autenticação sem verificação documentada de: revogação de sessão, cookie,
  segredo inseguro em produção, rate limit, IP confiável.
- [ ] `verificarArtefatosSensiveis.mjs` confere **nome** de arquivo, não
  conteúdo. Verificação de segredos no conteúdo não existe.

## Abertos — qualidade

- [ ] Sem cobertura de código mensurável (Vitest e Playwright ausentes).
  `npm test` inclui dois scripts que importam Playwright e por isso falham
  nesta máquina — `npm run check` não os inclui de propósito.
- [ ] Testes concentrados no CCZ. Regulação, Junta, Farmácia Judicial,
  Processos e autenticação têm pouca ou nenhuma cobertura de integração.
  (Situação em 22/12/2026: `regulacao`, `junta`, `farmacia`, `processos` e
  `autenticacao` já têm suítes de integração ativas no CI — ver
  `docs/COBERTURA_DE_TESTES.md`; restam importações, dashboards e PDFs.)
- [ ] Integração contínua **preparada e nunca executada**
  (`.github/workflows/verificacao.yml`). `npm run check` é o caminho local.
- [ ] Proteção de branch principal não configurada.
- [ ] 3 avisos `react-hooks/exhaustive-deps` pré-existentes
  (`CadastroLeishmaniose.js`, `RelatorioAcessos.js`).

## Abertos — banco

- [x] **12 checksums divergentes no 5433 — classificados.** Ver
  `docs/MIGRACOES_DIVERGENCIAS_5433.md`. 6 são só fim de linha; 2 são checksum
  de versão antiga do arquivo (o banco tem o SQL antigo); 4 não correspondem a
  nenhuma versão do Git e o texto aplicado não é reconstruível.
- [ ] **O 5433 está uma migração atrás** (64 de 65):
  `20261215140000_denuncias_animal_opcional_corretiva` nunca foi tentada, e
  `ccz_denuncias.animal_id` continua `NOT NULL` lá. Regularização preparada,
  **aguarda autorização**.
- [ ] 3 linhas de falha histórica no `_prisma_migrations` do 5433
  (`20261128130100_rastreabilidade_usuario_50`,
  `20261129120000_rota_processos_administrativos` e uma terceira). Ambas as
  citadas têm linha aplicada depois. **Não remover sem procedimento.**
- [ ] `docs/` e `AGENTS.md` convivem com documentos na raiz. Consolidação
  gradual; nenhum documento foi apagado.
- [ ] **Junta Reguladora — FKs `ON DELETE CASCADE` no catálogo de serviços
  (risco registrado, sem alteração de schema).** `junta_especialidades`,
  `junta_paciente_servicos`, `junta_atendimentos` e `junta_agendamentos`
  referenciam `junta_servicos` com `ON DELETE CASCADE`. A aplicação já não
  oferece exclusão definitiva (JUN-1, removida), mas um `DELETE` direto na
  base apagaria especialidades, vínculos e o histórico de atendimentos e
  agendamentos do serviço. Avaliar em etapa futura a troca para `RESTRICT`
  (ou bloqueio por regra), o que exige migração própria e autorização.
  Ver `docs/DEFEITOS_JUNTA.md` (JUN-1).

## Resolvidos

- [x] **Farmácia Judicial — gestão de estoque** (PR #6, merge `3f6b601` em
  `develop`, 2026-12-23): baixas por lote, estoque mínimo, alertas de
  vencimento e indicadores. 145 verificações OK, 5/5 jobs do CI verdes,
  validação visual concluída. Encerramento e pendências preservadas em
  `docs/ENCERRAMENTO_FARMACIA_GESTAO_ESTOQUE.md`.
- [x] **Privilégios padrão para objetos criados por migração** — aplicados no
  DEV (5433) e no TEST (5434) em 23/12/2026 (commit `8486031`); script
  `scripts/banco/privilegiosPadrao.sql` e bloco na etapa 2 de
  `scripts/banco/separarUsuarios.sql`. Detalhe em
  `docs/PROPOSTA_PRIVILEGIOS_PADRAO.md`.

- [x] `migrar.mjs` não detectava migração nunca tentada — commit `047211a`.
- [x] ESLint varria `.next-build` — commit `1d8e06d`.
- [x] Senha literal no `docker-compose.yml` — commit de contenção.
- [x] Backups de dados versionados (`.agents/tasks/**`) — removidos do índice
  em `1d8e06d`; histórico preservado.
- [x] Constraint excedente em `ccz_denuncias` — commit `01ba10f`.
- [x] Expectativas obsoletas nas suítes (63 migrações, `animal_id` nullable,
  relatório em cascata) — commit `01ba10f`.

## Exceções registradas

Nenhuma exceção ativa. Toda exceção precisa de: motivo, medida compensatória,
responsável e prazo.

---

## Roteiro dos próximos lotes (registrado, NÃO iniciado)

Ordem definida pelo usuário. Nenhum destes foi iniciado.

### Lote E — autenticação e autorização
Revogação de sessão e logout; usuários desativados; segurança do JWT; rate limit
de login; permissões RBAC; autorização de Server Actions e rotas de API;
controle de acesso a registros de outros contextos. Testar: sem sessão, sem
módulo, sem permissão, acesso indevido a registro alheio.

### Lote F — serviços compartilhados
Datas de calendário e fusos (avaliar **cada uso** pelo significado, sem trocar
`toISOString()` em bloco); CPF e CNS; validação de entradas; Pessoa Central;
auditoria; tratamento de erros; paginação e consultas; importação e exportação.

### Lote G — integridade dos dados
Prioridade: os riscos já identificados na **Regulação**. Depois: relacionamentos,
históricos, nulidade, constraints, transações e exclusões nos demais módulos.
`RESTRICT`/`CASCADE`/`SET NULL` não é regra universal — cada relação precisa de
justificativa própria.

### Lote H — testes funcionais globais
Distribuir cobertura entre todos os módulos: Regulação, Junta Reguladora, Câmara
Técnica, Farmácia Judicial, Processos Judiciais, Processos Administrativos,
Pessoa Central, CCZ, Gestão Geral, Gerenciamento, autenticação e permissões.
Quantidade de verificações não é indicador de qualidade.

### Lote I — preparação para implantação
Documentar requisitos técnicos da hospedagem contratada; configurações por
ambiente; credenciais; migrações; backup e recuperação. **Sem** implementar VPS,
Nginx/Caddy, HTTPS, firewall, systemd, monitoramento, alta disponibilidade,
replicação, Kubernetes ou balanceamento — isso depende da contratação.
