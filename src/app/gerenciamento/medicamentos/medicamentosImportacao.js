"use server";

// ═══════════════════════════════════════════════════════════════════════════
// MEDICAMENTOS — Importação de planilha (Gerenciamento › Medicamentos)
//
// Reutiliza a MESMA tabela do cadastro manual (`farmacia_medicamentos`):
//   • Medicamento       → `nome` (CAIXA ALTA);
//   • Concentração      → `dosagem` (ex.: "500 mg");
//   • Tipo              → `tipo` (Comprimido, Frasco, ...);
//   • Data do cadastro  → `created_at` (data informada no arquivo, preservada);
//   • Volume do Frasco (mL) → coluna OPCIONAL; se ausente, o Frasco fica com
//     `volume_frasco_ml = NULL` (pendente de complementação cadastral).
//
// O arquivo é lido no cliente autorizado; aqui chegam só as linhas
// normalizadas — nada é enviado a serviços externos.
// ═══════════════════════════════════════════════════════════════════════════

import { prisma } from "@/lib/prisma";
import { MODULOS } from "@/lib/permissions";
import { requireImportacao } from "@/lib/auth";
import { registrarAuditoria } from "@/lib/audit";
import { revalidatePath } from "next/cache";
import { normalizarNomeCaixaAlta } from "@/lib/nomeCaixaAlta";

const LOTE = 100;
const TIPOS_ACEITOS = ["Comprimido", "Bisnaga", "Frasco", "Ampola", "Sachê", "Unidade"];

const chaveTipo = (valor) =>
  String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");

/** Tipo reconhecido na lista oficial (comparação sem acento/caixa). */
function resolverTipo(valor) {
  const k = chaveTipo(valor);
  return TIPOS_ACEITOS.find((t) => chaveTipo(t) === k) || null;
}

/**
 * Chave de unicidade do catálogo: NOME + CONCENTRAÇÃO.
 * Tipo de apresentação e volume do frasco NÃO entram na chave.
 * Concentração vazia participa da chave (vazia = vazia é duplicado).
 */
const normalizarDosagem = (dosagem) =>
  String(dosagem ?? "").replace(/\s+/g, " ").trim().toUpperCase();

const chaveMedicamento = (nome, dosagem) =>
  `${normalizarNomeCaixaAlta(nome)}|${normalizarDosagem(dosagem)}`;

/** Mensagem única de conflito (mesma do cadastro manual). */
const MSG_MEDICAMENTO_DUPLICADO =
  "Já existe um medicamento cadastrado com este nome e concentração.";

/** "1.250,5 mg" / "500 mg" → { valor: "500", unidade: "mg" } */
function separarConcentracao(entrada) {
  const texto = String(entrada ?? "").replace(/\s+/g, " ").trim();
  const m = texto.match(/^([\d.,]+)\s*(mg|ml|g|mcg|ui|%)?$/i);
  if (!m) return { valor: "", unidade: "" };
  return { valor: m[1].replace(/\./g, "").replace(",", "."), unidade: (m[2] || "").toLowerCase() };
}

/**
 * Valida e classifica as linhas.
 * Situações: NOVO | EXISTENTE | DUPLICADO | INVALIDO.
 */
async function classificar(linhas) {
  const registros = Array.isArray(linhas) ? linhas : [];
  const existentes = await prisma.medicamento.findMany({
    select: { id: true, nome: true, tipo: true, dosagem: true, volumeFrascoMl: true },
  });
  const mapaExistentes = new Map(
    existentes.map((m) => [chaveMedicamento(m.nome, m.dosagem), m]),
  );

  const vistos = new Map();
  const classificados = registros.map((linha, indice) => {
    const numeroLinha = Number(linha?.linha) || indice + 2;
    const nome = normalizarNomeCaixaAlta(linha?.nome);
    const tipo = resolverTipo(linha?.tipo);
    const concentracao = separarConcentracao(linha?.concentracao);
    const volumeTexto = String(linha?.volumeFrascoMl ?? "").replace(/\D/g, "");
    const volumeFrascoMl = volumeTexto ? Number(volumeTexto) : null;
    const problemas = [];

    if (!nome) problemas.push("Medicamento não informado.");
    else if (nome.length < 3) problemas.push("Nome do medicamento incompleto.");
    else if (nome.length > 150) problemas.push("Nome acima de 150 caracteres.");
    if (!tipo) problemas.push(`Tipo inválido (aceitos: ${TIPOS_ACEITOS.join(", ")}).`);

    // Concentração vazia é permitida e participa da verificação de duplicidade.
    const dosagem = concentracao.valor
      ? `${concentracao.valor}${concentracao.unidade ? ` ${concentracao.unidade}` : ""}`
      : String(linha?.concentracao ?? "").replace(/\s+/g, " ").trim();

    let situacao = problemas.length ? "INVALIDO" : "NOVO";
    let detalhe = problemas.join(" ");
    let medicoExistenteId = null;

    if (situacao === "NOVO") {
      const chave = chaveMedicamento(nome, dosagem);
      const anterior = vistos.get(chave);
      if (anterior) {
        situacao = "DUPLICADO";
        detalhe = `Mesmo medicamento e concentração da linha ${anterior}.`;
      } else {
        vistos.set(chave, numeroLinha);
        const existente = mapaExistentes.get(chave);
        if (existente) {
          situacao = "EXISTENTE";
          medicoExistenteId = existente.id;
          detalhe = `Já cadastrado: ${existente.nome} ${existente.dosagem || "(sem concentração)"}.`;
        }
      }
    }

    // Frasco SEM volume (no arquivo e no cadastro) → pendente de complementação.
    const existenteSemVolume =
      situacao === "EXISTENTE" &&
      existentes.find((m) => m.id === medicoExistenteId)?.volumeFrascoMl == null;
    const pendenteVolume =
      tipo === "Frasco" &&
      !volumeFrascoMl &&
      (situacao === "NOVO" || existenteSemVolume);
    if (pendenteVolume) {
      detalhe = `${detalhe ? `${detalhe} ` : ""}Frasco sem volume — complementar na edição.`;
    }

    return {
      linha: numeroLinha,
      nome,
      concentracao: dosagem,
      tipo: tipo || String(linha?.tipo ?? ""),
      volumeFrascoMl,
      pendenteVolume,
      medicamentoId: medicoExistenteId,
      situacao,
      detalhe,
    };
  });

  const contar = (s) => classificados.filter((r) => r.situacao === s).length;
  const resumo = {
    total: classificados.length,
    novos: contar("NOVO"),
    existentes: contar("EXISTENTE"),
    duplicados: contar("DUPLICADO"),
    invalidos: contar("INVALIDO"),
    // Frascos que seguirão sem volume após a importação (novos ou já existentes).
    frascosSemVolume: classificados.filter(
      (r) => r.pendenteVolume && (r.situacao === "NOVO" || r.situacao === "EXISTENTE"),
    ).length,
  };

  return { registros: classificados, resumo };
}

/** Prévia: classifica sem gravar nada. */
export async function analisarImportacaoMedicamentos(linhas) {
  try {
    await requireImportacao(MODULOS.FARMACIA, "medicamentos");
    const { registros, resumo } = await classificar(linhas);
    return { success: true, registros, resumo };
  } catch (error) {
    console.error("Erro ao analisar importação de medicamentos:", error);
    return { success: false, error: error.message };
  }
}

/** Grava somente os NOVOS válidos, em lotes. Idempotente pela chave nome+concentração+tipo. */
export async function importarMedicamentos(linhas) {
  try {
    const user = await requireImportacao(MODULOS.FARMACIA, "medicamentos");
    const { registros, resumo } = await classificar(linhas);
    const novos = registros.filter((r) => r.situacao === "NOVO");

    let inseridos = 0;
    let ignorados = 0;

    for (let i = 0; i < novos.length; i += LOTE) {
      const lote = novos.slice(i, i + LOTE);
      try {
        const resultado = await prisma.medicamento.createMany({
          data: lote.map((r) => ({
            nome: r.nome,
            tipo: r.tipo,
            dosagem: r.concentracao,
            volumeFrascoMl: r.volumeFrascoMl,
            ativo: true,
            // Data do cadastro: a da importação (default do banco). Não vem
            // mais da planilha.
          })),
          skipDuplicates: true,
        });
        inseridos += resultado.count;
        ignorados += lote.length - resultado.count;
      } catch (erroLote) {
        // Importação simultânea pode bater no índice único do PostgreSQL:
        // grava linha a linha e descarta apenas as conflitantes.
        for (const r of lote) {
          try {
            await prisma.medicamento.create({
              data: {
                nome: r.nome,
                tipo: r.tipo,
                dosagem: r.concentracao,
                volumeFrascoMl: r.volumeFrascoMl,
                ativo: true,
              },
            });
            inseridos += 1;
          } catch {
            ignorados += 1;
          }
        }
      }
    }

    await registrarAuditoria({
      user,
      acao: "CRIAR",
      modulo: "FARMACIA_JUDICIAL",
      entidade: "Medicamento",
      entidadeId: "importacao",
      descricao:
        `Importação de medicamentos por planilha: ${inseridos} novo(s) de ` +
        `${resumo.total} linha(s)`,
      detalhes: {
        origem: "importacao_excel",
        total: resumo.total,
        inseridos,
        ignorados,
        existentes: resumo.existentes,
        duplicados: resumo.duplicados,
        invalidos: resumo.invalidos,
        frascosSemVolume: resumo.frascosSemVolume,
      },
    });

    revalidatePath("/gerenciamento/medicamentos");
    revalidatePath("/camara-tecnica/farmacia-judicial");
    return { success: true, inseridos, ignorados, resumo };
  } catch (error) {
    console.error("Erro ao importar medicamentos:", error);
    return { success: false, error: error.message };
  }
}
