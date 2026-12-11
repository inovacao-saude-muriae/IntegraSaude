# MAPA_DO_BANCO

Mapa do PostgreSQL do IntegraSaúde. Fonte: `prisma/schema.prisma` (49 modelos, 6 enums) e `prisma/migrations/` (48 migrações). A seção §5 (PKs e FKs) foi **gerada a partir do `schema.prisma`**; as demais foram conferidas contra o schema e as migrações. O banco de desenvolvimento tem as mesmas 49 tabelas, mais `_prisma_migrations`.

Banco: `integrasaude`. Fuso: colunas de data/hora em `timestamptz(6)`. Migrações são a fonte da verdade para instalação nova.

## 1. Enums

| Enum | Valores | Uso |
|---|---|---|
| `SituacaoCadastral` | ATIVO, INATIVO, FALECIDO | `pessoa.situacao` |
| `TipoConta` | PESSOA, TECNICA | `users.tipo_conta` |
| `ModuloAcesso` | REGULACAO, FARMACIA, PROCESSOS, JUNTA, CCZ, GESTAO | `user_acessos.modulo` |
| `PerfilModulo` | ADMINISTRADOR, SUPERVISOR, OPERADOR, CONSULTA, AUDITOR | `user_acessos.perfil` |
| `EscopoServico` | TODOS, ESPECIFICOS, NENHUM | `user_acessos.escopo` |
| `NivelAcesso` | ADMIN, OPERADOR | `user_acessos.nivel` (legado, convive com perfil) |
| `ServicoJunta` | CAEE, APAE, AMBULATORIO, ESPECIALIDADES | `user_acessos.servico_junta` (legado) |

## 2. Objetos SQL fora do Prisma (criados em migrações)

| Objeto | Migração | Função |
|---|---|---|
| Sequência `seq_cpf_provisorio` e função `gerar_cpf_provisorio()` | `20261108120000_empi_unificacao_pessoa` | gera CPF provisório `T` + 10 dígitos para pessoa sem CPF |
| Função `fn_pessoa_situacao_ativo()` + trigger `trg_pessoa_situacao_ativo` | `20261118120000_pessoa_situacao_cadastral` | mantém `pessoa.ativo` como espelho de `situacao = 'ATIVO'` |
| CHECK `users_cpf_por_tipo` | `20261128130000_admin_tecnico_login_institucional` | PESSOA exige CPF; TECNICA não pode ter CPF |

## 3. Tabelas por finalidade

**Usuários e permissões**
- `users` — contas de acesso (`id` interno, `login` de autenticação, `cpf` opcional, `tipo_conta`, `ativo`, `primeiro_acesso`, hash bcrypt).
- `user_sessions` — sessões JWT registradas (validade real no banco, 8 h).
- `user_acessos` — vínculo usuário × módulo: `perfil`, `escopo`, `servicos[]` (ids), `permissoes[]` e `removidas[]` (`funcionalidade:permissao`), `ativo`, `atualizado_por/em`. Único por `(user_cpf, modulo, nivel, servico_junta)`.

**Auditoria**
- `audit_logs` — trilha geral (usuário, `user_login`, ação, módulo, entidade, `detalhes` JSON, IP). **Sem FK** (histórico preservado se o usuário mudar/for removido).
- `auditoria_unificacoes` — unificação de Pessoas, com snapshot anterior.
- `regula_pedidos_historico` — histórico dos pedidos de exame.

**Pessoa Central** — `pessoa`, `pessoa_endereco`.

**Regulação** — `regula_tipo_exame`, `regula_procedimentos`, `regula_medicos`, `regula_ubs`, `regula_pedidos_exames`, `regula_pedidos_historico`, `regula_cotas_financeiras`, `regula_planejamento_cidade`.

**Farmácia Judicial** — `farmacia_pacientes`, `farmacia_medicamentos`, `farmacia_lotes_medicamentos`, `farmacia_ajustes_estoque`, `farmacia_tratamentos_pacientes`, `farmacia_dispensacoes_medicamentos`.

**Processos (Câmara Técnica)** — `processos_judiciais`, `processos_bloqueios`, `processos_especialidades`, `processos_procedimentos`, `processos_especialidade_procedimento` (N:N), `rota_processos`, `rota_insumos`.

**Junta Reguladora** — `junta_servicos`, `junta_especialidades`, `junta_pacientes`, `junta_paciente_servicos` (N:N), `junta_atendimentos`, `junta_agendamentos`.

**CCZ** — `ccz_tutores`, `ccz_animais`, `ccz_procedimentos`, `ccz_termos_internacao`, `ccz_denuncias`, `ccz_leishmaniose` (+ `_equipe`, `_veterinarios`), `ccz_fiscalizacoes` (+ `_equipe`, `_veterinarios`), `ccz_esporotricose` (+ `_visitas`, `_relatorios`), `ccz_fichas_grs`.

## 4. Relacionamentos entre módulos

```
users ──< user_sessions        users ──< user_acessos
                         pessoa  (Pessoa Central)
   ├──< regula_pedidos_exames  >── regula_procedimentos >── regula_tipo_exame
   │                            ├── regula_medicos (solicitante/responsável)  └── regula_ubs
   ├──< farmacia_pacientes ──< farmacia_tratamentos / dispensações >── farmacia_medicamentos ──< lotes/ajustes
   ├──< junta_pacientes ──< junta_paciente_servicos >── junta_servicos ──< junta_especialidades
   ├──< processos_judiciais ──< processos_bloqueios ; >── processos_especialidades ⇄ processos_procedimentos
   ├──< rota_processos ──< rota_insumos
   └──< ccz_tutores ──< ccz_animais ──< fichas CCZ (procedimentos, termos, denúncias,
                                        leishmaniose, fiscalizações, esporotricose, fichas GRS)
```

Pontos importantes:
- **Todos os módulos se ligam à `pessoa` por `cpf`** (`RESTRICT`): não se apaga Pessoa com vínculo.
- **Catálogos são independentes por módulo**: Regulação (`regula_*`), Junta (`junta_*`), Processos (`processos_*`). Nenhuma FK cruzada entre catálogos.
- `rota_insumos` **não** referencia estoque da Farmácia.
- Fichas do CCZ têm **snapshots** (campos copiados) de tutor/animal/profissional; não dependem do cadastro atual para o histórico.
- `ccz_animais.pessoa_cpf` referencia `ccz_tutores.pessoa_cpf` (`SET NULL`): animal pode ficar sem tutor.

## 5. Chaves primárias e estrangeiras (gerado do `schema.prisma`)

Formato: `coluna -> Modelo.campo [onDelete/onUpdate]`. "default" = padrão do Prisma (onDelete conforme opcionalidade). "NoAction" = sem ação referencial (a FK só barra).

### `users` (modelo User)
- PK: id
- FK: nenhuma

### `user_sessions` (modelo Session)
- PK: id
- FK: user_id -> User.id [Cascade]

### `pessoa` (modelo Pessoa)
- PK: cpf
- FK: ubs_referencia_id -> Ubs.id [default]
- FK: unificado_em_cpf -> Pessoa.cpf [Restrict/Cascade]
- FK: unificado_por_usuario_id -> User.id [SetNull/Cascade]

### `pessoa_endereco` (modelo Endereco)
- PK: id
- FK: pessoa_cpf -> Pessoa.cpf [Cascade/Cascade]

### `regula_tipo_exame` (modelo TipoExame)
- PK: id
- FK: nenhuma

### `regula_procedimentos` (modelo Procedimento)
- PK: id
- FK: tipo_exame_id -> TipoExame.id [NoAction/NoAction]

### `regula_medicos` (modelo Medico)
- PK: id
- FK: nenhuma

### `regula_ubs` (modelo Ubs)
- PK: id
- FK: nenhuma

### `regula_pedidos_exames` (modelo PedidoExame)
- PK: id
- FK: medico_responsavel_id -> Medico.id [NoAction/NoAction]
- FK: medico_solicitante_id -> Medico.id [NoAction/NoAction]
- FK: pessoa_cpf -> Pessoa.cpf [Restrict/Cascade]
- FK: procedimento_id -> Procedimento.id [NoAction/NoAction]
- FK: ubs_responsavel_id -> Ubs.id [NoAction/NoAction]

### `regula_cotas_financeiras` (modelo CotaFinanceira)
- PK: id
- FK: nenhuma

### `regula_planejamento_cidade` (modelo PlanejamentoCidade)
- PK: id
- FK: nenhuma

### `junta_servicos` (modelo Servico)
- PK: id
- FK: nenhuma

### `junta_especialidades` (modelo Especialidade)
- PK: id
- FK: servico_id -> Servico.id [Cascade]

### `farmacia_pacientes` (modelo PacienteFarmaciaJudicial)
- PK: numero_pasta
- FK: pessoa_cpf -> Pessoa.cpf [Restrict/Cascade]

### `farmacia_medicamentos` (modelo Medicamento)
- PK: id
- FK: nenhuma

### `farmacia_lotes_medicamentos` (modelo LoteMedicamento)
- PK: id
- FK: medicamento_id -> Medicamento.id [Cascade]

### `farmacia_ajustes_estoque` (modelo AjusteEstoque)
- PK: id
- FK: medicamento_id -> Medicamento.id [Cascade]

### `farmacia_tratamentos_pacientes` (modelo TratamentoPaciente)
- PK: id
- FK: medicamento_id -> Medicamento.id [Cascade]
- FK: paciente_pasta -> PacienteFarmaciaJudicial.numeroPasta [Cascade]

### `farmacia_dispensacoes_medicamentos` (modelo DispensacaoMedicamento)
- PK: id
- FK: lote_medicamento_id -> LoteMedicamento.id [Cascade]
- FK: paciente_pasta -> PacienteFarmaciaJudicial.numeroPasta [Cascade]

### `junta_pacientes` (modelo PacienteJunta)
- PK: id
- FK: pessoa_cpf -> Pessoa.cpf [Restrict/Cascade]

### `junta_paciente_servicos` (modelo PacienteJuntaServico)
- PK: paciente_junta_id, servico_id
- FK: paciente_junta_id -> PacienteJunta.id [Cascade]
- FK: servico_id -> Servico.id [Cascade]

### `junta_atendimentos` (modelo JuntaAtendimento)
- PK: id
- FK: paciente_junta_id -> PacienteJunta.id [Cascade]
- FK: servico_id -> Servico.id [Cascade]

### `junta_agendamentos` (modelo AgendamentoJunta)
- PK: id
- FK: paciente_junta_id -> PacienteJunta.id [Cascade]
- FK: servico_id -> Servico.id [Cascade]

### `ccz_tutores` (modelo Tutor)
- PK: pessoa_cpf
- FK: pessoa_cpf -> Pessoa.cpf [Restrict/Cascade]

### `ccz_animais` (modelo Animal)
- PK: id
- FK: pessoa_cpf -> Tutor.pessoaCpf [SetNull/Cascade]

### `ccz_procedimentos` (modelo CadastroProcedimento)
- PK: id
- FK: animal_id -> Animal.id [Cascade]

### `ccz_termos_internacao` (modelo TermoInternacao)
- PK: id
- FK: animal_id -> Animal.id [Cascade]
- FK: procedimento_id -> CadastroProcedimento.id [Cascade]

### `ccz_denuncias` (modelo DenunciaCaoAgressivo)
- PK: id
- FK: animal_id -> Animal.id [default]

### `ccz_leishmaniose` (modelo Leishmaniose)
- PK: id
- FK: animal_id -> Animal.id [Cascade]

### `ccz_leishmaniose_equipe` (modelo LeishmanioseEquipe)
- PK: id
- FK: leishmaniose_id -> Leishmaniose.id [Cascade]

### `ccz_leishmaniose_veterinarios` (modelo LeishmanioseVeterinario)
- PK: id
- FK: leishmaniose_id -> Leishmaniose.id [Cascade]

### `ccz_fiscalizacoes` (modelo FiscalizacaoCcz)
- PK: id
- FK: animal_id -> Animal.id [Cascade]

### `ccz_fiscalizacoes_equipe` (modelo FiscalizacaoCczEquipe)
- PK: id
- FK: fiscalizacao_id -> FiscalizacaoCcz.id [Cascade]

### `ccz_fiscalizacoes_veterinarios` (modelo FiscalizacaoCczVeterinario)
- PK: id
- FK: fiscalizacao_id -> FiscalizacaoCcz.id [Cascade]

### `ccz_esporotricose` (modelo Esporotricose)
- PK: id
- FK: animal_id -> Animal.id [default]

### `ccz_esporotricose_visitas` (modelo EsporotricoseVisita)
- PK: id
- FK: esporotricose_id -> Esporotricose.id [Cascade]

### `ccz_esporotricose_relatorios` (modelo EsporotricoseRelatorio)
- PK: id
- FK: visita_id -> EsporotricoseVisita.id [Cascade]

### `processos_pastas` (modelo PastaProcessoJudicial)
- PK: id
- Unique: numero (`uq_pasta_processo_numero`), pessoa_cpf (`uq_pasta_processo_pessoa`)
- FK: pessoa_cpf -> Pessoa.cpf [Restrict/Cascade]
- Pasta do paciente nos Processos Judiciais: um número por CPF, um titular por número.

### `processos_judiciais` (modelo ProcessoJudicial)
- PK: id
- FK: pessoa_cpf -> Pessoa.cpf [Restrict/Cascade]
- FK: pasta_id -> PastaProcessoJudicial.id [Restrict/Cascade] (pasta vigente; `numero_pasta` é espelho de compatibilidade)
- FK: especialidade_id -> ProcessoEspecialidade.id [SetNull/Cascade]
- FK: procedimento_id -> ProcessoProcedimento.id [SetNull/Cascade]

### `processos_especialidades` (modelo ProcessoEspecialidade)
- PK: id
- FK: nenhuma

### `processos_procedimentos` (modelo ProcessoProcedimento)
- PK: id
- FK: nenhuma

### `processos_especialidade_procedimento` (modelo ProcessoEspecialidadeProcedimento)
- PK: id
- FK: especialidade_id -> ProcessoEspecialidade.id [Cascade/Cascade]
- FK: procedimento_id -> ProcessoProcedimento.id [Cascade/Cascade]

### `processos_bloqueios` (modelo ProcessoBloqueio)
- PK: id
- FK: processo_id -> ProcessoJudicial.id [Restrict/Cascade]

### `user_acessos` (modelo UserAcesso)
- PK: id
- FK: user_cpf -> User.id [Cascade]

### `regula_pedidos_historico` (modelo PedidoExameHistorico)
- PK: id
- FK: nenhuma

### `audit_logs` (modelo AuditLog)
- PK: id
- FK: nenhuma

### `auditoria_unificacoes` (modelo AuditoriaUnificacao)
- PK: id
- FK: pessoa_principal_cpf -> Pessoa.cpf [Restrict/Cascade]
- FK: usuario_id -> User.id [SetNull/Cascade]

### `ccz_fichas_grs` (modelo FichaGrs)
- PK: id
- FK: animal_id -> Animal.id [Cascade]

### `rota_pastas` (modelo PastaRota)
- PK: id
- Unique: numero (`uq_pasta_rota_numero`), pessoa_cpf (`uq_pasta_rota_pessoa`)
- FK: pessoa_cpf -> Pessoa.cpf [Restrict/Cascade]
- Pasta do paciente na Rota (Processos Administrativos), independente dos outros módulos.

### `rota_processos` (modelo RotaProcesso)
- PK: id
- FK: pessoa_cpf -> Pessoa.cpf [Restrict/Cascade]
- FK: pasta_id -> PastaRota.id [Restrict/Cascade] (pasta vigente; `numero_pasta` é espelho de compatibilidade)

### `rota_insumos` (modelo RotaInsumo)
- PK: id
- FK: rota_id -> RotaProcesso.id [Cascade]
## 6. Dependências críticas

1. **`users.id` é alvo de FK** de `user_sessions.user_id` (Cascade), `user_acessos.user_cpf` (Cascade), `pessoa.unificado_por_usuario_id` e `auditoria_unificacoes.usuario_id` (SetNull). Todas com `ON UPDATE CASCADE`: trocar o `id` propaga (foi o mecanismo usado para converter a conta `00000000000` em `admin.sistema`).
2. Colunas `audit_logs.user_cpf`, `criado_por`, `atualizado_por` e semelhantes são **texto sem FK** que guardam `users.id`: renomear o id **não** atualiza o histórico (por desenho, o histórico mantém o identificador da época).
3. **`pessoa.cpf` é alvo de muitas FKs** com `ON UPDATE CASCADE`: a troca de CPF propaga; o limite é VARCHAR(11) (CPF provisório `T`+10 cabe).
4. O trigger `trg_pessoa_situacao_ativo` depende da coluna `pessoa.situacao`; migração que mexa nela deve preservá-lo.
5. `user_acessos.servicos` guarda ids de `junta_servicos` **como texto**: não há FK; inativar o serviço não quebra o vínculo.
6. `users.id`/`user_cpf`/`audit_logs.user_cpf` foram alargados para VARCHAR(50) pelas migrações `20261128130000` e `20261128130100`. Instalações novas as recebem na ordem da pasta.
7. A migração `20261109120000_baseline_alinhar_historico` alinha o histórico de bancos antigos; **não reordene nem apague migrações**.

## 7. Integridade e política de remoção

- Nunca `DELETE` em `pessoa` com vínculo; use `situacao`.
- Usuários **não são removidos**: `ativo = false` (e sessões apagadas).
- `audit_logs` e históricos são **append-only** por convenção da aplicação (não há trigger que os proteja; a proteção é de código — não os edite).
