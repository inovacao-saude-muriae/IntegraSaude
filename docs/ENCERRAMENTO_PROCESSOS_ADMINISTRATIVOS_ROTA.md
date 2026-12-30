# Encerramento — Processos Administrativos (Rota)

**Branch:** `test/processos-administrativos-rota` (a partir de `origin/develop` `c518361`).
**Módulo:** Câmara Técnica → Processos Administrativos → Rota.
**Banco de trabalho:** `integrasaude_test` (5434). **Nada** foi aplicado no 5433 nem no 5435;
`homolog`, `main` e a VPS não foram tocados.

---

## 1. Defeitos e correções

| Código | Defeito | Estado |
|---|---|---|
| ROT-1 | Pessoa inativa/falecida/unificada recebia vínculo na **edição** | ✅ corrigido — `exigirPessoaAptaParaVinculo` também quando o titular muda; auditoria com `pacienteCpfAnterior`; edição do mesmo titular e de histórico permitida |
| ROT-2 | `buscarPacientesRota` não exigia permissão de funcionalidade | ✅ corrigido — `requirePermissao(PROCESSOS, rota, visualizar)` antes da consulta; 16 campos do formulário; negativa auditada (`NEGAR`) sem dado sensível |
| ROT-3 | Duplicidade do processo (mesmo número duas vezes para a mesma pessoa) | ✅ corrigido — **alternativa A**: unicidade do par `(pessoa_cpf, numero_processo)`; 409 na aplicação (advisory lock + checagem) **e** índice UNIQUE `uq_rota_processo_pessoa_numero` no banco |
| ROT-4 | Troca de titular sem barreira e sem confirmação | ✅ corrigido — **alternativa B**: `confirmarTrocaPaciente === true` obrigatório no backend (409) + diálogo `useConfirm` na UI; pasta anterior **preservada**; insumos na mesma transação; auditoria do titular anterior/novo, pastas e responsável |
| ROT-5 | `resumoRota` usava só `requireAcessoModulo` | ✅ corrigido — `requirePermissao(..., rota, visualizar)`; sem consumidor no cliente, não é acionável por HTTP |
| ROT-6 | `salvarRota` devolvia 400 sem status e vazava detalhe | ✅ corrigido — helper `responder()`: `{ success, error, status }`, ≥500 com log e mensagem genérica |
| ROT-7 | Sem histórico de versões dos insumos | documentado — lacuna de requisito, não defeito |

**Defeitos extras encontrados e corrigidos no caminho**

- Contagem de `listarRotas` sem `LEFT JOIN rota_pastas` → 500 no filtro por pasta.
- Recusa de elegibilidade da Pessoa Central devolvia **500** (o guard lança `Error` sem
  `status`); agora **400** com a mensagem de negócio original.
- Normalização do número do processo: o `\s` do JS e o `\s` do PostgreSQL não concordam
  em NBSP; a normalização passou a colapsar **apenas espaço ASCII, tab, CR, LF, FF, VT**
  (`/[ \t\n\r\f\v]+/g`), a mesma classe do índice.

## 2. Migração aplicada (autorizada)

`prisma/migrations/20261223120000_rota_processo_unico_por_pessoa/`

```sql
CREATE UNIQUE INDEX IF NOT EXISTS "uq_rota_processo_pessoa_numero"
  ON "public"."rota_processos" (
    "pessoa_cpf",
    (regexp_replace(btrim("numero_processo"), '\s+', ' ', 'g'))
  );
```

- **Aplicada exclusivamente no `integrasaude_test` (5434)**, pelo procedimento
  protegido (`scripts/testes/integracao/prepararBancoTeste.mjs` → `scripts/migracao/migrar.mjs`
  com `--ambiente=teste`).
- **Rollback:** `DROP INDEX IF EXISTS` (arquivo `rollback.sql` na mesma pasta).
- Nada é excluído ou reescrito; duplicidade legada faria a criação falhar e a migração
  inteira reverter.
- Índice por **expressão** (não `@@unique`); registrado em comentário no `prisma/schema.prisma`.
- **Regra documentada:** maiúsculas e minúsculas são **diferentes** (`dup-01` ≠ `DUP-01`);
  espaços nas pontas, repetidos e tabulações são o **mesmo** número.

**Verificações antes/depois (5434)**

- Equivalência JS × SQL testada com 9 amostras (espaços iniciais, finais, repetidos,
  tabulação, NBSP, caixa) — resultado idêntico nos dois lados.
- 0 duplicidades, 0 números com espaço/vazio/tabulação na tabela antes de aplicar.
- `INSERT` duplicado direto no PostgreSQL → `23505` em `uq_rota_processo_pessoa_numero`
  (transação revertida).
- Migrações do zero em banco descartável (`postgres:18-alpine`, porta 5439, removido
  depois): **70 migrações aplicadas**, índice presente.

## 3. Testes

| Verificação | Resultado |
|---|---|
| `npm run test:integracao:rota` (após a migração) | **110 OK · 0 FALHA** |
| `npm run test:integracao:processos` | 140 OK · 0 FALHA |
| `npm run test:integracao:pessoa-central` | 197 OK · 0 FALHA |
| `npm run test:integracao:regulacao` | 92 OK · 0 FALHA |
| `npm run test:integracao:junta` | 98 OK · 0 FALHA |
| `npm run test:integracao:farmacia` | 149 OK · 0 FALHA |
| `npm run check` | aprovado |
| ESLint (arquivos alterados) | 0 |
| `npx prisma validate` | válido |
| `npm run build` | OK |

Suíte da Rota: **11 blocos** — validação; Pessoa Central (ROT-1); pasta (409);
cadastro/edição com insumos e rollback; consulta; exportação; RBAC das 8 actions
(ROT-2/ROT-5); **duplicidade, normalização e concorrência (ROT-3)**; **troca de titular
(ROT-4)**; auditoria; rota protegida. Ativa no CI
(`.github/workflows/verificacao.yml`, sem `|| true`).

## 4. Pendências (fora do escopo desta rodada)

- 12 divergências de checksum em `_prisma_migrations` do 5433
  (`docs/MIGRACOES_DIVERGENCIAS_5433.md`); migração
  `20261215140000_denuncias_animal_opcional_corretiva` nunca aplicada no 5433.
- FKs `ON DELETE CASCADE` da Junta (troca para `RESTRICT` exige migração autorizada).
- Segurança Fases A/B/C; `ssl=off`/`trust`; `xlsx` 0.18.5; `dompurify` via `jspdf`.
- Cobertura restante: importações/dashboards/relatórios, CCZ fiscalização/GRS,
  PDFs gerais, 71 scripts `viss-*`.
- Lacunas conhecidas da suíte da Rota: diagnóstico > 500 e nome de insumo > 150 não
  exercitados; filtro por período e paginação > 100 não exercitados; geração do Excel
  (client-side) não exercitada; validação visual do diálogo de confirmação (ROT-4)
  **não concluída** — o roteiro Playwright não autenticou contra o servidor de dev
  nesta rodada (sessão recusada pelo proxy); o diálogo está coberto pelo teste de
  integração (409 sem confirmação / sucesso com confirmação).

## 5. Arquivos alterados

- `src/app/camara-tecnica/processos-administrativos/rota/actions.js`
- `src/app/camara-tecnica/processos-administrativos/rota/CadastroProcessoRota.js`
- `scripts/testes/integracao/rota.test.mjs`
- `prisma/schema.prisma` (comentário)
- `prisma/migrations/20261223120000_rota_processo_unico_por_pessoa/{migration.sql,rollback.sql}`
- `package.json`, `.github/workflows/verificacao.yml` (script e job da suíte)
- `docs/DEFEITOS_ROTA.md`, `docs/COBERTURA_DE_TESTES.md`, `docs/TESTES.md`,
  `docs/ENCERRAMENTO_PROCESSOS_ADMINISTRATIVOS_ROTA.md`
