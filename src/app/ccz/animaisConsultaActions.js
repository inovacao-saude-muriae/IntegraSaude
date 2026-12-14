"use server";

// ═══════════════════════════════════════════════════════════════════════════
// CCZ › ANIMAIS — CONSULTAS (somente leitura)
// ─────────────────────────────────────────────────────────────────────────
// Consulta paginada e opções de filtro da tela "Consultar Animais".
// Extraído de `actions.js` sem alterar implementação, assinatura, permissões,
// consultas SQL, filtros, paginação, ordenação, tratamento de erros nem
// estrutura dos retornos.
// ═══════════════════════════════════════════════════════════════════════════

import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { requirePermissao } from "@/lib/auth";
import { MODULOS } from "@/lib/permissions";
import { soDigitos } from "@/lib/pessoa";

// ── CONSULTAR ANIMAIS (filtros + paginação no backend) ──────────────────────
// Padrão da Consulta de Leishmaniose/Esporotricose: busca suspensa (nome/ID do
// animal, espécie, nome/CPF do tutor), período do cadastro, espécie, situação
// do animal e bairro do tutor. 100 por página, do mais recente ao mais antigo.
const ANIMAL_PAGINA_TAMANHO = 100;

export async function consultarAnimais(filtros = {}) {
  try {
    await requirePermissao(MODULOS.CCZ, "animais", "visualizar");

    // Busca textual em SQL raw: o LIKE do Postgres trata "-" e "/" dos IDs
    // (ANM-MW0VGH4F, 161/26) como texto comum; o operador `contains` do Prisma
    // gera um padrão que casa registros indevidos com esses caracteres.
    const termo = String(filtros.busca || "").trim();
    const termoDigitos = soDigitos(termo);
    const AND = [];

    if (termo) {
      AND.push(Prisma.sql`(
        a.nome ILIKE '%' || ${termo} || '%'
        OR a.id ILIKE '%' || ${termo} || '%'
        OR a.especie ILIKE '%' || ${termo} || '%'
        OR EXISTS (SELECT 1 FROM public.pessoa p
                    WHERE p.cpf = a.pessoa_cpf
                      AND p.nome_completo ILIKE '%' || ${termo} || '%')
        ${termoDigitos ? Prisma.sql`OR a.pessoa_cpf LIKE '%' || ${termoDigitos} || '%'` : Prisma.empty}
      )`);
    }

    const { de, ate } = intervaloDePeriodo(filtros.periodoInicio, filtros.periodoFim);
    if (de) AND.push(Prisma.sql`a.data_cadastro >= ${de}`);
    if (ate) AND.push(Prisma.sql`a.data_cadastro < ${ate}`);

    const especie = String(filtros.especie || "").trim();
    if (especie) AND.push(Prisma.sql`btrim(a.especie) = ${especie}`);

    // Situação do animal. "SEM_TUTOR" é derivada (não é coluna).
    const situacao = String(filtros.situacao || "").trim();
    if (situacao === "SEM_TUTOR") AND.push(Prisma.sql`a.pessoa_cpf IS NULL`);
    else if (situacao) AND.push(Prisma.sql`a.situacao = ${situacao}`);

    // Sexo e Porte: colunas gravadas como texto ("M"/"F", "Pequeno"...).
    const sexo = String(filtros.sexo || "").trim();
    if (sexo) AND.push(Prisma.sql`btrim(a.sexo) = ${sexo}`);

    const porte = String(filtros.porte || "").trim();
    if (porte) AND.push(Prisma.sql`btrim(a.porte) = ${porte}`);

    const bairroFiltro = String(filtros.bairro || "").trim();
    if (bairroFiltro) {
      AND.push(Prisma.sql`EXISTS (
        SELECT 1 FROM public.pessoa_endereco pe
         WHERE pe.pessoa_cpf = a.pessoa_cpf
           AND pe.endereco_atual IS TRUE
           AND lower(btrim(pe.bairro)) = lower(${bairroFiltro}))`);
    }

    const where = AND.length
      ? Prisma.sql`WHERE ${Prisma.join(AND, " AND ")}`
      : Prisma.empty;

    const pagina = Math.max(1, Number(filtros.pagina) || 1);
    const offset = (pagina - 1) * ANIMAL_PAGINA_TAMANHO;

    const [totalRows, animais] = await Promise.all([
      prisma.$queryRaw(Prisma.sql`
        SELECT COUNT(*)::int AS total FROM public.ccz_animais a ${where}`),
      prisma.$queryRaw(Prisma.sql`
        SELECT a.id, a.nome, a.especie, a.sexo, a.situacao, a.data_cadastro,
               a.porte, a.idade, a.raca, a.pelagem, a.possui_identificacao,
               a.castrado, a.foto_url,
               p.nome_completo AS tutor_nome,
               (SELECT btrim(pe.bairro) FROM public.pessoa_endereco pe
                 WHERE pe.pessoa_cpf = a.pessoa_cpf AND pe.endereco_atual IS TRUE
                 LIMIT 1) AS bairro
          FROM public.ccz_animais a
          LEFT JOIN public.pessoa p ON p.cpf = a.pessoa_cpf
          ${where}
         ORDER BY a.data_cadastro DESC NULLS LAST, a.id
         LIMIT ${ANIMAL_PAGINA_TAMANHO} OFFSET ${offset}`),
    ]);

    const total = totalRows[0]?.total || 0;

    return {
      success: true,
      data: animais.map((a) => ({
        id: a.id,
        nome: a.nome || "",
        especie: a.especie || "",
        sexo: a.sexo === "F" ? "Fêmea" : "Macho",
        porte: a.porte || "",
        idade: a.idade || "",
        raca: a.raca || "",
        pelagem: a.pelagem || "",
        possuiIdentificacao: a.possui_identificacao || "Não",
        castrado: a.castrado || "Não",
        fotoUrl: a.foto_url || "",
        tutorNome: a.tutor_nome || "",
        bairro: a.bairro || "",
        situacao: a.situacao || "",
        dataCadastro: a.data_cadastro
          ? new Date(a.data_cadastro).toISOString()
          : null,
      })),
      total,
      pagina,
      totalPaginas: Math.max(1, Math.ceil(total / ANIMAL_PAGINA_TAMANHO)),
    };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao consultar animais (CCZ):", error);
    return { success: false, error: "Erro ao consultar os animais." };
  }
}

// Opções dos filtros: espécies cadastradas e bairros dos tutores.
export async function obterFiltrosAnimais() {
  try {
    await requirePermissao(MODULOS.CCZ, "animais", "visualizar");
    const [especies, bairros] = await Promise.all([
      prisma.$queryRaw(Prisma.sql`
        SELECT DISTINCT btrim(especie) AS valor FROM public.ccz_animais
        WHERE btrim(COALESCE(especie, '')) <> '' ORDER BY 1`),
      prisma.$queryRaw(Prisma.sql`
        SELECT DISTINCT btrim(pe.bairro) AS valor
          FROM public.ccz_animais a
          JOIN public.pessoa_endereco pe ON pe.pessoa_cpf = a.pessoa_cpf
         WHERE pe.endereco_atual IS TRUE AND btrim(COALESCE(pe.bairro, '')) <> ''
         ORDER BY 1`),
    ]);
    return {
      success: true,
      especies: especies.map((e) => e.valor),
      bairros: bairros.map((b) => b.valor),
    };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao obter filtros de animais (CCZ):", error);
    return { success: false, error: "Erro ao carregar as opções de filtro." };
  }
}
