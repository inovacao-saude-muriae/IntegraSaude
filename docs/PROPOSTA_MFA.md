# Proposta de MFA obrigatório — contas administrativas

**Status: proposta. Nada implementado.** Depende de aprovação explícita.

## 1. Escopo

Obrigatório para:

- a conta administrativa inicial (`admin.sistema` e equivalentes criados por
  `bootstrap:admin`);
- toda conta com o vínculo `GESTAO` e a permissão `acessos:editar` (quem
  administra usuários e permissões);
- contas com `perfil = ADMINISTRADOR` em qualquer módulo.

Opcional (por decisão do usuário) para as demais contas. O nível obrigatório é
calculado pela **mesma** fonte que já decide autorização
(`permissoesEfetivas`), nunca por nome, CPF ou lista fixa.

## 2. Fator principal: TOTP (RFC 6238)

Escolhido em vez de SMS: não depende de operadora, não tem custo por mensagem,
não sofre SIM-swap e funciona offline.

- Segredo de 160 bits, gerado no servidor.
- Janela de ±1 passo de 30 s (tolera relógio levemente adiantado).
- Cada código é aceito **uma vez**: o último passo usado fica gravado, e um
  código reapresentado é recusado (anti-replay).
- Provisionamento por QR code (URI `otpauth://`) + chave em texto para digitação
  manual. O QR é exibido **uma única vez**.
- Confirmação obrigatória: o usuário digita um código válido antes de o MFA ser
  considerado ativo.

WebAuthn (chave física/passkey) fica como **segunda etapa**, não nesta: exige
HTTPS com domínio estável, que só existe depois da VPS.

## 3. Armazenamento protegido do segredo

- Tabela nova `mfa_credenciais` (1 linha por usuário), sem alterar `users`:
  `user_id`, `segredo_cifrado`, `iv`, `tag`, `ativado_em`, `ultimo_passo`,
  `falhas`, `bloqueado_ate`.
- O segredo é **cifrado em repouso** com AES-256-GCM, chave em
  `MFA_CHAVE_CIFRA` (32 bytes em base64), fora do banco e fora do repositório.
  Sem a chave, o conteúdo da tabela não permite gerar códigos.
- A chave é validada no início (fail-closed, como `validateEnv`): produção sem
  `MFA_CHAVE_CIFRA` válida **não sobe**.
- Rotação de chave suportada por versão da chave (`key_version`), recifrando em
  lote sem exigir reenrollment.
- Nunca se grava o segredo em log, auditoria ou resposta de API. A auditoria
  registra apenas "MFA ativado/desativado/verificado".

## 4. Códigos de recuperação

- 10 códigos de uso único, 10 caracteres cada, gerados na ativação e exibidos
  uma única vez.
- Gravados apenas como **hash** (SHA-256 com sal por código); comparação em
  tempo constante.
- Cada código funciona uma vez e é marcado como usado.
- Podem ser regenerados (invalida todos os anteriores) por quem já entrou com
  MFA válido.

## 5. Perda do dispositivo

Três caminhos, do mais seguro ao mais operacional:

1. **Códigos de recuperação** (o caminho normal, sem intervenção).
2. **Segundo fator já registrado** — mais de um dispositivo permitido.
3. **Recuperação administrativa pelo terminal** (`redefinir-mfa-admin.mjs`):
   exige `--confirmar-banco=<nome>` (mesma trava do `redefinir-senha-admin`),
   zera o MFA e obriga reenrollment no próximo login. Grava auditoria
   `RECUPERACAO_MFA` com origem `sistema:<script>`, sem inventar executor, e
   **revoga todas as sessões** da conta. Não redefine senha.

Regra: nenhuma recuperação é feita por e-mail ou telefone — os canais de
recuperação são o que atacantes costumam controlar.

## 6. Integração com o login atual

O login continua sendo `loginAction` (Server Action). O MFA entra como passo
seguinte, **sem quebrar** o fluxo atual:

1. Senha correta → se a conta exige MFA e já tem credencial ativa, o servidor
   devolve um **desafio** (cookie curto, assinado, 5 min, uso único) e **não**
   cria sessão.
2. A tela pede o código TOTP (ou código de recuperação).
3. Código válido → aí sim `session_token` é emitido, como hoje.
4. Código inválido → conta no rate limit **persistente que já existe**
   (balde próprio `MFA`), bloqueio progressivo, mesma mensagem para conta
   existente e inexistente.

O proxy (`src/proxy.js`) já bloqueia quem está com primeiro acesso pendente;
o MFA pendente usa o mesmo mecanismo: sessão só existe depois dos dois fatores.

## 7. O que NÃO muda

- Nenhum perfil novo. Nenhum RBAC paralelo. As guardas de `src/lib/auth.js`
  continuam sendo a autoridade.
- `user_acessos`, catálogo de permissões e escopos ficam como estão.
- A senha temporária e a troca obrigatória no primeiro acesso continuam
  valendo: o MFA é **adicional**, nunca substituto.

## 8. Riscos e mitigação

| Risco | Mitigação |
|---|---|
| Usuário perde o celular | Códigos de recuperação + recuperação pelo terminal |
| Relógio do servidor errado | janela ±1 passo; alerta se falhas em série |
| Segredo vazado do banco | cifrado com chave fora do banco |
| Phishing do código | TOTP é digitado na mesma sessão; WebAuthn na fase 2 |
| Bloqueio total do admin | a recuperação por terminal é sempre possível com acesso à VPS |

## 9. Trabalho estimado

1. Migração `mfa_credenciais` + chave de cifra e validação de ambiente.
2. Serviço TOTP (geração, verificação, anti-replay) + testes puros.
3. Fluxo de ativação (QR, confirmação) e de desafio no login.
4. Códigos de recuperação.
5. `redefinir-mfa-admin.mjs` + auditoria.
6. Suítes: Playwright (ativação, login com MFA, código errado, recuperação) e
   integração (anti-replay, concorrência, banco fora).
7. Documentação e `.env.example`.

**Aguardando aprovação para iniciar.**
