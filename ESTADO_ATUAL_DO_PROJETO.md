# ESTADO_ATUAL_DO_PROJETO

Retrato do projeto no commit **`8c7825b`** (HEAD local de `main`). Contexto geral em `CONTEXTO_INTEGRASAUDE.md`; regras em `AGENTS.md`.

## 1. Situação do Git
- Repositório remoto: `origin` = `inovacao-saude-muriae/IntegraSaude` (GitHub).
- **`main` está 31 commits à frente de `origin/main`: nada disso foi enviado.** O push exige autorização do dono do projeto.
- Árvore de trabalho limpa na data desta documentação (apenas os 5 documentos novos, que devem ser commitados).
- Arquivos ignorados e fora do repositório: `.env*`, `backups/`, `relatorios/`, `*.log`.

## 2. Últimas alterações (mais recentes primeiro)
| Commit | Resumo |
|---|---|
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
1. Suíte `scripts/viss-ccz-ficha-fiscalizacao.mjs`: **falha em investigação**. Executada em 09/12 contra o banco de desenvolvimento (commit `42e86f0`), falhou nos passos 17 (consulta lista as fiscalizações), 19 (filtro por zoonose fiscalizada), 21 (detalhe exibe a zoonose fiscalizada), 22 (detalhe identificado como Ficha de Fiscalização) e no passo que aciona o botão "Gerar PDF" (timeout de 30s — a tela de detalhe não abriu). Nenhum arquivo do CCZ foi alterado na ocasião (só o import de CSS do `ImportarAnimaisModal.js`), o que sugere **massa de dados ausente no banco de dev**, não regressão de código. **Pendente de investigação.**
2. Suíte `scripts/viss-pacientes-importacao.mjs`: **33 OK / 0 FALHA** (executada em 09/12, commit `42e86f0`). O seletor do botão foi corrigido de `Importar Excel` para `Importar Pacientes`, acompanhando a renomeação dos rótulos.
3. 2 registros legados com situação "INATIVO" fora do padrão.
4. Regularizar uma conta de usuário de teste (CPF final 028) cujo reset aguarda autorização. **Não resetar sem pedido.**
5. Warnings de lint pré-existentes (0 erros).
6. "Dados do Paciente" no PDF da Junta: ajuste pendente.
7. Um registro de Esporotricose (`ESP-MWV5ACBY`) com desfecho `NULL`.
8. Medicamentos fictícios com vínculo que a suíte não consegue remover.
9. `npm test` existe e roda as duas suítes VISS em sequência.
10. A senha do `.env.local` (`GESTOR_SENHA`) pode **não** ser a atual; se for necessário acessar, usar a redefinição segura.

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
1. Commitar estes 5 documentos e, **com autorização**, fazer `git push` dos commits locais.
2. Resolver as falhas das suítes de fiscalização e importação de pacientes.
3. Definir se `movimentacoes/documentos/acompanhamento` serão construídas ou removidas do catálogo.
4. Preparar pipeline de deploy na VPS (Node + PostgreSQL + processo gerenciado + proxy reverso HTTPS) e rotina de backup (`INSTALACAO_E_DEPLOY.md`).
5. Considerar framework de testes automatizados com banco de teste isolado.
