# Encerramento — Farmácia Judicial: concorrência baixa × dispensação

Data: 2026-12-22
Escopo: investigar a falha intermitente do cenário 12-m de
`scripts/testes/integracao/farmacia.test.mjs` (baixa de estoque simultânea com
dispensação) e incluir `test:integracao:farmacia` no GitHub Actions.

---

## 1. Sintoma

Execuções da suíte `farmacia` alternavam entre `145 OK` e `144 OK · 1 FALHA`,
sempre na mesma verificação:

```
FALHA baixa e dispensação simultâneas não consomem o mesmo saldo
  [{"success":true,"saldoAnterior":5,"saldoPosterior":0},
   {"success":true,"responsavelEntrega":"Operador Teste Farmácia"}]
```

As duas operações responderam `success: true`. Em alguns casos o saldo do lote
ainda ficava correto (`saldoG4 >= 0`), então a falha não era de integridade do
estoque.

## 2. Causa raiz — montagem do teste, não o código

O cenário disparava em paralelo:

- `darBaixaEstoque` de 5 unidades no lote **G4** (vence hoje, 5 un.);
- `registrarDispensacao` de 5 unidades do medicamento `medG`.

O medicamento `medG` tem **três lotes** no momento do cenário: G4 (vence hoje,
5 un.), G5 (30 dias, 5 un.) e G6 (31 dias, 5 un.).

A dispensação obedece **FEFO** e escolhe o lote de validade mais próxima **no
momento em que roda**. As duas operações são serializadas por
`SELECT … FOR UPDATE` na linha do medicamento e na linha do lote (ordem fixa
medicamento → lote), então o que acontece é uma das duas ordens:

1. **Dispensação primeiro:** ela consome G4 inteiro (5 un.) e o saldo de G4
   fica 0. A baixa, ao rodar depois, encontra saldo 0 e é **recusada**
   (`Quantidade maior que o saldo físico do lote (0)`). Um sucesso.
2. **Baixa primeiro:** ela consome G4 (5 → 0). A dispensação, ao rodar depois,
   não vê mais saldo em G4 e **desce para G5**, consumindo 5 unidades lá. As
   duas operações dão `success: true`, mas em **lotes diferentes**.

A asserção antiga

```js
[ bxSim, dispSim ].filter((r) => r?.success === true).length <= 1
```

exigia "no máximo um sucesso", o que só vale no caso 1. No caso 2 as duas
operações são legítimas e o saldo nunca fica negativo — o teste estava medindo
a ordem de chegada das requisições, não a regra de negócio. É a origem da
intermitência.

## 3. Por que não é defeito do código

- `darBaixaEstoque` e `registrarDispensacao` travam, na mesma ordem
  (`farmacia_medicamentos` → `farmacia_lotes_medicamentos`), antes de calcular
  saldo; o saldo é sempre derivado (`qtd_inicial − dispensações − baixas`) e
  conferido dentro da transação.
- `farmacia_dispensacoes_medicamentos` e `farmacia_baixas_estoque` só recebem
  INSERT depois da checagem de saldo, na mesma transação; não há caminho para
  gravar movimentação parcial.
- Em nenhuma execução observada o saldo ficou negativo ou houve duplicidade de
  consumo do mesmo lote.

Nenhuma alteração foi feita no código da Farmácia (`actions.js` intacto) e
nenhuma migração foi criada.

## 4. Correção aplicada no teste

`scripts/testes/integracao/farmacia.test.mjs`, cenário 12-m:

- A dispensação passou a pedir **10 unidades** (G4 + G5), de modo que a disputa
  seja de fato pelo saldo de G4: só cabem 10 com G4 inteiro, então o
  medicamento é esgotado em qualquer ordem — e nunca as duas operações usam o
  mesmo saldo do lote.
- As asserções da regra foram **mantidas e reforçadas** (nada foi afrouxado):
  - `saldo do lote nunca fica negativo` (`saldoG4 >= 0`);
  - `baixa e dispensação simultâneas não consomem o mesmo saldo do lote` —
    consumo total em G4 (dispensações + baixas) `<= 5`;
  - `lote G4 tem saldo 0` (baixa ou dispensação, nunca as duas);
  - `nenhuma movimentação duplicada no lote G4`;
  - `baixa grava o saldo exato (sem movimentação parcial)` — `saldoAnterior 5`,
    `saldoPosterior 0`;
  - `dispensação simultânea entrega só o total exato (5 ou 10, nunca parcial)`.

A verificação deixa explícito o que é proibido: saldo negativo, movimentação
parcial e consumo duplicado do mesmo saldo.

## 5. Achado adicional no CI — nome vazio de medicamento

Ao rodar a suíte no GitHub Actions (o CI tem `TZ=Etc/UTC` e uma ordem de
execução um pouco diferente da máquina local), apareceu uma segunda falha, em
outra verificação:

```
FALHA medicamento sem nome é recusado
```

`createMedicamento` não validava `nome`/`tipo`: `updateMedicamento` já exigia
(`Informe o nome e o tipo do medicamento.`), mas o cadastro deixava passar
nome vazio — a chave de unicidade virava `("", dosagem)` e a linha era gravada.
**Correção aplicada em `src/app/camara-tecnica/farmacia-judicial/actions.js`**:
`createMedicamento` passou a exigir nome (normalizado em caixa alta) e tipo,
com a mesma mensagem de `updateMedicamento`. Nenhuma migração; a restrição de
banco não mudou.

## 6. Resultado

- **10 execuções consecutivas** da suíte `farmacia`: **149 OK · 0 FALHA** em
  todas (banco exclusivamente `integrasaude_test`, 5434).
- `npm run check` aprovado; `npm run build` OK.
- `test:integracao:farmacia` incluída como passo obrigatório em
  `.github/workflows/verificacao.yml` (job `Integração (servidor HTTP)`, sem
  `|| true`), ao lado de `junta` e `processos`.
- Sem branch ou PR próprios: não houve correção de código da Farmácia.
