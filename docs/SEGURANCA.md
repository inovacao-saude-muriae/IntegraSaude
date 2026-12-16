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

**A verificar/implementar**: revogação efetiva, proteção de cookie, rejeição de
segredo inseguro em produção, rate limit, IP confiável (hoje não há tratamento
centralizado de `X-Forwarded-For`).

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

## Auditoria

Operações relevantes passam por `src/lib/audit.js`. A auditoria é best-effort e
nunca muda o resultado da ação. `audit_logs` não é apagado nem editado.
