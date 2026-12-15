"use server";

// ═══════════════════════════════════════════════════════════════════════════
// CCZ › ESPOROTRICOSE — CONSULTAS (somente leitura)
// ─────────────────────────────────────────────────────────────────────────
// Busca suspensa, consulta paginada, opções de filtro e leitura de um registro
// da tela "Consultar Esporotricose". Extraído de `actions.js` sem alterar
// implementação, assinatura, permissões, consultas SQL, filtros, paginação,
// ordenação, tratamento de datas, tratamento de erros nem estrutura dos
// retornos. Nenhuma função aqui grava.
// ═══════════════════════════════════════════════════════════════════════════

import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { requirePermissao } from "@/lib/auth";
import { MODULOS } from "@/lib/permissions";
import { dataDeCalendario } from "@/lib/datas/diaLocal";
import { dateParaYMD } from "./helpersCcz";

// ── CONSULTAR ESPOROTRICOSE (filtros + paginação no backend) ────────────────
const ESPORO_PAGINA_TAMANHO = 100;

// Padrão da Consulta de Leishmaniose: busca suspensa (nome/ID do animal,
// nome/CPF do tutor), período da visita, conclusão (Encerrado/Em andamento) e
// bairro do tutor (pessoa_endereco.endereco_atual). 100 por página, do mais
// recente para o mais antigo.
/**
 * Busca suspensa do campo "Buscar Registro" da consulta de Esporotricose:
 * devolve os últimos registros (ou os que casam com o termo) para a tabela
 * que abre ao clicar no campo.
 */
export async function buscarEsporotricoseConsulta(termo = "") {
  try {
    await requirePermissao(MODULOS.CCZ, "zoonoses", "visualizar");
    const termoLimpo = String(termo || "").trim();
    const digitos = termoLimpo.replace(/\D/g, "");

    const condicao = termoLimpo
      ? Prisma.sql`WHERE (
          a.nome ILIKE ${"%" + termoLimpo + "%"} OR
          e.animal_id ILIKE ${"%" + termoLimpo + "%"} OR
          p.nome_completo ILIKE ${"%" + termoLimpo + "%"} OR
          replace(replace(replace(COALESCE(p.cpf, ''), '.', ''), '-', ''), ' ', '') ILIKE ${"%" + digitos + "%"})`
      : Prisma.sql``;

    const linhas = await prisma.$queryRaw(Prisma.sql`
      SELECT e.id, e."dataVisita", e.animal_id, a.nome AS animal_nome, p.nome_completo AS tutor_nome
        FROM public.ccz_esporotricose e
        LEFT JOIN public.ccz_animais a ON a.id = e.animal_id
        LEFT JOIN public.ccz_tutores t ON t.pessoa_cpf = a.pessoa_cpf
        LEFT JOIN public.pessoa p ON p.cpf = COALESCE(t.pessoa_cpf, a.pessoa_cpf)
        ${condicao}
       ORDER BY e."dataVisita" DESC, e.created_at DESC
       LIMIT 8`);

    return {
      success: true,
      data: linhas.map((l) => ({
        id: l.id,
        animalId: l.animal_id || "",
        animalNome: l.animal_nome || "",
        tutorNome: l.tutor_nome || "",
        data:
          l.dataVisita instanceof Date
            ? l.dataVisita.toISOString().slice(0, 10)
            : String(l.dataVisita || "").slice(0, 10),
      })),
    };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message, data: [] };
    }
    console.error("Erro ao buscar esporotricose (CCZ):", error);
    return { success: false, error: "Erro ao buscar registros.", data: [] };
  }
}

export async function listarEsporotricoseConsulta(filtros = {}) {
  try {
    await requirePermissao(MODULOS.CCZ, "zoonoses", "visualizar");

    const condicoes = [];
    const termo = String(filtros.busca || "").trim();
    if (termo) {
      const digitos = termo.replace(/\D/g, "");
      condicoes.push(Prisma.sql`(
        a.nome ILIKE ${"%" + termo + "%"} OR
        e.animal_id ILIKE ${"%" + termo + "%"} OR
        p.nome_completo ILIKE ${"%" + termo + "%"} OR
        replace(replace(replace(COALESCE(p.cpf, ''), '.', ''), '-', ''), ' ', '') ILIKE ${"%" + digitos + "%"})`);
    }
    // "dataVisita" é DATE: compara no dia de calendário, sem fuso.
    const diaInicio = dataDeCalendario(filtros.periodoInicio);
    const diaFim = dataDeCalendario(filtros.periodoFim);
    if (diaInicio) condicoes.push(Prisma.sql`e."dataVisita" >= ${diaInicio}::date`);
    if (diaFim) condicoes.push(Prisma.sql`e."dataVisita" <= ${diaFim}::date`);

    const conclusao = String(filtros.conclusao || "")
      .trim()
      .toUpperCase();
    if (conclusao === "ENCERRADO")
      condicoes.push(Prisma.sql`e.encerrado IS TRUE`);
    if (conclusao === "EM_ANDAMENTO")
      condicoes.push(Prisma.sql`e.encerrado IS NOT TRUE`);

    const bairro = String(filtros.bairro || "").trim();
    if (bairro) {
      condicoes.push(Prisma.sql`EXISTS (
        SELECT 1 FROM public.pessoa_endereco pe
         WHERE pe.pessoa_cpf = p.cpf
           AND pe.endereco_atual IS TRUE
           AND lower(btrim(COALESCE(pe.bairro, ''))) = lower(${bairro}))`);
    }

    const where = condicoes.length
      ? Prisma.join(condicoes, " AND ")
      : Prisma.sql`1=1`;
    const pagina = Math.max(1, Number(filtros.pagina) || 1);
    const offset = (pagina - 1) * ESPORO_PAGINA_TAMANHO;
    const base = Prisma.sql`
      FROM public.ccz_esporotricose e
      LEFT JOIN public.ccz_animais a ON a.id = e.animal_id
      LEFT JOIN public.ccz_tutores t ON t.pessoa_cpf = a.pessoa_cpf
      LEFT JOIN public.pessoa p ON p.cpf = COALESCE(t.pessoa_cpf, a.pessoa_cpf)
      WHERE ${where}`;

    const [linhas, total] = await Promise.all([
      prisma.$queryRaw(Prisma.sql`
        SELECT e.id, e."dataVisita", e.animal_id, e.encerrado, a.nome AS animal_nome, p.nome_completo AS tutor_nome
        ${base}
        ORDER BY e."dataVisita" DESC, e.created_at DESC
        LIMIT ${ESPORO_PAGINA_TAMANHO} OFFSET ${offset}`),
      prisma.$queryRaw(Prisma.sql`SELECT COUNT(*)::int AS total ${base}`),
    ]);

    const totalNum = Number(total?.[0]?.total || 0);
    return {
      success: true,
      data: linhas.map((l) => ({
        id: l.id,
        dataVisita:
          l.dataVisita instanceof Date
            ? l.dataVisita.toISOString().slice(0, 10)
            : String(l.dataVisita).slice(0, 10),
        animalId: l.animal_id || "",
        animalNome: l.animal_nome || "",
        tutorNome: l.tutor_nome || "",
        encerrado: Boolean(l.encerrado),
      })),
      total: totalNum,
      pagina,
      totalPaginas: Math.max(1, Math.ceil(totalNum / ESPORO_PAGINA_TAMANHO)),
    };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao consultar esporotricose (CCZ):", error);
    return {
      success: false,
      error: "Erro ao consultar os registros de esporotricose.",
    };
  }
}

// Opções dos filtros (bairros existentes no cadastro central dos tutores).
export async function obterFiltrosEsporotricose() {
  try {
    await requirePermissao(MODULOS.CCZ, "zoonoses", "visualizar");
    const bairros = await prisma.$queryRaw(Prisma.sql`
      SELECT DISTINCT btrim(pe.bairro) AS valor
        FROM public.ccz_esporotricose e
        JOIN public.ccz_animais a ON a.id = e.animal_id
        LEFT JOIN public.ccz_tutores t ON t.pessoa_cpf = a.pessoa_cpf
        JOIN public.pessoa_endereco pe ON pe.pessoa_cpf = COALESCE(t.pessoa_cpf, a.pessoa_cpf)
       WHERE pe.endereco_atual IS TRUE AND btrim(COALESCE(pe.bairro, '')) <> ''
       ORDER BY 1`);
    return { success: true, bairros: bairros.map((b) => b.valor) };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao obter filtros de esporotricose (CCZ):", error);
    return { success: false, error: "Erro ao carregar as opções de filtro." };
  }
}

export async function obterEsporotricose(id) {
  try {
    await requirePermissao(MODULOS.CCZ, "zoonoses", "visualizar");

    const regId = String(id || "").trim();
    if (!regId) return { success: false, error: "Id não informado." };

    const r = await prisma.esporotricose.findUnique({
      where: { id: regId },
      include: {
        animal: {
          include: {
            tutor: {
              include: {
                pessoa: {
                  include: {
                    enderecos: {
                      where: { enderecoAtual: true },
                      take: 1,
                    },
                  },
                },
              },
            },
          },
        },
        visitas: {
          orderBy: { data: "asc" },
          include: {
            relatorio: true, // Incluir relatório de cada visita
          },
        },
      },
    });
    if (!r)
      return {
        success: false,
        error: "Registro de esporotricose não encontrado.",
      };

    const a = r.animal || null;
    const tutorPessoa = a?.tutor?.pessoa || null;
    const enderecoPrincipal = tutorPessoa?.enderecos?.[0] || null;

    // Formatar endereço completo
    let enderecoFormatado = "";
    if (enderecoPrincipal) {
      const partes = [];
      if (enderecoPrincipal.logradouro)
        partes.push(enderecoPrincipal.logradouro);
      if (enderecoPrincipal.numero)
        partes.push(`nº ${enderecoPrincipal.numero}`);
      if (enderecoPrincipal.complemento)
        partes.push(enderecoPrincipal.complemento);
      if (enderecoPrincipal.bairro) partes.push(enderecoPrincipal.bairro);
      if (enderecoPrincipal.cidade) partes.push(enderecoPrincipal.cidade);
      if (enderecoPrincipal.uf) partes.push(enderecoPrincipal.uf);
      if (enderecoPrincipal.cep) partes.push(`CEP ${enderecoPrincipal.cep}`);
      enderecoFormatado = partes.join(", ");
    }

    const data = {
      id: r.id,
      animalId: r.animalId || "",
      animalLabel: `${a?.nome?.trim() || "Sem nome"} (${r.animalId || ""})`,
      // Dados do animal (para o relatório/termo).
      animal: {
        id: a?.id || "",
        fotoUrl: a?.fotoUrl || "",
        nome: a?.nome || "",
        especie: a?.especie || "",
        sexo: a?.sexo === "F" ? "Fêmea" : "Macho",
        porte: a?.porte || "",
        idade: a?.idade || "",
        raca: a?.raca || "",
        pelagem: a?.pelagem || "",
        possuiIdentificacao: a?.possuiIdentificacao || "Não",
        situacao: a?.situacao || "",
      },
      temTutor: Boolean(tutorPessoa),
      tutorNome: tutorPessoa?.nomeCompleto || "",
      endereco: enderecoFormatado || "",
      tutor: tutorPessoa
        ? {
            nome: tutorPessoa.nomeCompleto || "",
            cpf: tutorPessoa.cpf || "",
            telefone: tutorPessoa.telefone || "",
            endereco: enderecoFormatado || "",
          }
        : null,
      // Campos do formulário.
      dataVisita: dateParaYMD(r.dataVisita),
      fiscalResponsavel: r.fiscalResponsavel || "",
      apresentaLesoes: r.apresentaLesoes || "Não",
      descricaoLesoes: r.descricaoLesoes || "",
      emTratamentoVeterinario: r.emTratamentoVeterinario || "Não",
      descricaoTratamentoVet: r.descricaoTratamentoVet || "",
      medicamentosPrescritos: r.medicamentosPrescritos || "",
      interrupcaoTratamento: r.interrupcaoTratamento || "Não",
      retornoVeterinario: r.retornoVeterinario || "Não",
      isolamentoDomiciliar: r.isolamentoDomiciliar || "Não",
      observacoesIsolamento: r.observacoesIsolamento || "",
      acessoRua: r.acessoRua || "Não",
      usoEpi: r.usoEpi || "Não",
      quaisEpis: r.quaisEpis || "",
      higienizacaoAmbiente: r.higienizacaoAmbiente || "",
      outrosAnimaisResidencia: r.outrosAnimaisResidencia || "Não",
      outrosAnimaisDescricao: r.outrosAnimaisDescricao || "",
      pessoasComLesoes: r.pessoasComLesoes || "Não",
      pessoasLesoesDescricao: r.pessoasLesoesDescricao || "",
      cienteTratamentoContinuo: r.cienteTratamentoContinuo || "Não",
      cienteContencao: r.cienteContencao || "Não",
      cienteEpi: r.cienteEpi || "Não",
      cienteResiduos: r.cienteResiduos || "Não",
      condicoesGeraisAmbiente: r.condicoesGeraisAmbiente || "",
      conclusaoTecnica: r.conclusaoTecnica || "",
      encAcompanhamentoCcz: Boolean(r.encAcompanhamentoCcz),
      encNotificacaoTutor: Boolean(r.encNotificacaoTutor),
      encMinisterioPublico: Boolean(r.encMinisterioPublico),
      encOutrasMedidas: Boolean(r.encOutrasMedidas),
      outrasMedidasDescricao: r.outrasMedidasDescricao || "",
      encerrado: Boolean(r.encerrado),
      dataEncerramento: r.dataEncerramento
        ? r.dataEncerramento.toISOString()
        : null,
      dataEncerramentoYmd: r.dataEncerramento
        ? dateParaYMD(r.dataEncerramento)
        : null,
      encerradoPor: r.encerradoPor || "",
      desfecho: r.desfecho || "",
      justificativaEncerramento: r.justificativaEncerramento || "",
      incinerado: r.incinerado || "",
      dataIncineracao: r.dataIncineracao
        ? r.dataIncineracao.toISOString()
        : null,
      visitas: (r.visitas || []).map((v) => ({
        // O id permite que a edição ATUALIZE a visita em vez de recriá-la.
        id: v.id,
        data: dateParaYMD(v.data),
        observacao: v.observacao || "",
        temRelatorio: Boolean(v.relatorio),
        relatorio: v.relatorio
          ? {
              profissionalResponsavel: v.relatorio.profissionalResponsavel,
              dataRelatorio: v.relatorio.dataRelatorio?.toISOString(),
              apresentaLesoes: v.relatorio.apresentaLesoes,
              descricaoLesoes: v.relatorio.descricaoLesoes,
              evolucaoQuadro: v.relatorio.evolucaoQuadro,
              emTratamento: v.relatorio.emTratamento,
              medicamentosAtuais: v.relatorio.medicamentosAtuais,
              adesaoTratamento: v.relatorio.adesaoTratamento,
              isolamentoAdequado: v.relatorio.isolamentoAdequado,
              usoEpiAdequado: v.relatorio.usoEpiAdequado,
              higienizacaoAdequada: v.relatorio.higienizacaoAdequada,
              orientacoesRepassadas: v.relatorio.orientacoesRepassadas,
              observacoesGerais: v.relatorio.observacoesGerais,
              necessidadeNovaVisita: v.relatorio.necessidadeNovaVisita,
              dataProximaVisita: dateParaYMD(v.relatorio.dataProximaVisita),
              encVeterinario: v.relatorio.encVeterinario,
              encNotificacao: v.relatorio.encNotificacao,
              encOutros: v.relatorio.encOutros,
              descricaoEncaminhamentos: v.relatorio.descricaoEncaminhamentos,
            }
          : null,
      })),
    };

    return { success: true, data };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao obter esporotricose (CCZ):", error);
    return {
      success: false,
      error: "Erro ao carregar o registro de esporotricose.",
    };
  }
}

