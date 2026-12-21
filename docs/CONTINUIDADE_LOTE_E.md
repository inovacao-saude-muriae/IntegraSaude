# Continuidade — Lote E (MFA/TOTP, rate limit persistente, trava de gestão)

Documento de transferência. Estado real do repositório local em 2026-12-21.
**Lote E ENCERRADO em 2026-12-21**: implementado, validado e publicado por
fast-forward. `origin/main` = `d968c2b` (publicação) + commit de documentação
do encerramento.

---

## 1. Objetivo do Lote E

Fechar as pendências de segurança do programa permanente de engenharia
(OWASP ASVS nível 2, privilégio mínimo, defesa em profundidade, fail-closed,
LGPD), a saber:

1. Segundo fator (TOTP) obrigatório para contas `TECNICA` e para qualquer
   conta com privilégio administrativo (`adminDeAcessos`), opcional aos demais.
2. Rate limit de login persistente, atômico, multi-instância, resistente a IP
   forjado, com bloqueio progressivo e sem revelar se o usuário existe.
3. Trava de gestão de acessos: duas operações simultâneas que removem
   privilégio administrativo não podem deixar o sistema sem administrador.
4. Revalidação do executor **sob a trava** (autorização lida na sessão pode
   ter sido revogada por operação concorrente).
5. Endurecimento do bootstrap de administrador inicial (senha oculta,
   `pg_try_advisory_lock`, `primeiro_acesso = true`, auditoria).
6. Validação de ambiente fail-closed (`validateEnv`), sessão viva no proxy
   (`sessaoViva`), proxy com `TRUSTED_PROXIES` e baldes por IP/conta.

---

## 2. Implementações concluídas e decisões técnicas

### MFA / TOTP
- `src/lib/mfaCifra.js` — AES-256-GCM com chave própria (`MFA_CHAVE_CIFRA`),
  formato `v1.<iv>.<tag>.<cifrado>`; fail-closed em qualquer ambiente.
- `src/lib/mfaRegra.js` — `PASSO_SEGUNDOS=30`, `JANELA_PASSOS=1`,
  `MAXIMO_TENTATIVAS=5`, `BLOQUEIO_MS=15min`, `QUANTIDADE_RECUPERACAO=10`,
  `avaliarCodigo` (anti-replay por `ultimo_passo`), `gerarCodigosRecuperacao`.
- `src/lib/mfa.js` — `mfaObrigatorio`, `mfaPendentePara`, `sessaoCumpriuMfa`,
  `situacaoMfa`, `iniciarCadastroMfa`, `confirmarCadastroMfa`,
  `verificarCodigoMfa`, `consumirCodigoRecuperacao`, `desativarMfa`,
  `redefinirMfaAdministrativo`.
- `src/lib/mfaDesafio.js` — cookie `mfa_desafio` (5 min, uso único por `jti`).
- `src/lib/auth.js` — `carregarUsuarioSessao()` lança `403 MFA_PENDENTE`;
  `ROTAS_MFA` / `ehRotaDeMfa`.
- `src/proxy.js` — passo **5b** → `/configurar-mfa`.
- `src/app/actions/mfa.js` — 7 actions; `confirmarMfaAction` emite JWT com
  `mfaVerificado: true` + `jti`.
- `loginAction` — MFA ativo → `abrirDesafioMfa` **sem criar sessão**.
- Telas: `src/app/login/page.js`, `src/app/configurar-mfa/page.js` + CSS,
  `src/app/conta/mfa/page.js` + CSS, `Header.js`.
- Migrações: `20261216200000_mfa_totp`, `20261216201000_mfa_desafio_usado`.
- `scripts/redefinir-mfa-admin.mjs` (exige `--confirmar-banco=<nome>`).
- Badge "2FA ativo" / "Sem 2FA" em `GerenciarUsuarios`.

### Rate limit persistente
- Enum `TipoBaldeTentativa { IP, CONTA, IP_CONTA, MFA }` + tabela
  `tentativas_login`; migração `20261216190000_rate_limit_persistente`.
- `src/lib/rateLimitRegra.js`, `src/lib/rateLimitLogin.js`, `comIpResolvido()`
  no proxy.
- Regras: chave `conta:` com login normalizado; resposta idêntica para conta
  existente e inexistente; `limparAposSucesso` **não** zera o balde de IP;
  sem `TRUSTED_PROXIES` o balde é `desconhecido` (fail-closed); erro de banco
  não libera o login.

### Trava de gestão e revalidação
- `src/lib/gestorGuard.js` — `CHAVE_TRAVA_GESTAO = "acessos:gestao"`,
  `travarGestao(tx)` = `SELECT pg_advisory_xact_lock(hashtext(...))::text`
  como **primeiro comando** da transação (cast `::text` obrigatório),
  `emTransacaoGestao(prisma, operacao)` (uma transação, sem laço),
  `validarRestouAdministrador(tx, { alvoCpf, estadoResultante })`,
  `GestorGuardError` (409).
- `src/lib/acessoService.js` — `salvarAcessosUsuario({ cpf, vinculos,
  executor, motivo, removerModulo })`; o executor é revalidado **sob a trava**
  com `obterContextoEfetivo({ id: executor.id }, { client: tx })` +
  `_puras.temPermissaoPura(efetivoAgora, "GESTAO", "usuarios", "editar")`.
- `src/lib/permissions.js` — `carregarAcessosPorCpf(cpf, client = prisma)`;
  com `client`, os vínculos embutidos da sessão são ignorados.

### Outros
- `src/lib/env.js` — `validateEnv()` fail-closed.
- `src/proxy.js` — passo **3b** `sessaoViva(token)`; banco fora → 503.
- `scripts/bootstrap-admin.mjs` — interativo, senha oculta,
  `pg_try_advisory_lock`, `primeiro_acesso: true` sempre, auditoria
  (`registrarAuditoriaSistema`).
- `scripts/redefinir-senha-admin.mjs` — `primeiro_acesso = true`, bcrypt 10,
  auditoria, `--confirmar-banco`.
- `docs/SEGURANCA.md` (seções "Verificação em duas etapas (TOTP)" e
  "Proteção do último administrador"), `docs/TESTES.md`, `docs/COMANDOS.md`,
  `docs/PROPOSTA_RATE_LIMIT_PERSISTENTE.md`.

---

## 3. Defeitos encontrados e correções realizadas

### D-1 — `obterContextoEfetivo` × `temPermissaoPura` (incompatibilidade de forma)
**Sintoma:** `PUT`/`DELETE /api/gerenciamento/usuarios/{cpf}/acessos`
respondiam **403 "Você não tem mais permissão para administrar acessos."**
para administrador legítimo.

**Causa:** `obterContextoEfetivo` devolve
`{ modulos: { MODULO: { perfis, escopo, servicos, permissoes } } }`, mas
`vinculosAtivos(ctx, modulo)` lia apenas `ctx.acessos` e exigia
`vinculo.ativo !== false`. O contexto efetivo não tinha `acessos` → lista
vazia → `temPermissaoPura` = `false`.

**Correção (`src/lib/permissions.js`, sem segunda lógica):**
- `vinculosAtivos` aceita as duas formas: se houver `acessos`, usa como antes;
  senão traduz `ctx.modulos[modulo]` para a mesma estrutura de vínculo
  (`perfis`, `perfil = perfis[0]`, `escopo`, `servicos`, `permissoes`,
  `removidas: []`, `ativo: true`, `resolvido: true`).
- `permissoesDoVinculo` retorna as permissões já efetivas quando
  `vinculo.resolvido` (não recompõe o pacote do perfil — senão revogação
  voltaria a conceder).

**Validação:** `_puras.temPermissaoPura(obterContextoEfetivo({id}), "GESTAO",
"usuarios", "editar")` → `true`; permissão inexistente → `false`; dentro de
transação idem; `PUT` passou de 403 → **200**.

### D-2 — `manter` calculado fora da transação (P2025 / 500 no DELETE)
**Sintoma:** `DELETE /api/gerenciamento/usuarios/{cpf}/acessos?modulo=X`
devolvia **500** com `PrismaClientKnownRequestError P2025`
("No record was found for an update").

**Causa:** `const manter = new Set(desejados.map(...))` era calculado **antes**
de `desejados` ser reconstruído por `removerModulo` a partir de `vigentes`.
Com isso o laço apagava vínculo que deveria permanecer e o laço seguinte
tentava `update` de um registro já removido.

**Correção (`src/lib/acessoService.js`):** `manter` passou a `let` e é
recalculado **dentro** da transação, após a derivação de `desejados`
(`manter = new Set(desejados.map((v) => v.modulo))`).

**Validação:** `salvarAcessosUsuario({ ..., removerModulo: "CCZ" })` → OK;
`DELETE` pela rota → **200**.

### D-3 — autorização do executor não era revalidada (rodada anterior)
`usuarios:editar` era lida **antes** da transação, da sessão. Correção:
`obterContextoEfetivo(..., { client: tx })` + `temPermissaoPura` sob a trava
(ver D-1 para o defeito que essa correção revelou).

### D-4 — outros já corrigidos (rodadas anteriores)
- Fixture `PESSOA` com `cpf` nulo violava `CHECK users_cpf_por_tipo`.
- `teste.comum` era `TECNICA` → passou a `PESSOA`.
- Limpeza da suíte não apagava `mfa_credenciais`, `mfa_codigos_recuperacao`,
  `mfa_desafios_usados`, `user_sessions`.
- Troca de senha apagava o cookie de sessão e trancava a pessoa para fora →
  `src/app/api/auth/trocar-senha/route.js` mantém o cookie e devolve
  `{ mfaPendente, mfaCadastro }`; `trocar-senha/page.js` redireciona.
- Sonda de autorização por `pg.evaluate(fetch(...))` não envia cookie
  `HttpOnly` → passou a ser disparada do Node com `Cookie: session_token=...`.
- Sonda atuava sobre o próprio executor (guardas de autoelevação) → atua sobre
  o outro administrador.

### D-5 — suíte `mfa.test.mjs` (em correção; ver §4 e §5)
- `cookie1`/`cookie2` eram usados antes de serem calculados → movidos para
  antes do laço de sondagem.
- Leitura de `detalhe.acessos` em vez de `detalhe.vinculos` (a rota devolve
  `{ usuario, vinculos, modulosEfetivos }`).
- Bloco 10b não repunha os vínculos GESTAO consumidos pelo bloco 10.
- `entrarComMfa` não zerava `tentativas_login` antes da entrada.
- Segunda entrada do mesmo usuário reutilizava o passo TOTP já gasto
  (anti-replay) → agora usa `epoch = passo * 30` com
  `passo = max(atual, ultimo_passo + 1)`.

---

## 4. Resultados finais (encerramento — 2026-12-21)

### Aprovados neste ciclo
| Verificação | Resultado |
|---|---|
| `node scripts/testes/lib-permissions.mjs` | **11 OK · 0 FALHA** |
| `npm run check` (`scripts/verificar.mjs`) | **✔ Verificação aprovada** (inclui `lib-permissions`) |
| `npm run build` | compilou (`✓`) |
| `npx eslint src/lib/permissions.js src/lib/acessoService.js scripts/testes/lib-permissions.mjs scripts/testes/integracao/mfa.test.mjs` | 0 erros |

### Suíte `scripts/testes/integracao/mfa.test.mjs`
**Resultado final (`p11.log`): 50 OK · 0 FALHA.**

As 3 falhas do bloco 10b (`as duas sessões da disputa são distintas e existem`,
`a sessão de mfa.par2 tem usuarios:editar antes da disputa`,
`com dois administradores, exatamente uma operação é recusada`) tinham uma
única causa: `entrarComMfa` gerava o TOTP do passo corrente e, na segunda
entrada do mesmo usuário, o código já estava consumido — o anti-replay
recusava, o login voltava para `/login` e a sessão de `mfa.par2` não existia
(401 nas sondagens). Correção **de fixture**: o código passa a ser gerado para
`max(passoAtual, ultimo_passo + 1)`. Nenhuma asserção foi afrouxada.

Disputa medida: **200 / 403**, exatamente um administrador efetivo restante
(`mfa.par1`), com perfil `ADMINISTRADOR` e `usuarios:editar`.

Progressão: 38 → 40 → 41 → 43 → 46 → **50 OK**.

Bloco 10c acrescentado (cenários antes sem prova explícita): conta sem permissão
de gestão → **403** com sessão viva; permissão concedida na sessão → **200** e
revogada no banco → **403** na mesma sessão.

### Logs (em `%TMPDIR%`, Windows: `C:/Users/Jefinny/AppData/Local/Temp`)
- `p1.log` … `p8.log` — execuções da suíte MFA (p8 = último lido).
- `srv9.log`, `srv10.log`, `srv11.log` — servidor de integração na porta 3100.
- `b1.log`, `b2.log` — builds de produção.
- `m1.log`–`m12.log`, `t1.log`–`t3.log`, `an.log`, `esp.log`, `int.log`,
  `rl.log`, `dom.log` — execuções anteriores das suítes de domínio.

### Outras suítes já aprovadas (rodadas anteriores, não repetir sem motivo)
`lib-excel` 28 · `lib-datas` 79 · `lib-env` 15 · `lib-rate-limit` 25 ·
`limites-importacao` 30 · `lib-mfa` 28 · `diagnosticoMigracoes` 48 ·
`protecaoMigracao` 18 · `autenticacao-navegador` 27 · `rateLimitPersistente` 14 ·
`pessoaTutor` 42 · `animais` 96 · `esporotricose` 181 ·
`integridadeAnimais` 77.

---

## 5. Critérios de aprovação — TODOS CUMPRIDOS no encerramento

1. **`mfa.test.mjs` → 0 FALHA.** Critérios do bloco 10b:
   - exatamente **dois** administradores efetivos antes da disputa;
   - as duas sessões são distintas e existem (autenticação real: senha →
     desafio → TOTP na interface, uma por `browser.newContext()`);
   - ambas com `usuarios:editar` antes da disputa (sonda `PUT` com o estado
     atual, sem alterar nada);
   - **exatamente uma** operação aceita (200) e **exatamente uma** recusada
     (403 ou 409), nunca 500;
   - **exatamente um** administrador efetivo restante, com perfil
     `ADMINISTRADOR` e `usuarios:editar`.
2. **Cenários ainda sem prova explícita:**
   - usuário sem permissão recebe 403;
   - permissões revogadas durante a sessão são respeitadas;
   - Server Action protegida recusa chamada direta com MFA pendente
     (o bloco 9 da suíte cobre parte; confirmar explicitamente).
3. **Regressões de autenticação/autorização:**
   `npm run test:integracao:autenticacao` (27 OK esperado) e
   `npm run test:integracao:rate-limit` (14 OK esperado).
4. **`npm run check` e `npm run build`** após qualquer alteração.
5. Nenhum teste pode ser enfraquecido para obter aprovação; ajuste de fixture
   é permitido quando o defeito é da fixture.

---

## 6. Commits do Lote E — publicados em 2026-12-21

`origin/main` anterior = `d3b249b`. Onze commits do lote (MFA/TOTP + trava de
gestão), publicados por fast-forward:

```
d968c2b test(seguranca): disputa entre dois administradores efetivos com sessoes reais
52de78a test(seguranca): compatibilidade de contexto de autorizacao
156a31c fix(acessos): contexto efetivo compativel com as funcoes puras e manter dentro da transacao
bd981fa fix(infra): imports relativos para uso em Node puro e variaveis do MFA no servidor de teste
f2ba811 docs(seguranca): segundo fator, trava de gestao e comandos
c36f8e9 test(seguranca): suites do segundo fator e fixtures cientes do MFA
2e5a542 feat(admin): indicador de segundo fator na gestao de usuarios
7fb1aa2 fix(acessos): serializa a gestao e revalida o executor sob a trava
851f36f feat(auth): login em duas etapas e bloqueio de acesso sem segundo fator
3b11d7f feat(seguranca): nucleo do segundo fator (cifra, regras TOTP, desafio, anti-replay)
f814d99 feat(db): tabelas do segundo fator (TOTP) e do desafio de login
```

Publicação: **fast-forward** (`git push origin main`), nunca force push.
`package-lock.json` está commitado (o CI usa `npm ci`).

---

## 7. Estado final da árvore

Commitados e publicados: os 11 commits do lote e o commit de documentação do
encerramento (`docs/TESTES.md`, `docs/CONTINUIDADE_LOTE_E.md`).

Permanece **fora dos commits**, por não pertencer ao lote:
`src/app/ccz/denunciasActions.js` — alteração preexistente de fim de linha
(CRLF), preservada intacta.

Nada pendente de commit no lote. Ver §7.

---

## 8. Estado atual dos bancos de dados

| Banco | Porta | Estado |
|---|---|---|
| Desenvolvimento (`orion_db`, postgres:16) | `0.0.0.0:5433` | **NÃO TOCADO** neste ciclo; 64 migrações, 52 tabelas, 25 pessoas |
| Teste (`integrasaude_test`, postgres:18-alpine) | `127.0.0.1:5434` | **68 migrações, 56 tabelas, 1 usuário** (`teste.rl`, `TECNICA`) |
| Homologação (`ccz-homolog`) | `127.0.0.1:5435` | **NÃO TOCADO** |

- Os usuários fictícios de diagnóstico (`dg.par1`, `dg.par2`, `dg.adm`,
  `dbg.*`) foram **removidos** do 5434 com todas as tabelas dependentes
  (`user_sessions`, `mfa_credenciais`, `mfa_codigos_recuperacao`,
  `mfa_desafios_usados`, `user_acessos`, `users`).
- `guardaMigracao.mjs`: `PORTA_DESENVOLVIMENTO=5433`, `PORTA_TESTE=5434`,
  `PORTA_HOMOLOGACAO=5435`, `PORTA_DESCARTAVEL=5448`.
- Migrações do lote: `20261216190000_rate_limit_persistente`,
  `20261216200000_mfa_totp`, `20261216201000_mfa_desafio_usado`.

---

## 9. Comandos necessários para retomar o trabalho

```bash
cd "C:/Users/Jefinny/Documents/10. IntegraSaude"

# 1. Estado do repositório
git log --oneline d3b249b..HEAD
git status --porcelain

# 2. Conferir o alvo do banco de teste antes de qualquer coisa
npm run test:integracao:verificar
# (esperado: 127.0.0.1:5434/integrasaude_test)

# 3. Subir o servidor de integração (porta 3100)
INTEGRASAUDE_SEM_CONTAINER=1 node --env-file=.env.test scripts/testes/integracao/iniciarServidorIntegracao.mjs
# ou, se a porta 3100 já estiver ocupada, achar e encerrar o processo:
# powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 3100 -State Listen | ForEach-Object { $_.OwningProcess }"

# 4. Rodar a suíte MFA (leva ~5 min; rodar em background e ler o log depois)
node --env-file=.env.test scripts/testes/integracao/mfa.test.mjs > "$TMPDIR/p9.log" 2>&1 &
grep -E "·|Resultado|Falhas" "$TMPDIR/p9.log"

# 5. Regressões de autenticação e autorização
npm run test:integracao:autenticacao
npm run test:integracao:rate-limit

# 6. Verificação central e build
npm run check
npm run build

# 7. Lint dos arquivos alterados
npx eslint src/lib/permissions.js src/lib/acessoService.js scripts/testes/lib-permissions.mjs scripts/testes/integracao/mfa.test.mjs

# 8. Commits complementares (separados por finalidade)
git add src/lib/permissions.js src/lib/acessoService.js
git commit -m "fix(acessos): contexto efetivo compativel com as funcoes puras e manter dentro da transacao"
git add scripts/testes/lib-permissions.mjs package.json scripts/verificar.mjs
git commit -m "test(seguranca): compatibilidade de contexto de autorizacao"
git add scripts/testes/integracao/mfa.test.mjs
git commit -m "test(seguranca): disputa entre dois administradores efetivos com sessoes reais"

# 9. Publicar por fast-forward (só com todas as verificações aprovadas)
git push origin main
```

`gh` CLI não está instalado; para acompanhar o GitHub Actions use `curl` com
`Authorization: Bearer $GH_TOKEN` (nunca imprimir o token). Run pendente da
última publicação: `49902049447` (2 jobs bloqueados por Docker Hub externo —
`authentication required` / `429`; reprocessar).

### Armadilhas conhecidas do ambiente
- **NUNCA** `npx prisma migrate deploy` direto: o único caminho autorizado é
  `npm run test:integracao:preparar` (que sobrescreve `DATABASE_URL`/`DIRECT_URL`
  no processo filho).
- `VAR=valor comando` não funciona em npm script no Windows — usar
  `--ambiente=` ou `node` direto.
- `node --env-file=.env.test` falha intermitentemente após reiniciar o
  servidor — rodar de novo resolve.
- Suítes de integração de domínio excedem 600 s: rodar em `background` e ler o
  log; o timeout do shell derruba o servidor de integração junto.
- `pessoaTutor.test.mjs` chama Server Actions pelo manifest → exige build novo
  (`.next-build/server/server-reference-manifest.json`).
- `pg.evaluate(fetch(...))` **não** envia cookie `HttpOnly` — sonda autenticada
  deve ser disparada do Node com `Cookie: session_token=...`.
- `import "server-only"` impede rodar `src/lib/permissions.js` em Node puro;
  o teste `lib-permissions.mjs` resolve isso com um loader local.
- O servidor na porta 3100 precisa ser **reiniciado após cada build** para
  carregar o código novo (sintoma: correção aplicada e rota ainda respondendo
  como antes).

---

## 10. Restrições de segurança

- **Não tocar** nos bancos das portas **5433** (desenvolvimento) e **5435**
  (homologação). Testes só em `127.0.0.1:5434/integrasaude_test`.
- **Não modificar manualmente** `_prisma_migrations` nem checksums; não editar
  migrações históricas; não renomear bancos; não criar usuários nos bancos
  permanentes; não remover volumes permanentes.
- **Não contornar o MFA** e **não fabricar sessões** para simular autenticação
  concluída. Contas `PESSOA` com privilégio administrativo também cumprem MFA
  obrigatório — não existe atalho de fixture.
- **Não enfraquecer** asserções de teste nem proteções para obter aprovação.
- **Nunca** `git reset --hard`, `git clean`, force push ou descarte de
  alterações locais.
- **Nunca** imprimir senhas, cookies, tokens, chaves ou segredos; não
  versionar dados pessoais, credenciais ou backups.
- Não executar `npm audit fix --force`; não substituir `xlsx` nesta etapa.
- Não desabilitar verificações nem criar exceções genéricas; não contornar as
  guardas de migração.
- Não criar autenticação paralela, catálogo paralelo de permissões nem novo
  perfil Master/RBAC sem autorização.
- Não alterar regras de negócio; não ampliar o escopo; não iniciar o Lote F.
- Fora do escopo: VPS, Nginx/Caddy, HTTPS de produção, firewall, systemd,
  monitoramento, HA, replicação, Kubernetes, balanceamento.

---

## 11. Encerramento (2026-12-21)

Lote E **encerrado**. Todos os critérios de §5 foram cumpridos e a publicação
foi feita por fast-forward (`d3b249b..fa3094d`). Não iniciar o Lote F sem
autorização.

**CI:** run **50877637661** (commit `fa3094d`) — **success**, os cinco jobs
concluídos: Verificações rápidas, Integração (banco descartável), Integração
(servidor HTTP), Detecção de segredos e Auditoria de dependências. O run 9
(`bae03d3`) falhou só no job HTTP porque `.env.test.example` não traz
`MFA_CHAVE_CIFRA`; o passo "Gerar segredo de teste" passou a gerá-la por
execução (correção em `fa3094d`).

## 12. Próximas etapas, na ordem correta (histórico)

1. **Ler `$TMPDIR/p8.log`** (ou rodar de novo, item 4 de §9) e confirmar
   0 FALHA na suíte MFA com a correção do passo TOTP já aplicada.
2. Se restar falha no bloco 10b, corrigir **apenas o necessário** (fixture ou
   passo TOTP) — nunca afrouxar asserção.
3. Fechar os cenários sem prova explícita (§5.2): 403 para usuário sem
   permissão; revogação durante a sessão; Server Action com MFA pendente.
4. Rodar as regressões de autenticação e autorização (§9, item 5).
5. `npm run check` + `npm run build` + ESLint dos arquivos alterados.
6. Revisar os 8 commits locais, dependências (`package.json` /
   `package-lock.json`) e migrações; criar os commits complementares
   (§9, item 8).
7. Publicar por **fast-forward** e acompanhar o GitHub Actions.
8. Só então considerar o Lote E encerrado. **Não iniciar o Lote F.**
