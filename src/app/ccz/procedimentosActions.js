"use server";

// ═══════════════════════════════════════════════════════════════════════════
// CCZ › PROCEDIMENTOS — AÇÕES (gravação, leitura e exclusão)
// ─────────────────────────────────────────────────────────────────────────
// Cadastro/edição, leitura, listagem e exclusão de procedimentos do CCZ.
// Extraído de `actions.js` sem alterar implementação, assinatura, permissões,
// validações, vínculos com o animal, auditoria, revalidação de rotas,
// tratamento de erros nem estrutura dos retornos.
// A consulta paginada da tela fica em `procedimentosConsultaActions.js`.
// ═══════════════════════════════════════════════════════════════════════════

import { prisma } from "@/lib/prisma";
import { requirePermissao } from "@/lib/auth";
import { registrarAuditoria } from "@/lib/audit";
import { MODULOS } from "@/lib/permissions";
import { revalidatePath } from "next/cache";
import { dateParaYMD, ymdParaDateUTC } from "./helpersCcz";

// ── SALVAR PROCEDIMENTO (cria ou atualiza) ──────────────────────────────────
export async function salvarProcedimento(dados) {
  try {
    const user = await requirePermissao(MODULOS.CCZ, "procedimentos", "criar");

    const animalId = String(dados.animalId || "").trim();
    if (!animalId) return { success: false, error: "Selecione o animal." };

    const tipo = String(dados.tipo || "").trim();
    if (!TIPOS_PROCEDIMENTO.includes(tipo)) {
      return {
        success: false,
        error: "Selecione um tipo de procedimento válido.",
      };
    }

    const dataProcedimento = ymdParaDateUTC(dados.dataProcedimento);
    if (!dataProcedimento) {
      return { success: false, error: "Informe a data do procedimento." };
    }

    const status = STATUS_PROCEDIMENTO.includes(dados.status)
      ? dados.status
      : "Agendado";

    // Retorno: só grava a data quando "Sim" e a data foi informada.
    const temRetorno = dados.temRetorno === "Sim";
    const dataRetorno = temRetorno ? ymdParaDateUTC(dados.dataRetorno) : null;
    if (temRetorno && !dataRetorno) {
      return { success: false, error: "Informe a data de retorno." };
    }

    // Id: usa o informado (edição) ou gera um novo.
    const idInformado = dados.id ? String(dados.id).trim() : "";
    const id = (idInformado || `PRO-${Date.now().toString(36)}`)
      .toUpperCase()
      .slice(0, 50);

    // O animal precisa existir.
    const animal = await prisma.animal.findUnique({
      where: { id: animalId },
      select: { id: true },
    });
    if (!animal) return { success: false, error: "Animal não encontrado." };

    const dadosProc = {
      animalId,
      tipo,
      dataProcedimento,
      // Sem veterinário informado, registra o usuário autenticado responsável.
      veterinario:
        String(dados.veterinario || user?.nome || "").slice(0, 150) || null,
      status,
      descricao: dados.descricao ? String(dados.descricao) : null,
      medicacaoPrescrita: dados.medicacaoPrescrita
        ? String(dados.medicacaoPrescrita)
        : null,
      dataRetorno,
    };

    await prisma.cadastroProcedimento.upsert({
      where: { id },
      update: dadosProc,
      create: { id, ...dadosProc },
    });

    await registrarAuditoria({
      user,
      acao: idInformado ? "EDITAR" : "CRIAR",
      modulo: "CCZ",
      entidade: "Procedimento",
      entidadeId: id,
      descricao: `Procedimento '${tipo}' ${idInformado ? "atualizado" : "cadastrado"} (animal ${animalId})`,
      detalhes: { tipo, status },
    });

    revalidatePath("/ccz");
    return { success: true, data: { id } };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    if (error.code === "P2003") {
      return {
        success: false,
        error: "Animal selecionado inválido ou inexistente.",
      };
    }
    console.error("Erro ao salvar procedimento (CCZ):", error);
    return {
      success: false,
      error: error.message || "Erro ao salvar procedimento.",
    };
  }
}

// ── LISTAR PROCEDIMENTOS (aba Procedimentos > Lista) ────────────────────────
export async function listarProcedimentos() {
  try {
    await requirePermissao(MODULOS.CCZ, "procedimentos", "visualizar");

    const procedimentos = await prisma.cadastroProcedimento.findMany({
      include: {
        animal: { include: { tutor: { include: { pessoa: true } } } },
      },
      orderBy: { dataProcedimento: "desc" },
    });

    const data = procedimentos.map((p) => ({
      id: p.id,
      animalId: p.animalId,
      animalNome: p.animal?.nome || "",
      tutorNome: p.animal?.tutor?.pessoa?.nomeCompleto || "",
      tipo: p.tipo,
      dataProcedimento: dateParaYMD(p.dataProcedimento),
      veterinario: p.veterinario || "",
      status: p.status || "Agendado",
      descricao: p.descricao || "",
      medicacaoPrescrita: p.medicacaoPrescrita || "",
      dataRetorno: dateParaYMD(p.dataRetorno),
    }));

    return { success: true, data };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao listar procedimentos (CCZ):", error);
    return { success: false, error: "Erro ao carregar os procedimentos." };
  }
}

// ── OBTER UM PROCEDIMENTO (para edição) ─────────────────────────────────────
export async function obterProcedimento(id) {
  try {
    await requirePermissao(MODULOS.CCZ, "procedimentos", "visualizar");

    const procId = String(id || "").trim();
    if (!procId)
      return { success: false, error: "Id do procedimento não informado." };

    const p = await prisma.cadastroProcedimento.findUnique({
      where: { id: procId },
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
      },
    });
    if (!p) return { success: false, error: "Procedimento não encontrado." };

    // Retorno de acompanhamento: a origem vem do vínculo com a fiscalização
    // (mesmo animal + data do atendimento), exibida na ficha e no termo.
    const origemRetorno = await obterOrigemRetorno(p);
    const dataRetorno = dateParaYMD(p.dataRetorno);

    const tutorPessoa = p.animal?.tutor?.pessoa || null;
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
      id: p.id,
      animalId: p.animalId,
      animalNome: p.animal?.nome || "",
      animalEspecie: p.animal?.especie || "",
      animalSexo:
        p.animal?.sexo === "F"
          ? "Fêmea"
          : p.animal?.sexo === "M"
            ? "Macho"
            : "",
      animalPorte: p.animal?.porte || "",
      animalIdade: p.animal?.idade || "",
      animalRaca: p.animal?.raca || "",
      animalLabel: `${p.animal?.nome?.trim() || "Sem nome"} (${p.animalId})`,
      tutorNome: tutorPessoa?.nomeCompleto || "",
      tutorTelefone: tutorPessoa?.telefone || "",
      tipo: p.tipo,
      dataProcedimento: dateParaYMD(p.dataProcedimento),
      veterinario: p.veterinario || "",
      status: p.status || "Agendado",
      descricao: p.descricao || "",
      medicacaoPrescrita: p.medicacaoPrescrita || "",
      temRetorno: dataRetorno ? "Sim" : "Não",
      dataRetorno,
      origemRetorno,
      // Adicionar objetos completos para geração de termos
      animal: p.animal
        ? {
            id: p.animal.id,
            nome: p.animal.nome,
            especie: p.animal.especie,
            raca: p.animal.raca,
            sexo:
              p.animal.sexo === "F"
                ? "Fêmea"
                : p.animal.sexo === "M"
                  ? "Macho"
                  : "",
            porte: p.animal.porte || "",
            idade: p.animal.idade || "",
            raca: p.animal.raca || "",
            pelagem: p.animal.pelagem || "",
            possuiIdentificacao: p.animal.possuiIdentificacao || "",
            situacao: p.animal.situacao || "",
          }
        : null,
      tutor: tutorPessoa
        ? {
            nome: tutorPessoa.nomeCompleto,
            cpf: tutorPessoa.cpf,
            telefone: tutorPessoa.telefone,
            endereco: enderecoFormatado,
          }
        : null,
    };

    return { success: true, data };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao obter procedimento (CCZ):", error);
    return { success: false, error: "Erro ao carregar o procedimento." };
  }
}

// ── EXCLUIR PROCEDIMENTO ────────────────────────────────────────────────────
export async function excluirProcedimento(id) {
  try {
    const user = await requirePermissao(MODULOS.CCZ, "procedimentos", "excluir");

    const procId = String(id || "").trim();
    if (!procId)
      return { success: false, error: "ID do procedimento não informado." };

    // Verifica se o procedimento existe
    const procedimento = await prisma.cadastroProcedimento.findUnique({
      where: { id: procId },
    });

    if (!procedimento) {
      return { success: false, error: "Procedimento não encontrado." };
    }

    // Remove o procedimento
    await prisma.cadastroProcedimento.delete({
      where: { id: procId },
    });

    await registrarAuditoria({
      user,
      acao: "EXCLUIR",
      modulo: "CCZ",
      entidade: "Procedimento",
      entidadeId: procId,
      descricao: `Procedimento '${procedimento.tipo}' excluído (animal ${procedimento.animalId})`,
    });

    revalidatePath("/ccz");
    return { success: true };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao excluir procedimento (CCZ):", error);
    return { success: false, error: "Erro ao excluir o procedimento." };
  }
}
