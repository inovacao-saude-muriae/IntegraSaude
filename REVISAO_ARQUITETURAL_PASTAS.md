# REVISÃO ARQUITETURAL — PASTA POR PESSOA E POR MÓDULO

**Escopo:** somente código, `schema.prisma` e migrações. Nenhum arquivo, schema ou banco foi modificado. Nenhum registro do PostgreSQL consultado. Nenhum commit.

---

## 1. Estrutura atual

### 1.1 Onde o número de pasta vive hoje — 4 lugares

| # | Tabela / campo | Tipo | Unicidade | Papel declarado |
|---|---|---|---|---|
| 1 | `pessoa.numero_pasta` | `VARCHAR(50) NULL` | `uq_pessoa_numero_pasta` (único parcial) | **Fonte única** nos Processos Judiciais |
| 2 | `farmacia_pacientes.numero_pasta` | `VARCHAR(50) NOT NULL` — **é a PK** | PK da tabela | Pasta da Farmácia Judicial |
| 3 | `processos_judiciais.numero_pasta` | `VARCHAR(50) NOT NULL` | só `idx_processo_pasta` | **Espelho histórico** do processo |
| 4 | `rota_processos.numero_pasta` | `VARCHAR(50) NOT NULL` | nenhuma | Pasta da Rota (Processos Administrativos) |

`grep -n "numero_pasta" prisma/schema.prisma` → exatamente 4 ocorrências (linhas 78, 292, 963, 1341). **Nenhum outro módulo tem pasta:** Junta (`PacienteJunta`), Regulação (`regula_pedidos`), CCZ (todas as tabelas) não possuem o campo.

### 1.2 `PacienteFarmaciaJudicial` — a pasta da pessoa na Farmácia Judicial

```prisma
model PacienteFarmaciaJudicial {
  numeroPasta  String  @id            // PK = a pasta
  pessoaCpf    String  @unique        // 1 paciente por CPF
  numeroProcesso String
  status, justificativaInativacao, createdAt
  dispensacoes, tratamentos, pessoa
  @@map("farmacia_pacientes")
}
```

**Leitura correta do desenho:** o modelo **já é a entidade de pasta**. O número da pasta é a chave primária, o CPF é `@unique` (uma pasta por pessoa) e os registros operacionais (`TratamentoPaciente` via `paciente_pasta`, `DispensacaoMedicamento`) penduram-se **na pasta**, não no processo. A migração `20261028200815_add_esporotricose_relatorios:187-193` confirma:

```sql
"numero_pasta" VARCHAR(50) NOT NULL,
CONSTRAINT "farmacia_pacientes_pkey" PRIMARY KEY ("numero_pasta")
```

**Portanto, na Farmácia Judicial, a regra pedida já está implementada.**

### 1.3 `ProcessoJudicial` — como a pasta é armazenada

```prisma
model ProcessoJudicial {
  id             Int    @id
  pessoaCpf      String @map("pessoa_cpf")
  numeroProcesso String @unique          // uq_processo_numero
  numeroPasta    String                  // espelho, NOT NULL, sem unique
  ...
  @@index([numeroPasta], map: "idx_processo_pasta")
  @@map("processos_judiciais")
}
```

A migração `20261118160000_processos_cirurgicos_bloqueios` declara a intenção (cabeçalho, linhas 1-10):

> "NÚMERO DE PASTA por PESSOA. A pasta é do paciente, não do processo: o mesmo paciente pode ter vários processos judiciais compartilhando a mesma pasta. A coluna vive na tabela central `pessoa` (cadastro único) e é única quando informada — nunca há duas pessoas com a mesma pasta. `processos_judiciais.numero_pasta` é mantido como espelho histórico do processo."

E a coluna em `pessoa` foi criada ali mesmo:

```sql
ALTER TABLE "pessoa" ADD COLUMN IF NOT EXISTS "numero_pasta" VARCHAR(50);
CREATE UNIQUE INDEX IF NOT EXISTS "uq_pessoa_numero_pasta"
  ON "pessoa" ("numero_pasta") WHERE "numero_pasta" IS NOT NULL;
```

### 1.4 A regra de negócio em código — `resolverNumeroPasta`

`src/app/camara-tecnica/processos/actions.js:189-225`:

1. Se `pessoa.numeroPasta` existe → devolve esse valor; se o cliente mandar outro número, **erro 409** ("O número da pasta pertence ao paciente e não pode ser alterado pelo processo").
2. Se não existe → exige o número, verifica se está ocupado por outra pessoa (409) e **grava em `pessoa.numeroPasta`** (`prisma.pessoa.update`, linha 220).
3. `processos_judiciais.numero_pasta` recebe o espelho do momento do cadastro.

**Esta é a única escrita de `pessoa.numero_pasta` em todo o `src`** (verificado por grep em todas as chamadas `pessoa.update`/`numeroPasta:`).

### 1.5 A pasta da Farmácia é independente

`farmacia-judicial/actions.js` **não consulta nem lê `pessoa.numero_pasta`** — 0 ocorrências. O INSERT é direto em `farmacia_pacientes` com a pasta que o formulário enviou (linhas 92-118). Mesmo padrão na Rota (`rota/actions.js:86`, `NovoRegistroRota.js:233` — campo livre).

---

## 2. Inconsistências comprovadas

### I.1 — `pessoa.numero_pasta` é **uma única pasta para o sistema inteiro**, mas só é usada por Processos

`uq_pessoa_numero_pasta` é **global**: impede duas pessoas de terem a mesma pasta, e impede a mesma pessoa de ter pastas em módulos diferentes (se a Farmácia também usasse a coluna). Hoje isso não explode só porque a Farmácia **ignora** a coluna. Mas a coluna se chama `pessoa.numero_pasta` — nome que sugere "a pasta da pessoa", quando na prática é "a pasta da pessoa **nos Processos Judiciais**". O comentário no schema (linha 76) já reconhece isso: *"Número da pasta do paciente nos Processos Judiciais"* — o nome do campo não.

### I.2 — A mesma pessoa tem **três** números de pasta convivendo, dois deles sem qualquer regra

- Farmácia: pasta digitada livremente, PK de `farmacia_pacientes`.
- Processos: pasta derivada de `pessoa.numero_pasta`.
- Rota: pasta digitada livremente em `rota_processos`, sem checagem de dono, sem unicidade.

A Rota pode registrar a pasta `123` para a pessoa A e a pasta `123` para a pessoa B — nada impede (`RotaProcesso` não tem unique em `numero_pasta` e `rota/actions.js` não valida dono). Verificado: `exigirTexto(dados?.numeroPasta, "o número da pasta", 50)` é a única validação (linha 86).

### I.3 — `numeroPastaPaciente` sobrepõe o espelho em **6 pontos**

`processos/actions.js:258` monta `numeroPastaPaciente: p.pessoa?.numeroPasta || p.numeroPasta || ""`. As telas leem `numeroPastaPaciente || numeroPasta`:

- `ProcessosJudiciaisPage.js:192`, `:206`
- `ConsultarProcessos.js:459`
- `BloqueioJudicial.js:452`, `:766`, `:887`

**Consequência comprovada:** a pasta exibida é a **atual** da pessoa, não a do momento do cadastro. O "espelho histórico" nunca é mostrado ao usuário — o `||` sempre resolve para `pessoa.numeroPasta` quando ele existe. Ou seja, o espelho existe no banco, mas **não cumpre o papel histórico** que a migração declara.

### I.4 — A Farmácia permite **transferir a pasta de dono** num conflito

`farmacia-judicial/actions.js:115-118`:

```sql
INSERT INTO public.farmacia_pacientes (numero_pasta, pessoa_cpf, ...)
VALUES (...)
ON CONFLICT (numero_pasta) DO UPDATE SET
  pessoa_cpf = EXCLUDED.pessoa_cpf,
  numero_processo = EXCLUDED.numero_processo
```

Se a pasta `123` pertence ao CPF A e chega um cadastro com a pasta `123` para o CPF B, o `ON CONFLICT` **reescreve o dono** para B. Como `pessoaCpf` é `@unique`, isso ou falha (se B já tem pasta) ou **repassa** a pasta de A para B, com tratamentos e dispensações de A pendurados nela. Não há validação de dono antes do INSERT.

### I.5 — Excluir o último processo **não libera a pasta**

`excluirProcesso` (`processos/actions.js:675`) apaga só `processos_judiciais`. `pessoa.numeroPasta` permanece. A pessoa fica com uma pasta que não referencia nenhum processo, e `resolverNumeroPasta` continuará devolvendo esse número em todo cadastro novo (o campo vem bloqueado na tela). Não há fluxo de "liberar/corrigir pasta" — verificado: nenhuma ação altera ou limpa `pessoa.numeroPasta` depois de gravada.

### I.6 — A unicidade da pasta é global, não por módulo

`uq_pessoa_numero_pasta` impede que duas pessoas usem a pasta `1` — mesmo que `1` seja uma numeração interna da Farmácia e a outra pessoa seja de Processos. Como a coluna é global, **qualquer módulo futuro que reutilize a coluna herda o conflito entre módulos**. A regra pedida ("a pasta pertence à pessoa **dentro do módulo**") não pode ser expressa com essa constraint.

### I.7 — A Farmácia não tem `@@unique([pessoaCpf])` explícito no nome, mas tem

`pessoaCpf @unique` existe. Correto. Porém **não há `@@unique([numeroPasta, pessoaCpf])` nem índice por pessoa** — a garantia "1 pasta por pessoa" vem do unique no CPF, não da modelagem da pasta. Uma tabela de pasta separada deixaria a regra explícita.

---

## 3. Modelo recomendado

**Princípio:** a pasta é um **vínculo da pessoa com o módulo**. Cada módulo que precisa de pasta ganha sua própria entidade de pasta, e os registros operacionais apontam para ela — não para a pessoa nem para um campo solto.

### 3.1 Farmácia Judicial — **manter como está**

`PacienteFarmaciaJudicial` **já é** a entidade de pasta: PK = `numero_pasta`, `pessoaCpf @unique`, operacionais pendurados na pasta. Nenhuma migração estrutural necessária. Recomendação apenas de **nome** (opcional, custo alto por ser PK referenciada por 2 FKs):

| Atual | Sugerido |
|---|---|
| `PacienteFarmaciaJudicial` / `farmacia_pacientes` | `PastaFarmaciaJudicial` / `farmacia_pastas` |
| `TratamentoPaciente.pacientePasta` | `TratamentoPaciente.pastaNumero` |
| `DispensacaoMedicamento.pacientePasta` | `DispensacaoMedicamento.pastaNumero` |

> Não recomendo executar agora: renomear PK referenciada exige recriar 2 FKs e renomear o model em ~10 arquivos, sem ganho funcional. Fica como dívida de nomenclatura registrada.

### 3.2 Processos Judiciais — **criar a entidade de pasta**

```prisma
model PastaProcessoJudicial {
  id        Int      @id @default(autoincrement())
  numero    String   @map("numero") @db.VarChar(50)
  pessoaCpf String   @map("pessoa_cpf") @db.VarChar(11)
  createdAt DateTime @default(now()) @map("created_at") @db.Timestamptz(6)

  pessoa   Pessoa           @relation(fields: [pessoaCpf], references: [cpf], onDelete: Restrict, onUpdate: Cascade)
  processos ProcessoJudicial[]

  @@unique([numero], map: "uq_pasta_processos_numero")   // pasta única DENTRO do módulo
  @@unique([pessoaCpf], map: "uq_pasta_processos_pessoa") // 1 pasta por pessoa no módulo
  @@map("processos_pastas")
}
```

E `ProcessoJudicial`:

```prisma
pastaId     Int  @map("pasta_id")
numeroPasta String? @map("numero_pasta")  // espelho histórico: opcional, só leitura
pasta       PastaProcessoJudicial @relation(fields: [pastaId], references: [id], onDelete: Restrict)
```

**Por que duas unicidades e não uma:** `@@unique([numero])` garante que a pasta `123` é de uma pessoa só; `@@unique([pessoaCpf])` garante que a pessoa tem uma pasta só. Juntas expressam exatamente "a pasta pertence à pessoa dentro do módulo". Se no futuro o negócio exigir mais de uma pasta por pessoa no mesmo módulo, basta remover a segunda — sem tocar nos processos.

**Por que a tabela e não só `pessoa.numero_pasta`:** com a coluna em `pessoa`, o módulo não pode ter numeração própria nem a unicidade pode ser por módulo (I.6), e a pasta sobrevive à exclusão do último processo sem qualquer controle (I.5).

### 3.3 Rota — **criar a mesma entidade, no módulo Processos Administrativos**

```prisma
model PastaRota {
  id        Int      @id @default(autoincrement())
  numero    String   @map("numero") @db.VarChar(50)
  pessoaCpf String   @map("pessoa_cpf") @db.VarChar(11)
  createdAt DateTime @default(now()) @map("created_at") @db.Timestamptz(6)
  pessoa   Pessoa         @relation(...)
  rotas    RotaProcesso[]
  @@unique([numero], map: "uq_pasta_rota_numero")
  @@unique([pessoaCpf], map: "uq_pasta_rota_pessoa")
  @@map("rota_pastas")
}
```

`RotaProcesso.pastaId` substitui `numero_pasta`, e `numeroPasta` vira espelho opcional.

### 3.4 `pessoa.numero_pasta` — **aposentar**

Após a migração de dados (§5), a coluna sai. Enquanto conviver, fica **somente leitura** e marcada como legada.

### 3.5 Módulos sem pasta — **não criar nada**

Junta (`PacienteJunta`), Regulação (`regula_pedidos`) e CCZ não usam pasta. **Não recebem entidade de pasta.** Isso respeita a orientação de não presumir a mesma estrutura para todos os módulos.

### 3.6 Quadro final

| Módulo | Entidade de pasta | Estado |
|---|---|---|
| Farmácia Judicial | `PacienteFarmaciaJudicial` (já é) | ✅ pronto |
| Processos Judiciais | `PastaProcessoJudicial` | ⬜ criar |
| Processos Administrativos (Rota) | `PastaRota` | ⬜ criar |
| Junta / Regulação / CCZ | — | ✅ não se aplica |

---

## 4. Arquivos e models envolvidos

### 4.1 `prisma/schema.prisma`

| Model | Linha | Ação |
|---|---|---|
| `Pessoa` | 74-95 | remover `numeroPasta` (após migração) |
| `PacienteFarmaciaJudicial` | 291-308 | nenhuma |
| `ProcessoJudicial` | ~950-990 | `+ pastaId`, `numeroPasta` → opcional |
| `RotaProcesso` | ~1341 | `+ pastaId`, `numeroPasta` → opcional |
| **novo** `PastaProcessoJudicial` | — | criar |
| **novo** `PastaRota` | — | criar |

### 4.2 Código a ajustar

| Arquivo | O que muda |
|---|---|
| `src/app/camara-tecnica/processos/actions.js` | `resolverNumeroPasta` (189-225) passa a resolver/criar `PastaProcessoJudicial` em vez de `pessoa.numeroPasta`; `criarProcesso` (434) e `editarProcesso` (510) gravam `pastaId`; `listarProcessos` (277) e `buscarProcessos` (381) leem `pasta.numero`; `serializarProcesso` (247/258) ajusta `numeroPastaPaciente`; `excluirProcesso` (675) passa a decidir sobre a pasta órfã |
| `src/app/camara-tecnica/processos-administrativos/rota/actions.js` | `criarRota` (86/171/193) resolve/cria `PastaRota`; `listarRotas` (318/372/419/442) lê `pasta.numero` |
| `src/app/camara-tecnica/processos/ProcessosJudiciaisPage.js` | 192, 206, 230-238 — pasta vem de `pasta.numero`, não de `pessoa.numeroPasta` |
| `src/app/camara-tecnica/processos/ConsultarProcessos.js` | 459 — idem |
| `src/app/camara-tecnica/processos/bloqueio/BloqueioJudicial.js` | 452, 766, 887 — idem |
| `src/app/camara-tecnica/processos-administrativos/rota/NovoRegistroRota.js` | 233 — campo continua livre (a validação de dono passa a ser backend) |
| `src/app/api/pessoas/buscar/route.js` | 64 — remove `numeroPasta` do `select` de pessoa (deixa de ser dado central) |
| `src/app/api/gerenciamento/relatorios/route.js` | 46, 134, 137, 285 — já usa `pacienteFarmaciaJudicial.numeroPasta` (Farmácia), correto; conferir que não use `pessoa.numeroPasta` |
| `src/app/camara-tecnica/farmacia-judicial/actions.js` | 104-118 — **corrigir I.4**: validar dono da pasta antes do `ON CONFLICT`, sem transferir |
| `src/lib/pessoa.js` | nenhuma (não trata `numeroPasta` hoje) |

### 4.3 Migrações relacionadas existentes

| Migração | Papel |
|---|---|
| `20261028200815_add_esporotricose_relatorios` | criou `farmacia_pacientes` com PK `numero_pasta` |
| `20261113180000_processos_judiciais` | criou `processos_judiciais` com `numero_pasta` NOT NULL + `idx_processo_pasta` |
| `20261118160000_processos_cirurgicos_bloqueios` | **criou `pessoa.numero_pasta`** + `uq_pessoa_numero_pasta` (único parcial) |
| `20261129120000_rota_processos_administrativos` | criou `rota_processos` com `numero_pasta` |

---

## 5. Necessidade de migração

**Sim — duas migrações aditivas, nesta ordem, com a coluna antiga mantida até o fim.**

### Migração A — criar as entidades de pasta e migrar os dados

```sql
-- 1. Processos Judiciais
CREATE TABLE "processos_pastas" (
  "id"         SERIAL PRIMARY KEY,
  "numero"     VARCHAR(50) NOT NULL,
  "pessoa_cpf" VARCHAR(11) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "uq_pasta_processos_numero" UNIQUE ("numero"),
  CONSTRAINT "uq_pasta_processos_pessoa" UNIQUE ("pessoa_cpf")
);

-- 2. Copia a pasta de pessoa (fonte atual) para cada pessoa que já tem processo
INSERT INTO "processos_pastas" ("numero", "pessoa_cpf")
SELECT p."numero_pasta", p."cpf"
  FROM "pessoa" p
 WHERE p."numero_pasta" IS NOT NULL
ON CONFLICT ("numero") DO NOTHING;

-- 3. Processos que têm pasta mas cuja pessoa não tinha numero_pasta (dado legado)
INSERT INTO "processos_pastas" ("numero", "pessoa_cpf")
SELECT DISTINCT ON (pj."numero_pasta") pj."numero_pasta", pj."pessoa_cpf"
  FROM "processos_judiciais" pj
 WHERE NOT EXISTS (SELECT 1 FROM "processos_pastas" pp WHERE pp."numero" = pj."numero_pasta")
 ORDER BY pj."numero_pasta", pj."created_at"
ON CONFLICT ("numero") DO NOTHING;

-- 4. Vincula
ALTER TABLE "processos_judiciais" ADD COLUMN IF NOT EXISTS "pasta_id" INTEGER;
UPDATE "processos_judiciais" pj
   SET "pasta_id" = pp."id"
  FROM "processos_pastas" pp
 WHERE pp."numero" = pj."numero_pasta"
   AND pj."pasta_id" IS NULL;
ALTER TABLE "processos_judiciais" ALTER COLUMN "pasta_id" SET NOT NULL;
ALTER TABLE "processos_judiciais"
  ADD CONSTRAINT "fk_processo_pasta" FOREIGN KEY ("pasta_id")
  REFERENCES "processos_pastas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX IF NOT EXISTS "idx_processo_pasta_id" ON "processos_judiciais" ("pasta_id");

-- 5. Rota: mesma estrutura
CREATE TABLE "rota_pastas" (
  "id" SERIAL PRIMARY KEY, "numero" VARCHAR(50) NOT NULL,
  "pessoa_cpf" VARCHAR(11) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "uq_pasta_rota_numero" UNIQUE ("numero"),
  CONSTRAINT "uq_pasta_rota_pessoa" UNIQUE ("pessoa_cpf")
);
INSERT INTO "rota_pastas" ("numero", "pessoa_cpf")
SELECT DISTINCT ON ("numero_pasta") "numero_pasta", "pessoa_cpf"
  FROM "rota_processos" ORDER BY "numero_pasta", "created_at"
ON CONFLICT ("numero") DO NOTHING;
ALTER TABLE "rota_processos" ADD COLUMN IF NOT EXISTS "pasta_id" INTEGER;
UPDATE "rota_processos" r SET "pasta_id" = rp."id"
  FROM "rota_pastas" rp WHERE rp."numero" = r."numero_pasta" AND r."pasta_id" IS NULL;
ALTER TABLE "rota_processos" ALTER COLUMN "pasta_id" SET NOT NULL;
ALTER TABLE "rota_processos"
  ADD CONSTRAINT "fk_rota_pasta" FOREIGN KEY ("pasta_id")
  REFERENCES "rota_pastas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
```

> **Atenção ao passo 3:** se `processos_judiciais` tiver o **mesmo número de pasta para duas pessoas** (possível hoje, porque o processo só tem índice e a unicidade real está em `pessoa`), o `ON CONFLICT DO NOTHING` descarta a segunda. Antes de aplicar, é preciso **conferir duplicidade** com uma consulta de verificação (§6, R3). Se houver, a migração precisa de decisão manual — não pode ser automática.

### Migração B — aposentar `pessoa.numero_pasta`

Só depois de validar A em produção:

```sql
DROP INDEX IF EXISTS "uq_pessoa_numero_pasta";
ALTER TABLE "pessoa" DROP COLUMN IF EXISTS "numero_pasta";
```

**Nada é apagado nos passos de A.** Nenhum vínculo por CPF muda: `Pessoa` continua sendo a chave, `processos_judiciais.pessoa_cpf` e `rota_processos.pessoa_cpf` não são tocados. A migração é **aditiva** — a coluna antiga `numero_pasta` fica nas duas tabelas operacionais como espelho até a Migração B.

---

## 6. Riscos e sequência

### Riscos

| # | Risco | Gravidade | Mitigação |
|---|---|---|---|
| R1 | **Transferência de dono da pasta na Farmácia** (I.4) — já existe hoje, independe desta migração | **Alta** — tratamentos e dispensações de uma pessoa passam a pertencer a outra | Corrigir antes de tudo: validar `pessoa_cpf` antes do `ON CONFLICT`, trocando para `DO NOTHING` + erro 409 explícito |
| R2 | **Espelho histórico inútil** (I.3) — a tela mostra sempre a pasta atual | Média — perde-se a leitura histórica que a migração diz preservar | Com `pastaId`, o histórico passa a ser o `numero` da pasta no momento; se a pasta puder ser renumerada, guardar também o número no processo |
| R3 | **Duplicidade de número de pasta entre pessoas** em `processos_judiciais` | **Alta** para a migração A | Consulta de verificação antes: `SELECT numero_pasta, count(DISTINCT pessoa_cpf) FROM processos_judiciais GROUP BY 1 HAVING count(DISTINCT pessoa_cpf) > 1;` — se retornar linha, parar e decidir manualmente |
| R4 | **Pasta órfã** ao excluir o último processo (I.5) | Média | Com a entidade própria, criar ação explícita "Liberar pasta" (auditada) em vez de deixar a pasta solta |
| R5 | **`numeroPastaPaciente` com `||` em 6 pontos** (I.3) | Média | Trocar por leitura única de `pasta.numero` e remover o fallback |
| R6 | **Junta/Regulação/CCZ sem pasta** — alguém pode querer "uniformizar" | Baixa | Registrar a decisão: **não** criar pasta nesses módulos |
| R7 | **Renomear `farmacia_pacientes` → `farmacia_pastas`** (PK referenciada por 2 FKs) | Baixa, mas custo alto | Adiar; registrar como dívida de nomenclatura |
| R8 | **Rota sem validação de dono** (I.2) | Média | A entidade `PastaRota` com `@@unique([numero])` já resolve; a validação entra na ação |
| R9 | **Ambiente de produção**: migração A precisa de `prisma migrate deploy` + `prisma generate` | Operacional | Já é regra do projeto; a coluna antiga fica até a B |

### Sequência recomendada

| Passo | O que | Por quê primeiro |
|---|---|---|
| **0** | Corrigir o `ON CONFLICT` da Farmácia (R1) | É um bug **ativo**, independente da migração. Risco de perda de vínculo. |
| **1** | Rodar a consulta de verificação (R3) no banco de **desenvolvimento** | Sem isso, a migração A pode descartar dados silenciosamente |
| **2** | Criar `PastaProcessoJudicial` + migração A só para Processos Judiciais | Menor escopo, maior uso; valida o desenho |
| **3** | Ajustar `processos/actions.js` e as 3 telas (`ProcessosJudiciaisPage`, `ConsultarProcessos`, `BloqueioJudicial`) para ler `pasta.numero` | Fecha a leitura antes de mexer em outra tabela |
| **4** | Criar `PastaRota` + migração da Rota; ajustar `rota/actions.js` e `NovoRegistroRota.js` | Mesmo desenho, módulo menor |
| **5** | Remover `numeroPasta` do `select` de `/api/pessoas/buscar` | A pasta deixa de ser dado central |
| **6** | Rodar as suítes (`viss-pacientes-importacao`, `viss-ccz-ficha-fiscalizacao`, `lib-datas`, `lib-excel`) + `npm run build` | Regressão |
| **7** | Migração B: dropar `pessoa.numero_pasta` | Só após validar tudo em produção |
| **8** | (Opcional, depois) renomear `farmacia_pacientes` → `farmacia_pastas` | Dívida de nomenclatura, sem urgência |

### O que **não** muda

- Vínculo por CPF: `Pessoa.cpf` continua PK; `farmacia_pacientes.pessoa_cpf`, `processos_judiciais.pessoa_cpf`, `rota_processos.pessoa_cpf` **não são tocados**.
- Históricos operacionais: `farmacia_tratamentos_pacientes.paciente_pasta` e `farmacia_dispensacoes_medicamentos.paciente_pasta` continuam apontando para `farmacia_pacientes.numero_pasta` (que não muda).
- `processos_bloqueios` (FK para `processo_id`) não é afetado.
- Junta, Regulação e CCZ: intocados.

---

## Resumo

- A **Farmácia Judicial já implementa a regra**: `PacienteFarmaciaJudicial` é a pasta da pessoa no módulo, com os operacionais pendurados nela.
- Os **Processos Judiciais não têm entidade de pasta**: usam `pessoa.numero_pasta` (coluna global, única em todo o sistema) com espelho em `processos_judiciais.numero_pasta` que **nunca é exibido** (6 pontos usam `pessoa.numeroPasta ||` antes).
- A **Rota** grava pasta livre, sem dono e sem unicidade.
- A unicidade global de `pessoa.numero_pasta` **impede** expressar "pasta por módulo".
- **Recomendação:** criar `PastaProcessoJudicial` e `PastaRota` (uma pasta por pessoa, número único dentro do módulo), aposentar `pessoa.numero_pasta`, e **corrigir primeiro** o `ON CONFLICT` da Farmácia, que hoje pode transferir a pasta de dono.

**Aguardo sua aprovação** para qualquer implementação.
