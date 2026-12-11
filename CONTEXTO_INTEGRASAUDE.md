# CONTEXTO_INTEGRASAUDE

Documento de transferência técnica e funcional do **IntegraSaúde**. Foi escrito a partir da inspeção do código (`src/`, `prisma/`, `scripts/`), não de planos. Quando algo é **planejado** ou **parcial**, está marcado como tal. Em caso de divergência, o código prevalece.

Documentos irmãos: `AGENTS.md` (regras permanentes), `ESTADO_ATUAL_DO_PROJETO.md`, `INSTALACAO_E_DEPLOY.md`, `MAPA_DO_BANCO.md`.

---

## 1. Objetivo

Sistema de gestão modular da **Secretaria Municipal de Saúde de Muriaé (MG)**. Reúne, em uma só plataforma, setores que antes operavam separados: regulação de exames, Câmara Técnica (processos judiciais, farmácia judicial e processos administrativos), Junta Reguladora, Centro de Controle de Zoonoses (CCZ) e a gestão geral de usuários, acessos e relatórios.

Princípio central: **a Pessoa é cadastrada uma única vez** (Pessoa Central, chave CPF) e todos os módulos apontam para ela.

## 2. Arquitetura

- **Aplicação monolítica** Next.js (App Router), em **JavaScript** (sem TypeScript; `jsconfig.json` com alias `@/`).
- **Server Actions** (`"use server"`) concentram a maior parte das operações; **Route Handlers** (`src/app/api/**/route.js`) atendem a chamadas `fetch` do cliente.
- **Banco**: PostgreSQL, acessado por **Prisma** com `@prisma/adapter-pg` (driver adapters). Cliente em `src/lib/prisma.js`.
- **Autenticação** própria: JWT assinado (`jose`) em cookie `session_token` + registro da sessão na tabela `user_sessions` (validação centralizada em `src/lib/auth.js`).
- **Autorização em três camadas** (defesa em profundidade):
  1. `src/proxy.js` — proteção de **entrada** (sessão válida + vínculo com o módulo da rota). Next 16 renomeou `middleware` para `proxy`.
  2. **Layouts** dos módulos (`guardaLayout.js`, `AcessoNegadoModulo`) — mesma regra, perto dos dados.
  3. **Backend** — `requirePermissao` / `temPermissaoPura` em `src/lib/auth.js` e `src/lib/permissions.js`. **É a decisão definitiva**; o proxy não autoriza `/api`.
- **Fail-closed** em toda a autorização: dúvida resulta em negar.
- Alterar o vínculo de um usuário ou desativar a conta vale **na requisição seguinte** (nada de permissão congelada no JWT).

> O `AGENTS.md` traz um bloco gerado pelo Next 16 avisando que esta versão tem mudanças de API. Consultar `node_modules/next/dist/docs/` antes de escrever código que dependa de convenções do framework.

## 3. Tecnologias (versões efetivamente instaladas)

| Item | Versão |
|---|---|
| Next.js | 16.4.6 (usa `--turbo` no `dev`) |
| React / React DOM | 19.2.8 |
| Prisma / `@prisma/client` | 7.9.1 (`@prisma/adapter-pg` ^7.9.1) |
| `pg` | 8.23.0 |
| `jose` | 6.2.10 |
| `bcryptjs` | ^3.0.3 |
| `jspdf` / `jspdf-autotable` | 4.2.1 / ^5.0.8 |
| `xlsx` | ^0.18.5 |
| `recharts` | ^3.10.1 |
| `lucide-react` | ^1.73.0 |
| `dompurify` | ^3.4.17 |
| ESLint / `eslint-config-next` | ^9 / ^16.4.6 |
| Node (requisito) | `>=20.19` (`engines`) |
| PostgreSQL | 16 (imagem `postgres:16` no `docker-compose.yml`) |
| Playwright (apenas testes locais, instalado fora do `package.json`) | 1.65.1 |

Estilo: CSS Modules por tela + `src/app/globals.css` (variáveis, ex.: `--sidebar-width: 300px`) + `src/components/cadastros/padraoCadastro.css` (padrão das telas de cadastro).

## 4. Organização das pastas

```
prisma/
  schema.prisma            modelos, enums (1362 linhas)
  migrations/              48 migrações (+ migration_lock.toml)
  bootstrapAdmin.js        regra ÚNICA do administrador inicial
  seed.js                  `npm run db:seed` (usa o bootstrap)
prisma.config.js           datasource/seed do Prisma 7 (lê .env.local e .env)
src/
  proxy.js                 proteção de entrada
  app/
    actions/auth.js        login/logout (Server Actions)
    api/**                 Route Handlers
    login/  trocar-senha/  acesso-negado/  dashboard/  admin/acessos/
    regulacao/             módulo Regulação
    camara-tecnica/        farmacia-judicial/ processos/ processos-administrativos/rota
    junta-reguladora/      módulo Junta Reguladora
    ccz/                   módulo CCZ
    gerenciamento/         cadastros e relatórios transversais
  components/              Sidebar, Header, GerenciarUsuarios, cadastros/, charts/, admin/ ...
  hooks/                   usePagination, useModalKeyboard
  lib/                     auth, permissions, permissoesCatalogo, acessoService, audit,
                           mapaRotasModulos, contextoProxy, situacaoPessoa(+Guard),
                           unificacaoPessoa, relatorioGeral, cpf, pessoa, validations/cns ...
scripts/                   utilitários, testes `teste-*.mjs` e verificações visuais `viss-*.mjs`
docker-compose.yml         PostgreSQL 16 de desenvolvimento
```

Convenção: arquivos `actions.js` ficam ao lado da tela; PDFs do CCZ ficam em `src/app/ccz/*Pdf.js`.

## 5. Módulos e submódulos

O catálogo oficial de módulos/funcionalidades está em `src/lib/permissoesCatalogo.js` (`MODULOS_CATALOGO`). O mapa rota → módulo está em `src/lib/mapaRotasModulos.js`.

| Módulo (enum `ModuloAcesso`) | Rotas | Funcionalidades do catálogo |
|---|---|---|
| `REGULACAO` — Regulação de Exames | `/regulacao`, `/regulacao/dashboard` | novo_pedido, lista_espera, liberados, financeiro, procedimentos, medicos, ubs, dashboard, auditoria |
| `FARMACIA` — Farmácia Judicial | `/camara-tecnica/farmacia-judicial` | pacientes, medicamentos, estoque, dispensacao, relatorios, dashboard |
| `PROCESSOS` — Processos (Judiciais + Administrativos) | `/camara-tecnica/processos/**`, `/camara-tecnica/processos-administrativos/rota` | novo_processo, consulta, movimentacoes, documentos, acompanhamento, rota |
| `JUNTA` — Junta Reguladora | `/junta-reguladora` | novo_pedido, servicos, agendas, prontuario, dashboard |
| `CCZ` — Centro de Controle de Zoonoses | `/ccz`, `/ccz/dashboard` | procedimentos, zoonoses, denuncias, agenda, animais, termos, tutores, dashboard |
| `GESTAO` — Gestão Geral | `/admin/**`, `/gerenciamento/usuarios`, `/gerenciamento/relatorios` | painel, indicadores, pessoas, acessos, relatorios, auditoria, unidades |

A **Câmara Técnica** (`/camara-tecnica`) é uma área de navegação que agrupa Farmácia Judicial e Processos; **não é um módulo de autorização próprio** — a rota raiz cai no módulo `FARMACIA` no mapa.

**Gerenciamento** (`/gerenciamento/*`) também não é módulo: é a área de cadastros transversais, e **cada tela pertence ao módulo do seu dado** (ex.: `/gerenciamento/medicos` e `/ubs` → `REGULACAO`; `/medicamentos` → `FARMACIA`; `/servicos-especialidades` → `JUNTA`; `/especialidades-procedimentos` → `PROCESSOS`; `/animais` e `/termos` → `CCZ`; `/usuarios` e `/relatorios` → `GESTAO`). `/gerenciamento/pessoas` e `/tutores` aceitam vínculo com qualquer um de vários módulos.

### 5.1 Regulação (implementado)
- **Novo Pedido**, **Lista de Espera** (status de comunicação com o paciente), **Liberados**, **Editar Pedido** (a exclusão do pedido fica na edição; a listagem não tem botão Cancelar), **Financeiro** (cotas financeiras e planejamento mensal por cidade).
- **Dashboard** e dashboards gerenciais (`recharts`), filtro de cota com o catálogo de cotas do sistema.
- **Catálogo** Tipo de Exame → Procedimento (com importação por planilha `.xlsx/.csv` e modal de prévia; a coluna "Exame" da planilha é o **Tipo de Exame**, categoria).
- **Médicos** (CRM+UF únicos; nomes gravados em CAIXA ALTA) e **UBS**, também com importação.
- **Auditoria da Regulação** (`audit_logs` com `modulo='REGULACAO'` + histórico anterior em `regula_pedidos_historico`).
- Status de pedido: `Aguardando`, `Liberado`, `Cancelado`, `Devolvido` (`src/app/regulacao/constants.js`).
- Exporta Excel/PDF (`AuditoriaTab.js`, `page.js`).

### 5.2 Farmácia Judicial (implementado)
- Pacientes (vinculados à Pessoa Central; chave própria = `numero_pasta`), Medicamentos, Lotes, **Registrar Entrada**, **Saldo/Estoque** (paginado, 20 por página), **Dispensação** com **comprovante**, tratamentos por paciente, ajustes de estoque, relatórios (filtro de ano por modalidade), Dashboard.
- Importação histórica de entradas e de medicamentos por scripts idempotentes (`scripts/importar-entradas-estoque.mjs`, `inserir-medicamentos-lista.mjs`); importação por planilha na tela de Gerenciamento.
- Inativação de processo da farmácia exige justificativa (migração `farmacia_justificativa_inativacao`).
- Exporta PDF/Excel (`Relatorios.js`, `SaldoEstoque.js`).

### 5.3 Processos Judiciais (implementado)
- Novo Processo, **Consultar Processos**, edição, **Bloqueio Judicial** (`processos_bloqueios`), Dashboard.
- Número do processo é **único** (`uq_processo_numero`); o número da pasta é **um por Pessoa dentro do módulo**, em `processos_pastas` (`numero` único, `pessoa_cpf` único) — independente da Farmácia Judicial e da Rota.
- Situação do processo (`ATIVO/INATIVO`) é **independente** da situação cadastral da pessoa; justificativa obrigatória ao inativar.
- Guarda cópia dos nomes de especialidade/procedimento no momento do cadastro, para o histórico continuar legível se o catálogo mudar.
- **Catálogo próprio** (Especialidades × Procedimentos, N:N) — **não** reutiliza tabelas da Junta nem da Regulação.

### 5.4 Processos Administrativos — Rota (implementado)
- `/camara-tecnica/processos-administrativos/rota`: Novo Registro e Consultar Registros, com insumos (`rota_insumos`, lista própria, **sem vínculo com o estoque da Farmácia**). Demanda `ADMINISTRATIVO|JUDICIAL`, entrega de 1 a 20 dias úteis, rota (letra A–Z), bairro. Exporta Excel (`rotaExcel.js`).
- Pertence ao módulo `PROCESSOS` (funcionalidade `rota`). Outras abas de Processos Administrativos além da Rota: **não identificadas no código** (planejado/vazio).

### 5.5 Junta Reguladora (implementado)
- Pacientes da Junta, pedidos (`ConsultarPedidos`), atendimentos, agenda por serviço, **prontuário/relatório** (PDF), Dashboard.
- Serviços e Especialidades vêm do **banco** (`junta_servicos`, `junta_especialidades`), não de lista fixa. Cadastro idempotente por `scripts/inserir-servicos-junta.mjs`.
- **Escopo de acesso por serviço existe só neste módulo** (`escopo` TODOS/ESPECIFICOS/NENHUM; `servicos` guarda o **id** do serviço como texto). Módulo sem escopo por serviço grava `TODOS` no backend.
- O enum `ServicoJunta` (CAEE, APAE, AMBULATORIO, ESPECIALIDADES) é legado histórico; a autorização usa o id.

### 5.6 CCZ (implementado; há pendências — ver `ESTADO_ATUAL_DO_PROJETO.md`)
- **Tutores** (vínculo à Pessoa Central; PK = `pessoa_cpf`), **Animais** (galeria, ficha completa, situação, histórico, foto, exclusão com bloqueio quando há vínculos), **Procedimentos** com termos de internação.
- **Denúncias** de cão agressivo (consulta, ficha, arquivamento com justificativa, PDF).
- **Leishmaniose** (fluxo em etapas: identificação, tratamento, manejo, encerramento, encaminhamentos/agenda, termo, PDF).
- **Esporotricose** (visitas, relatórios, encerramento, incineração, PDF e modal de atendimento).
- **Ficha de Fiscalização** de zoonose (`ccz_fiscalizacoes` + equipe + veterinários).
- **Ficha GRS** (questionário investigativo de Leishmaniose, questões 01–37 do documento oficial; guarda **snapshot** de tutor, animal e profissional; numeração própria).
- **Agenda CCZ**, **Termos** (em branco e preenchidos), Dashboard CCZ com filtros.
- Exporta PDF: `denunciasPdf`, `esporotricosePdf`, `leishmaniosePdf`, `fichaGrsPdf`, `historicoAnimalPdf`, `procedimentoPdf`, `termo*Pdf`.

### 5.7 Gestão Geral (implementado)
- Módulo `GESTAO`: painel/indicadores, **Gerenciar Usuários** (cadastro em 2 etapas, acessos por módulo, senha temporária, redefinição, ativar/desativar), Auditoria de usuário, Relatório de Acessos, unidades.
- **Não concede acesso automático a módulos operacionais**: quem não tem o vínculo do módulo não entra nele.

### 5.8 Gerenciamento (implementado)
Telas: Pessoas, Tutores, Animais, Médicos, UBS, Medicamentos, Serviços e Especialidades, Especialidades e Procedimentos, Termos, Usuários, Relatórios. As três telas de catálogo (Exames e Procedimentos, Serviços e Especialidades, Especialidades e Procedimentos) seguem **um padrão único**: um container, título interno, busca no banco, "Adicionar novo", "Informações do Registro", listagem, filtros e ações de situação (`src/components/cadastros/`).

### 5.9 Relatório Geral (implementado)
`/gerenciamento/relatorios` (`GESTAO`): consulta centralizada **por Pessoa** (`src/lib/relatorioGeral.js`): identificação, visão geral, detalhamento por módulo, linha do tempo, auditoria e exportações **PDF** (`relatorioGeralPdf.js`) e **Excel** (`relatorioGeralExcel.js`). Regras: relaciona **somente por chave** (cpf, pasta, animal), **nunca por nome**; cada módulo só é consultado se o usuário tem `visualizar` na funcionalidade (senão a seção entra em `restritos`); cada consulta é limitada (`take`) e ordenada por data; consultas sensíveis são auditadas. A aba "Auditoria de usuário" exige `auditoria:visualizar`.

## 6. Pessoa Central e identificação por CPF

- Tabela `pessoa` (PK `cpf` VARCHAR(11)) é a **fonte única** de dados pessoais: nome, sexo, nascimento, nome da mãe, telefone, CNS (único), nº da pasta (único), UBS de referência, endereços (`pessoa_endereco`).
- **Quem aponta para a Pessoa** (todas `ON DELETE RESTRICT`, `ON UPDATE CASCADE`): `regula_pedidos_exames`, `farmacia_pacientes`, `junta_pacientes`, `ccz_tutores`, `processos_judiciais`, `rota_processos`, `auditoria_unificacoes`. Endereços usam `CASCADE`.
- **CPF provisório**: quando a pessoa não tem CPF, o banco gera `T` + 10 dígitos (`gerar_cpf_provisorio()`, sequência `seq_cpf_provisorio`); a interface mostra "CPF não informado" (`src/lib/cpf.js`). **Unificação (EMPI)**: cadastros duplicados são absorvidos (`unificado_em_cpf`, `data_unificacao`, `unificado_por_usuario_id`), com snapshot em `auditoria_unificacoes`. Atualização de CPF propaga por `ON UPDATE CASCADE`.
- **Situação cadastral** (`ATIVO | INATIVO | FALECIDO`) é **campo único** `pessoa.situacao`, lido e gravado por todos os módulos. `pessoa.ativo` é **espelho técnico** mantido por **trigger** (`trg_pessoa_situacao_ativo`); a aplicação nunca o decide. A regra está em `src/lib/situacaoPessoa.js` (função **pura**, sem `"use client"`). O backend sempre revalida no momento de salvar (`exigirPessoaAptaParaVinculo`, `situacaoPessoaGuard.js`).
- **Exclusão de Pessoa** (`excluirPessoa`): exige permissão própria `pessoas:excluir` (não vem no pacote de administrador de módulo), **bloqueia** se houver qualquer vínculo e registra a tentativa; sem cascata. Orientação: **inativar**, não excluir.
- **Proteção da Pessoa Central** (migração `protege_pessoa_central`): a Pessoa não é duplicada por módulo; módulos criam vínculo, não cópia.
- **Contas de usuário não são Pessoa**: `users` é independente. Contas **PESSOA** têm CPF; a conta **TECNICA** (administrador do sistema) **não tem CPF** e **não tem vínculo** com a Pessoa Central.

## 7. Vínculos: pessoas, pacientes, tutores e animais

| Papel | Tabela | Chave | Liga a |
|---|---|---|---|
| Paciente (Regulação) | — (pedido liga direto) | `regula_pedidos_exames.pessoa_cpf` | `pessoa` |
| Paciente da Farmácia Judicial | `farmacia_pacientes` | `numero_pasta` (+ `pessoa_cpf`) | `pessoa` |
| Paciente da Junta | `junta_pacientes` (+ `junta_paciente_servicos` N:N) | `id` | `pessoa`, `junta_servicos` |
| Paciente de Processos | `processos_judiciais` | `id` | `pessoa` |
| Tutor (CCZ) | `ccz_tutores` | `pessoa_cpf` | `pessoa` |
| Animal (CCZ) | `ccz_animais` | `id` (texto) | `ccz_tutores` (opcional, `SET NULL`) |

Fichas do CCZ (`ccz_procedimentos`, `ccz_termos_internacao`, `ccz_denuncias`, `ccz_leishmaniose`, `ccz_fiscalizacoes`, `ccz_esporotricose`, `ccz_fichas_grs`) apontam para o **animal**. Animal sem tutor é permitido (`possui_responsavel`).

## 8. Banco de dados (resumo)

- 49 tabelas em `public` + `_prisma_migrations`; 1 trigger de aplicação; 2 funções SQL. Detalhe tabela a tabela em `MAPA_DO_BANCO.md`.
- Convenção de nomes: prefixos por módulo (`regula_`, `farmacia_`, `junta_`, `ccz_`, `processos_`, `rota_`) e `pessoa`, `users`, `user_*`, `audit*`.
- Migrações são a **fonte da verdade** para instalações novas. `db:push` existe no `package.json`, mas **não** deve substituir migrações.

### Identidade de usuário (mudança recente)
`users.id` é o identificador **interno** (PK, VARCHAR(50), alvo de todas as FKs com `ON UPDATE CASCADE`). `users.cpf` é **NULLABLE/UNIQUE** (só contas pessoais). `users.login` é **UNIQUE NOT NULL** e é o identificador de **autenticação** (CPF nas contas pessoais; `nome.sobrenome` na técnica). `users.tipo_conta` (`PESSOA|TECNICA`) com `CHECK users_cpf_por_tipo`. Por herança histórica, as colunas `user_acessos.user_cpf`, `audit_logs.user_cpf` e várias colunas `*_por`/`responsavel_*` guardam o **`users.id`**, apesar do nome "cpf".

## 9. Fluxos de cadastro, edição, cancelamento e exclusão

Regra geral, valida no backend: **inativar em vez de excluir**; exclusão definitiva só quando não há vínculo, com `confirmado` explícito e, em geral, permissão `excluir`.

| Entidade | Fluxo real (função / regra) |
|---|---|
| Pessoa | cria/edita em Gerenciamento > Pessoas; `excluirPessoa` bloqueia com vínculos; situação ATIVO/INATIVO/FALECIDO; unificação e troca de CPF auditadas |
| Pedido de exame (Regulação) | cria em Novo Pedido; libera em Lista de Espera; edita em Editar Pedido; `cancelarPedidoExame(id, motivo)` exige motivo; histórico em `regula_pedidos_historico` |
| Processo (Farmácia) | `excluirProcessoFarmacia(numeroPasta, {confirmado})`; inativação com justificativa |
| Processo judicial | `excluirProcesso(id, {confirmado})`; bloqueios em `processos_bloqueios` (FK `RESTRICT`) impedem excluir processo; `excluirBloqueio` |
| Catálogos (3) | **inativação hierárquica** (ver §10); nunca apagam histórico |
| Animal (CCZ) | `excluirAnimal` **bloqueia** com vínculos (fichas, denúncias); registrar situação (ex.: devolução com data) |
| Tutor (CCZ) | `excluirTutor(pessoaCpf)` remove só o vínculo de tutor; a Pessoa permanece |
| Procedimento / Esporotricose / Agendamento Junta | `excluirProcedimento`, `excluirEsporotricose`, `excluirAgendamentoJunta` |
| Usuário | **não se exclui**: `desativar`/`reativar` (desativar remove as sessões na mesma transação); proteção contra desativar a si mesmo e contra remover o **último administrador de acessos** (`gestorGuard.js`) |

## 10. Regras de integridade e de negócio relevantes

- **Pessoa nunca duplicada**; módulos criam vínculos.
- **FKs críticas** usam `RESTRICT` para Pessoa e `CASCADE` para filhos de fichas e de sessões/acessos do usuário (ver `MAPA_DO_BANCO.md`).
- **Situação hierárquica dos cadastros** (`src/components/cadastros/situacaoCadastro.js`, função pura): Regulação *Tipo de Exame → Procedimento*; Junta *Serviço → Especialidade*; Processos *Especialidade ⇄ Procedimento (N:N)*. Inativar a categoria **não altera** `ativo` dos filhos: torna-os **indisponíveis** (disponibilidade derivada). Reativar a categoria devolve cada filho ao estado individual anterior. No N:N, um procedimento inativo numa especialidade continua disponível por outra especialidade ativa. A disponibilidade é revalidada no backend.
- **Catálogo de Processos** usa chave normalizada `nome_chave` (sem acento, minúsculas) para impedir duplicatas equivalentes (`src/lib/catalogoProcessos.js`).
- **Nomes de Médicos e UBS** são gravados em CAIXA ALTA por função única (`src/lib/nomeCaixaAlta.js`).
- **Fichas do CCZ guardam snapshot** de tutor/animal/profissional: alterar o cadastro central depois não reescreve fichas emitidas.
- **Escopo explícito**: vazio **nunca** significa irrestrito.

## 11. Autenticação, permissões, auditoria

**Login** (`src/app/actions/auth.js`): campo único "CPF ou Usuário", resolvido por `users.login` (compatibilidade com `users.username`). Há limitação de tentativas (5 por minuto e bloqueio de 30 min após 10 falhas consecutivas). Sessão de **8 horas**, cookie `httpOnly`, `secure` em produção.

**Primeiro acesso**: `users.primeiro_acesso` (lido do **banco**, nunca do JWT). Com a troca pendente, o proxy redireciona para `/trocar-senha` e `carregarUsuarioSessao` lança `403 PRIMEIRO_ACESSO`; só `/api/me` e `/api/auth/trocar-senha` ficam liberados. Política de senha: 8+ caracteres, maiúscula, minúscula, número e especial. Senha temporária: 14 caracteres, `crypto.getRandomValues`, sem caracteres ambíguos (`senhaTemporaria.js`); só o hash bcrypt é gravado.

**RBAC** (`user_acessos` + `permissoesCatalogo.js`): **Módulo → Perfil → Serviço → Funcionalidade → Permissão**. Cinco perfis por módulo: `ADMINISTRADOR, SUPERVISOR, OPERADOR, CONSULTA, AUDITOR`. Permissões atômicas no formato `funcionalidade:permissao` (visualizar, criar, editar, cancelar, excluir, aprovar, liberar, dispensar, exportar, gerenciar, inativar, reativar, resetar_senha, importar). Efetivas = `(pacote do perfil ∪ permissoes) − removidas`. Ninguém concede o que não tem (`acessoService.js`). `nivel` (`ADMIN|OPERADOR`) e `ServicoJunta` são resquícios de convivência com o modelo anterior.

**Auditoria**: `audit_logs` (usuário, ação, módulo, entidade, descrição, `detalhes` JSON, IP). Gravação **best-effort**: nunca lança erro nem altera o resultado da ação (`src/lib/audit.js`). `user_login` registra o login institucional da conta técnica. Complementam: `auditoria_unificacoes`, `regula_pedidos_historico`, colunas `criado_por/atualizado_por`, `user_acessos.atualizado_por/atualizado_em`.

## 12. Exportações PDF e Excel

- **PDF** (`jspdf`, `jspdf-autotable`): CCZ (fichas, termos, denúncias, histórico do animal, GRS), Junta (prontuário), Farmácia (relatórios, comprovante), Relatório Geral.
- **Excel** (`xlsx`): Relatório Geral, Rota, Farmácia (relatórios/saldo), Regulação (auditoria).
- **Importações** `.xlsx/.csv` com prévia, conflitos e relatório: Pacientes (Pessoa Central), Procedimentos, Médicos, UBS, Medicamentos.
- Os relatórios leem dos módulos **por chave**, respeitando permissão por funcionalidade (ver §5.9).

## 13. Padrão visual e responsividade

- **Sidebar**: 300 px expandida no desktop (`--sidebar-width`), 76 px recolhida; fundo azul-petróleo escuro (`radial-gradient(...#154758...), #0a2639`); expansão **só por clique** (nunca pela rota ativa), estado em `sessionStorage`; um único item ativo por vez; comportamento móvel preservado.
- **Telas de cadastro**: um container principal, título interno, sem cabeçalho externo redundante; respiro (padding) é do `main`, não do componente.
- **Abas**: separador único entre abas e conteúdo (componente compartilhado).
- **Notebook**: telas de Regulação (Dashboard, Fila de Espera, Liberados), Financeiro e Rota foram ajustadas para **1280×720 e 1366×768** sem rolagem horizontal (tabelas com `colgroup` e colunas proporcionais).
- Validação visual feita por scripts Playwright (`scripts/viss-*.mjs`, `verificacao-visual-*.mjs`), em 1440, 1366, 1280, 768 e 390 px.

## 14. Implementado × planejado

**Implementado**: todos os módulos da §5, RBAC por módulo, auditoria, primeiro acesso, bootstrap do administrador, conta técnica, Pessoa Central com situação/unificação, catálogos hierárquicos, importações, PDFs/Excel e Relatório Geral.

**Planejado / parcial (não tratar como pronto)**:
- `escopoUnidade: 'ubs'` na Regulação está "preparado; não ativo".
- Funcionalidades do catálogo de Processos `movimentacoes`, `documentos` e `acompanhamento`: constam no catálogo de permissões; **telas dedicadas não foram identificadas** nas rotas.
- Demais abas de Processos Administrativos além da Rota.
- `ModalTrocarSenha` existe, mas **sem ponto de montagem** conhecido.
- Documentos de proposta/plano ficaram fora do repositório (workspace do assistente), por exemplo `PROPOSTA-CONTROLE-DE-ACESSO.md`.

## 15. Problemas conhecidos e pendências técnicas

Lista viva em `ESTADO_ATUAL_DO_PROJETO.md`. Resumo: 8 falhas em `viss-ccz-ficha-fiscalizacao`, 4 em `viss-pacientes-importacao`, suítes CCZ de histórico/encerramento e um assert de busca/agenda de Leishmaniose pendentes; telas/arquivos legados de Esporotricose; warnings de lint; registros legados com situação "INATIVO".

## 16. Testes

Não há framework de testes no `package.json` (sem `npm test`). Os testes são **scripts Node** em `scripts/`:
- `teste-*.mjs`: regras de negócio e segurança (acessos, primeiro acesso, reset de senha, proxy por módulo, situação hierárquica, proteção da Pessoa etc.), executados com `node scripts/<arquivo>.mjs` contra o **banco de desenvolvimento**.
- `viss-*.mjs` / `verificacao-visual-*.mjs`: verificação em navegador real (Playwright), que exigem servidor em `http://localhost:3000`.
- Suítes da conta técnica: `viss-admin-tecnico.mjs` (10 verificações) e `viss-admin-tecnico-idempotencia.mjs` (12 verificações).

Vários desses scripts criam e removem dados fictícios; ver `AGENTS.md` antes de rodar qualquer script.
