"use server";

// ═══════════════════════════════════════════════════════════════════════════
// MÉDICOS — Importação de planilha (Gerenciamento › Médicos)
//
// Reutiliza a MESMA tabela e as MESMAS regras do cadastro manual
// (`regula_medicos`, único por CRM + UF). O arquivo é lido no cliente e aqui
// só chegam as linhas já normalizadas — nada é enviado a serviços externos.
//
// Fluxo: `analisarImportacaoMedicos` (prévia, não grava) →
//        `importarMedicos` (grava só os novos, em lotes, idempotente).
// ═══════════════════════════════════════════════════════════════════════════

import { prisma } from "@/lib/prisma";
import { MODULOS } from "@/lib/permissions";
import { requirePermissao } from "@/lib/auth";
import { registrarAuditoria } from "@/lib/audit";
import { revalidatePath } from "next/cache";
import { normalizarNomeCaixaAlta } from "@/lib/nomeCaixaAlta";

const FUNCIONALIDADE = "medicos";
const LOTE = 100;

/** CRM só com letras/dígitos, em maiúsculas (comparação e gravação). */
function normalizarCrm(valor) {
  return String(valor ?? "")
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "");
}

/** Nome em CAIXA ALTA, com acentos preservados e espaços normalizados. */
function normalizarNome(valor) {
  return normalizarNomeCaixaAlta(valor);
}

function normalizarTexto(valor) {
  return String(valor ?? "").replace(/\s+/g, " ").trim();
}

/**
 * Valida e classifica as linhas recebidas do cliente.
 * Devolve a lista com `situacao`: NOVO | EXISTENTE | DUPLICADO | INVALIDO.
 */
async function classificar(linhas) {
  const registros = Array.isArray(linhas) ? linhas : [];
  const existentes = await prisma.medico.findMany({
    select: { id: true, crm: true, ufCrm: true, nome: true },
  });
  const mapaExistentes = new Map(
    existentes.map((m) => [`${normalizarCrm(m.crm)}|${m.ufCrm}`, m]),
  );

  const vistos = new Map();
  const classificados = registros.map((linha, indice) => {
    const numeroLinha = Number(linha?.linha) || indice + 2;
    const nome = normalizarNome(linha?.nome);
    const crm = normalizarCrm(linha?.crm);
    // A UF só existe junto do CRM: sem CRM, fica em branco.
    const uf = normalizarTexto(linha?.uf).toUpperCase().slice(0, 2);
    const especialidade = normalizarTexto(linha?.especialidade);
    const problemas = [];

    if (!nome) problemas.push("Nome do profissional não informado.");
    else if (nome.length < 5) problemas.push("Nome incompleto.");
    // CRM e Especialidade são OPCIONAIS na importação: a planilha pode não
    // trazer os dois, e o registro entra em branco. Só o formato é validado
    // quando o valor vem preenchido.
    if (crm && (crm.length < 3 || crm.length > 20))
      problemas.push("CRM fora do tamanho aceito (3 a 20 caracteres).");
    if (uf && !/^[A-Z]{2}$/.test(uf)) problemas.push("UF inválida.");
    if (especialidade.length > 100)
      problemas.push("Especialidade/observação acima de 100 caracteres.");

    let situacao = problemas.length ? "INVALIDO" : "NOVO";
    let detalhe = problemas.join(" ");

    if (situacao === "NOVO") {
      // Sem CRM não há chave CRM/UF: a comparação cai para o nome, senão toda
      // linha sem CRM seria tratada como a mesma pessoa.
      const chave = crm ? `${crm}|${uf}` : `nome|${nome}`;
      const anterior = vistos.get(chave);
      if (anterior) {
        situacao = "DUPLICADO";
        detalhe = crm
          ? `CRM ${crm}/${uf} repetido no arquivo (linha ${anterior}).`
          : `Profissional repetido no arquivo (linha ${anterior}).`;
      } else {
        vistos.set(chave, numeroLinha);
        const existente = mapaExistentes.get(chave);
        if (existente) {
          situacao = "EXISTENTE";
          detalhe = `Já cadastrado: ${existente.nome}.`;
        }
      }
    }

    return {
      linha: numeroLinha,
      nome,
      crm,
      ufCrm: uf,
      especialidade,
      situacao,
      detalhe,
    };
  });

  const resumo = {
    total: classificados.length,
    novos: classificados.filter((r) => r.situacao === "NOVO").length,
    existentes: classificados.filter((r) => r.situacao === "EXISTENTE").length,
    duplicados: classificados.filter((r) => r.situacao === "DUPLICADO").length,
    invalidos: classificados.filter((r) => r.situacao === "INVALIDO").length,
  };

  return { registros: classificados, resumo };
}

/** Prévia: classifica sem gravar nada. */
export async function analisarImportacaoMedicos(linhas) {
  try {
    await requirePermissao(MODULOS.REGULACAO, FUNCIONALIDADE, "importar");
    const { registros, resumo } = await classificar(linhas);
    return { success: true, registros, resumo };
  } catch (error) {
    console.error("Erro ao analisar importação de médicos:", error);
    return { success: false, error: error.message };
  }
}

/**
 * Grava somente os registros NOVOS e válidos, em lotes. Idempotente: uma nova
 * importação do mesmo arquivo não duplica (o par CRM/UF é único).
 */
export async function importarMedicos(linhas) {
  try {
    const user = await requirePermissao(
      MODULOS.REGULACAO,
      FUNCIONALIDADE,
      "importar",
    );
    const { registros, resumo } = await classificar(linhas);
    const novos = registros.filter((r) => r.situacao === "NOVO");

    let inseridos = 0;
    let ignorados = 0;

    for (let i = 0; i < novos.length; i += LOTE) {
      const lote = novos.slice(i, i + LOTE);
      const resultado = await prisma.medico.createMany({
        data: lote.map((r) => ({
          nome: r.nome,
          crm: r.crm,
          ufCrm: r.ufCrm,
          especialidade: r.especialidade || "",
          tipo: "Solicitante",
        })),
        skipDuplicates: true,
      });
      inseridos += resultado.count;
      ignorados += lote.length - resultado.count;
    }

    await registrarAuditoria({
      user,
      acao: "CRIAR",
      modulo: "REGULACAO",
      entidade: "Medico",
      entidadeId: "importacao",
      descricao: `Importação de médicos por planilha: ${inseridos} novo(s) de ${resumo.total} linha(s)`,
      detalhes: {
        origem: "importacao_excel",
        total: resumo.total,
        inseridos,
        ignorados,
        existentes: resumo.existentes,
        duplicados: resumo.duplicados,
        invalidos: resumo.invalidos,
      },
    });

    revalidatePath("/gerenciamento/medicos");
    revalidatePath("/regulacao");
    return { success: true, inseridos, ignorados, resumo };
  } catch (error) {
    console.error("Erro ao importar médicos:", error);
    return { success: false, error: error.message };
  }
}
