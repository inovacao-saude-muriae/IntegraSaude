// src/app/camara-tecnica/processos-administrativos/rota/actions.js
"use server";

// ═══════════════════════════════════════════════════════════════════════════
// ROTA — Processos Administrativos (Câmara Técnica)
//
// Tabelas próprias (rota_processos / rota_insumos). O paciente é sempre a
// Pessoa Central (FK por CPF). Nada aqui toca processos judiciais, medicamentos
// ou dispensações da Farmácia Judicial.
//
// RBAC: toda operação passa por requirePermissao(PROCESSOS, "rota", ação) —
// fail-closed. Auditoria: CRIAR / EDITAR / EXPORTAR em audit_logs.
// ═══════════════════════════════════════════════════════════════════════════

import { requirePermissao } from "@/lib/auth";
import { MODULOS } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { registrarAuditoria } from "@/lib/audit";
import { exigirPessoaAptaParaVinculo } from "@/lib/situacaoPessoaGuard";
import { DEMANDAS_ROTA, ENTREGAS_ROTA, LETRAS_ROTA } from "./constantes";

const FUNCIONALIDADE = "rota";
const MODULO_AUDITORIA = "PROCESSOS";
const PAGINA_TAMANHO = 100;

const serialize = (data) => JSON.parse(JSON.stringify(data));

function falha(mensagem, status = 400) {
  const erro = new Error(mensagem);
  erro.status = status;
  return erro;
}

// Erro devolvido ao cliente: SEMPRE { success, error, status }.
//   • autorização (401/403) → mensagem do guard, como veio;
//   • validação (400) / conflito (409) / não encontrado (404) → mensagem de negócio;
//   • falha interna (500) → mensagem genérica, sem detalhe do servidor no corpo.
function responder(erro, mensagemPadrao = "Erro ao processar a solicitação.") {
  const status = Number(erro?.status) || 500;
  if (status >= 500) {
    console.error("[Rota] erro:", erro);
    return { success: false, error: mensagemPadrao, status };
  }
  return { success: false, error: erro?.message || mensagemPadrao, status };
}

function exigirTexto(valor, campo, max) {
  const t = String(valor ?? "").trim();
  if (!t) throw falha(`Informe ${campo}.`);
  if (max && t.length > max) throw falha(`${campo} deve ter até ${max} caracteres.`);
  return t;
}

function normalizarInsumos(lista) {
  const itens = (Array.isArray(lista) ? lista : [])
    .map((i) => ({
      nome: String(i?.nome ?? "").trim(),
      quantidade: Number(i?.quantidade),
    }))
    .filter((i) => i.nome || Number.isFinite(i.quantidade));

  if (!itens.length) throw falha("Informe ao menos um insumo.");

  const vistos = new Set();
  return itens.map((item, indice) => {
    if (!item.nome) throw falha(`Informe o nome do insumo ${indice + 1}.`);
    if (item.nome.length > 150)
      throw falha(`O nome do insumo ${indice + 1} deve ter até 150 caracteres.`);
    if (!Number.isInteger(item.quantidade) || item.quantidade <= 0)
      throw falha(`A quantidade do insumo ${indice + 1} deve ser maior que zero.`);
    const chave = item.nome.toLowerCase();
    if (vistos.has(chave)) throw falha(`O insumo "${item.nome}" está repetido.`);
    vistos.add(chave);
    return item;
  });
}

// ── Pasta do módulo: Pessoa Central → PastaRota → registros ────────────────
// A pasta pertence à PESSOA DENTRO da Rota: uma por CPF, um único titular por
// número. O número é independente dos outros módulos e nunca é transferido de
// titular. A validação roda dentro da transação, sob advisory lock do número,
// para que dois cadastros simultâneos não passem juntos pela checagem.
function chaveDaPasta(numero) {
  let h = 0;
  for (const ch of String(numero)) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0;
  return h;
}

// ROT-3 — mesma pessoa + mesmo número de processo é duplicidade. O número é
// normalizado (trim + espaços colapsados) em `validarDados`; o lock serializa
// dois cadastros simultâneos do mesmo par antes da checagem.
// ROT-3 — normalização ÚNICA do número de processo, a mesma do índice
// `uq_rota_processo_pessoa_numero`: trim + sequências de espaços colapsados.
// Só o espaço ASCII é colapsado (o `\s` do JS também pegaria NBSP, que o
// `\s` do PostgreSQL NÃO pega) — assim JS e banco concordam exatamente.
// Maiúsculas e minúsculas são DIFERENTES (regra atual).
function normalizarNumeroProcesso(valor) {
  return String(valor ?? "")
    .trim()
    .replace(/[ \t\n\r\f\v]+/g, " ");
}

function chaveDoProcesso(cpf, numeroProcesso) {
  let h = 0;
  for (const ch of `${cpf}|${numeroProcesso}`) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0;
  return h;
}

async function conferirProcessoDuplicado(tx, { cpf, numeroProcesso, ignorarId = null }) {
  const repetido = await tx.rotaProcesso.findFirst({
    where: { pessoaCpf: cpf, numeroProcesso },
    select: { id: true },
  });
  if (repetido && repetido.id !== ignorarId) {
    throw falha(
      `Esta pessoa já possui o processo ${numeroProcesso} na Rota dos Processos ` +
        "Administrativos. O mesmo número não pode ser cadastrado duas vezes para o " +
        "mesmo paciente.",
      409,
    );
  }
}

async function resolverPasta(tx, numeroPastaInformado, cpf, { criadoPor } = {}) {
  const informado = exigirTexto(numeroPastaInformado, "o número da pasta", 50);

  const daPessoa = await tx.pastaRota.findUnique({
    where: { pessoaCpf: cpf },
    select: { id: true, numero: true },
  });

  if (daPessoa) {
    // Já tem pasta: outro número é conflito — a pasta da pessoa não muda pelo
    // registro, e a pessoa não pode ganhar uma segunda pasta.
    if (informado && informado !== daPessoa.numero) {
      throw falha(
        `Esta pessoa já possui a pasta ${daPessoa.numero} na Rota dos Processos ` +
          "Administrativos. Cada pessoa tem uma única pasta neste módulo e o " +
          "número não pode ser alterado pelo registro.",
        409,
      );
    }
    return daPessoa;
  }

  const daPasta = await tx.pastaRota.findUnique({
    where: { numero: informado },
    select: { id: true, numero: true, pessoaCpf: true },
  });
  if (daPasta && daPasta.pessoaCpf !== cpf) {
    throw falha(
      `A pasta ${informado} já está vinculada a outro paciente na Rota dos ` +
        "Processos Administrativos. Cada número de pasta pertence a um único " +
        "paciente e não pode ser transferido.",
      409,
    );
  }
  if (daPasta) return daPasta;

  return tx.pastaRota.create({
    data: { numero: informado, pessoaCpf: cpf, criadoPor: criadoPor ?? null },
    select: { id: true, numero: true },
  });
}

function validarDados(dados) {
  // O CPF vem do registro selecionado na Pessoa Central: guardado como veio
  // (inclusive CPF provisório "T…"), sem reformatar nem arredondar.
  const cpf = String(dados?.pessoaCpf ?? "").trim();
  if (!cpf) throw falha("Selecione o paciente.");

  const demanda = String(dados?.demanda || "").trim().toUpperCase();
  if (!DEMANDAS_ROTA.some((d) => d.valor === demanda))
    throw falha("Selecione a demanda (Administrativo ou Judicial).");

  const entregaDias = Number(dados?.entregaDias);
  if (!Number.isInteger(entregaDias) || entregaDias < 1 || entregaDias > 20)
    throw falha("Selecione a entrega em dias úteis (1 a 20).");

  const rota = String(dados?.rota || "").trim().toUpperCase();
  if (!LETRAS_ROTA.includes(rota)) throw falha("Selecione a rota (A a Z).");

  return {
    cpf,
    // ROT-3: normaliza antes de gravar/conferir — trim e espaços colapsados
    // (o índice UNIQUE do banco usa a mesma expressão).
    numeroProcesso: normalizarNumeroProcesso(
      exigirTexto(dados?.numeroProcesso, "o número do processo", 100),
    ),
    numeroPasta: exigirTexto(dados?.numeroPasta, "o número da pasta", 50),
    demanda,
    diagnostico: exigirTexto(dados?.diagnostico, "o diagnóstico", 500),
    entregaDias,
    rota,
    bairro: String(dados?.bairro ?? "").trim().slice(0, 120),
    insumos: normalizarInsumos(dados?.insumos),
  };
}

// ── Pacientes (Pessoa Central) ──────────────────────────────────────────────

/** Busca de pacientes: mesma fonte usada pelo container da Farmácia Judicial. */
export async function buscarPacientesRota(termo) {
  // ROT-2: a busca devolve dados pessoais e exige a funcionalidade `rota`.
  // A autorização fica FORA do try: negativa é negativa, não lista vazia.
  try {
    await requirePermissao(MODULOS.PROCESSOS, FUNCIONALIDADE, "visualizar");
  } catch (erro) {
    return responder(erro, "Não foi possível realizar a busca de pacientes.");
  }

  const t = String(termo || "").trim();
  if (t.length < 1) return [];
  const like = `%${t}%`;
  // CPF: só dígitos; sem dígitos, o termo não filtra por CPF (nada de 0x00 no SQL).
  // Somente o CPF digitado pelo usuário é comparado com o CPF da pessoa: o
  // termo do nome NÃO entra na comparação de CPF (evita casar por CNS/números).
  const digitos = t.replace(/\D/g, "");
  const likeCpf = digitos && /^[\d.\-\s]+$/.test(t) ? `%${digitos}%` : "%";
  // Somente os campos que o formulário de Rota consome (Identificação do
  // Paciente + bairro do endereço atual). Nada além disso sai desta consulta.
  try {
    const rows = await prisma.$queryRaw`
      SELECT
        p.cpf AS cpf,
        p.cns AS cns,
        p.nome_completo AS "nomeCompleto",
        p.situacao AS situacao,
        p.sexo AS sexo,
        TO_CHAR(p.data_nascimento, 'YYYY-MM-DD') AS "dataNascimento",
        p.nome_mae AS "nomeMae",
        p.telefone AS telefone,
        u.nome AS "ubsReferencia",
        e.logradouro AS logradouro,
        e.numero AS numero,
        e.complemento AS complemento,
        e.bairro AS bairro,
        e.cidade AS cidade,
        e.uf AS uf,
        e.cep AS cep
      FROM public.pessoa p
      LEFT JOIN public.pessoa_endereco e ON p.cpf = e.pessoa_cpf AND e.endereco_atual = true
      LEFT JOIN public.regula_ubs u ON p.ubs_referencia_id = u.id
      WHERE p.nome_completo ILIKE ${like}
         OR REPLACE(REPLACE(REPLACE(p.cpf,'.',''),'-',''),' ','') ILIKE ${likeCpf}
      ORDER BY p.nome_completo ASC
      LIMIT 30
    `;
    return serialize(rows);
  } catch (erro) {
    // Falha interna: não devolve detalhe do banco ao cliente.
    console.error("[Rota] erro na busca de pacientes:", erro);
    return { success: false, error: "Não foi possível realizar a busca de pacientes.", status: 500 };
  }
}

/** Pasta vigente da pessoa NESTE módulo (rota_pastas). */
export async function obterPastaRota(cpfBruto) {
  try {
    await requirePermissao(MODULOS.PROCESSOS, FUNCIONALIDADE, "visualizar");
    const cpf = String(cpfBruto ?? "").trim();
    if (!cpf) return { success: true, numeroPasta: "" };
    const pasta = await prisma.pastaRota.findUnique({
      where: { pessoaCpf: cpf },
      select: { numero: true },
    });
    return { success: true, numeroPasta: pasta?.numero || "" };
  } catch (error) {
    return responder(error, "Erro ao consultar a pasta.");
  }
}

// ── Cadastro / edição ───────────────────────────────────────────────────────

export async function salvarRota(dados) {
  try {
    const user = await requirePermissao(
      MODULOS.PROCESSOS,
      FUNCIONALIDADE,
      dados?.id ? "editar" : "criar",
    );
    const info = validarDados(dados);
    const id = Number(dados?.id) || null;

    const pessoa = await prisma.pessoa.findUnique({
      where: { cpf: info.cpf },
      select: { cpf: true, nomeCompleto: true, situacao: true },
    });
    if (!pessoa) throw falha("Paciente não encontrado no cadastro central.", 404);

    // ROT-1 — a regra central de vínculo (Pessoa Central) vale em dois casos:
    //   • criação: sempre;
    //   • edição: SÓ quando o paciente vinculado muda de titular.
    // Editar um registro cujo titular já é uma pessoa falecida/inativa/unificada
    // continua legítimo (histórico consultável e editável) — a regra não pode
    // impedir isso. A decisão é sempre da função única da Pessoa Central.
    const atualTitular = id
      ? await prisma.rotaProcesso.findUnique({
          where: { id },
          select: { pessoaCpf: true, pessoa: { select: { nomeCompleto: true } } },
        })
      : null;
    if (id && !atualTitular) throw falha("Registro de Rota não encontrado.", 404);
    const trocouTitular = Boolean(id) && atualTitular.pessoaCpf !== info.cpf;
    if (!id || trocouTitular) {
      // Recusa de negócio (4xx) — NUNCA 500: a mensagem vem da função única da
      // Pessoa Central e não é detalhe interno do servidor.
      try {
        await exigirPessoaAptaParaVinculo(info.cpf);
      } catch (erro) {
        throw falha(erro?.message || "Pessoa não está apta para novos vínculos.", 400);
      }
    }

    const salvo = await prisma.$transaction(async (tx) => {
      // Serializa cadastros simultâneos do MESMO número de pasta.
      await tx.$executeRaw`
        SELECT pg_advisory_xact_lock(${chaveDaPasta(info.numeroPasta)}::bigint)
      `;
      // Serializa também o par (pessoa, processo): dois cadastros simultâneos
      // do mesmo par não passam juntos pela checagem de duplicidade.
      await tx.$executeRaw`
        SELECT pg_advisory_xact_lock(${chaveDoProcesso(info.cpf, info.numeroProcesso)}::bigint)
      `;
      const pasta = await resolverPasta(tx, info.numeroPasta, info.cpf, {
        criadoPor: user.id,
      });
      await conferirProcessoDuplicado(tx, {
        cpf: info.cpf,
        numeroProcesso: info.numeroProcesso,
        ignorarId: id,
      });

      if (id) {
        const atual = await tx.rotaProcesso.findUnique({
          where: { id },
          include: { insumos: true },
        });
        if (!atual) throw falha("Registro de Rota não encontrado.", 404);

        // ROT-4 — troca de titular: exige confirmação explícita (paridade com
        // os Processos Judiciais). A pasta ANTERIOR não é excluída.
        const trocouTitularNaTransacao = atual.pessoaCpf !== info.cpf;
        if (trocouTitularNaTransacao && dados?.confirmarTrocaPaciente !== true) {
          throw falha(
            "A troca do paciente vinculado precisa ser confirmada explicitamente.",
            409,
          );
        }
        const pastaAnterior = atual.pastaId
          ? await tx.pastaRota.findUnique({
              where: { id: atual.pastaId },
              select: { numero: true },
            })
          : null;

        const registro = await tx.rotaProcesso.update({
          where: { id },
          data: {
            pessoaCpf: info.cpf,
            numeroProcesso: info.numeroProcesso,
            numeroPasta: pasta.numero,
            pastaId: pasta.id,
            demanda: info.demanda,
            diagnostico: info.diagnostico,
            entregaDias: info.entregaDias,
            rota: info.rota,
            bairro: info.bairro,
            atualizadoPor: user.id,
          },
        });

        // Insumos: reescreve a lista do registro dentro da MESMA transação.
        await tx.rotaInsumo.deleteMany({ where: { rotaId: id } });
        await tx.rotaInsumo.createMany({
          data: info.insumos.map((i) => ({ rotaId: id, ...i })),
        });
        return { registro, pastaAnterior: pastaAnterior?.numero || atual.numeroPasta || null };
      }

      const registro = await tx.rotaProcesso.create({
        data: {
          pessoaCpf: info.cpf,
          numeroProcesso: info.numeroProcesso,
          numeroPasta: pasta.numero,
          pastaId: pasta.id,
          demanda: info.demanda,
          diagnostico: info.diagnostico,
          entregaDias: info.entregaDias,
          rota: info.rota,
          bairro: info.bairro,
          criadoPor: user.id,
          atualizadoPor: user.id,
        },
      });
      await tx.rotaInsumo.createMany({
        data: info.insumos.map((i) => ({ rotaId: registro.id, ...i })),
      });
      return { registro, pastaAnterior: null };
    });

    await registrarAuditoria({
      user,
      acao: id ? "EDITAR" : "CRIAR",
      modulo: MODULO_AUDITORIA,
      entidade: "RotaProcesso",
      entidadeId: String(salvo.registro.id),
      descricao:
        `Rota ${info.rota} — processo ${info.numeroProcesso} / pasta ${info.numeroPasta}` +
        ` para ${pessoa.nomeCompleto} (${info.insumos.length} insumo(s))`,
      detalhes: {
        numeroProcesso: info.numeroProcesso,
        numeroPasta: info.numeroPasta,
        demanda: info.demanda,
        entregaDias: info.entregaDias,
        rota: info.rota,
        bairro: info.bairro,
        pacienteCpf: info.cpf,
        ...(trocouTitular
          ? {
              pacienteCpfAnterior: atualTitular.pessoaCpf,
              pacienteNomeAnterior: atualTitular.pessoa?.nomeCompleto || null,
              pastaAnterior: salvo.pastaAnterior,
              numeroPastaAnterior: salvo.pastaAnterior,
              responsavelCpf: user.id,
            }
          : {}),
        insumos: info.insumos.map((i) => `${i.nome} (${i.quantidade})`),
      },
    });

    return { success: true, id: salvo.registro.id };
  } catch (error) {
    return responder(error, "Erro ao salvar o registro.");
  }
}

// ── Consulta ────────────────────────────────────────────────────────────────

function condicoesRota(filtros = {}) {
  const condicoes = [];
  const paciente = String(filtros.paciente || "").trim();
  if (paciente) {
    const like = `%${paciente}%`;
    const digitos = paciente.replace(/\D/g, "");
    condicoes.push(Prisma.sql`(
      p.nome_completo ILIKE ${like}
      ${
        digitos
          ? Prisma.sql`OR REPLACE(REPLACE(REPLACE(p.cpf,'.',''),'-',''),' ','') ILIKE ${`%${digitos}%`}`
          : Prisma.sql``
      }
    )`);
  }
  const processo = String(filtros.numeroProcesso || "").trim();
  if (processo) condicoes.push(Prisma.sql`r.numero_processo ILIKE ${`%${processo}%`}`);

  const pasta = String(filtros.numeroPasta || "").trim();
  if (pasta)
    condicoes.push(
      Prisma.sql`COALESCE(pa.numero, r.numero_pasta) ILIKE ${`%${pasta}%`}`,
    );

  const demanda = String(filtros.demanda || "").trim().toUpperCase();
  if (demanda && demanda !== "TODOS") condicoes.push(Prisma.sql`r.demanda = ${demanda}`);

  const diagnostico = String(filtros.diagnostico || "").trim();
  if (diagnostico) condicoes.push(Prisma.sql`r.diagnostico ILIKE ${`%${diagnostico}%`}`);

  const entrega = Number(filtros.entregaDias);
  if (Number.isInteger(entrega) && entrega >= 1 && entrega <= 20)
    condicoes.push(Prisma.sql`r.entrega_dias = ${entrega}`);

  const rota = String(filtros.rota || "").trim().toUpperCase();
  if (rota && LETRAS_ROTA.includes(rota)) condicoes.push(Prisma.sql`r.rota = ${rota}`);

  const bairro = String(filtros.bairro || "").trim();
  if (bairro) condicoes.push(Prisma.sql`r.bairro ILIKE ${`%${bairro}%`}`);

  const insumo = String(filtros.insumo || "").trim();
  if (insumo) {
    condicoes.push(Prisma.sql`EXISTS (
      SELECT 1 FROM public.rota_insumos ri
      WHERE ri.rota_id = r.id AND ri.nome ILIKE ${`%${insumo}%`}
    )`);
  }

  const inicio = String(filtros.dataInicio || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(inicio))
    condicoes.push(Prisma.sql`r.created_at >= ${inicio}::date`);

  const fim = String(filtros.dataFim || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(fim))
    condicoes.push(Prisma.sql`r.created_at < (${fim}::date + INTERVAL '1 day')`);

  return condicoes.length ? Prisma.join(condicoes, " AND ") : Prisma.sql`TRUE`;
}

/** Lista paginada (100 por página). Sem filtros, devolve todos. */
export async function listarRotas(filtros = {}) {
  try {
    await requirePermissao(MODULOS.PROCESSOS, FUNCIONALIDADE, "visualizar");
    const condicao = condicoesRota(filtros);
    const tamanho = PAGINA_TAMANHO;
    const pagina = Math.max(1, Number(filtros.pagina) || 1);
    const offset = (pagina - 1) * tamanho;

    const contagem = await prisma.$queryRaw`
      SELECT COUNT(*)::int AS total
      FROM public.rota_processos r
      JOIN public.pessoa p ON p.cpf = r.pessoa_cpf
      LEFT JOIN public.rota_pastas pa ON pa.id = r.pasta_id
      WHERE ${condicao}
    `;
    const total = Number(serialize(contagem)[0]?.total || 0);

    const rows = await prisma.$queryRaw`
      SELECT
        r.id,
        p.nome_completo AS "pacienteNome",
        p.cpf,
        r.numero_processo AS "numeroProcesso",
        COALESCE(pa.numero, r.numero_pasta) AS "numeroPasta",
        r.demanda,
        r.diagnostico,
        r.entrega_dias AS "entregaDias",
        r.rota,
        r.bairro,
        (SELECT COUNT(*)::int FROM public.rota_insumos ri WHERE ri.rota_id = r.id) AS "totalInsumos",
        TO_CHAR(r.created_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS "dataCadastro",
        TO_CHAR(r.updated_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS "dataAtualizacao"
      FROM public.rota_processos r
      JOIN public.pessoa p ON p.cpf = r.pessoa_cpf
      LEFT JOIN public.rota_pastas pa ON pa.id = r.pasta_id
      WHERE ${condicao}
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT ${tamanho} OFFSET ${offset}
    `;

    return {
      success: true,
      registros: serialize(rows),
      total,
      pagina,
      tamanho,
      totalPaginas: Math.max(1, Math.ceil(total / tamanho)),
    };
  } catch (error) {
    return {
      ...responder(error, "Erro ao consultar os registros."),
      registros: [],
      total: 0,
      pagina: 1,
      tamanho: PAGINA_TAMANHO,
      totalPaginas: 1,
    };
  }
}

/** Detalhe completo (visualização e edição). */
export async function obterRota(id) {
  try {
    await requirePermissao(MODULOS.PROCESSOS, FUNCIONALIDADE, "visualizar");
    const registroId = Number(id);
    if (!registroId) throw falha("Registro não informado.");

    const rows = await prisma.$queryRaw`
      SELECT
        r.id,
        r.pessoa_cpf AS "pessoaCpf",
        p.nome_completo AS "pacienteNome",
        p.cpf,
        p.situacao,
        e.bairro AS "bairroCentral",
        r.numero_processo AS "numeroProcesso",
        COALESCE(pa.numero, r.numero_pasta) AS "numeroPasta",
        r.demanda,
        r.diagnostico,
        r.entrega_dias AS "entregaDias",
        r.rota,
        r.bairro,
        TO_CHAR(r.created_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY') AS "dataCadastro",
        TO_CHAR(r.created_at AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI') AS "horaCadastro",
        TO_CHAR(r.updated_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY') AS "dataAtualizacao",
        u.nome AS "criadoPorNome"
      FROM public.rota_processos r
      JOIN public.pessoa p ON p.cpf = r.pessoa_cpf
      LEFT JOIN public.rota_pastas pa ON pa.id = r.pasta_id
      LEFT JOIN public.pessoa_endereco e ON e.pessoa_cpf = p.cpf AND e.endereco_atual = true
      LEFT JOIN public.users u ON u.cpf = r.criado_por
      WHERE r.id = ${registroId}
    `;
    const registro = serialize(rows)[0];
    if (!registro) throw falha("Registro de Rota não encontrado.", 404);

    const insumos = serialize(
      await prisma.$queryRaw`
        SELECT id, nome, quantidade FROM public.rota_insumos
        WHERE rota_id = ${registroId} ORDER BY id ASC
      `,
    );

    return { success: true, registro: { ...registro, insumos } };
  } catch (error) {
    return responder(error, "Erro ao carregar o registro.");
  }
}

// ── Exportação (respeita os filtros, sem paginação) ─────────────────────────

export async function dadosExportacaoRota(filtros = {}) {
  try {
    await requirePermissao(MODULOS.PROCESSOS, FUNCIONALIDADE, "exportar");
    const condicao = condicoesRota(filtros);

    const registros = serialize(
      await prisma.$queryRaw`
        SELECT
          r.id,
          p.nome_completo AS "pacienteNome",
          p.cpf,
          r.numero_processo AS "numeroProcesso",
          COALESCE(pa.numero, r.numero_pasta) AS "numeroPasta",
          r.demanda,
          r.diagnostico,
          r.entrega_dias AS "entregaDias",
          r.rota,
          r.bairro,
          (SELECT COUNT(*)::int FROM public.rota_insumos ri WHERE ri.rota_id = r.id) AS "totalInsumos",
          TO_CHAR(r.created_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY') AS "dataCadastro",
          TO_CHAR(r.updated_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY') AS "dataAtualizacao"
        FROM public.rota_processos r
        JOIN public.pessoa p ON p.cpf = r.pessoa_cpf
        LEFT JOIN public.rota_pastas pa ON pa.id = r.pasta_id
        WHERE ${condicao}
        ORDER BY r.created_at DESC, r.id DESC
      `,
    );

    const insumos = serialize(
      await prisma.$queryRaw`
        SELECT
          r.id AS "rotaId",
          p.nome_completo AS "pacienteNome",
          p.cpf,
          r.numero_processo AS "numeroProcesso",
          COALESCE(pa.numero, r.numero_pasta) AS "numeroPasta",
          r.demanda,
          r.rota,
          r.bairro,
          ri.nome AS "insumoNome",
          ri.quantidade
        FROM public.rota_processos r
        JOIN public.pessoa p ON p.cpf = r.pessoa_cpf
        JOIN public.rota_insumos ri ON ri.rota_id = r.id
        LEFT JOIN public.rota_pastas pa ON pa.id = r.pasta_id
        WHERE ${condicao}
        ORDER BY r.created_at DESC, r.id DESC, ri.id ASC
      `,
    );

    await registrarAuditoria({
      acao: "EXPORTAR",
      modulo: MODULO_AUDITORIA,
      entidade: "RotaProcesso",
      descricao: `Exportação Excel de Rota — ${registros.length} registro(s) e ${insumos.length} insumo(s)`,
      detalhes: { filtros, totalRegistros: registros.length, totalInsumos: insumos.length },
    });

    return { success: true, registros, insumos };
  } catch (error) {
    return responder(error, "Erro ao exportar os registros.");
  }
}

/** Contagem para a página inicial (nada carrega sem ação de consulta). */
export async function resumoRota() {
  // ROT-5: a contagem é dado do módulo — exige a funcionalidade `rota`
  // (visualizar), e não apenas o vínculo com PROCESSOS.
  try {
    await requirePermissao(MODULOS.PROCESSOS, FUNCIONALIDADE, "visualizar");
    return { success: true, total: await prisma.rotaProcesso.count() };
  } catch (error) {
    return responder(error, "Erro ao carregar o resumo.");
  }
}

/**
 * Opções do filtro Bairro da consulta: os bairros do cadastro central das
 * pessoas que têm registro de Rota (endereço atual), em ordem alfabética.
 */
export async function obterBairrosRota() {
  try {
    await requirePermissao(MODULOS.PROCESSOS, FUNCIONALIDADE, "visualizar");
    const linhas = await prisma.$queryRaw(Prisma.sql`
      SELECT DISTINCT btrim(pe.bairro) AS valor
        FROM public.rota_processos r
        JOIN public.pessoa_endereco pe ON pe.pessoa_cpf = r.pessoa_cpf
       WHERE pe.endereco_atual IS TRUE AND btrim(COALESCE(pe.bairro, '')) <> ''
       ORDER BY 1`);
    return { success: true, bairros: linhas.map((l) => l.valor) };
  } catch (error) {
    return { ...responder(error, "Erro ao carregar os bairros."), bairros: [] };
  }
}
