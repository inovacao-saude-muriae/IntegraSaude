<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->


# Regras permanentes do IntegraSaúde

Valem para qualquer IA ou pessoa que trabalhe neste repositório. Contexto completo em `CONTEXTO_INTEGRASAUDE.md`, estado em `ESTADO_ATUAL_DO_PROJETO.md`, instalação em `INSTALACAO_E_DEPLOY.md`, banco em `MAPA_DO_BANCO.md`, **organização do código em `ARQUITETURA_DO_PROJETO.md`**. Idioma de trabalho e da interface: **português do Brasil**.

## Arquitetura (obrigatório)
- **Siga `ARQUITETURA_DO_PROJETO.md`.** Toda funcionalidade nova respeita a estrutura-alvo: `src/app/<modulo>/` só com o que o App Router exige e as telas do módulo; componentes compartilhados em `src/components/`; regra pura e infraestrutura em `src/lib/`.
- **Reutilize antes de criar.** Componente, modal, botão, tabela, gráfico, helper e estilo existentes vêm antes de qualquer arquivo novo. Se o componente só existe no módulo A e o módulo B precisa dele, ele sobe para `src/components/` — não se cria cópia.
- **Estilo com fonte única.** Um `.module.css` que só faz `composes` de outro é redundante: elimine e aponte o import para o original. Importação por planilha usa **sempre** `src/components/importacao/importacaoModal.module.css`.
- **Não mova, renomeie nem apague arquivos fora do escopo pedido.** Reorganização estrutural é feita em etapas autorizadas, uma por commit.

## Schema Prisma e banco de desenvolvimento (obrigatório)

Toda coluna nova ou renomeada precisa existir nos **três** lugares: `prisma/schema.prisma`, uma migração em `prisma/migrations/` e o banco de desenvolvimento. Divergência entre eles só aparece em tempo de execução, como `PrismaClientValidationError: Unknown argument <campo>`, e derruba a gravação inteira da tela.

- Ao separar um campo composto (ex.: `raca_pelagem` → `raca` + `pelagem`), **procure todas as tabelas que guardam o mesmo snapshot** — `ccz_animais` não é a única: `ccz_fiscalizacoes` e `ccz_leishmaniose` também copiam o animal.
- Depois de aplicar migração, rode `npx prisma generate` e reinicie o servidor de desenvolvimento: o client em memória continua com o schema antigo.
- Migração de separação é **aditiva**: cria as colunas novas, copia o conteúdo antigo e só então remove a antiga.
- Divergência schema × banco pode ser conferida comparando `information_schema.columns` com os campos mapeados do schema; relações do Prisma não são colunas e não entram na comparação.

## Suítes de teste que criam dados (obrigatório)

Cada suíte que cria massa fictícia usa um **prefixo próprio** (ex.: `ANM-ZZ-FISC-<sufixo>`) e apaga o que criou no fim. No início, ela remove apenas o resíduo de execuções anteriores **com o mesmo prefixo**, para a massa ser reproduzível — nunca registros de outra suíte ou de uso manual.

## Datas, horas e fuso (obrigatório)
- **Toda data e todo horário passam por `src/lib/datas/diaLocal.js`.** Nenhum módulo mantém conversão de dia local, janela de ano, formatação de data ou leitura de coluna de data própria. Funcionalidade equivalente usa a mesma implementação.
- **Fuso de referência: `America/Sao_Paulo` (UTC-3).** O núcleo tem o offset explícito; nunca dependa do fuso do processo Node.
- **Respeite o tipo da coluna.** `@db.Date` = dia de calendário → `dataDeCalendario` (o dia informado é o dia gravado e o exibido). `@db.Timestamptz` = instante real → `inicioDoDiaLocal` / `intervaloDePeriodo`.
- **Filtro por período: início inclusivo e fim EXCLUSIVO** (`>= de`, `< ate`). Não use `23:59:59.999` nem `lte` na ponta final.
- **Nunca `toISOString().slice(0,10)`** para exibir ou comparar dia: troca o dia depois das 21h locais. Use `dataLocalDeInstante` / `dataLocalBrDeInstante`.
- **Data inválida é rejeitada com mensagem** (`exigirData`, `exigirPeriodo`); campo opcional vazio continua `null`.
- **Comportamento incorreto identificado é corrigido com teste**, não preservado por compatibilidade. Diferença entre módulos só permanece com justificativa funcional escrita no código e em `ESTADO_ATUAL_DO_PROJETO.md`.
- **Testes**: `node scripts/testes/lib-datas.mjs` (núcleo) e `npm test`. Toda correção de data cobre virada de dia, mês e ano, bissexto e borda do fim exclusivo.

## Antes de modificar
1. **Inspecione o código antes de alterar qualquer funcionalidade.** Leia os arquivos envolvidos, as `actions.js` vizinhas e a regra em `src/lib/`. Não presuma comportamento pela documentação: o código prevalece.
2. **Reutilize** componentes, helpers e CSS existentes (`src/components/`, `src/components/cadastros/`, `src/lib/`, `padraoCadastro.css`, variáveis de `globals.css`). Não crie variante paralela do que já existe.
3. **Preserve as regras de negócio** aprovadas. Não redesenhe telas aprovadas. Mudança de regra de negócio, de segurança ou de arquitetura exige autorização do usuário.
4. Next.js 16: leia o guia em `node_modules/next/dist/docs/` antes de usar APIs do framework (o bloco acima explica).

## Pessoas
- **Nunca crie cadastro duplicado de pessoa.** A Pessoa Central (`pessoa`, chave CPF) é a única fonte de dados pessoais; módulos criam **vínculos**, não cópias. Busque por CPF/CNS antes de criar.
- Não relacione registros por **nome**; use sempre a chave (cpf, pasta, animal).
- O CPF identifica **uma única** Pessoa Central. O **Gerenciamento** concentra os dados cadastrais compartilhados; cada módulo mantém apenas seus vínculos e registros operacionais.
- **Números de pasta são independentes por módulo** — nunca os trate como um número único da pessoa:
  - Farmácia Judicial → `farmacia_pacientes.numero_pasta`
  - Processos Judiciais → `processos_pastas.numero`
  - Processos Administrativos (Rota) → `rota_pastas.numero`
- `pessoa.numero_pasta` foi **removida** (migração `20261210180000_remover_pessoa_numero_pasta`) e **não deve ser recriada**.
- Não use CPF fictício em dados reais. A conta técnica (`tipo_conta = TECNICA`) não tem CPF nem Pessoa.
- A situação cadastral é `pessoa.situacao`; `pessoa.ativo` é espelho por trigger e **não** deve ser gravado pela aplicação.
- `situacaoPessoa.js` e `situacaoCadastro.js` são funções **puras**: sem imports de cliente e sem `"use client"`.

## Segurança, RBAC e auditoria
- **Respeite o RBAC.** A decisão definitiva é no **backend** (`requirePermissao`, `temPermissaoPura`, `src/lib/auth.js` / `permissions.js`). Esconder botão na interface não é autorização. O proxy e os layouts são camadas adicionais.
- Fail-closed. Nunca conceda permissão automaticamente. Escopo vazio **não** significa acesso irrestrito. Escopo por serviço existe só na Junta Reguladora.
- Não duplique lista de permissões: o catálogo oficial é `src/lib/permissoesCatalogo.js`; o mapa de rotas é `src/lib/mapaRotasModulos.js`.
- **Respeite a auditoria.** Operações relevantes (criar, editar, cancelar, excluir, inativar, acessos, consultas sensíveis) passam por `src/lib/audit.js`. A auditoria é best-effort e nunca deve mudar o resultado da ação. Não apague nem edite `audit_logs`.
- Sessão e estado de primeiro acesso vêm do **banco** (`user_sessions`, `users.primeiro_acesso`), não do JWT.
- Identificador interno de usuário é `users.id`; `users.login` autentica; `users.cpf` é opcional. As colunas `*_cpf` de acesso/auditoria guardam `users.id`.

## Banco e Prisma
- **Não altere `schema.prisma` sem necessidade.** Quando for necessário, **crie uma migração** em `prisma/migrations/` que funcione tanto em banco **existente** quanto em banco **novo** (instalação em VPS), de forma incremental e idempotente quando possível.
- **Nunca** use `prisma db push`, `migrate reset` ou `db:reset` para "resolver" divergência. Não edite migração já aplicada em outro ambiente.
- Preserve integridade referencial e histórico. **Prefira inativar a excluir.** Use transação quando houver mais de uma gravação dependente.
- Rode `npx prisma validate` e confirme que a migração aplica em banco limpo antes de concluir.

## Credenciais e dados
- **Não modifique senhas ou credenciais automaticamente.** Reset de senha só a pedido do usuário, pelo fluxo oficial (tela de Usuários ou `scripts/redefinir-senha-admin.mjs` com senha por STDIN). O bootstrap nunca sobrescreve conta existente.
- **Nunca exponha credenciais, tokens, `JWT_SECRET`, `DATABASE_URL` ou dados pessoais** em código, logs, relatórios, commits, mensagens ou documentação. Não leia `.env.local` para repetir seu conteúdo. Não faça commit de `.env*`, backups ou dumps.
- Testes usam **dados fictícios** e removem o que criam. Não use dados reais de pacientes (LGPD).

## Ações destrutivas
- **Não apague dados sem autorização expressa do usuário.** Isso inclui `DELETE`, `TRUNCATE`, `DROP`, limpeza de tabelas, remoção de arquivos do usuário e `git reset --hard`/`clean`/`checkout --`/`stash` sobre alterações locais.
- **Não execute scripts destrutivos.** Leia o script antes de rodar. Scripts de manutenção (`converter-admin-tecnico`, `provisionar-admin-inicial`, `redefinir-senha-admin`, importações) têm modo simulação por padrão e só gravam com `--gravar`: rode a simulação primeiro, confirme o banco alvo e faça backup (`pg_dump`) antes de gravar. Não execute `db:reset`.
- **Não faça `git push` sem autorização.** Hoje há commits locais ainda não enviados (ver `ESTADO_ATUAL_DO_PROJETO.md`).

## Interface
- Mantenha **responsividade em notebooks** (1280×720 e 1366×768 sem rolagem horizontal) e em celular (390 px). Valide também 1440 px.
- Preserve rótulos em português e o padrão visual existente. Estilos compartilhados ficam centralizados; evite `!important`.
- Sidebar: **320 px** expandida e 76 px recolhida, via `--sidebar-width` / `--sidebar-collapsed-width` em `globals.css`; expansão só por clique, destaque da rota ativa preservado.
- Telas de cadastro seguem o padrão único (um container, título interno, busca, "Adicionar novo", "Informações do Registro", listagem, filtros, ações de situação).

## Comandos permitidos e proibidos (obrigatório)

| Permitido | Proibido |
|---|---|
| `npm run migracao:teste [-- --seco]` | `npx prisma migrate deploy` (direto) |
| `npm run migracao:desenvolvimento` | `npm run db:reset`, `prisma migrate reset` |
| `npm run check` / `check:completo` | `prisma db push`, `npm run db:push` |
| `npm run test:integracao:*` | `git reset --hard`, `git clean`, force push |
| `npx prisma generate`, `npx prisma validate` | `npm audit fix --force` |
| `npx eslint <caminho>` | `psql` direto nos bancos permanentes |
| `npm run build` | Editar migração já aplicada |

Migração só pelo procedimento protegido (`npm run migracao:*`). O comando
`prisma migrate deploy` direto é **bloqueado de propósito** — ver
`docs/BANCO_DE_DADOS.md`.

## Referências obrigatórias

Antes de alterar o projeto, leia:

- `docs/BANCO_DE_DADOS.md` — ambientes, migrações, classificação de pendências.
- `docs/SEGURANCA.md` — autenticação, autorização, entradas, dependências, LGPD.
- `docs/TESTES.md` — comandos, regras e o que ainda falta.
- `docs/DEFINITION_OF_DONE.md` — critérios de conclusão.
- `docs/RISCOS_E_PENDENCIAS.md` — riscos abertos e resolvidos.
- `docs/DECISOES.md` — decisões e o motivo delas.
- `docs/BACKUP_E_RECUPERACAO.md` — contenção do banco, rotação de credenciais.

## Qualidade e entrega
- **Execute testes das funcionalidades alteradas** (scripts `scripts/teste-*.mjs` / `viss-*.mjs` relevantes), `npx eslint` nos arquivos tocados e `npm run build` ao final. Mudança estrutural, de segurança ou de banco exige regressão mais ampla. Interface: valide em navegador real.
- **Não afirme que testou o que não executou.** Informe o que foi e o que **não** foi testado, com os resultados reais. Falhas pré-existentes conhecidas estão em `ESTADO_ATUAL_DO_PROJETO.md`; não as esconda nem as atribua a você.
- Ao concluir, **informe os arquivos modificados**, alterações de banco/migrações, validações e pendências, de forma breve.
- Commits pequenos e focados; não misture refatoração alheia ao pedido.
- **`npm run check` antes de commitar.** Ele roda ESLint, `prisma validate`,
  testes unitários, diagnóstico de migrações, testes negativos da proteção e
  verificação de artefatos sensíveis. `check:completo` inclui o build.
  Qualquer falha encerra com código 1.
- **Contagem de verificações não é cobertura.** Não use o total de `check()`
  como indicador de qualidade, e não invente percentual de cobertura.
- **Critérios completos em `docs/DEFINITION_OF_DONE.md`.**
