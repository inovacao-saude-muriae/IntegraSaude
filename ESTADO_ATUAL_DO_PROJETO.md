# ESTADO_ATUAL_DO_PROJETO

Retrato do projeto no commit **`5ada818`** (HEAD local = `origin/main`). Contexto geral em `CONTEXTO_INTEGRASAUDE.md`; regras em `AGENTS.md`.

## 1. Situação do Git
- Repositório remoto: `origin` = `inovacao-saude-muriae/IntegraSaude` (GitHub).
- **`main` e `origin/main` no mesmo commit (`5ada818`): tudo enviado.** O push continua exigindo autorização do dono do projeto.
- Árvore de trabalho limpa.
- Arquivos ignorados e fora do repositório: `.env*`, `backups/`, `relatorios/`, `*.log`.

## 2. Últimas alterações (mais recentes primeiro)
| Commit | Resumo |
|---|---|
| `5ada818` | **Etapa 2B, Lote 1**: `diaLocalParaUtc` compartilhado em `src/lib/datas/` (5 cópias) |
| `62e86d3` | **Etapa 2A, Lote 3**: importação de Animais do CCZ no núcleo de planilhas |
| `2bf3920` | **Etapa 2A, Lote 2**: Regulação e Câmara Técnica no núcleo de planilhas |
| `7bb4856` | **Etapa 2A, Lote 1**: núcleo `src/lib/excel/planilha.js` + Gerenciamento |
| `8c7825b` | **Administrador Técnico com login institucional, sem CPF** (ver §3) |
| `a9a82c8` | Bootstrap: administrador inicial recebe vínculo explícito em cada módulo |
| `f847f1d` | Bootstrap usa as credenciais já configuradas |
| `f722f9c` | Redefinição segura da senha do administrador existente |
| `b7036f9` | Administrador inicial pelo mecanismo existente do código |
| `2265681`, `aa6c143` | Zeragem do banco de desenvolvimento e provisionamento do admin |
| `fb641e3`, `56de9c6`, `4c62fa9`, `feddf62` | Limpeza de dados fictícios (CCZ, testes, usuários de teste) |
| `247e7c8` | Relatório Geral: nome da Pessoa Central e dropdown contido |
| `d0192ff`, `90794c0` | Gerenciar Usuários: container único, modal Acessos reformulado |
| Anteriores | Responsividade de notebook (Regulação, Financeiro, Rota), padrão de abas, paginação de Estoque, importações por planilha, Ficha GRS, CCZ |

## 3. Correção recente: bootstrap administrativo e provisionamento
**Problema original**: o administrador inicial dependia de CPF e de conta "fictícia" `00000000000`, com vínculos incompletos.

**Solução implementada**
- `prisma/bootstrapAdmin.js` é a **regra única** (função pura de configuração; não lê `process.env`). Usado por `npm run db:seed` (`prisma/seed.js`) e por `npm run db:admin` (`scripts/provisionar-admin-inicial.mjs --gravar`).
- Variáveis: `GESTOR_LOGIN` (fallback `GESTOR_CPF`), `GESTOR_NOME`, `GESTOR_SENHA`, `GESTOR_USERNAME` opcional. Login padrão `admin.sistema`. Formato `nome.sobrenome`.
- Cria conta `TECNICA` com `id = login`, `cpf = NULL`, **sem Pessoa Central**, e **vínculo explícito `ADMINISTRADOR/TODOS` em cada um dos 6 módulos**.
- **Idempotente**: conta existente **nunca** tem senha, perfil, vínculos ou permissões sobrescritos. `GESTOR_SENHA` só vale na **criação**.
- `primeiro_acesso = false` apenas se a senha configurada for individual e atender à política; senha pública/fraca mantém a troca obrigatória (fail-closed).
- Recuperação: `scripts/redefinir-senha-admin.mjs` (nova senha por STDIN; simulação por padrão; `--gravar`; `--login`; recusa banco diferente de `integrasaude`).
- Conversão de ambiente antigo: `scripts/converter-admin-tecnico.mjs` (simulação padrão, `--gravar`, transação) migrou `00000000000 → admin.sistema` preservando senha, 6 vínculos, 16 registros de auditoria e situação.
- Guard de ambiente: o script de provisionamento confere que o banco aberto é o declarado em `DATABASE_URL`.

**Modelo de identidade**: ver §8 de `CONTEXTO_INTEGRASAUDE.md`. Migrações: `20261128130000_admin_tecnico_login_institucional` e `20261128130100_rastreabilidade_usuario_50`.

**Correções que a mudança exigiu**: `contextoProxy.js` passou a resolver por `users.id` (antes redirecionava ao login); `gestorGuard.js` e rotas `usuarios/desativar|reativar|[cpf]` passaram a usar `id`.

**Instalação em nova VPS**: banco novo + `prisma migrate deploy` + `npm run db:seed` (ou `db:admin`) cria o administrador a partir do `.env.local`. Passo a passo em `INSTALACAO_E_DEPLOY.md`.

## 4. Módulos
**Concluídos (funcionais)**: Regulação, Farmácia Judicial, Processos Judiciais, Rota (Processos Administrativos), Junta Reguladora, Gestão Geral (usuários/acessos/auditoria), Gerenciamento (cadastros e importações), Relatório Geral, RBAC/proxy/primeiro acesso.

**Parcialmente implementados**
- **CCZ**: funcional (tutores, animais, denúncias, leishmaniose, esporotricose, fiscalização, Ficha GRS, termos, agenda, dashboard), mas com suítes de teste falhando (ver §5) e telas legadas removidas.
- **Processos Administrativos**: somente **Rota**.
- **Processos**: funcionalidades `movimentacoes`, `documentos`, `acompanhamento` existem só no catálogo de permissões.
- **Escopo por UBS (Regulação)**: preparado, não ativo.

## 5. Erros conhecidos e pendências
1. Suíte `scripts/viss-ccz-ficha-fiscalizacao.mjs`: **falha em investigação, pré-existente**. Executada em 09/12 contra o banco de desenvolvimento, falha em **10 passos**: 9 (fiscalização gravada em tabela própria), 10 (zoonose livre armazenada no banco), 11 (novo registro nasce Em acompanhamento), 12 (responsável gravado a partir da sessão), 13 (vínculo com o animal e snapshot do tutor), 14 (duas fiscalizações com zoonoses diferentes), 17 (consulta lista as fiscalizações), 19 (filtro por zoonose fiscalizada), 21 (detalhe exibe a zoonose fiscalizada) e 22 (detalhe identificado como Ficha de Fiscalização); o botão "Gerar PDF" estoura o timeout de 30s porque a tela de detalhe não abre. **Nenhum arquivo do CCZ foi alterado nas ocasiões em que falhou**, e a suíte rodada com e sem o Lote 3 da Etapa 2A apresenta **exatamente as mesmas 10 falhas** — não é regressão das refatorações. A hipótese mais provável é **massa de dados ausente no banco de dev**. **Pendente de investigação.**
2. Suíte `scripts/viss-pacientes-importacao.mjs`: **33 OK / 0 FALHA** (executada em 09/12, commit `42e86f0`). O seletor do botão foi corrigido de `Importar Excel` para `Importar Pacientes`, acompanhando a renomeação dos rótulos.
3. 2 registros legados com situação "INATIVO" fora do padrão.
4. Regularizar uma conta de usuário de teste (CPF final 028) cujo reset aguarda autorização. **Não resetar sem pedido.**
5. Warnings de lint pré-existentes (0 erros).
6. "Dados do Paciente" no PDF da Junta: ajuste pendente.
7. Um registro de Esporotricose (`ESP-MWV5ACBY`) com desfecho `NULL`.
8. Medicamentos fictícios com vínculo que a suíte não consegue remover.
9. `npm test` existe e roda as duas suítes VISS em sequência.
10. A senha do `.env.local` (`GESTOR_SENHA`) pode **não** ser a atual; se for necessário acessar, usar a redefinição segura.

## 5-A. Etapa 2A — leitura de planilhas centralizada (concluída)

Núcleo único em **`src/lib/excel/planilha.js`**, com teste próprio em `scripts/testes/lib-excel.mjs` (**28 OK / 0 FALHA**, sem banco nem navegador). Ele faz só quatro coisas: lê o arquivo (`lerPlanilha`), normaliza o cabeçalho (`chaveCabecalho`), descobre a coluna de cada campo (`mapearColunas`) e converte a célula (`texto`, `numero`, `leitorDeLinha`, `primeiraColunaAusente`). **Não classifica linha, não decide obrigatoriedade, não detecta duplicidade e não conhece regra de módulo** — cada importação continua dona da sua regra.

Opções que reproduzem os comportamentos que já existiam: `cellDates`, `dateNF`, `raw`, `blankrows`, `defval`; `buscaParcial` com `modoParcial: "contem"` (padrão) ou `"prefixo"` (Farmácia Judicial); e `linhaInteira` no `leitorDeLinha`, para quem precisa de serial de data e número de verdade (Pedidos, Estoque, Entradas, Animais).

| Lote | Commit | Importações migradas |
|---|---|---|
| 1 | `7bb4856` | UBS, Médicos, Medicamentos, Serviços e Especialidades, Pacientes |
| 2 | `2bf3920` | Regulação (Pedidos, Procedimentos), Processos (Catálogo), Farmácia Judicial (Estoque, Entradas) |
| 3 | `62e86d3` | CCZ (Animais) |

**11 modais migrados**, todos apontando também para o CSS único `src/components/importacao/importacaoModal.module.css`. A equivalência antes/depois foi conferida com as mesmas planilhas de teste, incluindo as reais de estoque e de entradas (60 linhas) — nenhuma diferença não justificada. Exportadores Excel (`relatorioGeralExcel.js`, `rotaExcel.js`, `regulacao/page.js`) e a exportação de inconsistências dos modais continuam usando o `xlsx` diretamente: **estão fora do escopo**.

## 5-B. Etapa 2B — datas e fuso (em andamento)

Núcleo em **`src/lib/datas/diaLocal.js`** com `diaLocalParaUtc(valor, limite)`, `FUSO_OFFSET_MS` e `UM_DIA_MS`, testado por `scripts/testes/lib-datas.mjs` (**34 OK / 0 FALHA**). `npm test` passou a rodar os dois testes de núcleo (`lib-excel.mjs` e `lib-datas.mjs`) antes das suítes VISS.

**Lote 1 (`5ada818`)**: substituídas as **5 cópias com equivalência comprovada** — `regulacao/dashboard-gerencial`, `ccz/dashboard-gerencial`, `junta-reguladora/dashboard-gerencial`, `camara-tecnica/farmacia-judicial/dashboard-gerencial` e `camara-tecnica/processos/dashboard` (esta diferia só na grafia de `86400000`, equivalência confirmada em 189 combinações de entrada × limite). Deixadas intactas, por comportamentos diferentes: `farmacia-judicial/actions.js`, `processos/actions.js` (passa por `dataDoFormulario`), `diaLocalParaUtcPedido` da Junta e os três `diaLocalParaUtc` do CCZ apoiados em `dataOuNull`.

### Pendência técnica: cálculo do fuso horário

Registrada em `5ada818`, **não corrigida** — exige análise própria, porque mexer nela altera filtros sobre **registros históricos**.

1. **Subtração em vez de soma**: as implementações montam a meia-noite UTC do dia e subtraem 3h, chegando a **21:00Z do dia anterior** — não ao instante de 00:00 local (que seria `03:00Z`). Um filtro "a partir de 05/01" começa, na prática, às 21:00 de 04/01 no horário de Brasília.
2. **`limite: "fim"`** soma `24h − 1ms` ao resultado anterior, então o intervalo coberto fica deslocado em 3h nas duas pontas.
3. **Datas inválidas não são validadas**: `2026-02-31` é aceito e o JavaScript normaliza para 03/03; `2026-13-01` gera `Invalid Date` e cai no `Number.isNaN` → `null`, o que mascara o erro do usuário em vez de avisá-lo.
4. **Formatos**: só `AAAA-MM-DD` é aceito; `05/01/2026` devolve `null` sem mensagem.
5. **Divergência entre as versões restantes**: a Farmácia Judicial **soma** o offset (`Date.UTC + FUSO`), enquanto as demais **subtraem** — as duas famílias não são equivalentes.

Antes de qualquer correção: definir a semântica correta (dia local → instante UTC), verificar se os dados históricos foram gravados com a regra atual e decidir se o ajuste precisa de migração de dados ou de janela de transição. **Enquanto isso, o comportamento atual é o oficial.**

## 6. Decisões técnicas importantes
- Banco de desenvolvimento sem dados reais; arquitetura definitiva autorizada.
- **Modelo de acesso**: Módulo → Perfil → Serviço → Funcionalidade → Permissão; escopo explícito; vazio ≠ irrestrito; escopo só na Junta (grava `TODOS` nos demais).
- **Gestão Geral não dá acesso operacional automático**.
- **Identidade**: `users.id` interno; `login` autentica; `cpf` opcional; conta técnica sem Pessoa.
- **Situação cadastral única** em `pessoa.situacao`; `ativo` espelho por trigger.
- **Inativação hierárquica** com disponibilidade derivada; funções puras compartilhadas cliente/servidor.
- **Primeiro acesso** lido do banco, bloqueado no proxy e no backend.
- **Sidebar**: expansão só por clique.
- **Catálogos independentes** por módulo; padrão único das três telas.
- Nomes de Médicos e UBS em CAIXA ALTA por função única.
- Auditoria best-effort.
- Fichas do CCZ guardam snapshot.
- `usePagination`: `resetPage` não é memoizado — não o coloque em dependências de `useEffect` (congela listas).
- Input de arquivo oculto: usar o padrão já existente (a regra `.field input` sobrescreve estilos simples).

## 7. Próximos passos recomendados
1. ~~Commitar os documentos e enviar os commits locais~~ — feito: `main` = `origin/main` = `62e86d3`.
2. Resolver as falhas da suíte de fiscalização do CCZ (item 1 de §5); a suíte de importação de pacientes está **33 OK / 0 FALHA**.
3. Etapa 2B: **Lote 1 concluído** (`5ada818`). Lotes seguintes **planejados, aguardando autorização** — começam pelas 3 cópias do CCZ com `dataOuNull`, depois as duas famílias divergentes (Farmácia e Processos), e a formatação em componentes de cliente por último.
4. Definir se `movimentacoes/documentos/acompanhamento` serão construídas ou removidas do catálogo.
5. Preparar pipeline de deploy na VPS (Node + PostgreSQL + processo gerenciado + proxy reverso HTTPS) e rotina de backup (`INSTALACAO_E_DEPLOY.md`).
6. Considerar framework de testes automatizados com banco de teste isolado.
