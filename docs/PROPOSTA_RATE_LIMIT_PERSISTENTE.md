# Proposta — controle persistente de tentativas de autenticação

**Status: PROPOSTA. Nenhuma migração foi criada nem aplicada.**
Aguardando aprovação para implementar.

---

## 1. Problema no que existe hoje

`src/app/actions/auth.js` controla tentativas em um `Map` na memória do processo:

| Característica | Situação atual |
|---|---|
| Persistência | nenhuma — reinício da aplicação zera tudo |
| Escopo | um processo; com mais de uma instância o limite é por instância |
| Chave | apenas o IP (`x-forwarded-for` → `x-real-ip` → `127.0.0.1`) |
| Limite | 5 tentativas/minuto por IP |
| Bloqueio | 10 falhas consecutivas → 30 minutos, por IP |
| Limpeza | `setInterval` a cada 5 minutos, no processo |
| Auditoria | nada é gravado; não há como investigar ataque depois |
| IP | `x-forwarded-for` é aceito como veio, sem validar a origem |

Consequências: um atacante que reinicie o serviço, ou que ataque uma segunda
instância, não encontra bloqueio. E não há registro para investigar depois.

---

## 2. Modelo de dados proposto (Prisma)

```prisma
model TentativaLogin {
  id           String   @id @default(uuid()) @db.Uuid
  // Chave do balde: "ip:<ip>", "conta:<login>" ou "ipconta:<ip>|<login>"
  chave        String   @db.VarChar(160)
  tipo         TipoChaveTentativa
  ip           String?  @db.VarChar(45)   // IPv6 cabe em 45
  login        String?  @db.VarChar(120)
  tentativas   Int      @default(0)
  janelaInicio DateTime @db.Timestamptz(6)
  bloqueadoAte DateTime? @db.Timestamptz(6)
  criadoEm     DateTime @default(now()) @db.Timestamptz(6)
  atualizadoEm DateTime @updatedAt @db.Timestamptz(6)

  @@unique([chave])
  @@index([bloqueadoAte])
  @@index([atualizadoEm])
  @@map("tentativas_login")
}

enum TipoChaveTentativa {
  IP
  CONTA
  IP_CONTA
}
```

### Por que três tipos de chave

| Chave | Protege contra | Limite proposto |
|---|---|---|
| `ip:<ip>` | varredura de usuários a partir de um endereço | 20 falhas / 5 min → 15 min de bloqueio |
| `conta:<login>` | ataque distribuído a uma conta (botnet) | 10 falhas / 15 min → 30 min de bloqueio |
| `ipconta:<ip>|<login>` | ataque lento e focado | 5 falhas / 10 min → 30 min |

Uma única chave por IP não vê o ataque distribuído; uma única chave por conta
permite que um atacante bloqueie a conta de um usuário legítimo (negação de
serviço). As três juntas cobrem os dois casos. O bloqueio **não** deve impedir
o login de um usuário legítimo que acerta a senha: o balde `conta:` bloqueia a
tentativa, mas o IP de origem legítimo de outro endereço continua livre.

---

## 3. Concorrência e atomicidade

Cada tentativa é um único `INSERT ... ON CONFLICT ... DO UPDATE`, atômico no
PostgreSQL, sem janela entre ler e gravar:

```sql
INSERT INTO tentativas_login (id, chave, tipo, ip, login, tentativas, janela_inicio, criado_em, atualizado_em)
VALUES (gen_random_uuid(), $1, $2, $3, $4, 1, now(), now(), now())
ON CONFLICT (chave) DO UPDATE SET
  tentativas = CASE
    WHEN tentativas_login.janela_inicio < now() - $5::interval THEN 1
    ELSE tentativas_login.tentativas + 1
  END,
  janela_inicio = CASE
    WHEN tentativas_login.janela_inicio < now() - $5::interval THEN now()
    ELSE tentativas_login.janela_inicio
  END,
  bloqueado_ate = CASE
    WHEN (CASE WHEN tentativas_login.janela_inicio < now() - $5::interval THEN 1
               ELSE tentativas_login.tentativas + 1 END) >= $6
    THEN now() + $7::interval
    ELSE tentativas_login.bloqueado_ate
  END,
  atualizado_em = now()
RETURNING tentativas, bloqueado_ate;
```

A verificação (`SELECT bloqueado_ate`) e o registro são duas consultas, mas a
decisão de bloquear é tomada **dentro** da transação do `UPSERT` — dois
processos concorrentes não conseguem, juntos, ultrapassar o limite.

O login bem-sucedido **apaga** a chave `ipconta:` e `conta:` daquele usuário
(não a do IP, que continua contando a varredura).

---

## 4. Proteção contra falsificação de IP

Hoje `x-forwarded-for` é lido e usado sem validação. Um cliente pode enviar
`X-Forwarded-For: 1.2.3.4` e escapar de qualquer limite por IP.

Proposta, em ordem de preferência:

1. **Lista de proxies confiáveis** (`TRUSTED_PROXIES` no `.env`): só aceitar
   `x-forwarded-for` quando a conexão veio de um proxy da lista; nesse caso,
   usar o **primeiro IP à esquerda que não seja proxy confiável**. Sem proxy
   configurado, usar o IP da conexão e ignorar o cabeçalho.
2. **Limite de saltos**: descartar cabeçalhos com mais de N endereços.
3. **Chave sempre com IP + conta**: mesmo com IP falsificado, a chave
   `conta:` continua bloqueando.
4. **Validação de formato**: só aceitar IPv4/IPv6 válidos (`net.isIP`); o resto
   cai em `desconhecido` e compartilha um balde conservador.

Enquanto o proxy de produção não existir, o comportamento correto é
**não confiar** no cabeçalho (o padrão deve ser fail-closed).

---

## 5. Limpeza automática

Duas opções, ambas sem depender de processo em memória:

**A — limpeza na escrita (recomendada).** A cada N tentativas (contador em
memória, só como otimização), ou quando o `UPSERT` toca uma linha já expirada,
apagar as linhas com `atualizado_em < now() - interval '24 hours'`. Custo
próximo de zero, sem agendador.

**B — `pg_cron`.** `SELECT cron.schedule('limpar-tentativas', '*/30 * * * *', $$DELETE FROM tentativas_login WHERE atualizado_em < now() - interval '24 hours'$$);`
Depende da extensão disponível no servidor contratado — **não** presumir.

Retenção sugerida: **24 h** para o balde e **90 dias** em `auditoria` para o
registro de bloqueios (a auditoria já existe e é a fonte para investigação).

---

## 6. Desempenho

- Uma linha por chave ativa; o `@@unique(chave)` faz a busca ser índice único.
- O `UPSERT` toca uma linha: ~0,2 ms. Cabe com folga no orçamento do login
  (que já gasta ~100 ms no bcrypt).
- Índice parcial para a limpeza: `@@index([atualizadoEm])`.
- Nenhuma leitura em lista: o `SELECT` é sempre por chave.

---

## 7. O que muda no código (quando aprovado)

| Arquivo | Mudança |
|---|---|
| `prisma/schema.prisma` | novo model `TentativaLogin` + enum |
| `prisma/migrations/<data>_rate_limit_persistente/` | DDL da tabela e índices |
| `src/lib/rateLimitLogin.js` | **novo** — `registrarFalha`, `verificarBloqueio`, `limparSucesso`, `ipConfiavel`. Função pura para os limites, para poder testar |
| `src/app/actions/auth.js` | troca o `Map` pelas funções acima; remove `setInterval` |
| `.env.example` | `TRUSTED_PROXIES` documentado |
| `scripts/testes/integracao/rateLimit.test.mjs` | **novo** — limite por IP, por conta, concorrência (2 processos), janela expirada, limpeza, IP falsificado |
| `docs/SEGURANCA.md` | seção do rate limit persistente |

**Compatibilidade:** o limite em memória continua como primeira barreira até a
migração ser aplicada; depois ele é removido, não duplicado.

---

## 8. Testes previstos (quando aprovado)

1. 5 falhas da mesma conta → bloqueio; 6ª tentativa recusada com o tempo restante.
2. Senha correta com a conta bloqueada → recusada; outro IP com a senha correta → aceito.
3. Varredura de 30 logins diferentes do mesmo IP → bloqueio por IP.
4. Dois processos simultâneos, 10 falhas cada → total contado corretamente (não 20).
5. Janela expirada → contador volta a 1.
6. Login bem-sucedido limpa a chave da conta e mantém a do IP.
7. `X-Forwarded-For` forjado sem proxy confiável → ignorado.
8. Reinício do processo → o bloqueio continua valendo.

---

## 9. Riscos e o que NÃO será feito

- **Não** será criado novo catálogo de permissões nem nova autenticação.
- **Não** será aplicada migração sem aprovação explícita.
- **Risco de negação de serviço**: bloquear por conta permite que um terceiro
  bloqueie um usuário conhecido. Mitigação: bloqueio curto (30 min), aviso na
  tela e registro em auditoria para o administrador.
- **Risco de crescimento da tabela** se a limpeza falhar: o índice por
  `atualizado_em` mantém o `DELETE` barato; a retenção de 24 h limita o volume.
- **Dependência do proxy**: a proteção contra IP forjado só é completa quando o
  proxy de produção estiver definido. Antes disso, a chave `conta:` é o que
  protege de fato.
