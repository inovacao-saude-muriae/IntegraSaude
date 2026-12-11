"use server";

import { prisma } from "@/lib/prisma";
import { requirePermissao } from "@/lib/auth";
import { registrarAuditoria } from "@/lib/audit";
import { MODULOS } from "@/lib/permissions";
import { dataDeCalendario } from "@/lib/datas/diaLocal";
import { revalidatePath } from "next/cache";
import { soDigitos } from "@/lib/pessoa";

// ═══════════════════════════════════════════════════════════════════════════
// TERMO DE INTERNAÇÃO (ccz_termos_internacao) — um termo por internação
// ═══════════════════════════════════════════════════════════════════════════

// Carrega os dados necessários do termo de uma internação: dados do animal,
// do tutor (se houver) e o termo já salvo (se existir). Pré-preenche o
// responsável com o tutor quando ainda não há termo.
export async function obterDadosTermoInternacao(procedimentoId) {
  try {
    const usuario = await requirePermissao(MODULOS.CCZ, "termos", "visualizar");

    const procId = String(procedimentoId || "").trim();
    if (!procId)
      return { success: false, error: "Procedimento não informado." };

    const proc = await prisma.cadastroProcedimento.findUnique({
      where: { id: procId },
      include: {
        animal: { include: { tutor: { include: { pessoa: true } } } },
        termo: true,
      },
    });
    if (!proc) return { success: false, error: "Procedimento não encontrado." };
    if (proc.tipo !== "Internação") {
      return {
        success: false,
        error: "Este procedimento não é uma internação.",
      };
    }

    const a = proc.animal;
    const tutorPessoa = a?.tutor?.pessoa || null;
    const termo = proc.termo;

    // "Doença crônica: ..." concatenada em observacoes — separa de volta.
    let qualDoenca = "";
    let observacoes = a?.observacoes || "";
    const m = observacoes.match(/^Doença crônica:\s*(.*)(?:\n([\s\S]*))?$/);
    if (a?.doencaCronica === "Sim" && m) {
      qualDoenca = (m[1] || "").trim();
      observacoes = (m[2] || "").trim();
    }

    const ymd = (d) => (d ? new Date(d).toISOString().slice(0, 10) : "");
    const hoje = new Date().toISOString().slice(0, 10);

    return {
      success: true,
      data: {
        procedimentoId: proc.id,
        animal: {
          id: a?.id || "",
          fotoUrl: a?.fotoUrl || "",
          nome: a?.nome || "",
          especie: a?.especie || "",
          sexo: a?.sexo === "F" ? "Fêmea" : "Macho",
          porte: a?.porte || "",
          idade: a?.idade || "",
          castrado: a?.castrado || "Não",
          doencaCronica: a?.doencaCronica || "Não",
          qualDoenca,
          observacoes,
        },
        temTutor: Boolean(tutorPessoa),
        tutorNome: tutorPessoa?.nomeCompleto || "",
        tutor: tutorPessoa
          ? {
              cpf: tutorPessoa.cpf,
              nome: tutorPessoa.nomeCompleto || "",
              telefone: tutorPessoa.telefone || "",
            }
          : null,
        procedimento: {
          tipo: proc.tipo,
          dataProcedimento: ymd(proc.dataProcedimento),
          veterinario: proc.veterinario || "",
          status: proc.status || "Agendado",
        },
        // Termo salvo (ou valores iniciais).
        termo: termo
          ? {
              id: termo.id,
              responsavelNome: termo.responsavelNome,
              responsavelCpf: termo.responsavelCpf || "",
              seraAdotado: termo.seraAdotado || "Não",
              dataTermo: ymd(termo.dataTermo),
              cidade: termo.cidade || "Muriaé",
            }
          : {
              id: null,
              // Pré-preenche com o tutor, quando houver.
              responsavelNome: tutorPessoa?.nomeCompleto || "",
              responsavelCpf: tutorPessoa?.cpf || "",
              seraAdotado: "Não",
              dataTermo: hoje,
              cidade: "Muriaé",
            },
      },
    };
    // Auditoria: o termo traz dados do tutor e do procedimento (dados pessoais).
    await registrarAuditoria({
      user: usuario,
      acao: "OUTRO",
      modulo: "CCZ",
      entidade: "TermoInternacao",
      entidadeId: procId,
      descricao: "Acesso aos dados do termo de internação",
    });
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao obter dados do termo (CCZ):", error);
    return { success: false, error: "Erro ao carregar o termo de internação." };
  }
}

// Salva (cria ou atualiza) o termo de internação de um procedimento.
export async function salvarTermoInternacao(dados) {
  try {
    const user = await requirePermissao(MODULOS.CCZ, "termos", "criar");

    const procId = String(dados.procedimentoId || "").trim();
    if (!procId)
      return { success: false, error: "Procedimento não informado." };

    const proc = await prisma.cadastroProcedimento.findUnique({
      where: { id: procId },
      select: { id: true, animalId: true, tipo: true },
    });
    if (!proc) return { success: false, error: "Procedimento não encontrado." };
    if (proc.tipo !== "Internação") {
      return {
        success: false,
        error: "Este procedimento não é uma internação.",
      };
    }

    const responsavelNome = String(dados.responsavelNome || "").trim();
    if (!responsavelNome) {
      return {
        success: false,
        error: "Informe o nome do responsável/depositante.",
      };
    }

    const dataTermo = dataDeCalendario(dados.dataTermo);
    if (!dataTermo)
      return { success: false, error: "Informe a data do termo." };

    const dadosTermo = {
      animalId: proc.animalId,
      responsavelNome: responsavelNome.slice(0, 150),
      responsavelCpf: dados.responsavelCpf
        ? soDigitos(dados.responsavelCpf).slice(0, 14)
        : null,
      seraAdotado: dados.seraAdotado === "Sim" ? "Sim" : "Não",
      dataTermo,
      cidade: dados.cidade ? String(dados.cidade).slice(0, 100) : "Muriaé",
    };

    await prisma.termoInternacao.upsert({
      where: { procedimentoId: procId },
      update: dadosTermo,
      create: { procedimentoId: procId, ...dadosTermo },
    });

    await registrarAuditoria({
      user,
      acao: "SALVAR",
      modulo: "CCZ",
      entidade: "TermoInternacao",
      entidadeId: procId,
      descricao: `Termo de internação salvo (animal ${proc.animalId})`,
    });

    revalidatePath("/ccz");
    return { success: true };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao salvar termo de internação (CCZ):", error);
    return {
      success: false,
      error: error.message || "Erro ao salvar o termo.",
    };
  }
}
