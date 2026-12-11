"use server";

import { prisma } from "@/lib/prisma";
import { requireImportacao } from "@/lib/auth";
import { registrarAuditoria } from "@/lib/audit";
import { MODULOS } from "@/lib/permissions";
import { revalidatePath } from "next/cache";
import { normalizarCpfChave } from "@/lib/cpf";
import { mensagemPessoaIndisponivel } from "@/lib/situacaoPessoa";
import {
  classificarAnimaisImportacao,
  dataDaPlanilha,
  semAcento,
  simNaoImportacao,
} from "./importacaoAnimaisPlanilha";

// ═══════════════════════════════════════════════════════════════════════════
// IMPORTAÇÃO DE ANIMAIS POR PLANILHA (CCZ › Animais)
// ─────────────────────────────────────────────────────────────────────────
// A planilha é lida no navegador; aqui só chegam as linhas já normalizadas e,
// em cada uma, a FOTO já comprimida (data URL) que o navegador associou pelo
// nome do arquivo (o nome do arquivo é o ID do animal).
//
// Regras (as mesmas do cadastro manual):
//   • ID do animal é obrigatório e é a chave: já existente = EXISTENTE.
//   • Espécie, Sexo e Porte são obrigatórios (validados contra a lista do
//     próprio cadastro).
//   • Responsável: CPF (com ou sem máscara) → tutor do cadastro único. Sem CPF
//     válido, o animal entra sem tutor. Tutor inexistente NÃO grava a linha.
//   • Data Cadastro: data da planilha (a importação preserva a data original).
//   • Doença Crônica/Tratamento "Sim" com texto: o texto vai para a coluna
//     própria (qualDoenca/qualTratamento) ou é prefixado nas observações.
//
// A gravação é uma transação única: ou entram todos os animais NOVOS, ou
// nenhum. Animal existente não é sobrescrito (histórico preservado).
// ═══════════════════════════════════════════════════════════════════════════

const IMPORTACAO_FUNCIONALIDADE = "animais";

/** Prévia: classifica sem gravar nada. */
export async function analisarImportacaoAnimais(linhas) {
  try {
    await requireImportacao(MODULOS.CCZ, IMPORTACAO_FUNCIONALIDADE);
    const { registros, resumo } = await classificarAnimaisImportacao(
      linhas,
      (ids) =>
        prisma.animal.findMany({ where: { id: { in: ids } }, select: { id: true } }),
    );
    return { success: true, registros, resumo };
  } catch (error) {
    console.error("Erro ao analisar importação de animais:", error);
    return { success: false, error: error.message };
  }
}

/**
 * Grava os animais NOVOS em uma única transação. Idempotente: rodar de novo o
 * mesmo arquivo não duplica (o ID é a chave) e não sobrescreve o existente.
 */
export async function importarAnimais(linhas) {
  try {
    const user = await requireImportacao(MODULOS.CCZ, IMPORTACAO_FUNCIONALIDADE);
    const { registros, resumo } = await classificarAnimaisImportacao(
      linhas,
      (ids) =>
        prisma.animal.findMany({ where: { id: { in: ids } }, select: { id: true } }),
    );
    const novos = registros.filter((r) => r.situacao === "NOVO");
    if (!novos.length) {
      return { success: true, inseridos: 0, ignorados: 0, resumo };
    }

    const porId = new Map(linhas.map((l) => [String(l.id).trim().toUpperCase().slice(0, 50), l]));

    // Tutores: resolve o CPF de cada linha fora da transação (leitura simples)
    // e valida o vínculo dentro dela, como no cadastro manual.
    const cpfs = new Set();
    for (const r of novos) {
      const cpf = normalizarCpfChave(String(porId.get(r.id)?.responsavel ?? ""));
      if (cpf && cpf.length === 11) cpfs.add(cpf);
    }
    const tutoresValidos = new Set();
    if (cpfs.size) {
      const pessoas = await prisma.pessoa.findMany({
        where: { cpf: { in: [...cpfs] }, unificadoEmCpf: null },
        select: { cpf: true, situacao: true },
      });
      for (const p of pessoas) {
        if (!mensagemPessoaIndisponivel(p.situacao)) tutoresValidos.add(p.cpf);
      }
    }

    const semTutor = [];
    let inseridos = 0;

    await prisma.$transaction(async (tx) => {
      for (const r of novos) {
        const linha = porId.get(r.id) || {};
        const cpfLinha = normalizarCpfChave(String(linha.responsavel ?? ""));
        const pessoaCpf = tutoresValidos.has(cpfLinha) ? cpfLinha : null;
        if (cpfLinha && !pessoaCpf) semTutor.push(r.id);

        if (pessoaCpf) {
          await tx.tutor.upsert({
            where: { pessoaCpf },
            update: {},
            create: { pessoaCpf },
          });
        }

        const doenca = simNaoImportacao(linha.doencaCronica);
        const tratamento = simNaoImportacao(linha.tratamento);
        const observacoesBrutas = String(linha.observacoes ?? "").trim();
        // Texto livre das colunas Sim/Não: vira prefixo das observações, que é
        // o mesmo lugar usado pelo cadastro manual ("Qual doença").
        const doencaTexto = String(linha.doencaCronica ?? "").trim();
        const tratamentoTexto = String(linha.tratamento ?? "").trim();
        const prefixos = [];
        if (doenca === "Sim" && doencaTexto && semAcento(doencaTexto) !== "sim") {
          prefixos.push(`Doença crônica: ${doencaTexto.slice(0, 150)}`);
        }
        if (
          tratamento === "Sim" &&
          tratamentoTexto &&
          semAcento(tratamentoTexto) !== "sim"
        ) {
          prefixos.push(`Tratamento: ${tratamentoTexto.slice(0, 150)}`);
        }
        const observacoes = [...prefixos, observacoesBrutas]
          .filter(Boolean)
          .join("\n");

        const dataCadastro = dataDaPlanilha(linha.dataCadastro);

        await tx.animal.create({
          data: {
            id: r.id,
            pessoaCpf,
            fotoUrl: linha.fotoUrl || null,
            nome: r.nome || null,
            especie: r.especie,
            sexo: r.sexo === "Fêmea" ? "F" : "M",
            porte: r.porte,
            idade: String(linha.idade ?? "").trim().slice(0, 50) || null,
            possuiIdentificacao: "Não",
            castrado: simNaoImportacao(linha.castrado),
            doencaCronica: doenca,
            sintomasVomitoDiarreia: simNaoImportacao(linha.vomitoDiarreia),
            apetiteNormal: semAcento(linha.apetite).startsWith("n")
              ? "Não"
              : "Sim",
            emTratamento: tratamento,
            qualTratamento:
              tratamento === "Sim" &&
              tratamentoTexto &&
              semAcento(tratamentoTexto) !== "sim"
                ? tratamentoTexto.slice(0, 150)
                : null,
            observacoes: observacoes || null,
            possuiResponsavel: pessoaCpf ? "Sim" : "Não",
            situacao: "",
            enderecoRecolhimento: null,
            ...(dataCadastro ? { dataCadastro } : {}),
          },
        });
        inseridos += 1;
      }
    });

    await registrarAuditoria({
      user,
      acao: "CRIAR",
      modulo: "CCZ",
      entidade: "Animal",
      entidadeId: "importacao",
      descricao: `Importação de animais por planilha: ${inseridos} novo(s) de ${resumo.total} linha(s)`,
      detalhes: {
        origem: "importacao_excel",
        total: resumo.total,
        inseridos,
        existentes: resumo.existentes,
        duplicados: resumo.duplicados,
        invalidos: resumo.invalidos,
        comFoto: resumo.comFoto,
        semTutor,
      },
    });

    revalidatePath("/ccz");
    return { success: true, inseridos, ignorados: 0, resumo, semTutor };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao importar animais (CCZ):", error);
    return {
      success: false,
      error: error.message || "Erro ao importar animais.",
    };
  }
}
