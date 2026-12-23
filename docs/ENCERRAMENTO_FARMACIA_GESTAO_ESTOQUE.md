# Encerramento — Gestão de estoque da Farmácia Judicial (PR #6)

Documento de transferência. Estado real em **2026-12-23**.
**Etapa ENCERRADA em 2026-12-23**, com aprovação visual do usuário.

- PR **#6** mergeado em `develop` em **2026-12-23** (`3f6b601`).
- `origin/develop` = `3f6b601`; branch local `develop` sincronizada.
- `main` e `homolog` **não** foram tocados — permanecem em `42d787a`.
- Nenhuma VPS configurada; nada além de DEV (5433), TEST (5434) e GitHub.

---

## 1. O que foi entregue

Baixa de estoque por lote, estoque mínimo por medicamento/concentração, alertas
de vencimento e indicadores na página de estoque da Farmácia Judicial.

| Peça | Onde |
|---|---|
| Schema + migração | `farmacia_medicamentos.estoque_minimo`, tabela `farmacia_baixas_estoque`; migração `20261222120000_farmacia_gestao_estoque` |
| Permissões nominais | `baixa_estoque` e `estoque_minimo` (sob `estoque`) em `src/lib/permissoesCatalogo.js` |
| Backend | `src/app/camara-tecnica/farmacia-judicial/actions.js` — `darBaixaEstoque`, `configurarEstoqueMinimo`, `getAlertasEstoque`, saldo físico × disponível |
| UI | `SaldoEstoque.js` (indicadores, filtros, modal de baixa, modal de estoque mínimo, popup de alertas) e `page.js` (carregamento inicial dos alertas) |
| Testes | `scripts/testes/integracao/farmacia.test.mjs`, blocos 1–12 — **145 OK · 0 FALHA** |
| Validação visual | `scripts/viss-farmacia-gestao-estoque.mjs` — login real pela tela + TOTP, 11 capturas |
| Documentação | `docs/TESTES.md`, `docs/COBERTURA_DE_TESTES.md`, `docs/DECISOES.md` (D-010, D-011) |

Decisões registradas: **D-010** (baixa é movimentação própria, trava
medicamento → lote) e **D-011** (saldo físico × disponível, alertas sem baixa
automática) em `docs/DECISOES.md`.

## 2. Commits do PR #6 (em `develop`)

| Commit | Assunto |
|---|---|
| `56bc8a3` | estoque mínimo, baixas por lote e permissões de estoque (schema + migração) |
| `608fa68` | `darBaixaEstoque`, estoque mínimo, alertas de estoque e saldo disponível |
| `d33a8c6` | indicadores, filtros, modal de baixa, estoque mínimo e popup de alertas |
| `a254411` | listas de alertas sem duplicidade e testes da gestão de estoque (145 verificações) |
| `85e1928` | documentação: gestão de estoque, permissões e diagnóstico das migrações do DEV |
| `c6b7998` | correção do TDZ da paginação e dos alertas no carregamento inicial do estoque |
| `2878d37` | proposta de privilégios padrão para objetos criados por migração |
| `8486031` | privilégios padrão aplicados no DEV e TEST e script de provisionamento |
| `3f6b601` | merge do PR #6 em `develop` |

## 3. Defeitos encontrados na validação visual e corrigidos (`c6b7998`)

1. `SaldoEstoque.js`: `totalPaginas`/`paginaAtual` eram calculados antes de
   `estoqueFiltrado` existir → `ReferenceError: Cannot access 'estoqueFiltrado'
   before initialization` (TDZ). Movidos para depois da definição.
2. O popup "Atenção ao estoque" nunca abria: `page.js` não chamava
   `getAlertasEstoque` no carregamento inicial (`alertasEstoque` ficava `null`),
   e o `useEffect` chamava `setState` dentro do efeito
   (`react-hooks/set-state-in-effect`). Reescrito como estado derivado
   (`temPendenciaEstoque`, `popupVisivel`, `fecharPopup`), com a leitura de
   `sessionStorage['farmacia_popup_estoque_visto']` após a montagem.

Validação: ESLint 0 e `npm run build` OK. Capturas em
`%TEMP%/farmacia-gestao-estoque` (11 imagens, desktop 1440 e mobile 390):
indicadores, popup de alertas, filtro de vencidos, próximos do vencimento,
estoque baixo, modal de baixa, modal de estoque mínimo, histórico, e as duas
telas mobile.

## 4. Privilégios padrão (aplicado em 23/12/2026)

`ALTER DEFAULT PRIVILEGES FOR ROLE <usuario_migracao> IN SCHEMA public`:

- tabelas: `SELECT, INSERT, UPDATE, DELETE` (sem `TRUNCATE`, `REFERENCES`,
  `TRIGGER`, sem DDL);
- sequências: `USAGE, SELECT` — **sem `UPDATE`** (`setval` não é usado; o
  `UPDATE` que existia foi revogado nos dois ambientes);
- auditoria e históricos **sem `DELETE`**: `audit_logs`,
  `auditoria_unificacoes` e `regula_pedidos_historico` ficam com
  `INSERT, SELECT, UPDATE` (o `UPDATE` é a consolidação de `NEGAR` em
  `src/lib/auth.js:467`); `farmacia_baixas_estoque` e
  `farmacia_ajustes_estoque` ficam só com `INSERT, SELECT`.

Script avulso idempotente: `scripts/banco/privilegiosPadrao.sql`. Bloco
embutido na **etapa 2** de `scripts/banco/separarUsuarios.sql` (guardado por
existência do papel, para DEV/TEST/homolog/produção). Documento completo:
`docs/PROPOSTA_PRIVILEGIOS_PADRAO.md`.

Verificação feita com o usuário real da aplicação nos dois ambientes:
`CREATE TABLE`/`ALTER`/`DROP`/`TRUNCATE`/`setval` negados; `DELETE` em
`audit_logs` negado; DML em tabela nova criada pelo usuário de migração
concedido.

## 5. Resultados finais

| Verificação | Resultado |
|---|---|
| `npm run test:integracao:farmacia` | **145 OK · 0 FALHA** |
| ESLint (Farmácia Judicial + script de validação) | 0 |
| `npm run build` | OK |
| Validação visual (login real + TOTP) | `RESULTADO: VALIDACAO VISUAL OK` |
| GitHub Actions — commit `8486031` (último do PR #6) | **5/5 `success`**: Verificações rápidas, Detecção de segredos, Integração (banco descartável), Auditoria de dependências, Integração (servidor HTTP) |
| Migrações, checksums, `_prisma_migrations` | intactos |

## 6. Estado dos bancos

- **DEV (`integrasaude_dev`, 5433, PG 18)**: 68 migrações aplicadas;
  `pg_default_acl` com 2 linhas (tabelas e sequências); `farmacia_medicamentos`
  108 linhas, `farmacia_lotes_medicamentos` 116, `farmacia_baixas_estoque` 0.
- **TEST (`integrasaude_test`, 5434, PG 18)**: migração
  `20261222120000_farmacia_gestao_estoque` aplicada; papel
  `integrasaude_test_app` criado (existia só em `scripts/ambiente/ambientes.mjs`)
  e com o mesmo bloco de privilégios padrão.
- `ccz-homolog` (5435) e `orion_db` **não** foram tocados.

## 7. Pendências preservadas (abertas)

Nada foi resolvido nem removido nesta etapa. A lista central continua em
`docs/RISCOS_E_PENDENCIAS.md`; abaixo, as que seguem abertas.

### Banco

- [ ] **12 divergências de checksum em `_prisma_migrations` no 5433** —
  classificadas em `docs/MIGRACOES_DIVERGENCIAS_5433.md`: 6 só fim de linha,
  2 checksum de versão antiga do arquivo, 4 sem versão correspondente no Git.
  `npm run migracao:dev` continua **bloqueado** por elas. **Aguarda
  autorização**; nenhuma migração, checksum ou linha de `_prisma_migrations`
  foi alterada.
- [ ] **O 5433 está uma migração atrás** (64 de 65):
  `20261215140000_denuncias_animal_opcional_corretiva` nunca foi tentada e
  `ccz_denuncias.animal_id` continua `NOT NULL` lá. Regularização preparada,
  **aguarda autorização**.
- [ ] 3 linhas de falha histórica no `_prisma_migrations` do 5433
  (`20261128130100_rastreabilidade_usuario_50`,
  `20261129120000_rota_processos_administrativos` e uma terceira). Ambas as
  citadas têm linha aplicada depois. **Não remover sem procedimento.**

### Segurança (aguardam autorização)

- [ ] PostgreSQL 5433 exposto na rede local com senha no repositório (Fase A).
- [ ] Credencial padrão ainda válida no banco de desenvolvimento (Fase B).
- [ ] Aplicação usa superusuário (`admin`) em algum caminho (Fase C) — no DEV
  já é `integrasaude_app`.
- [ ] `ssl = off` e `trust` no loopback do `pg_hba.conf`.
- [ ] `xlsx` 0.18.5 (mitigado na borda por `limitesImportacao.js`),
  `dompurify` via `jspdf`.

### Qualidade

- [ ] 8 falhas em `scripts/viss-ccz-ficha-fiscalizacao.mjs`.
- [ ] 4 falhas em `scripts/viss-pacientes-importacao.mjs`.
- [ ] Medicamentos fictícios com vínculo que a suíte não consegue remover.
- [ ] `ModalTrocarSenha` sem ponto de montagem.
- [ ] Warnings de lint pré-existentes (`react-hooks/exhaustive-deps`).
- [ ] 2 registros legados "INATIVO".
- [ ] Conta `02404067028` a regularizar.
- [ ] "Dados do Paciente" no PDF da Junta.
- [ ] `ESP-MWV5ACBY` com desfecho `NULL`.
- [ ] `FichaEsporotricose`/`EsporotricoseLista` antigos.

## 8. Restrições mantidas

- Não alterar migrações existentes, checksums ou `_prisma_migrations`.
- Não promover `develop` → `homolog` → `main` sem autorização expressa.
- Não configurar nada relacionado à VPS.
- `M src/app/ccz/denunciasActions.js` (CRLF preexistente) permanece fora dos
  commits.
- A próxima etapa só começa com autorização do usuário.

## 9. Encerramento

Etapa **encerrada em 2026-12-23**. Aguardando autorização para iniciar o
próximo módulo.
