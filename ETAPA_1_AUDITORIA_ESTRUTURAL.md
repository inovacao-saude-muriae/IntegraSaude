# ETAPA 1 — AUDITORIA E INVENTÁRIO ESTRUTURAL

**Escopo:** diagnóstico exclusivo. Nenhum arquivo foi modificado, movido, renomeado ou excluído. Nenhum commit, nenhum push. Nenhum registro do PostgreSQL foi consultado (apenas `schema.prisma` e migrações).

**Data:** 10/12/2026 · **Base:** `main` local = `bdd4e6d` · `origin/main` = `d825a59`

**Legenda:** `[C]` = comprovado nesta auditoria · `[S]` = suspeita, exige verificação adicional.

---

## 1. Inventário e arquivos/pastas problemáticos

### 1.1 Números do repositório

| Área | Arquivos |
|---|---|
| `src/app` | 277 (28 `page.js`, 33 `route.js`) |
| `src/components` | 50 (29 `.js`) |
| `src/lib` | 32 |
| `src/**` total | 286 `.js` + 74 `.css` |
| `scripts/` | 127 versionados |
| `public/` | 11 |
| `prisma/` | 90 (1 schema + 57 migrações + lock) |

### 1.2 Pastas e arquivos problemáticos `[C]`

| Item | Problema |
|---|---|
| `src/app/api/admin/metrics/` | **Pasta vazia** — sem `route.js`. Não é rota. |
| `src/app/admin/gerenciamento` | **Não existe**, mas `Sidebar.js:288` aponta o item "Gerenciamento" para `/admin/gerenciamento`. Único `path` do Sidebar sem pasta correspondente (verificação automática de todos os 29 paths). |
| `public/README.md` | Descreve uma árvore inteira de arquivos que **não existe** (`logo.png`, `logo-integrasaude.svg`, `img/icons/`, `img/ilustracoes/`, `docs/`, `vendor/`, `robots.txt`, `manifest.json`). |
| `.agents/tasks/` | 121 arquivos versionados de auditorias antigas; contém `wizard-review.json`, `vps-stack-report.md` e `audit.md` com diagnósticos já resolvidos. |
| `scripts/` | Mistura 8 categorias na raiz (testes, captura visual, limpeza destrutiva, backup, provisionamento, importação de dados). Ver §3.4. |
| `src/lib/servicosCatalogo.js` | Cabeçalho afirma que `junta-reguladora/servicosActions` passa por ele. **Comprovadamente falso**: `servicosActions.js` não importa nem chama nenhuma das 3 funções. |

### 1.3 Arquivos que acumulam responsabilidades `[C]`

| Arquivo | Linhas | Responsabilidades misturadas |
|---|---|---|
| `src/app/ccz/actions.js` | 4.825 | 49 actions: tutores, animais, procedimentos do animal, termo de internação, esporotricose, relatórios de visita, denúncias, agregações do dashboard e importação de animais. Já existem 3 arquivos vizinhos especializados (`leishmanioseActions`, `fiscalizacaoActions`, `fichaGrsActions`) — só o domínio "principal" ficou monolítico. |
| `src/app/camara-tecnica/farmacia-judicial/actions.js` | 2.075 | Pacientes judiciais, processos, medicamentos, dispensação, estoque e entradas. |
| `src/app/regulacao/actions.js` | 1.316 | Pedidos, médicos, UBS, tipos de exame **e** CRUD de procedimento. |
| `src/app/junta-reguladora/actions.js` | 1.242 | Pedidos, pacientes, agendamentos, atendimentos e prontuário. |
| `src/app/ccz/ConsultarLeishmaniose.js` | 1.247 | Consulta + filtros + tabela + ações, e ainda serve **duas telas** (Leishmaniose e Ficha de Fiscalização, via `ehFiscalizacao`). |
| `src/app/ccz/CadastroFichaGrs.js` | 1.214 | Cadastro em etapas. |
| `src/app/ccz/CadastroLeishmaniose.js` | 1.209 | Cadastro em 4 etapas + variante Fiscalização. |
| `src/app/camara-tecnica/processos/catalogoEspecialidadesActions.js` | 1.178 | Catálogo próprio da área Processos. |
| `src/app/camara-tecnica/processos/actions.js` | 1.144 | Processos + resolução de número de pasta. |
| `src/lib/relatorioGeral.js` | 1.095 | 6 responsabilidades: busca de pessoas, identificação, permissões, montagem do relatório, consulta de auditoria e exportação. |

---

## 2. Arquivos potencialmente obsoletos (com evidências)

### 2.1 Comprovados `[C]`

| Caminho | Evidência |
|---|---|
| `src/app/api/admin/metrics/` | Pasta vazia; nenhum `route.js`; nenhuma referência no código. |
| `src/app/api/farmacia/medicamentos/` | 0 referências fora da própria pasta. |
| `src/app/api/gerenciamento/relatorios/` | As 3 referências encontradas são de **rota de tela**, não desta API. |
| `src/app/api/gerenciamento/usuarios/listar/` | 0 referências fora da própria pasta. |
| `src/app/api/regulacao/medicos/` | 0 referências; equivalente entregue por server action. |
| `src/app/api/regulacao/procedimentos/` | 0 referências; equivalente em `procedimentosActions`. |
| `src/app/api/regulacao/tipos-exame/` | 0 referências. |
| `src/app/api/regulacao/ubs/` | 0 referências. |
| `src/app/api/ubs/` | 0 referências (existe `/api/regulacao/ubs` e a action `listarUbs`). |
| `public/img/logos-integra/Design sem nome (17).png` | 0 referências em todo o repositório. Nome inválido para asset. |
| `public/img/logos-integra/logointegra-icon.png` | 0 referências. |
| `public/img/logos-integra/icon.png` | 0 referências **no código**; só é citado em `.agents/tasks/varredura-deploy/audit.md`. `layout.js` aponta para outro caminho. |
| `src/app/regulacao/actions.js` → `deleteProcedimento` | Exportada, **0 consumidores**. |

### 2.2 Suspeitas `[S]`

| Caminho | Motivo da suspeita |
|---|---|
| `src/app/camara-tecnica/farmacia-judicial/ConsultarProcessos.js` (600 linhas) | **Não é órfão**: é importado por `PacientesJudiciais.js:11`. Mas existe um segundo `camara-tecnica/processos/ConsultarProcessos.js` (531 linhas) com o mesmo nome e finalidade parecida. Verificar se um não deveria consumir o outro. |
| 22 `scripts/teste-*.mjs` | O `.gitignore` ignora `test-*.mjs`, **não** `teste-*.mjs` — por isso os 22 estão versionados. Nenhum está no `npm test`. |
| 61 `scripts/viss-*.mjs` fora do `npm test` | `npm test` cobre 4 suítes; existem 71 `viss-*` + 22 `teste-*` versionados. |
| `MAPA_DO_BANCO.md` | Diz "48 migrações"; existem **57**. Cita `ServicoJunta` e a coluna `servico_junta` — **nenhum dos dois existe no schema**. Diz `user_acessos` único por `(user_cpf, modulo, nivel, servico_junta)`; o schema tem `@@unique([userCpf, modulo])`. |

> **Não classificados como obsoletos** (regra da Etapa 1): `src/app/camara-tecnica/page.js` e `src/app/gerenciamento/animais/page.js` são `redirect()` intencionais, documentados no próprio arquivo. `src/lib/pedidosImportacao.js` **não** é órfã: é o núcleo puro consumido por `src/app/regulacao/pedidosImportacao.js` (server action).

---

## 3. Duplicações

### 3.1 Componentes `[C]`

| Conjunto | Arquivos | Situação |
|---|---|---|
| **PermProvider de tela** | `gerenciamento/ubs/UbsPermProvider.js`, `medicamentos/MedicamentosPermProvider.js`, `medicos/MedicosPermProvider.js` | **20 linhas cada, idênticos** (`diff` só troca o nome). Um único provider genérico resolve os três. |
| Context de permissão de módulo | `regulacao/PermissoesRegulacaoContext.js` (51), `junta-reguladora/PermissoesJuntaContext.js` (46), `farmacia-judicial/PermissoesFarmaciaJudicialContext.js` (44) | Mesmo padrão, 3 cópias. Candidato a um factory/context genérico. |
| Layout de página do Gerenciamento | 10 `layout.js` | Mesma estrutura (`contextoDeLayoutOuLogin` → `usuarioTemAcessoModulo` → `AcessoNegadoModulo`), variando só módulo e funcionalidade. |

### 3.2 Estilos `[C]`

- **0 CSS Modules com md5 duplicado** (72 arquivos). A centralização anterior (dashboards, modais de importação) já eliminou as cópias grandes.
- **0 CSS órfão**: todos os 72 são importados por algum `.js`.
- **441 de 2.509 classes sem uso estático** (17%). Distribuição: `ListaCCZ` 60/140, `RelatoriosGerais` 46/135, `page.module.css` (raiz) 26, `padraoCadastro.css` 26, `Rota.module.css` 22.
  > **Ressalva `[C]`**: 9 arquivos usam `styles[...]` dinâmico (`DashboardFarmacia`, `DashboardProcessos`, `CadastroLeishmaniose`, `DashboardCcz`, `DashboardJunta`, `DashboardGerencial`, `Financeiro`, `ImportarPedidosModal`, `GerenciarUsuarios`). Classes desses arquivos **não** podem ser removidas por contagem estática.
- **211 `!important`** no total. Topo: `SaldoEstoque` 33, `Rota` 17, `NovoPedido` 15, `ModalTetoFinanceiro` 10, `PacientesJudiciais` 10.
- **6 `font-family` hardcoded** fora do token `--fonte-sistema`: `ComprovanteDispensacao` (`'Segoe UI'`), `TermoProcedimento` (`'Segoe UI'`), `LoginPage` (`system-ui`), `BotaoAcao` (`'Inter'`), `Header` (`'Inter'`), `GerenciarUsuarios` (mono — legítimo para senha). Os outros 55 `font-family: inherit` estão corretos.
- **Adoção dos tokens de tamanho é alta**: 1.238 de 1.293 `font-size` usam `var(--fs-*)`. Os 55 restantes são casos especiais (ícone gigante de acesso negado, impressão do comprovante em px, números de KPI).

### 3.3 Funções e serviços `[C]`

| Duplicação | Arquivos | Evidência |
|---|---|---|
| `buscarPessoaExistente` | `farmacia-judicial/actions.js:1145`, `junta-reguladora/actions.js:28` | Mesmo nome, **implementações diferentes** (`$queryRaw` vs `prisma.pessoa`), mesma finalidade. |
| `createRegistro` / `updateRegistro` / `deleteRegistro` | `junta-reguladora/servicosActions.js`, `regulacao/procedimentosActions.js` | Nomes idênticos, catálogos distintos (`junta_*` vs `regula_*`). |
| CRUD de procedimento em 2 lugares | `regulacao/actions.js` (641/670/700) **e** `regulacao/procedimentosActions.js` | Duas implementações de criar/editar/excluir procedimento no mesmo módulo. A tela usa `actions.js` (`useRegulacaoData`); `procedimentosActions.js` só entrega `getProcedimentosData` para `ProcedimentosTab.js`. |
| Normalização de chave de nome | `lib/catalogoProcessos.chaveDoNome`, `lib/servicosCatalogo.chaveNomeServico`, `lib/excel/planilha.chaveCabecalho`, `lib/pedidosImportacao.chaveNome` | 4 variantes do mesmo `normalize("NFD") + remover acentos`. |
| Formatação de CPF | `app/regulacao/constants.formatarCpf`, `lib/cpf.formatarCpfExibicao` | Mesma regra, dois lugares; 10 e 7 consumidores respectivamente. |
| Regra de pessoa "apta" | `lib/situacaoPessoa.pessoaAptaAssistencia`, `pessoaSelecionavel` **e** `components/cadastros/SituacaoPessoa.pessoaAptaParaVinculo` | As duas primeiras são **idênticas**; a terceira é um wrapper. Regra de negócio espalhada por componente de UI. |

### 3.4 Scripts `[C]`

127 versionados: **71 `viss-*`**, **22 `teste-*`**, 7 `verificacao-*`, 4 `limpar-*`, 4 `captura-*`, 1 `zerar-*`, e 18 avulsos (`provisionar-`, `redefinir-`, `converter-`, `completar-`, `migrar-`, `inserir-`, `importar-`, `diagnostico-`, `audit-`, `auditoria-`, `backup-`, `restore-`, `list-`, `verificar-`), mais 4 `.ps1` e `testes/` (2).

`npm test` executa 4 suítes. **Nenhum `teste-*.mjs` está coberto.**

---

## 4. Inconsistências de nomenclatura

### 4.1 Comprovadas `[C]`

| Padrão | Ocorrências | Inconsistência |
|---|---|---|
| Sufixo de server action | `actions.js` (13×, minúsculo) vs `servicosActions.js`, `procedimentosActions.js`, `leishmanioseActions.js`, `fiscalizacaoActions.js`, `fichaGrsActions.js` (PascalCase no meio) | Dois padrões no mesmo repositório. |
| Nome genérico | 13 `actions.js`, 2 `constants.js`/`constantes.js` | O nome não diz a finalidade — viola a regra principal da Etapa 1. |
| Duas línguas | `constantes.js` (Rota) vs `constants.js` (Regulação) | Mesma função, dois idiomas. |
| Arquivo homônimo | `lib/pedidosImportacao.js` **e** `app/regulacao/pedidosImportacao.js` | Mesmo nome, papéis diferentes (núcleo puro vs server action). |
| Assets | `public/img/logos-integra/Design sem nome (17).png` | Nome sem significado. |
| Componente vs lib | `components/cadastros/SituacaoPessoa.js` **e** `lib/situacaoPessoa.js` **e** `lib/situacaoPessoaGuard.js` | Três arquivos quase homônimos, papéis distintos (UI / domínio / guarda). |
| Prefixo de tabela | `users`, `pessoa` sem prefixo; as outras 47 têm (`ccz_`, `regula_`, `junta_`, `farmacia_`, `processos_`, `rota_`, `audit_`) | `users` (plural inglês) e `pessoa` (singular português) quebram o padrão. |

### 4.2 Coerências que **não** devem ser "corrigidas" `[C]`

- Componentes React em PascalCase, funções e utilitários em camelCase — **respeitado** em todo o `src/components` e nos arquivos de domínio.
- Rotas do App Router (`page.js`, `layout.js`, `route.js`) em minúsculas — **exigência do framework**, não inconsistência.

---

## 5. Tabela: caminho atual → responsabilidade → nome sugerido

> **Proposta, não execução.** Nomes em português para o domínio, conforme diretriz 5.

| Caminho atual | Responsabilidade | Nome/local sugerido | Justificativa |
|---|---|---|---|
| `src/app/ccz/actions.js` (4.825) | 9 domínios do CCZ | `src/app/ccz/animaisActions.js`, `tutoresActions.js`, `denunciasActions.js`, `dashboardActions.js`, `termoInternacaoActions.js`, `esporotricoseActions.js` | Alinha com os 3 `*Actions.js` que já existem no módulo; cada nome diz o domínio. |
| `src/app/regulacao/actions.js` (1.316) | Pedidos, médicos, UBS, exames, procedimentos | `pedidosActions.js`, `medicosActions.js`, `ubsActions.js` (+ mover procedimento para `procedimentosActions.js`) | Remove o CRUD duplicado de procedimento. |
| `src/app/camara-tecnica/farmacia-judicial/actions.js` (2.075) | Pacientes, processos, medicamentos, dispensação, estoque | `pacientesActions.js`, `processosActions.js`, `medicamentosActions.js`, `estoqueActions.js` | Mesmo critério. |
| `src/app/junta-reguladora/actions.js` (1.242) | Pedidos, pacientes, agenda, atendimento | `pedidosActions.js`, `pacientesActions.js`, `agendaActions.js` | Mesmo critério. |
| `src/lib/relatorioGeral.js` (1.095) | 6 responsabilidades | `relatorioGeral/` com `busca.js`, `permissoes.js`, `montagem.js`, `auditoria.js` | Arquivo grande misturando papéis. |
| `src/app/regulacao/constants.js` | Status, locais, `formatarCpf`, `documentoPaciente` | `src/lib/pessoa/documento.js` (pessoa) + `src/app/regulacao/constantesPedido.js` | `documentoPaciente` é regra de Pessoa usada por 3 módulos — hoje um componente de `src/components` importa de `src/app/regulacao`. **Inversão de dependência.** |
| `gerenciamento/{ubs,medicamentos,medicos}/*PermProvider.js` | Permissão por prop | `src/components/permissoes/ProviderPermissaoModulo.js` | 3 arquivos idênticos de 20 linhas. |
| `src/app/admin/metrics/` | — | remover | Pasta vazia. |
| `src/app/api/{regulacao/medicos,regulacao/procedimentos,regulacao/tipos-exame,regulacao/ubs,ubs,farmacia/medicamentos,gerenciamento/usuarios/listar}` | — | remover após confirmação | 0 consumidores; equivalentes em server action. |
| `public/img/logos-integra/Design sem nome (17).png`, `logointegra-icon.png`, `icon.png` | — | remover | 0 referências. |
| `public/README.md` | Documentação | reescrever ou remover | Descreve árvore inexistente. |
| `scripts/viss-*.mjs` (71), `teste-*.mjs` (22), `verificacao-*` (7), `captura-*` (4) | Testes e diagnóstico | `scripts/testes/`, `scripts/manutencao/`, `scripts/captura/` | Já previsto em `ARQUITETURA_DO_PROJETO.md`; hoje tudo na raiz. |
| `scripts/{limpar-*,zerar-banco-desenvolvimento}.mjs` (5) | Limpeza destrutiva | `scripts/manutencao/` + aviso no cabeçalho | Scripts que apagam dados versionados junto com o código de produção. |
| `.agents/tasks/` (121 arquivos) | Auditorias antigas | fora do versionamento (ou `docs/historico/`) | Não é código nem documentação vigente. |
| `MAPA_DO_BANCO.md` | Mapa do banco | atualizar | 9 migrações de atraso e 2 objetos inexistentes. |

---

## 6. Mapa estrutural dos vínculos com a Pessoa Central

Fonte: `schema.prisma` (somente estrutura; nenhum registro consultado).

### 6.1 A raiz

`model Pessoa` → tabela `pessoa`, **chave primária `cpf` (VARCHAR 11)**. Campos opcionais exceto o CPF. Situação cadastral em `situacao` (enum `SituacaoCadastral`) com espelho técnico `ativo` (trigger `trg_pessoa_situacao_ativo`). Unificação EMPI em `unificadoEmCpf` / `dataUnificacao` / `unificadoPorUsuarioId`.

### 6.2 Quem aponta para `pessoa.cpf`

| Model | Tabela | FK | onDelete | Papel |
|---|---|---|---|---|
| `Endereco` | `pessoa_endereco` | `pessoaCpf` | **Cascade** | Endereço da pessoa (1:N). |
| `PedidoExame` | `regula_pedidos` | `pessoaCpf` | Restrict | Regulação. |
| `PacienteFarmaciaJudicial` | `farmacia_pacientes` | `pessoaCpf @unique` | Restrict | Paciente da Farmácia Judicial (1:1). |
| `PacienteJunta` | `junta_pacientes` | `pessoaCpf @unique` | Restrict | Paciente da Junta (1:1). |
| `Tutor` | `ccz_tutores` | `pessoaCpf` (PK) | Restrict | Tutor do CCZ (1:1). |
| `ProcessoJudicial` | `processos_judiciais` | `pessoaCpf` | Restrict | Processos. |
| `RotaProcesso` | `rota_processos` | `pessoaCpf` | Restrict | Rota (administrativo). |
| `AuditoriaUnificacao` | `auditoria_unificacoes` | `pessoaPrincipalCpf` | Restrict | Histórico de unificação. |
| `Pessoa` (auto) | `pessoa` | `unificadoEmCpf` | Restrict | Auto-relação de unificação. |

**Conclusão `[C]`**: o desenho é correto — **uma única fonte de dados pessoais**, com `Restrict` em todos os vínculos operacionais (defesa em profundidade: apagar pessoa não apaga registro de módulo) e `Cascade` apenas no endereço, que é dado próprio da pessoa.

### 6.3 Onde há **duplicação de dados da pessoa**

| Local | O que duplica | Observação `[C]` |
|---|---|---|
| `ccz_leishmaniose.tutor_{nome,cpf,endereco,telefone}` | Snapshot do tutor | 4 campos × 2 tabelas (`Leishmaniose`, `FiscalizacaoCcz`). 19 arquivos gravam/leem esses snapshots; 45 leituras de `.tutorNome` contra 9 leituras via relação. |
| `ccz_fiscalizacoes.tutor_{nome,cpf,endereco,telefone}` | Idem | Idem. |
| `ccz_animais.pessoa_cpf` | FK para `Tutor` com `onDelete: SetNull` | Único vínculo com pessoa que usa `SetNull` em vez de `Restrict` — **exceção ao padrão**. |
| `pessoa.numero_pasta` **e** `farmacia_pacientes.numero_pasta` **e** `processos_judiciais.numero_pasta` **e** `rota_processos.numero_pasta` | Número da pasta do paciente | `processos/actions.js:185-222` documenta `pessoa.numero_pasta` como **fonte única** e `processos_judiciais.numero_pasta` como espelho. Mas `farmacia_pacientes.numero_pasta` é **chave primária própria** e a Farmácia **não** usa `pessoa.numeroPasta`; `rota_processos.numero_pasta` também não consulta a fonte. → **Mesma pasta pode divergir entre módulos.** |
| `responsavelNome` em `regula_pedidos`, `ccz_procedimentos`, `ccz_esporotricose` e `FichaGrs` | Nome do responsável | 3 cópias do mesmo dado textual, sem vínculo com `Pessoa`. |

### 6.4 Catálogos: por que **não** devem ser unificados `[C]`

| Família | Tabelas | Módulo dono | Quem escreve |
|---|---|---|---|
| Regulação | `regula_tipos_exame`, `regula_procedimentos` | Regulação | `regulacao/actions.js`, `procedimentosActions.js`, `procedimentosImportacao.js`, 2 APIs |
| Junta | `junta_servicos`, `junta_especialidades` | Junta | `junta-reguladora/servicosActions.js`, `servicosImportacao.js`, 1 API, `lib/servicosCatalogo.js` |
| Processos | `processos_especialidades`, `processos_procedimentos`, `processos_especialidades_procedimentos` | Câmara Técnica | `processos/catalogoEspecialidadesActions.js` |
| Farmácia | `farmacia_medicamentos` | Farmácia Judicial | `farmacia-judicial/actions.js`, `medicamentosImportacao.js` |

São **catálogos operacionais independentes** — unificar violaria a diretriz de não misturar catálogos operacionais. O que falta é **uniformidade de forma**, não de dados.

---

## 7. Problemas nos cadastros compartilhados

### 7.1 Os três catálogos têm a mesma forma e nenhum componente comum `[C]`

`CadastroProcedimentos.js` (581), `CadastroServicos.js` (537) e `CatalogoProcessosPage.js` (600) importam **exatamente o mesmo conjunto**:

```
@/components/cadastros/{AcoesSituacao, BarraAcoesCadastro, FiltroSituacao,
                         StatusRegistro, situacaoCadastro, padraoCadastro.css}
```

E os três repetem os mesmos blocos: título interno, "Adicionar novo", "Informações do Registro", busca, listagem, filtros e ações de situação. **É o caso mais claro de duplicação estrutural do repositório**: ~1.700 linhas para três telas que deveriam ser uma com um adaptador de catálogo. Não é duplicação de dados (correto), é de **estrutura de tela**.

### 7.2 A tela de Animais está fora do Gerenciamento `[C]`

`/gerenciamento/animais` é `redirect()` para `/ccz?tab=ANIMAIS`, enquanto os demais cadastros do Gerenciamento têm tela própria. Isso é intencional e documentado, mas cria assimetria de navegação: o item do Sidebar "Animais" leva a outra área do sistema.

### 7.3 O cadastro de Pessoas é componente compartilhado, mas importa do `app` `[C]`

`src/components/CadastroPessoas/CadastroPessoas.js` importa:
- `@/app/regulacao/constants` (`documentoPaciente`)
- `@/app/gerenciamento/pessoas/ImportarPacientesModal`
- `@/app/gerenciamento/pessoas/actions`
- `@/app/gerenciamento/pessoas/pessoaInativacao`

`src/components/SeletorPaciente.js` também importa `@/app/regulacao/constants`.

**Inversão de dependência**: um componente de `src/components` depende de 2 módulos de `src/app`, o que impede reuso limpo e amarra a Pessoa Central a `gerenciamento`. `Header.js → @/app/actions/auth` é aceitável (action global).

### 7.4 Comparação obrigatória — Farmácia Judicial e Regulação `[C]`

| Arquivo | Responsabilidade | Conclusão |
|---|---|---|
| `farmacia-judicial/PacientesJudiciais.js` (326) | CRUD **próprio** de paciente judicial: abas "Novo Processo" / "Consultar Processos", processos + medicamentos, `IdentificacaoPaciente`, `pessoaAptaParaVinculo`, `usePermissoesFarmaciaJudicial`. CSS próprio `PacientesJudiciais.module.css`. | **Não é duplicado.** É cadastro operacional da Farmácia. |
| `farmacia-judicial/PacientesJudiciais.module.css` | Estilo da tela acima | **O arquivo `PacientesJudicial.module.css` (singular) citado na tarefa não existe.** O nome correto é no plural. |
| `farmacia-judicial/PacientesTab.js` (20) | Wrapper fino sobre `CadastroPessoas` com gate `podeGerenciarPessoas` + `AcessoNegadoModulo`; renderizado em `page.js:258` na aba `PESSOAS`. | **Não é duplicado** de `PacientesJudiciais` — é o **reuso** do CRUD central. |
| `regulacao/PacientesTab.js` | Mesmo padrão de wrapper sobre `CadastroPessoas`. | Mesma natureza. |
| `junta-reguladora/PacientesTab.js` | Idem. | Mesma natureza. |

**Veredito**: são **duas responsabilidades distintas** — (a) paciente operacional do módulo, (b) pessoa do cadastro central. **Não devem ser unificados.** O que existe é repetição do *wrapper* `PacientesTab.js` em 3 módulos, que poderia ser um único componente parametrizado por módulo.

---

## 8. Proposta de organização padronizada

Segue a **estrutura-alvo já aprovada** em `ARQUITETURA_DO_PROJETO.md` §Estrutura-alvo, com três ajustes propostos.

### 8.1 Convenções

| Tipo | Convenção | Estado |
|---|---|---|
| Rota / layout / API | `page.js`, `layout.js`, `route.js` (minúsculo, exigência do Next) | ✅ cumprido |
| Componente React | `PascalCase.js` | ✅ cumprido |
| Função, hook, utilitário | `camelCase.js` | ✅ cumprido |
| Server action de módulo | `<dominio>Actions.js` (`"use server"`), **um domínio por arquivo** | ⚠️ 13 `actions.js` genéricos |
| Núcleo puro (sem Prisma) | `src/lib/<assunto>/<assunto>.js` | ⚠️ parcial |
| Estilo | `<Componente>.module.css` ao lado do componente; compartilhado em `src/components/` | ✅ cumprido |
| Tabela PostgreSQL | `<modulo>_<entidade>` (`ccz_`, `regula_`, `junta_`, `farmacia_`, `processos_`, `rota_`, `audit_`) | ⚠️ `users`, `pessoa` fora do padrão |
| Script | prefixo de categoria (`viss-`, `teste-`, `limpar-`) + **subpasta** | ⚠️ tudo na raiz |
| Documento | `AGENTS.md`, `ARQUITETURA_DO_PROJETO.md`, `ESTADO_ATUAL_DO_PROJETO.md`, `MAPA_DO_BANCO.md` | ⚠️ `CONTEXTO_INTEGRASAUDE.md` sobrepõe os três |

### 8.2 Ajustes propostos à estrutura-alvo

1. **`src/components/permissoes/`** — novo: abriga `ProviderPermissaoModulo` (substitui os 3 `*PermProvider`).
2. **`src/components/cadastros/CatalogoBase.js`** — novo: casca única dos 3 catálogos, recebendo o adaptador (carregar, criar, editar, excluir, alterarSituacao, colunas, rótulos). Resolve §7.1 sem tocar em dados.
3. **`src/lib/pessoa/`** — novo: absorve `lib/pessoa.js`, `lib/cpf.js`, `lib/situacaoPessoa.js`, `lib/situacaoPessoaGuard.js`, `lib/unificacaoPessoa.js` e `documentoPaciente`. Elimina a inversão de dependência de §7.3.
4. **`scripts/`** em subpastas: `testes/`, `captura/`, `manutencao/`, `dados/`. Corrigir o `.gitignore` (`teste-*` além de `test-*`).

---

## 9. Plano de implementação em lotes

Critérios: **risco** (chance de quebrar algo em produção) × **prioridade** (ganho estrutural). Cada lote = 1 commit, com `npx eslint <caminho>`, `npm run build` e as suítes de regressão pertinentes.

### Lote 0 — Higiene, risco quase nulo `[C]`
| # | Ação | Risco | Prioridade |
|---|---|---|---|
| 0.1 | Remover `src/app/api/admin/metrics/` (pasta vazia) | Nenhum | Alta |
| 0.2 | Remover os 3 PNGs sem referência de `public/img/logos-integra/` | Nenhum | Média |
| 0.3 | Reescrever/remover `public/README.md` | Nenhum | Média |
| 0.4 | Atualizar `MAPA_DO_BANCO.md` (57 migrações, remover `ServicoJunta`/`servico_junta`, corrigir a unique de `user_acessos`) | Nenhum | Alta |
| 0.5 | Corrigir o item "Gerenciamento" do Sidebar (`/admin/gerenciamento` → caminho real ou `isDropdown` sem `path`) | Baixo | Alta |

### Lote 1 — Remoções comprovadas, risco baixo `[C]`
| # | Ação | Risco | Prioridade |
|---|---|---|---|
| 1.1 | Remover os 7 endpoints de API sem consumidor (após uma última busca por `fetch("/api/...")` em todo o `src`) | Baixo | Alta |
| 1.2 | Remover `deleteProcedimento` (0 consumidores) | Baixo | Média |
| 1.3 | Corrigir o cabeçalho falso de `lib/servicosCatalogo.js` | Nenhum | Média |

### Lote 2 — Duplicações seguras `[C]`
| # | Ação | Risco | Prioridade |
|---|---|---|---|
| 2.1 | Unificar os 3 `*PermProvider` em `src/components/permissoes/ProviderPermissaoModulo.js` | Baixo | Alta |
| 2.2 | Unificar `pessoaAptaAssistencia`/`pessoaSelecionavel` (idênticas) e remover o wrapper de `SituacaoPessoa.js` | Médio (regra de negócio) | Média |
| 2.3 | Extrair `documentoPaciente`/`formatarCpf` para `src/lib/pessoa/documento.js` e desfazer a inversão `components → app` | Médio | Alta |
| 2.4 | Unificar a normalização de chave de nome em `src/lib/texto/chave.js` | Médio | Média |
| 2.5 | `scripts/` em subpastas + corrigir `.gitignore` | Nenhum | Média |

### Lote 3 — Catálogos (ganho estrutural alto) `[C]`
| # | Ação | Risco | Prioridade |
|---|---|---|---|
| 3.1 | `CatalogoBase.js` + migrar `CatalogoProcessosPage` (menor acoplamento) | Médio | Alta |
| 3.2 | Migrar `CadastroServicos` | Médio | Alta |
| 3.3 | Migrar `CadastroProcedimentos` e **eliminar o CRUD duplicado** de `regulacao/actions.js` | Alto (tela em uso) | Média |

### Lote 4 — Arquivos monolíticos (risco alto, fazer por último) `[C]`
| # | Ação | Risco | Prioridade |
|---|---|---|---|
| 4.1 | Dividir `regulacao/actions.js` (1.316) por domínio | Alto | Média |
| 4.2 | Dividir `junta-reguladora/actions.js` (1.242) | Alto | Média |
| 4.3 | Dividir `farmacia-judicial/actions.js` (2.075) | Alto | Baixa |
| 4.4 | Dividir `ccz/actions.js` (4.825) em 6 arquivos de domínio | Muito alto | Baixa |
| 4.5 | Dividir `lib/relatorioGeral.js` (1.095) | Médio | Baixa |

### Fora do escopo desta etapa (exige decisão de negócio)
| # | Assunto | Por quê |
|---|---|---|
| D.1 | `numero_pasta` em 4 lugares (`pessoa`, `farmacia_pacientes`, `processos_judiciais`, `rota_processos`) | Exige definir a fonte única com o negócio + migração de dados. |
| D.2 | Snapshots `tutor_*` em `ccz_leishmaniose` e `ccz_fiscalizacoes` | Decidir se são históricos imutáveis (mantêm) ou redundância (removem). 19 arquivos dependem deles. |
| D.3 | `ccz_animais.pessoa_cpf` com `SetNull` (único fora do padrão `Restrict`) | Mudar a constraint exige conferir registros órfãos. |
| D.4 | Prefixo das tabelas `users` e `pessoa` | Renomear tabela central em produção é operação de risco. |
| D.5 | 441 classes CSS sem uso estático | 9 arquivos usam `styles[...]` dinâmico; limpeza exige análise manual arquivo a arquivo. |
| D.6 | 211 `!important` | Cada remoção exige validação visual no navegador. |

---

## Resumo executivo

- **Comprovado:** 1 pasta vazia, 7 endpoints de API sem consumidor, 3 assets sem referência, 1 action órfã, 3 providers idênticos, 3 telas de catálogo estruturalmente duplicadas (~1.700 linhas), 4 variantes da mesma normalização de texto, 2 CRUDs de procedimento no mesmo módulo, 13 `actions.js` genéricos, `.gitignore` ineficaz para `teste-*`, `MAPA_DO_BANCO.md` com 9 migrações de atraso e 2 objetos inexistentes, e um cabeçalho de arquivo que afirma um uso que não existe.
- **Suspeita:** 93 scripts de teste fora do `npm test`; 2 `ConsultarProcessos.js` homônimos; sobreposição entre `CONTEXTO_INTEGRASAUDE.md` e os outros 3 documentos.
- **Correto e a preservar:** a Pessoa Central (`pessoa.cpf` como chave, `Restrict` nos vínculos operacionais), a independência dos 4 catálogos, a separação `PacientesJudiciais` × `PacientesTab`, os 72 CSS Modules sem cópia, a adoção de 96% dos tokens de tipografia.

**Aguardo aprovação para a Etapa 2 (convenção de nomes e pastas) ou para iniciar o Lote 0.**
