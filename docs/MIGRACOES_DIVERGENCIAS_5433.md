# Divergências de migração — banco de desenvolvimento (5433)

Levantamento definitivo, feito em 2026-12-16 por leitura. **Nada foi aplicado.**

## Situação

| Item | 5433 (dev) | 5434 (teste) |
|---|---|---|
| Migrações locais | 65 | 65 |
| Linhas aplicadas | **64** | 65 |
| Colunas no schema público | 698 | 698 |
| Diferenças estruturais | **1** | — |

A migração `20261215140000_denuncias_animal_opcional_corretiva` **não tem
nenhuma linha** em `_prisma_migrations` no 5433: nunca foi tentada. O banco está
uma migração atrás, e o efeito é concreto — `ccz_denuncias.animal_id` continua
`NOT NULL` no 5433 e é `NULL` no 5434, que é o estado correto pela regra de
negócio (denúncia pode ser registrada sem animal identificado).

## As 12 divergências de checksum, classificadas

### Grupo 1 — diferença de fim de linha (6)

`20261028200815_add_esporotricose_relatorios`,
`20261029012505_add_data_agendamento_zoonoses`,
`20261029144626_alterar_campos_endereco_denuncia`,
`20261101183339_add_username_field`,
`20261101202203_add_ccz_comum_role`,
`20261101211759_add_primeiro_acesso_field`

O checksum registrado corresponde exatamente ao conteúdo do arquivo com a
outra convenção de fim de linha. **Conteúdo idêntico.** Causa: o arquivo foi
lido no Windows com CRLF e o banco guardou o hash da versão LF (ou o inverso).

### Grupo 2 — checksum histórico (2)

`20261117120000_regula_tipo_exame_ativo` — o checksum do banco corresponde à
versão do arquivo no commit `d5423523`.
`20261128130100_rastreabilidade_usuario_50` — corresponde à versão do commit
`8c7825b2`; o arquivo foi editado depois (9 inserções, 5 remoções) e o
checksum **não** foi atualizado no banco.

O SQL aplicado no banco é o da versão antiga. O arquivo atual é mais novo.
**Não são equivalentes** e não devem ser tratados como tal.

### Grupo 3 — checksum que não corresponde a nenhuma versão do Git (4)

`20261112150000_escopo_servico`,
`20261128130000_admin_tecnico_login_institucional`,
`20261205120000_ubs_cnes_nao_unico`,
`20261215120000_esporotricose_integridade_final`

Para estes, o checksum registrado no banco não bate com o arquivo atual, nem
com CRLF/LF, nem com BOM, nem com variação de linha final, nem com qualquer
versão do arquivo no histórico do Git. O arquivo está idêntico ao commit que o
criou.

Conclusão: **o registro de `_prisma_migrations` foi escrito por um conteúdo
diferente do que está no repositório**, e o Git não guarda essa versão. A
estrutura efetiva do banco confirma que o SQL foi aplicado (índices e
constraints existem). Não é possível reconstruir o texto exato aplicado.

## O que isso significa

- Nenhuma dessas divergências bloqueia a aplicação de migrações **novas**: o
  diagnóstico só barra quando o arquivo de uma migração aplicada muda.
- Mas o 5433 **não está alinhado** com o repositório, e o `migrar.mjs`
  corrigido recusaria operar nele até as divergências serem resolvidas.
- As divergências não indicam perda de dados: 25 pessoas e 42 animais seguem
  intactos, e a estrutura difere do 5434 em exatamente uma coluna.

## Regularização preparada (NÃO executada)

O 5433 é o banco de desenvolvimento, com dados de trabalho. Duas opções:

**Opção A — realinhar o histórico sem tocar em dados (preferida)**
Numa janela autorizada, com backup `pg_dump` antes:

1. Aplicar a migração faltante `20261215140000_...` pelo procedimento
   protegido (`npm run migracao:desenvolvimento`).
2. Corrigir os checksums divergentes **de conteúdo** para o hash do arquivo
   atual, depois de confirmar que o SQL atual é o que se deseja no banco.
   Isso é escrita em `_prisma_migrations`, o que exige autorização expressa e
   backup prévio.
3. Para os 4 de checksum irrecuperável: aceitar o hash atual como oficial e
   registrar a exceção em `docs/RISCOS_E_PENDENCIAS.md`.

**Opção B — reconstruir o banco de desenvolvimento**
Criar um banco novo a partir das 65 migrações e importar apenas os dados de
trabalho. Mais limpo, mais arriscado, e não é necessário agora.

Nenhuma das duas deve ser executada sem autorização específica.

## Atualização — 2026-12-22 (diagnóstico somente leitura)

Situação do `integrasaude_dev` (5433) conferida por leitura, sem nenhuma
alteração estrutural e sem tocar em `_prisma_migrations`:

| Item | Valor |
|---|---|
| Pastas de migração no repositório | 69 |
| Linhas em `_prisma_migrations` | **72** |
| Migrações aplicadas (segundo `npm run migracao:dev -- --seco`) | 57 |
| Pendentes | 0 |
| Checksum divergente | 12 |
| Linhas repetidas | `20261129120000_rota_processos_administrativos` (3) e `20261128130100_rastreabilidade_usuario_50` (2) |
| Linhas com `rolled_back_at` preenchido / `finished_at` nulo | 3 (histórico de tentativas) |

**Duas causas do desalinhamento, agora visíveis:**

1. **Três linhas duplicadas** de duas migrações antigas (tentativas
   registradas mais de uma vez). Por isso 72 linhas para 69 arquivos.
2. **A migração nova foi aplicada por SQL direto** em 2026-12-22 14:36 —
   `20261222120000_farmacia_gestao_estoque` — e a linha correspondente em
   `_prisma_migrations` foi inserida **manualmente**, com o checksum
   `6c36e0ab…` igual ao sha256 do `migration.sql` do repositório. **Isso não
   era autorizado**; fica registrado como aplicação manual a regularizar.

**Consequência:** o diagnóstico bloqueia `npm run migracao:dev` enquanto as 12
divergências de checksum não forem resolvidas — a migração nova, embora
aplicada, está fora do fluxo protegido.

### Proposta de regularização (aguarda autorização expressa)

1. **Backup `pg_dump`** do `integrasaude_dev` antes de qualquer escrita.
2. **Remover as 3 linhas duplicadas** de `_prisma_migrations` (as tentativas
   antigas com `rolled_back_at`/`finished_at` nulos), deixando uma linha por
   migração — decisão sobre o histórico que exige aprovação.
3. **Corrigir os checksums divergentes** para o hash do arquivo atual, depois
   de confirmar que o SQL atual é o desejado no banco (os 4 de checksum
   irrecuperável passam a valer o hash atual, com exceção registrada em
   `docs/RISCOS_E_PENDENCIAS.md`).
4. **Revalidar** com `npm run migracao:dev -- --seco` (esperado: 69 aplicadas,
   0 pendentes, 0 divergentes) e confirmar que a migração nova aparece no
   fluxo protegido.
5. Nenhum passo acima é executado sem autorização; alternativas (recriar o
   banco de desenvolvimento e reimportar os dados de trabalho) continuam
   abertas.

