# Arquitetura do IntegraSaúde

Documento oficial da organização do código. Vale para qualquer pessoa ou IA que
trabalhe no repositório. As regras de trabalho estão em `AGENTS.md`; o contexto
funcional em `CONTEXTO_INTEGRASAUDE.md`; o estado atual em
`ESTADO_ATUAL_DO_PROJETO.md`.

## Princípios

1. **O App Router é a camada de rotas, não o depósito de tudo.** `src/app/<modulo>/`
   guarda o que o Next.js exige (`page.js`, `layout.js`, `loading.js`,
   `error.js`, `route.js` e os arquivos de `"use server"` da rota) e as telas
   daquele módulo. O que é reutilizável sai para `src/modules/`,
   `src/components/` ou `src/lib/`.
2. **Um componente, um lugar.** Se dois módulos precisam do mesmo componente,
   ele vive em `src/components/` (ou `src/modules/<modulo>/components/` quando
   for de domínio de um módulo só). Não se cria cópia paralela.
3. **Estilo com fonte única.** O desenho de uma tela mora em **um** arquivo
   `.module.css`. Um `.module.css` que só faz `composes` de outro é redundante e
   deve ser eliminado.
4. **Regra de negócio não fica em componente de interface.** Cálculo, validação
   e decisão de permissão ficam em `src/lib/` ou em `src/modules/<modulo>/`, como
   funções puras quando possível (sem `"use client"`, sem import de cliente).
5. **A autorização é do backend.** Esconder botão não autoriza nada; toda
   Server Action chama `requirePermissao` / `requireAdminModulo` (ver `AGENTS.md`).

## Estrutura-alvo

```
src/
  app/                      rotas (App Router) — page.js, layout.js, route.js, actions.js
    <modulo>/               Regulação, Câmara Técnica, Junta, CCZ, Gerenciamento, Admin
  modules/                  domínio reutilizável por módulo
    <modulo>/
      components/           componentes daquele domínio
      services/             consultas e gravações (Prisma)
      validations/          validação de entrada
      importacoes/          leitura/classificação de planilhas do módulo
  components/               UI compartilhada
    ui/                     botões, modais, tabelas, paginação, campos
    cadastros/              padrão único de cadastro (padraoCadastro.css, BarraAcoesCadastro)
    importacao/             layout único dos modais de importação
    charts/                 gráficos compartilhados (Card, Painel, GraficoBarras, ...)
  lib/                      infraestrutura e regra transversal
    excel/                  leitura/escrita de planilha
    datas/                  data local ↔ UTC, fuso, formatação
    auth.js, permissions.js, permissoesCatalogo.js, audit.js, prisma.js, ...
prisma/                     schema e migrações
scripts/                    testes e manutenção (subpastas por tipo)
public/                     imagens e assets
```

> **Estado atual**: `src/modules/`, `src/lib/excel/`, `src/lib/datas/`,
> `src/components/ui/` e as subpastas de `scripts/` ainda **não existem**. A
> migração é incremental e cada etapa exige autorização; nada muda de lugar
> sem aprovação. Onde ainda não há a pasta-alvo, vale a regra do item
> correspondente abaixo.

## Onde colocar cada coisa

| O que é | Onde fica |
|---|---|
| Rota, layout, tela do módulo | `src/app/<modulo>/` |
| Server Action de uma rota | `src/app/<modulo>/actions.js` (`"use server"`) |
| Componente usado por um módulo só | `src/app/<modulo>/` (hoje) → `src/modules/<modulo>/components/` |
| Componente usado por 2+ módulos | `src/components/` |
| Modal de importação por planilha | `src/app/<modulo>/.../Importar<Algo>Modal.js`, com o CSS de `src/components/importacao/importacaoModal.module.css` |
| Regra pura de negócio | `src/lib/<assunto>.js` |
| Acesso a dados compartilhado | `src/modules/<modulo>/services/` (hoje em `actions.js` e `src/lib/*Service.js`) |
| Leitura de planilha | `src/lib/excel/` (hoje cada importação tem a sua) |
| Data/fuso | `src/lib/datas/` (hoje `diaLocalParaUtc` e `FUSO_OFFSET_MS` repetidos) |
| Estilo compartilhado | `src/components/**/*.module.css` ou `src/app/globals.css` |
| Estilo da tela | `src/app/<modulo>/<Tela>.module.css` |
| Teste / script de manutenção | `scripts/` (subpastas `testes/` e `manutencao/`) |

## Interface: padrão único

- **Cadastros** seguem `src/components/cadastros/padraoCadastro.css`: um
  container, título interno, busca, botão "Adicionar novo", bloco
  "Informações do Registro", listagem, filtros e ações de situação.
- **Abas** usam `.paginaAbas`, `.paginaAba`, `.paginaAbaAtiva`; o vão
  ícone↔rótulo vem do `gap` da classe, nunca de `margin` inline.
- **Botões de ação** usam `src/components/BotaoAcao.js`
  (`variante="import" | "export" | "create"`). Importação é sempre
  `<BotaoAcao variante="import">` com o ícone `Upload`.
- **Alinhamento à direita na barra** é a classe utilitária `.barraAcaoDireita`
  (`BarraAcoesCadastro.module.css`), não `style` inline.
- **Tipografia** usa os tokens `--fs-*` de `globals.css` e a fonte única
  `--fonte-sistema`. Título de seção: 14px, peso 800, `#475569`, uppercase,
  `letter-spacing: 0.03em`.
- **Sidebar**: `--sidebar-width` (320px expandida) e
  `--sidebar-collapsed-width` (76px). Header e conteúdo leem a mesma variável.
- **Nunca** crie elemento que não exista na tela de referência; meça no
  navegador antes de afirmar que está igual.

## Datas, horas e fuso

Existe **um** núcleo de data: `src/lib/datas/diaLocal.js`, com testes em
`scripts/testes/lib-datas.mjs`. Fuso de referência: **`America/Sao_Paulo`**.

- Funcionalidade equivalente **compartilha** a implementação. Nenhum módulo
  mantém cópia de conversão de dia local, janela de ano, formatação de data ou
  leitura de coluna de data.
- A regra depende do **tipo da coluna**:
  - `@db.Date` → `dataDeCalendario` (dia de calendário; o dia informado é o dia
    gravado e o exibido, sem deslocamento).
  - `@db.Timestamptz` → `inicioDoDiaLocal` / `fimDoDiaLocal` / `intervaloDePeriodo`
    (instante real; 00:00 de Brasília = `03:00Z`).
- **Filtro por período**: início inclusivo e **fim exclusivo** (`>= de`, `< ate`).
- **Instante → dia**: `dataLocalDeInstante` / `dataLocalBrDeInstante`. Nunca
  `toISOString().slice(0,10)` para dia.
- **Janela de ano de dashboard**: `intervaloDoAno` + `filtroDaJanela`.
- **Entrada inválida**: `exigirData` / `exigirPeriodo` rejeitam com mensagem;
  campo opcional vazio continua `null`.
- Comportamento incorreto encontrado **é corrigido com teste**, não preservado.
  Diferença entre módulos exige justificativa funcional no código e no
  `ESTADO_ATUAL_DO_PROJETO.md`.
- Instante completo para API (`createdAt`, `updatedAt`) não é "dia": continua
  indo como ISO na resposta; a formatação para o usuário é que passa pelo núcleo.

## Importação por planilha

Existe **um** desenho de modal de importação:
`src/components/importacao/importacaoModal.module.css`.

- Cada `Importar*Modal.js` importa **esse arquivo diretamente**:
  `import styles from "@/components/importacao/importacaoModal.module.css";`
- **Não** crie `Importar<Algo>Modal.module.css` que apenas repita `composes`.
  Se faltar uma classe, acrescente-a ao arquivo único.
- O modal abre em `createPortal` no `<body>`, lê a planilha no navegador
  (`xlsx`/`csv`), mostra prévia (Encontrados / Novos / Já cadastrados /
  Inválidos + tabela com o motivo de cada linha) e só grava no "Confirmar".
- A gravação é **Server Action** com `requirePermissao`/`requireAdminModulo`,
  em **transação única**, com auditoria. Campos em branco são aceitos quando a
  regra do módulo permitir; o obrigatório é validado e reportado por linha.

## Banco de dados

- Fonte única do schema: `prisma/schema.prisma`. Toda mudança exige migração
  em `prisma/migrations/` que funcione em banco existente **e** em banco novo.
- Nunca `db push`, `migrate reset` ou `db:reset`. Prefira **inativar** a excluir.
- A **Pessoa Central** (`pessoa`, chave CPF) é a única fonte de dados pessoais;
  módulos criam vínculos, não cópias.
- O CPF identifica **uma única** Pessoa Central. O **Gerenciamento** concentra
  os dados cadastrais compartilhados; cada módulo mantém apenas seus próprios
  vínculos e registros operacionais.
- **Números de pasta são independentes entre módulos** — não existe pasta
  única da pessoa:
  - Farmácia Judicial → `farmacia_pacientes.numero_pasta`
  - Processos Judiciais → `processos_pastas.numero`
  - Processos Administrativos (Rota) → `rota_pastas.numero`
- A coluna `pessoa.numero_pasta` foi **removida** (migração
  `20261210180000_remover_pessoa_numero_pasta`) e **não deve ser recriada**.

## Segurança

- Autenticação centralizada (`src/lib/auth.js`), RBAC (`permissions.js` +
  `permissoesCatalogo.js`), sessão no banco (`user_sessions`), auditoria
  (`audit.js`). A decisão é sempre do backend; fail-closed.
- Nunca exponha credenciais, tokens, `JWT_SECRET`, `DATABASE_URL` ou dados
  pessoais em código, logs, commits ou documentação. Testes usam dados fictícios.

## Como propor uma mudança estrutural

1. Descreva o que sai de onde e para onde, e quantos arquivos toca.
2. Peça autorização; não mova arquivo por conta própria.
3. Faça uma etapa por commit, com `npx eslint` nos arquivos tocados e
   `npm run build` verdes, e testes direcionados da funcionalidade afetada.
4. Atualize este documento se a regra de organização mudar.
