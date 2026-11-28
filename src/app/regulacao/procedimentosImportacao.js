"use server";

// ═══════════════════════════════════════════════════════════════════════════
// EXAMES E PROCEDIMENTOS — Importação de planilha (Gerenciamento › Exames e
// Procedimentos / Regulação)
//
// Reutiliza o MESMO modelo do cadastro manual:
//   • `regula_tipo_exame`  ← coluna "Exame" (categoria do procedimento);
//   • `regula_procedimentos` (nome, valor Decimal(10,2), tipo_exame_id).
//
// O arquivo é lido no cliente autorizado; aqui chegam apenas as linhas
// normalizadas — nada é enviado a serviços externos.
//
// Fluxo: `analisarImportacaoProcedimentos` (prévia, não grava) →
//        `importarProcedimentos` (grava só os novos + divergências confirmadas).
//
// Duplicidade: o par Tipo de Exame + Nome (sem diferenciar caixa/acentos) é o
// critério. Nome igual em tipos diferentes NÃO é duplicidade.
// ═══════════════════════════════════════════════════════════════════════════

import { prisma } from "@/lib/prisma";
import { MODULOS } from "@/lib/permissions";
import { requirePermissao } from "@/lib/auth";
import { registrarAuditoria } from "@/lib/audit";
import { revalidatePath } from "next/cache";
import { normalizarNomeCaixaAlta } from "@/lib/nomeCaixaAlta";

const FUNCIONALIDADE = "procedimentos";
const LOTE = 100;

/** Chave de comparação: sem acentos, sem caixa, sem espaços. */
function chaveNome(valor) {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\s+/g, "")
    .trim();
}

/**
 * Valor monetário brasileiro → centavos (inteiro).
 * Aceita "150,00", "R$ 150,00", "1.250,50", "150", "1250.50".
 * Nunca usa ponto flutuante: o valor vai ao banco como string decimal.
 */
function valorParaCentavos(entrada) {
  let texto = String(entrada ?? "").replace(/[^\d.,-]/g, "").trim();
  if (!texto) return null;

  const temVirgula = texto.includes(",");
  const temPonto = texto.includes(".");

  if (temVirgula && temPonto) {
    // O último separador é o decimal.
    if (texto.lastIndexOf(",") > texto.lastIndexOf(".")) {
      texto = texto.replace(/\./g, "").replace(",", ".");
    } else {
      texto = texto.replace(/,/g, "");
    }
  } else if (temVirgula) {
    texto = texto.replace(",", ".");
  } else if (temPonto) {
    // "1.250" (milhar) ou "150.00" (decimal): 3 dígitos após o ponto = milhar.
    const partes = texto.split(".");
    const ultima = partes[partes.length - 1];
    if (partes.length > 2 || ultima.length === 3) {
      texto = texto.replace(/\./g, "");
    }
  }

  const negativo = texto.startsWith("-");
  texto = texto.replace(/-/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(texto)) return null;

  const [inteiro, decimal = ""] = texto.split(".");
  const centavos =
    BigInt(inteiro) * 100n + BigInt((decimal + "00").slice(0, 2));
  return negativo ? -centavos : centavos;
}

/** Centavos → "1234.56" (string decimal exata para o Prisma). */
function centavosParaDecimal(centavos) {
  const abs = centavos < 0n ? -centavos : centavos;
  const inteiro = abs / 100n;
  const decimal = String(abs % 100n).padStart(2, "0");
  return `${centavos < 0n ? "-" : ""}${inteiro}.${decimal}`;
}

/** Centavos → "1.250,50" (exibição na prévia). */
function centavosParaTexto(centavos) {
  if (centavos === null) return "";
  const abs = centavos < 0n ? -centavos : centavos;
  const inteiro = String(abs / 100n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${centavos < 0n ? "-" : ""}${inteiro},${String(abs % 100n).padStart(2, "0")}`;
}

/**
 * Valida e classifica as linhas.
 * Situações: NOVO | EXISTENTE | DIVERGENTE | DUPLICADO | INVALIDO.
 */
async function classificar(linhas) {
  const registros = Array.isArray(linhas) ? linhas : [];

  const [tipos, procedimentos] = await Promise.all([
    prisma.tipoExame.findMany({ select: { id: true, nome: true } }),
    prisma.procedimento.findMany({
      select: { id: true, nome: true, valor: true, tipoExameId: true },
    }),
  ]);

  const tipoPorChave = new Map(tipos.map((t) => [chaveNome(t.nome), t]));
  const procPorChave = new Map(
    procedimentos.map((p) => [`${p.tipoExameId}|${chaveNome(p.nome)}`, p]),
  );

  const vistos = new Map();
  const classificados = registros.map((linha, indice) => {
    const numeroLinha = Number(linha?.linha) || indice + 2;
    const nome = normalizarNomeCaixaAlta(linha?.nome);
    const exame = normalizarNomeCaixaAlta(linha?.exame);
    const centavos = valorParaCentavos(linha?.valor);
    const problemas = [];

    if (!nome) problemas.push("Nome do procedimento não informado.");
    else if (nome.length < 3) problemas.push("Nome do procedimento incompleto.");
    else if (nome.length > 150)
      problemas.push("Nome do procedimento acima de 150 caracteres.");
    if (!exame) problemas.push("Exame (tipo de exame) não informado.");
    else if (exame.length > 50)
      problemas.push("Exame (tipo de exame) acima de 50 caracteres.");
    if (centavos === null) problemas.push("Valor inválido ou não informado.");
    else if (centavos < 0n) problemas.push("Valor não pode ser negativo.");
    else if (centavos >= 100000000n)
      problemas.push("Valor acima do limite aceito.");

    const exameExistente = exame ? tipoPorChave.get(chaveNome(exame)) : null;
    let situacao = problemas.length ? "INVALIDO" : "NOVO";
    let detalhe = problemas.join(" ");
    let valorAtual = null;
    let procedimentoId = null;

    if (situacao === "NOVO") {
      const chaveTipo = exameExistente ? exameExistente.id : `novo:${chaveNome(exame)}`;
      const chave = `${chaveTipo}|${chaveNome(nome)}`;
      const anterior = vistos.get(chave);
      if (anterior) {
        situacao = "DUPLICADO";
        detalhe = `Procedimento repetido no arquivo (linha ${anterior}).`;
      } else {
        vistos.set(chave, numeroLinha);
        const existente = exameExistente
          ? procPorChave.get(`${exameExistente.id}|${chaveNome(nome)}`)
          : null;
        if (existente) {
          procedimentoId = existente.id;
          valorAtual = centavosParaTexto(valorParaCentavos(String(existente.valor)));
          const atualCentavos = valorParaCentavos(String(existente.valor));
          if (atualCentavos !== null && atualCentavos !== centavos) {
            situacao = "DIVERGENTE";
            detalhe = `Já cadastrado com valor R$ ${valorAtual}. Marcado para atualização.`;
          } else {
            situacao = "EXISTENTE";
            detalhe = `Já cadastrado: ${existente.nome}.`;
          }
        }
      }
    }

    return {
      linha: numeroLinha,
      nome,
      exame,
      valor: centavosParaTexto(centavos),
      valorDecimal: centavos === null ? null : centavosParaDecimal(centavos),
      valorAtual,
      procedimentoId,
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
    divergentes: contar("DIVERGENTE"),
  };

  return { registros: classificados, resumo };
}

/** Prévia: classifica sem gravar nada. */
export async function analisarImportacaoProcedimentos(linhas) {
  try {
    await requirePermissao(MODULOS.REGULACAO, FUNCIONALIDADE, "importar");
    const { registros, resumo } = await classificar(linhas);
    return { success: true, registros, resumo };
  } catch (error) {
    console.error("Erro ao analisar importação de procedimentos:", error);
    return { success: false, error: error.message };
  }
}

/**
 * Grava os procedimentos NOVOS (em lotes) e, quando o usuário confirmar
 * explicitamente, atualiza o valor dos registros DIVERGENTES.
 * Idempotente: reimportar o mesmo arquivo não duplica nada.
 */
export async function importarProcedimentos(linhas, opcoes = {}) {
  try {
    const user = await requirePermissao(
      MODULOS.REGULACAO,
      FUNCIONALIDADE,
      "importar",
    );
    const atualizarDivergentes = opcoes?.atualizarDivergentes === true;
    const { registros, resumo } = await classificar(linhas);

    const novos = registros.filter((r) => r.situacao === "NOVO");

    // Tipos de exame: reaproveita os existentes, cria os que faltam.
    const tipos = await prisma.tipoExame.findMany({ select: { id: true, nome: true } });
    const tipoIdPorChave = new Map(tipos.map((t) => [chaveNome(t.nome), t.id]));
    const tiposCriados = [];

    for (const linha of novos) {
      const chave = chaveNome(linha.exame);
      if (!tipoIdPorChave.has(chave)) {
        const criado = await prisma.tipoExame.create({ data: { nome: linha.exame } });
        tipoIdPorChave.set(chave, criado.id);
        tiposCriados.push(linha.exame);
      }
    }

    let inseridos = 0;
    let ignorados = 0;

    for (let i = 0; i < novos.length; i += LOTE) {
      const lote = novos.slice(i, i + LOTE);
      const resultado = await prisma.procedimento.createMany({
        data: lote.map((r) => ({
          nome: r.nome,
          valor: r.valorDecimal,
          tipoExameId: tipoIdPorChave.get(chaveNome(r.exame)),
        })),
      });
      inseridos += resultado.count;
      ignorados += lote.length - resultado.count;
    }

    let atualizados = 0;
    if (atualizarDivergentes) {
      const divergentes = registros.filter(
        (r) => r.situacao === "DIVERGENTE" && r.procedimentoId,
      );
      for (const r of divergentes) {
        await prisma.procedimento.update({
          where: { id: r.procedimentoId },
          data: { valor: r.valorDecimal },
        });
        atualizados += 1;
      }
    }

    await registrarAuditoria({
      user,
      acao: "CRIAR",
      modulo: "REGULACAO",
      entidade: "Procedimento",
      entidadeId: "importacao",
      descricao:
        `Importação de exames e procedimentos por planilha: ${inseridos} novo(s), ` +
        `${atualizados} valor(es) atualizado(s) de ${resumo.total} linha(s)`,
      detalhes: {
        origem: "importacao_excel",
        total: resumo.total,
        inseridos,
        ignorados,
        atualizados,
        existentes: resumo.existentes,
        divergentes: resumo.divergentes,
        duplicados: resumo.duplicados,
        invalidos: resumo.invalidos,
        tiposCriados,
      },
    });

    revalidatePath("/regulacao");
    return { success: true, inseridos, ignorados, atualizados, tiposCriados, resumo };
  } catch (error) {
    console.error("Erro ao importar exames e procedimentos:", error);
    return { success: false, error: error.message };
  }
}
