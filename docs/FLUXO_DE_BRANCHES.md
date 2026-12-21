# Fluxo de branches e identificação de ambientes

Documento da etapa de organização das branches. Nada aqui configura deploy: a
VPS não foi contratada e o workflow de verificação só valida.

## Branches

| Branch | Papel | Recebe |
|---|---|---|
| `main` | **Produção** — linha de produção, sempre publicada e verde | merge de `homolog` e correções emergenciais (`hotfix/*`) |
| `homolog` | Homologação — validação antes de produção | merge de `develop` |
| `develop` | Integração — onde o trabalho se acumula | merge de `feat/*`, `fix/*`, `chore/*` |
| `feat/*`, `fix/*`, `chore/*` | Trabalho em andamento, uma branch por entrega | criada a partir de `develop` |

As três branches foram criadas a partir do mesmo commit aprovado (`42d787a`,
CI verde). Nenhuma branch antiga foi removida.

## Fluxo normal

```
feat/minha-entrega ──PR──► develop ──PR──► homolog ──PR──► main
        (CI)                 (CI)               (CI)
```

1. Crie a branch a partir de `develop`: `git checkout -b feat/nome develop`.
2. Abra o Pull Request para `develop`. O CI de verificação roda em todo PR
   destinado a `develop`, `homolog` ou `main`.
3. Com o CI verde e a revisão aprovada, faça o merge em `develop`.
4. Quando o conjunto estiver pronto, abra PR de `develop` para `homolog`;
   valide em homologação; depois PR de `homolog` para `main`.
5. `main` é a linha de produção. Só recebe o que passou por `homolog`.

## Correção emergencial (hotfix)

Produção com defeito que não pode esperar o fluxo normal:

```
hotfix/descricao ──PR──► main ──merge──► homolog ──merge──► develop
```

1. Crie `hotfix/descricao` **a partir de `main`**.
2. PR para `main`, com CI verde e aprovação — merge com registro do motivo.
3. O mesmo commit segue para `homolog` e depois para `develop` (merge de
   `main` para `homolog`, e de `homolog` para `develop`) para que as branches
   não divirjam.
4. Documente a correção e a volta do fluxo normal.

## Verificação (CI)

- Workflow `.github/workflows/verificacao.yml` — job único de validação, sem
  deploy: verificações rápidas, integração com banco descartável, integração
  HTTP, detecção de segredos (gitleaks) e auditoria de dependências.
- Dispara em **push em `main`** e em **Pull Request destinado a `develop`,
  `homolog` ou `main`**; também aceita execução manual (`workflow_dispatch`).
- As execuções de PR são canceladas quando há push novo na mesma referência
  (`concurrency`).

### Limite do scan do gitleaks

O job de segredos roda sobre **clone raso** (`fetch-depth: 1`) e analisa o
conteúdo do commit atual, não o histórico. Portanto **o scan atual do gitleaks
sobre clone raso não representa, por si só, uma auditoria integral do histórico
Git**: um segredo que existiu em commits antigos e já foi removido do arquivo
não aparece nesse scan. Uma auditoria integral exige rodar o gitleaks com
histórico completo (`fetch-depth: 0`) ou `gitleaks detect --log-opts` sobre
todo o histórico, e é uma decisão separada — nunca uma reescrita automática.

## Proteção de branches

Configurada em 21/12/2026 pela API, nas três branches (`main`, `homolog`,
`develop`):

- **Pull Request obrigatório**, com 1 aprovação e descarte de aprovações
  antigas quando há push novo;
- **CI aprovado obrigatório** — os 5 checks do workflow "Verificação":
  `Verificações rápidas`, `Integração (servidor HTTP)`, `Detecção de segredos`,
  `Integração (banco descartável)`, `Auditoria de dependências`;
- **force push bloqueado** (`allow_force_pushes: false`);
- **exclusão bloqueada** (`allow_deletions: false`);
- **branch atualizada exigida** (`strict: true`) e conversas resolvidas;
- `enforce_admins: false` — o proprietário pode administrar a exceção.

Correção do registro anterior: **não era limitação de plano**. A primeira
consulta deu 404 "Branch not protected" porque a branch ainda não tinha
proteção (a API devolve 404 nesse caso), não por falta de permissão nem por
limitação do GitHub — repositórios públicos oferecem proteção de branches no
plano gratuito. O token tem escopo `repo` e o usuário é administrador do
repositório (`permissions.admin = true`).

Se for preciso ajustar pela interface: **Settings → Branches → Branch
protection rules → Add classic branch protection rule** (ou
**Settings → Rules → Rulesets** para regras em lote), informando o padrão
`main`, `homolog` e `develop`.

## Identificação visual do ambiente

- Componente `src/components/IdentificacaoAmbiente.js` (selo no cabeçalho) e
  módulo puro `src/lib/identificacaoAmbiente.js`.
- O ambiente é resolvido **no servidor** (`RootLayout` → `ClientLayout` →
  `Header`) a partir de `INTEGRASAUDE_AMBIENTE`/`NODE_ENV`, pela mesma regra do
  autenticador (`ambienteAtual` em `src/lib/mfaRegra.js`). Nada é lido de URL,
  cookie ou `localStorage`: o navegador não escolhe o ambiente.
- Selos: **DEV** → azul, `DESENVOLVIMENTO`; **TEST** → vermelho, `TESTES`;
  **HOMOLOG** → amarelo, `HOMOLOGAÇÃO`; **PROD** → nenhum selo.
- Em telas estreitas o selo reduz a fonte; o restante do cabeçalho não muda.
