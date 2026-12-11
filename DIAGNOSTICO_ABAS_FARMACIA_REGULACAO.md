# DIAGNÓSTICO — ABAS E COMPONENTES DA FARMÁCIA JUDICIAL E DA REGULAÇÃO

**Escopo:** somente os arquivos citados e suas dependências diretas. Nenhum arquivo, Prisma, banco ou permissão foi modificado. Nenhum commit. Nenhum registro do banco consultado.

**Legenda:** `[C]` = comprovado neste diagnóstico · `[S]` = suspeita

---

## 1. Responsabilidade de cada arquivo `[C]`

| Arquivo | Linhas | Responsabilidade |
|---|---|---|
| `src/app/camara-tecnica/farmacia-judicial/PacientesJudiciais.js` | 326 | **Registro operacional da Farmácia.** Exporta `TabPacientesJudiciais`. Duas abas internas sobre o mesmo painel: **"Adicionar novo"** (`aba === 'novo'`) e **"Consultar Processos"** (`aba === 'consultar'`). O "novo" busca a pessoa com `buscarPessoaExistente`, mostra a identificação em `IdentificacaoPaciente` (somente leitura) e grava **pasta + número do processo + medicamentos** — ou seja, cria o *paciente judicial*, não a pessoa. |
| `src/app/camara-tecnica/farmacia-judicial/PacientesJudiciais.module.css` | 1.013 (55 classes únicas) | Estilo próprio da tela acima. **40 das 55 classes não são usadas** pelo JS (ver §5.3). |
| `src/app/camara-tecnica/farmacia-judicial/PacientesTab.js` | 20 | **Wrapper de reuso do cadastro central.** Renderiza `<CadastroPessoas />` (o mesmo CRUD de `/gerenciamento/pessoas`), com gate de conteúdo `podeGerenciarPessoas` → `AcessoNegadoModulo`. Não tem lógica própria. |
| `src/app/camara-tecnica/farmacia-judicial/page.js` | 332 | Roteia as abas do módulo por `?tab=` e `?subTab=`. Traduz o link do Sidebar (`FARMACIA_JUDICIAL` + `subTab`) para a aba real. Faz o carregamento inicial e os handlers de cada aba. |
| `src/app/regulacao/PacientesTab.js` | 10 | **Wrapper idêntico em papel** ao da Farmácia, **sem** gate interno: o gate está em `page.js`. |
| `src/app/regulacao/page.js` | 410 | Roteia as abas da Regulação por `?tab=`. Renderiza `PacientesTab` quando `activeTab === "PACIENTES"`, com gate `podeGerenciarPessoas` → `AcessoNegadoModulo` **no próprio page**. |
| `src/app/junta-reguladora/PacientesTab.js` + `page.js:185` | 10 / 292 | Terceiro wrapper, mesmo padrão, chave **`PESSOAS`**. |

---

## 2. Por que existem os dois arquivos na Farmácia Judicial `[C]`

**Porque são coisas diferentes — e a distinção está correta:**

- `PacientesJudiciais.js` = **cadastro operacional do módulo**. É o vínculo da Pessoa Central com a Farmácia: número de pasta, número do processo, medicamentos do tratamento, situação do processo.
- `PacientesTab.js` = **reuso do cadastro central de Pessoas**. É a mesma tela do Gerenciamento, exibida dentro da Farmácia para quem tem `podeGerenciarPessoas`.

Não há duplicação de cadastro: a pessoa é criada em um lugar só (`CadastroPessoas` → `gerenciamento/pessoas/actions`). `PacientesJudiciais` apenas **seleciona** uma pessoa já existente e cria o registro da Farmácia.

---

## 3. Alguma tela repete desnecessariamente o cadastro central? `[C]`

**Não.** Nenhuma das três telas recria campos de pessoa em modo de escrita:

- `PacientesJudiciais` usa `IdentificacaoPaciente` em **somente leitura** (`incluirIndisponiveis`, campos vindos de `pessoa`).
- Os três `PacientesTab.js` delegam 100% a `CadastroPessoas`.

O problema real é outro: **os três wrappers `PacientesTab.js` são o mesmo arquivo copiado três vezes** (com 2 diferenças de gate — §5.1).

---

## 4. Como funcionam hoje os fluxos de novo registro e consulta `[C]`

### Farmácia Judicial

```
Sidebar → Farmácia Judicial ▸ "Novo Processo"  →  ?tab=FARMACIA_JUDICIAL&subTab=PACIENTES
                                                    ↓ page.js traduz para activeTab = "PACIENTES"
PacientesJudiciais (abas internas):
   • "Adicionar novo"       → busca pessoa + pasta + processo + medicamentos
   • "Consultar Processos"  → ConsultarProcessos.js (filtros, edição, exclusão)
```

O padrão de **"novo / consultar" existe**, mas como **duas abas internas** de `PacientesJudiciais`, não como itens do Sidebar. O Sidebar mostra só "Novo Processo".

### Regulação

```
Sidebar → Regulação ▸ "Novo Pedido" → ?tab=NOVO_PEDIDO → NovoPedido.js
          Regulação ▸ "Lista de Espera" → ?tab=LISTA_ESPERA → ConsultarPedidos
```

Aqui a separação está **no Sidebar**, com nomes de funcionalidade ("Novo Pedido" / "Lista de Espera" / "Liberados"), e não "novo/consultar".

### As três formas diferentes de organizar a mesma ideia `[C]`

| Módulo | Novo registro | Consulta | Onde aparece |
|---|---|---|---|
| Farmácia Judicial | aba interna "Adicionar novo" | aba interna "Consultar Processos" | dentro de `PacientesJudiciais` |
| Regulação | aba `NOVO_PEDIDO` | abas `LISTA_ESPERA` / `LIBERADOS` | no Sidebar |
| Junta Reguladora | aba `CADASTRO` | aba `SERVICOS` (por serviço) | no Sidebar |

---

## 5. Diferenças que prejudicam a consistência `[C]`

### 5.1 A chave da aba do cadastro central muda de módulo para módulo

| Módulo | Chave usada no `page.js` | Está no Sidebar? |
|---|---|---|
| Farmácia Judicial | **`PESSOAS`** (`page.js:258`) | ❌ |
| Regulação | **`PACIENTES`** (`page.js:337`) | ❌ |
| Junta Reguladora | **`PESSOAS`** (`page.js:185`) | ❌ |

Três módulos, dois nomes para a mesma tela. E **nenhum dos três tem entrada no Sidebar** — verificado por busca de `tab: "PESSOAS"` / `tab: "PACIENTES"` em `Sidebar.js` e de `tab=PACIENTES` em todo o `src`: **zero resultados**. A aba existe no código e só é alcançável digitando a URL.

### 5.2 O gate de permissão do cadastro central fica em dois lugares diferentes

| Módulo | Onde o gate está |
|---|---|
| Farmácia Judicial | **dentro** de `PacientesTab.js` (`podeGerenciarPessoas` do contexto) |
| Regulação | **no `page.js`** (`podeGerenciarPessoas ? <PacientesTab/> : <AcessoNegadoModulo/>`) |
| Junta Reguladora | no `page.js`, sem gate explícito de pessoas |

Mesmo componente, mesmo destino, três formas de proteger. Um módulo novo pode esquecer o gate.

### 5.3 `PacientesJudiciais.module.css` carrega resíduo de uma tela que não existe mais

Das **55 classes únicas**, **40 não são usadas** pelo JS: `.searchBlock`, `.searchLabel`, `.searchBarRow`, `.inputSearchWrapper`, `.searchInput`, `.searchBtn`, `.iconBtn`, `.addBtn`, `.suggestionsList`, `.suggestionItem`, `.loadingBox`, `.gridPessoaisRow1/2`, `.gridEnderecoRow1/2`, `.readOnlyInput`, `.personSummary`, `.helperNote`, `.tableDropdownMenu`, `.patientTableDropdown`, `.tituloAba`, `.erroEdicao`, entre outras.

São as classes do **antigo formulário próprio de busca/cadastro de pessoa** que a tela tinha antes de adotar `IdentificacaoPaciente`. O JS usa apenas 15 classes (`container`, `mainWrapper`, `cardSection`, `sectionHeaderTitle`, `tituloSecao`, `fieldGroup`, `fieldHint`, `formContainer`, `gridProcesso`, `treatmentGrid`, `formActions`, `primaryBtn`, `secondaryBtn`, `addRowBtn`, `removeRowBtn`).

### 5.4 `MEDICAMENTOS` é aba do `page.js` da Farmácia mas mora no Gerenciamento `[C]`

`page.js:260` renderiza `activeTab === "MEDICAMENTOS"`, porém o Sidebar **não** tem esse subTab na Farmácia — o catálogo é acessado por `/gerenciamento/medicamentos` (`Sidebar.js:337`). A aba é código vivo sem entrada de menu, como `PESSOAS`.

### 5.5 Duas telas para "Consultar Processos", em módulos diferentes `[S]`

`farmacia-judicial/ConsultarProcessos.js` (600) e `camara-tecnica/processos/ConsultarProcessos.js` (531) têm o mesmo nome. O primeiro é usado por `PacientesJudiciais`; o segundo por `ProcessosJudiciaisPage`. São de módulos distintos, mas a nomenclatura idêntica atrapalha a leitura.

---

## 6. Nomes mais claros (proposta)

### 6.1 Arquivos

| Atual | Sugerido | Motivo |
|---|---|---|
| `farmacia-judicial/PacientesJudiciais.js` | `farmacia-judicial/CadastroPacienteJudicial.js` | O nome atual descreve o *conjunto*; o arquivo descreve **o cadastro do vínculo** (pasta/processo/medicamentos). E o export é `TabPacientesJudiciais`, que não diz nada. |
| `farmacia-judicial/PacientesTab.js` | `src/components/cadastros/AbaPessoas.js` (compartilhado) | Mesmo arquivo em 3 módulos; um só, parametrizado por módulo, com o gate dentro. |
| `regulacao/PacientesTab.js` | idem (removido) | — |
| `junta-reguladora/PacientesTab.js` | idem (removido) | — |
| `farmacia-judicial/ConsultarProcessos.js` | `ConsultarProcessosFarmacia.js` | Diferencia do homônimo de `processos/`. |

### 6.2 Abas

| Módulo | Chave atual | Chave sugerida | Rótulo no Sidebar |
|---|---|---|---|
| Farmácia Judicial | `PACIENTES` | `PACIENTES` (mantém) | "Farmácia Judicial ▸ **Pacientes**" (já existe como "Novo Processo") |
| Farmácia Judicial | `PESSOAS` | **`PESSOAS`** (padronizar) | "Farmácia Judicial ▸ **Pessoas**" (novo item, se aprovado) |
| Regulação | **`PACIENTES`** | **`PESSOAS`** | "Regulação ▸ **Pessoas**" (novo item, se aprovado) |
| Junta Reguladora | `PESSOAS` | `PESSOAS` | "Junta ▸ **Pessoas**" (novo item, se aprovado) |

> **Regra:** `PESSOAS` = cadastro central (a mesma tela do Gerenciamento). `PACIENTES`/`CADASTRO` = registro operacional do módulo. Hoje essa regra existe nos fatos, mas não nos nomes.

### 6.3 Abas internas de `PacientesJudiciais`

Hoje: `"Adicionar novo"` / `"Consultar Processos"`.
Sugerido: **`"Novo Processo"`** / **`"Consultar Processos"`** — alinha com o rótulo que o Sidebar já usa para essa aba e com o padrão do módulo Processos Judiciais.

---

## 7. Mudanças necessárias, preservando tudo

Em lotes pequenos, cada um com build + suíte, sem alterar regra de negócio:

| # | Mudança | Risco | Preserva |
|---|---|---|---|
| **A** | Limpar as 40 classes sem uso de `PacientesJudiciais.module.css` (1013 → ~350 linhas). Conferir visualmente a tela antes/depois. | Baixo | Layout atual, porque as classes removidas não são aplicadas. |
| **B** | Extrair `src/components/cadastros/AbaPessoas.js` a partir de `PacientesTab.js`, com o gate **dentro** do componente (padrão da Farmácia, que é o mais seguro) e a prop `modulo` para a mensagem de acesso negado. Apagar os 3 wrappers. | Baixo | As 3 telas, o gate e a mensagem. |
| **C** | Padronizar a chave da aba para **`PESSOAS`** nos 3 `page.js` e manter `PACIENTES` como alias aceito na Regulação (evita quebrar link salvo). | Médio | URLs existentes. |
| **D** | Renomear `PacientesJudiciais.js` → `CadastroPacienteJudicial.js` e o export `TabPacientesJudiciais` → `CadastroPacienteJudicial`; ajustar `page.js:245`. | Baixo | Toda a tela. |
| **E** | Renomear `farmacia-judicial/ConsultarProcessos.js` → `ConsultarProcessosFarmacia.js`. | Baixo | Toda a consulta. |
| **F** | Renomear a aba interna `"Adicionar novo"` → `"Novo Processo"`. | Nenhum | O texto do Sidebar já diz "Novo Processo". |
| **G** | Decidir sobre as abas `PESSOAS` e `MEDICAMENTOS` do `page.js` da Farmácia: **expor no Sidebar** ou **remover o roteamento**. Hoje são código vivo sem entrada de menu. | Médio | Requer sua decisão — não executo sem ela. |

> **Não proponho** unificar `PacientesJudiciais` com `PacientesTab`, nem juntar os catálogos, nem tocar em `numero_pasta` entre módulos.

---

## Resumo

- Os dois arquivos da Farmácia existem por motivos corretos: **cadastro operacional do módulo** vs. **reuso do cadastro central**. Não há repetição do cadastro de pessoas em nenhuma das três telas.
- A inconsistência real é de **forma**: 3 cópias do mesmo wrapper, 2 chaves de aba para a mesma tela (`PESSOAS` vs `PACIENTES`), 3 lugares diferentes para o mesmo gate, e 3 abas vivas no código sem entrada no Sidebar (`PESSOAS` na Farmácia e na Junta, `PACIENTES` na Regulação, `MEDICAMENTOS` na Farmácia).
- O CSS de `PacientesJudiciais` guarda **40 de 55 classes** de um formulário que a tela não usa mais.

**Aguardo aprovação** para executar os lotes A–F, e sua decisão sobre o lote G.
