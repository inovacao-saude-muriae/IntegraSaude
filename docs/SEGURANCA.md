# Segurança

Referências aplicáveis: OWASP ASVS nível 2 como meta inicial, OWASP Top 10,
OWASP API Security Top 10, NIST SSDF, LGPD. **Nenhuma conformidade é declarada**
sem evidência — este documento registra o que existe, o que falta e o que é
apenas preparação.

## Autenticação e sessão

- Sessão e primeiro acesso vêm do **banco** (`user_sessions`,
  `users.primeiro_acesso`), não do JWT.
- `users.login` autentica; `users.id` é o identificador interno; `users.cpf` é
  opcional. Colunas `*_cpf` de acesso e auditoria guardam `users.id`.
- Senha temporária e troca obrigatória no primeiro acesso são preservadas.
- Reset de senha só a pedido, pelo fluxo oficial ou por
  `scripts/redefinir-senha-admin.mjs` com senha por STDIN.

**Implementado**: revogação efetiva (`user_sessions` + `sessaoViva` no proxy),
proteção de cookie, rejeição de segredo inseguro em produção (`src/lib/env.js`),
**rate limit persistente** e **IP confiável centralizado** (ver abaixo).

### Rate limit de autenticação (persistente)

O contador vive no PostgreSQL (`tentativas_login`), não na memória do processo:

- **Sobrevive ao reinício** e vale para **várias instâncias** — todas leem e
  escrevem a mesma linha.
- A gravação é um `INSERT ... ON CONFLICT (chave) DO UPDATE` **atômico**:
  tentativas simultâneas não perdem falha nem liberam o limite.
- **Três baldes**: `IP` (40/5 min, para NAT institucional), `CONTA` (10/15 min,
  pega botnet) e `IP_CONTA` (5/10 min, pega ataque lento e focado).
- **Bloqueio progressivo e temporário**: dobra a cada reincidência, com teto de
  1 hora. Nunca há bloqueio permanente de conta.
- A mensagem de bloqueio é **idêntica** para conta existente e inexistente.
- Nenhuma senha, token ou credencial é gravada ou auditada — a tabela só tem a
  chave do balde, o contador e a janela.
- **Limpeza automática**: registros com mais de 24 h são apagados a cada login
  bem-sucedido (`limparExpirados`).
- Erro de banco **recusa o login** (fail-closed), nunca libera.
- Um login bem-sucedido zera os baldes de CONTA e IP_CONTA, mas **não** o de IP:
  um acerto não apaga o rastro de varredura.

### IP confiável e proxy reverso

O IP usado no rate limit vem de `x-forwarded-for`, **sobrescrito pelo proxy**
(`src/proxy.js`) com o resultado de `ipDoCliente` (`src/lib/rateLimitRegra.js`).
A Server Action só aceita o valor carimbado; sem ele, o balde é `desconhecido`.

`TRUSTED_PROXIES` (lista de IPs separada por vírgula) é a **única** fonte de IP:

- **Vazio** (padrão): nenhum cabeçalho de IP é aceito. Todos os logins caem no
  balde `desconhecido` — a proteção por conta e por IP+conta continua valendo,
  mas não há isolamento por IP. É o modo seguro para acesso direto, sem proxy.
- **Preenchido**: o operador afirma que toda entrada passa pelo proxy e que ele
  reescreve o cabeçalho. Só o **último salto fora da lista** é considerado, então
  um IP forjado à esquerda não engana.

#### Requisitos para a futura VPS

1. O Nginx/Caddy é o **único** ponto exposto; o Next escuta em `127.0.0.1`.
2. O proxy **sobrescreve** o cabeçalho, nunca repassa o do cliente:
   `proxy_set_header X-Forwarded-For $remote_addr;` (Nginx).
3. `TRUSTED_PROXIES` recebe o IP do proxy (ex.: `127.0.0.1`). Declarar o proxy
   errado é o que quebra a proteção.
4. `X-Real-IP` não é usado como fonte primária; o valor confiável é o carimbado.
5. Nunca aceitar conexão direta na porta do Next: um cliente que chega sem
   passar pelo proxy teria o cabeçalho ignorado (fail-closed) — correto, mas
   significa que ele não é distinguível dos demais.

### IP do cliente: quem não pode ser forjado

O Next preenche `x-forwarded-for` com o endereço do socket **apenas quando o
cliente não envia esse cabeçalho** (`??=` em `next/dist/server/base-server.js`).
Um cliente que manda o próprio `x-forwarded-for` escolheria o próprio IP e o
rate limit por IP seria decorativo.

Por isso a aplicação sobe por `server.mjs` (`npm start` e o servidor de
integração), a única camada que vê o socket:

- **sem `TRUSTED_PROXIES`**, ou conexão que não vem do proxy declarado: o
  cabeçalho do cliente é descartado e substituído pelo endereço da conexão;
  `x-real-ip` e `x-ip-resolvido` são sempre removidos do cliente;
- **conexão vinda do proxy declarado**: a cadeia encaminhada é mantida e o
  endereço do socket é **anexado ao final**, para que `ipDoCliente` descarte
  esse salto em vez de tratá-lo como cliente.

`next start` direto não faz isso — é requisito operacional usar `npm start`.

**Sem IP confiável não existe balde de IP.** O rate limit continua valendo
pelos baldes de conta, mas 40 falhas de qualquer origem não podem bloquear o
login de todo mundo (negação de serviço trivial).

### Administrador inicial e último administrador

- **Provisionamento** (`npm run bootstrap:admin`): senha digitada oculta, com
  confirmação; nunca vai para argv, histórico, log ou arquivo versionado; só o
  hash bcrypt é gravado. `primeiro_acesso = true` **sempre** — a senha do
  bootstrap é temporária, independentemente da força. A conta não abre nenhuma
  funcionalidade protegida antes da troca (o proxy bloqueia em `/trocar-senha`).
  Advisory lock impede execução concorrente e a conta existente não é recriada.
- **Último administrador**: `validarRestouAdministrador` (src/lib/gestorGuard.js)
  roda **dentro da transação** de gravação de acessos e avalia o estado
  RESULTANTE — alterar perfil, remover permissão ou apagar o vínculo GESTAO
  também podem tirar a capacidade administrativa. Trava as linhas de
  `user_acessos` do módulo GESTAO (`FOR UPDATE`), serializando dois
  administradores simultâneos. Recusa com 409 e nada é gravado.
- **Auditoria de terminal**: operações feitas fora da interface usam
  `registrarAuditoriaSistema` (`src/lib/audit.js`), que grava com
  `user_cpf = sistema:<script>` e `user_login = null` — nunca inventa um
  usuário executor. Senha, hash e token não entram nos detalhes.

## Autorização

- A decisão é do **backend** (`requirePermissao`, `temPermissaoPura`,
  `src/lib/auth.js`, `src/lib/permissions.js`). Esconder botão não autoriza.
- Fail-closed. Escopo vazio **não** significa acesso irrestrito. Escopo por
  serviço existe só na Junta Reguladora.
- Catálogo oficial: `src/lib/permissoesCatalogo.js`. Mapa de rotas:
  `src/lib/mapaRotasModulos.js`. Não duplique listas.
- Usuário sem atribuição de módulo **não tem** permissão operacional.

## Entradas e arquivos

Importação por planilha é a entrada externa mais exposta do sistema.
`src/lib/excel/planilha.js` é o ponto único de leitura. Regras:

- Não confiar em extensão nem em MIME type.
- Limitar tamanho, quantidade de linhas e tempo de processamento.
- Validar campo a campo antes de gravar; falha não pode deixar gravação parcial
  (usar transação).

### Limites implementados (2026-12-16)

`src/lib/excel/limitesImportacao.js`, aplicado dentro de `lerPlanilha` — ou
seja, a **toda** importação, sem alteração em cada modal:

| Limite | Valor | Onde é conferido |
|---|---|---|
| Extensões | `xlsx`, `xls`, `csv` | antes de ler |
| Tamanho | 20 MB | antes de ler |
| Arquivo vazio | recusado | antes de ler |
| Linhas de dados | 50.000 | depois de ler |
| Tempo de leitura | 30 s | durante a leitura |

Erro de validação é `ErroImportacao`, com mensagem em português que diz o
limite e o que fazer. 30 verificações em `scripts/testes/limites-importacao.mjs`.

**Pendente**: `xlsx` 0.18.5 tem vulnerabilidade alta sem correção disponível no
npm. A mitigação de borda está feita; a substituição da biblioteca depende de
aprovação técnica.

## Dependências

- Não executar `npm audit fix --force`.
- Vulnerabilidade alta ou crítica exige análise documentada: exposição real,
  caminho da dependência, correção disponível, medida compensatória.

Estado conhecido:

| Dependência | Severidade | Exposição |
|---|---|---|
| `xlsx` | alta | leitura de planilha enviada pelo usuário — **real** |
| `dompurify` (via `jspdf`) | alta | geração de PDF no cliente |
| `prisma` (CLI) | alta | ferramenta de desenvolvimento |
| `cross-spawn` | crítica | apenas tooling |

## Dados pessoais (LGPD)

- **Não** registrar em log, relatório, commit ou mensagem: senha, token,
  cookie, segredo, CPF completo, CNS completo, dado clínico desnecessário.
- Bancos, backups, dumps e planilhas são **potencialmente sensíveis** até
  comprovação de origem.
- Testes usam dados fictícios.
- Auditoria de importação é agregada por lote, sem CPF individual.
- Backups de dados não são versionados: `scripts/verificarArtefatosSensiveis.mjs`
  reprova o commit e `.gitignore` cobre `backup-*.{csv,sql,json,xlsx}`.

## Banco e credenciais

Ver `docs/BANCO_DE_DADOS.md` e `docs/BACKUP_E_RECUPERACAO.md`.

- Credencial não fica em arquivo versionado. `docker-compose.yml` exige
  `POSTGRES_USER`/`POSTGRES_PASSWORD` do `.env` (não versionado) e publica só em
  `127.0.0.1`.
- A aplicação não deve usar superusuário: `scripts/banco/separarUsuarios.sql`.

## Verificação em duas etapas (TOTP)

- **Bibliotecas**: `otplib` (TOTP, RFC 6238) e `qrcode` (QR gerado localmente,
  sem serviço externo). Ambas MIT.
- **Segredo por usuário**, cifrado com AES-256-GCM em `mfa_credenciais`; a chave
  (`MFA_CHAVE_CIFRA`) é independente do `JWT_SECRET` e própria de cada ambiente.
  Sem a chave, a operação falha (fail-closed) — nunca cai para texto claro.
- **Emissor** `IntegraSaúde (AMBIENTE)`: DEV, TEST, HOMOLOG e PROD produzem
  URIs distintas, para que um segredo de teste não seja aceito em produção.
- **Janela** de ±1 passo de 30 s e **anti-replay** por `ultimo_passo` com
  `UPDATE` condicional: o mesmo código não vale duas vezes, nem em requisições
  simultâneas.
- **Senha correta não cria sessão** quando há segundo fator: o login emite um
  cookie de desafio (`mfa_desafio`, 5 min, uso único por `jti`) e a sessão só
  nasce em `confirmarMfaAction`, com `mfaVerificado: true` no JWT.
- **Nenhum acesso operacional antes de concluir**: o proxy bloqueia a navegação
  e `carregarUsuarioSessao` lança `403 MFA_PENDENTE` em toda operação (APIs e
  Server Actions). Uma sessão emitida **antes** da exigência
  (`mfa_verificado = false`) é recusada pelos três caminhos — coberto pela
  suíte de integração.
- **Obrigatório** para conta `TECNICA` e para quem administra acessos;
  **opcional** para os demais, que podem ativar em Conta → Segurança.
- **Códigos de recuperação**: 10, exibidos uma única vez, guardados só como
  hash SHA-256 e de uso único.
- **Administrador nunca vê o segredo de outro**: a listagem de usuários expõe
  apenas `2FA ativo` / `Sem 2FA`. O reset administrativo
  (`scripts/redefinir-mfa-admin.mjs`) apaga a credencial e audita
  `RECUPERACAO_MFA`.
- **Troca de senha não contorna o segundo fator**: a sessão continua (é a única
  da pessoa) e o proxy a conduz ao cadastro ou à etapa do código.
- **Tentativas**: balde `MFA` do rate limit persistente, por CONTA — ninguém
  bloqueia o segundo fator de outra pessoa a partir de outro IP.

## Proteção do último administrador

Operações que podem retirar privilégio administrativo (remoção de vínculo,
desativação de usuário, redefinição de senha, troca de perfis) passam por
`emTransacaoGestao` (`src/lib/gestorGuard.js`):

- **Trava consultiva global** `pg_advisory_xact_lock(hashtext('acessos:gestao'))`
  como primeiro comando da transação. `FOR UPDATE` de linha não serve: duas
  transações que travam linhas diferentes não esperam uma pela outra.
- **Estado relido dentro da transação, sob a trava** — nunca a lista calculada
  fora dela.
- **Executor revalidado sob a trava**: a permissão lida na sessão pode ter sido
  revogada por uma operação concorrente. Se o executor já não tem
  `usuarios:editar` em GESTAO, a operação responde **403**.
- **Contagem de administradores unificada**: vínculo ativo **e** conta ativa,
  com perfil que concede `usuarios:editar`. A guarda avalia o estado
  **resultante**; sem administrador efetivo, responde **409**.

## Auditoria

Operações relevantes passam por `src/lib/audit.js`. A auditoria é best-effort e
nunca muda o resultado da ação. `audit_logs` não é apagado nem editado.
