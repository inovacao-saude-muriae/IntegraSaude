# Riscos e pendências técnicas

Registro central. Uma linha por item. Quando resolver, marque `[x]` e diga no
commit. Não apague item resolvido: o histórico de risco é informação.

## Abertos — segurança

- [ ] **PostgreSQL 5433 exposto na rede local** com senha que está no
  repositório. Procedimento pronto em `docs/BACKUP_E_RECUPERACAO.md` (Fase A).
  **Aguarda autorização.**
- [ ] **Credencial padrão ainda válida** no banco de desenvolvimento.
  Rotação preparada (Fase B). **Aguarda autorização.**
- [ ] **Aplicação usa superusuário** (`admin`, com `CREATEDB`/`CREATEROLE`).
  Script pronto e validado em descartável (Fase C). **Aguarda autorização.**
- [ ] `ssl = off` no banco de desenvolvimento.
- [ ] `trust` no loopback do `pg_hba.conf`.
- [ ] **`xlsx` 0.18.5** — vulnerabilidade alta, sem correção no npm. Exige
  substituição da biblioteca. Entrada externa real (planilha).
- [ ] `dompurify` (via `jspdf`) — alta, geração de PDF no cliente.
- [ ] Autenticação sem verificação documentada de: revogação de sessão, cookie,
  segredo inseguro em produção, rate limit, IP confiável.
- [ ] `verificarArtefatosSensiveis.mjs` confere **nome** de arquivo, não
  conteúdo. Verificação de segredos no conteúdo não existe.

## Abertos — qualidade

- [ ] Sem cobertura de código mensurável (Vitest e Playwright ausentes).
- [ ] Testes concentrados no CCZ. Regulação, Junta, Farmácia Judicial,
  Processos e autenticação têm pouca ou nenhuma cobertura de integração.
- [ ] Integração contínua inexistente. `npm run check` é local.
- [ ] Proteção de branch principal não configurada.
- [ ] 3 avisos `react-hooks/exhaustive-deps` pré-existentes
  (`CadastroLeishmaniose.js`, `RelatorioAcessos.js`).

## Abertos — banco

- [ ] **12 checksums divergentes em migrações aplicadas no 5433.** 6 explicados
  por CRLF/LF; os demais são hashes de versões antigas do arquivo (arquivo atual
  igual ao commit do git). Precisa de classificação definitiva e de decisão:
  alinhar o histórico ou documentar como exceção.
- [ ] 3 linhas de falha histórica no `_prisma_migrations` do 5433
  (`20261128130100_rastreabilidade_usuario_50`,
  `20261129120000_rota_processos_administrativos` e uma terceira). Ambas as
  citadas têm linha aplicada depois. **Não remover sem procedimento.**
- [ ] `docs/` e `AGENTS.md` convivem com documentos na raiz. Consolidação
  gradual; nenhum documento foi apagado.

## Resolvidos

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
