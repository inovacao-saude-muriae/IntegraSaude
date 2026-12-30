# Levantamento — Processos Administrativos (Rota)

Branch de diagnóstico: `test/processos-administrativos-rota` (a partir de `develop`
`c518361`). **Nenhuma correção de código de produção foi feita nesta etapa.**

---

## 1. Funcionalidades implementadas

| Funcionalidade | Onde | Situação |
|---|---|---|
| Cadastro de registro de Rota (paciente, processo, pasta, demanda, diagnóstico, entrega em dias úteis, letra da rota, bairro, insumos) | `rota/CadastroProcessoRota.js`, `rota/actions.js` | Implementada |
| Pasta por pessoa no módulo (`rota_pastas`: 1 número por CPF, 1 titular por número, não transferível) | `resolverPasta` + migração `20261210160000_pasta_rota` | Implementada |
| Consulta com filtros (paciente, processo, pasta, demanda, diagnóstico, entrega, rota, bairro, insumo, período), paginação de 100 | `rota/ConsultarProcessosRota.js`, `listarRotas` | Implementada |
| Detalhe do registro (visualização e edição) | `obterRota` | Implementada |
| Edição do registro (dados + reescrita dos insumos na mesma transação) | `salvarRota` com `id` | Implementada |
| Exportação Excel (duas abas: Registros de Rota e Insumos Vinculados, com autofiltro) | `dadosExportacaoRota` + `rota/planilhaRota.js` | Implementada |
| Bairros do filtro (bairros do cadastro central das pessoas com registro de Rota) | `obterBairrosRota` | Implementada |
| Busca de pacientes na Pessoa Central (nome/CPF, com endereço atual e UBS) | `buscarPacientesRota` | Implementada |
| Contagem da página inicial | `resumoRota` | Implementada (não usada pela tela) |
| Página "Processos Administrativos" (raiz) | `processos-administrativos/page.js` | Placeholder ("área reservada para desenvolvimento futuro") |
| Navegação | `Sidebar.js` — Câmara Técnica › Processos Administrativos › Rota | Implementada |

**Não existe:** exclusão de registro de Rota, inativação/reativação de registro,
histórico de tramitação/situação do registro, importação de planilha, relatório
próprio além do Excel, PDF, tela de auditoria da Rota.

## 2. Server Actions e rotas de API

`src/app/camara-tecnica/processos-administrativos/rota/actions.js` (`"use server"`):

| Action | Permissão exigida | Observação |
|---|---|---|
| `buscarPacientesRota(termo)` | **nenhuma** (só autenticação de sessão do Next) | único ponto sem `requirePermissao` |
| `obterPastaRota(cpf)` | `PROCESSOS · rota · visualizar` | |
| `salvarRota(dados)` | `PROCESSOS · rota · criar` (novo) / `editar` (com `id`) | |
| `listarRotas(filtros)` | `PROCESSOS · rota · visualizar` | |
| `obterRota(id)` | `PROCESSOS · rota · visualizar` | |
| `dadosExportacaoRota(filtros)` | `PROCESSOS · rota · exportar` | audita `EXPORTAR` |
| `resumoRota()` | `requireAcessoModulo(PROCESSOS)` | não usa funcionalidade `rota` |
| `obterBairrosRota()` | `PROCESSOS · rota · visualizar` | |

**Rotas de API (`src/app/api/...`):** nenhuma própria da Rota. A rota de página é
`/camara-tecnica/processos-administrativos/rota` (protegida pelo `src/proxy.js` e
por `mapaRotasModulos.js` → `MODULOS.PROCESSOS`).

## 3. Tabelas e relacionamentos

| Tabela | Colunas relevantes | Constraints |
|---|---|---|
| `rota_pastas` | `id`, `numero` (UNIQUE), `pessoa_cpf` (UNIQUE), `criado_por` | `fk_pasta_rota_pessoa` → `pessoa(cpf)` `ON DELETE RESTRICT ON UPDATE CASCADE` |
| `rota_processos` | `id`, `pessoa_cpf`, `numero_processo`, `numero_pasta` (espelho), `pasta_id`, `demanda`, `diagnostico`, `entrega_dias`, `rota`, `bairro`, `criado_por`, `atualizado_por`, `created_at`, `updated_at` | `fk_rota_pessoa` → `pessoa(cpf)` RESTRICT/CASCADE; `fk_rota_pasta` → `rota_pastas(id)` RESTRICT/CASCADE; checks `ck_rota_demanda`, `ck_rota_entrega` (1–20), `ck_rota_letra` (`^[A-Z]$`) |
| `rota_insumos` | `id`, `rota_id`, `nome`, `quantidade` | `fk_rota_insumo_rota` → `rota_processos(id)` **ON DELETE CASCADE** |

Índices: `idx_rota_pessoa`, `idx_rota_pasta_id`, `idx_rota_letra`, `idx_rota_cadastro`,
`idx_rota_insumo_rota`. **Não há UNIQUE em `(pessoa_cpf, numero_processo)`** — a
duplicidade de processo/pasta não é impedida pelo banco.

## 4. Regras de negócio (como estão no código)

1. **Validação (`validarDados`)**: CPF obrigatório; demanda ∈ {ADMINISTRATIVO, JUDICIAL};
   `entregaDias` inteiro 1–20; `rota` letra A–Z; `numeroProcesso` ≤ 100;
   `numeroPasta` ≤ 50; `diagnostico` ≤ 500; `bairro` ≤ 120 (truncado);
   insumos: ao menos um, nome ≤ 150, quantidade inteira > 0, sem nome repetido
   (comparação por minúsculas).
2. **Pessoa**: precisa existir em `pessoa`; em **registro novo** passa por
   `exigirPessoaAptaParaVinculo` (regra central: recusa INATIVO legado, FALECIDO e
   unificado). Em **edição** a pessoa é revalidada só quanto à existência.
3. **Pasta**: `resolverPasta` — se a pessoa já tem pasta, o número informado tem de
   ser o mesmo (senão 409); se o número pertence a outro CPF, 409; senão cria.
   Roda sob `pg_advisory_xact_lock(chaveDaPasta(numeroPasta))`.
4. **Insumos**: lista do registro é reescrita dentro da mesma transação
   (`deleteMany` + `createMany`).
5. **Auditoria**: `CRIAR` / `EDITAR` (entidade `RotaProcesso`, módulo `PROCESSOS`)
   e `EXPORTAR`. Sem auditoria de leitura.
6. **Sem exclusão**: não há action de exclusão; `rota_insumos` tem CASCADE
   (só afeta insumos do próprio registro).

## 5. Integração com a Pessoa Central

- FK por CPF (`pessoa_cpf`) em `rota_pastas` e `rota_processos`; nada é duplicado.
- Busca (`buscarPacientesRota`) lê `pessoa` + `pessoa_endereco` atual + `regula_ubs`.
- Unificação EMPI migra `rota_processos` e `rota_pastas` para o CPF alvo (coberto em
  `pessoaCentral.test.mjs`, verificações “registro de Rota migrou para o alvo”).
- Edição da pessoa em outro módulo não afeta os registros da Rota (só CPF como chave).

## 6. Permissões por funcionalidade

Catálogo (`src/lib/permissoesCatalogo.js`): `PROCESSOS · rota — Rota (Processos
Administrativos)` com `[visualizar, criar, editar, exportar]`.

| Perfil | Permissões de `rota` |
|---|---|
| ADMINISTRADOR (do módulo) | V, C, E, EXP |
| OPERADOR | V, C, E |
| AUDITOR | V, EXP |

**Coerência:** as funcionalidades da tela (consultar, cadastrar, editar, exportar)
estão todas cobertas pelo catálogo; não há funcionalidade cadastrada sem tela
(nem o inverso) no escopo da Rota. A Sidebar exige apenas `visivelSe: "PROCESSOS"`
(vínculo ao módulo), e a página calcula as flags por permissão.

## 7. Exclusões e proteção de registros históricos

- Não existe exclusão de registro de Rota (nem na interface, nem no backend).
- `rota_insumos` é apagado e recriado a cada edição (não é histórico: é a lista
  vigente do registro).
- `rota_pastas` não pode ser apagada enquanto houver processo (FK RESTRICT) e o
  número não pode ser transferido entre CPFs.
- `audit_logs` guarda CRIAR/EDITAR/EXPORTAR; nada apaga auditoria.

## 8. Importações, exportações e relatórios

- **Exportação Excel**: `dadosExportacaoRota` (respeita filtros, sem paginação) +
  `gerarExcelRota` (2 abas). Sem importação.
- **Relatórios**: não há relatório próprio; a exportação Excel é o único artefato.

## 9. Cobertura de testes existente

| Onde | O que cobre |
|---|---|
| `pessoaCentral.test.mjs` | Rota recusa CPF provisório (P7), registro de Rota migra na unificação EMPI, Rota recusa pessoa INATIVO legada (regra central), contagem de `rota_processos` na limpeza |
| `scripts/viss-rota.mjs` | roteiro **visual** (Playwright) — 33 verificações, **fora do CI**, roda contra `.env.local` (banco de desenvolvimento) e não tem asserção de banco em suíte |
| `docs/COBERTURA_DE_TESTES.md` | registra a Rota como **N** (nenhuma suíte de integração) |

**Não coberto:** validação de campos, duplicidade de processo/pasta, pasta por
pessoa (conflito/409), edição, filtros, paginação, exportação, RBAC por
funcionalidade (V/C/E/EXP por perfil), autorização no backend sem sessão,
auditoria, concorrência, integridade transacional, `obterBairrosRota`,
`obterPastaRota`, `resumoRota`.
