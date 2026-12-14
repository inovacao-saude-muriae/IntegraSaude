"use server";

// ═══════════════════════════════════════════════════════════════════════════
// CCZ › DENÚNCIAS — AÇÕES (gravação e listagem completa)
// ─────────────────────────────────────────────────────────────────────────
// Arquivamento, alteração de situação, cadastro e listagem completa de
// denúncias (cão agressivo). Extraído de `actions.js` sem alterar
// implementação, assinatura, permissões, validações, gravações, auditoria,
// revalidação de rotas, tratamento de erros nem estrutura dos retornos.
// A consulta paginada da tela fica em `denunciasConsultaActions.js`.
// ═══════════════════════════════════════════════════════════════════════════

import { prisma } from "@/lib/prisma";
import { requirePermissao } from "@/lib/auth";
import { registrarAuditoria } from "@/lib/audit";
import { MODULOS } from "@/lib/permissions";
import { revalidatePath } from "next/cache";
import { soDigitos } from "@/lib/pessoa";

// ── ARQUIVAR DENÚNCIA ──────────────────────────────────────────────────────
export async function arquivarDenuncia(id, motivo) {
  try {
    const user = await requirePermissao(MODULOS.CCZ, "denuncias", "editar");
    const denunciaId = String(id || "").trim();
    if (!denunciaId)
      return { success: false, error: "ID da denúncia não informado." };

    const motivoTexto = String(motivo || "").trim();
    if (motivoTexto.length < 5) {
      return {
        success: false,
        error: "Informe o motivo do arquivamento (mínimo 5 caracteres).",
      };
    }

    const denuncia = await prisma.denunciaCaoAgressivo.findUnique({
      where: { id: denunciaId },
      select: { id: true, situacao: true },
    });
    if (!denuncia) return { success: false, error: "Denúncia não encontrada." };
    if (denuncia.situacao === "Arquivada") {
      return { success: false, error: "Esta denúncia já está arquivada." };
    }

    await prisma.denunciaCaoAgressivo.update({
      where: { id: denunciaId },
      data: {
        situacao: "Arquivada",
        motivoArquivamento: motivoTexto,
        arquivadaEm: new Date(),
        arquivadaPor: user.nome || user.login || user.id,
      },
    });

    await registrarAuditoria({
      user,
      acao: "ARQUIVAR",
      modulo: "CCZ",
      entidade: "Denuncia",
      entidadeId: denunciaId,
      descricao: `Denúncia ${denunciaId} arquivada`,
      detalhes: { motivo: motivoTexto },
    });

    revalidatePath("/ccz");
    return { success: true };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao arquivar denúncia (CCZ):", error);
    return { success: false, error: "Erro ao arquivar a denúncia." };
  }
}

// ── ALTERAR SITUAÇÃO DA DENÚNCIA (Ativa / Inativa) ──────────────────────────
// Situação operacional da denúncia, independente do arquivamento.
// Ao inativar, a justificativa é obrigatória (15 a 500 caracteres); ela é
// preservada como histórico da última inativação após a reativação.
export async function alterarSituacaoDenuncia(
  id,
  situacao,
  justificativa = "",
) {
  try {
    const user = await requirePermissao(MODULOS.CCZ, "denuncias", "editar");

    const denunciaId = String(id || "").trim();
    if (!denunciaId)
      return { success: false, error: "ID da denúncia não informado." };

    const nova = String(situacao || "").trim();
    if (!["Ativa", "Inativa"].includes(nova)) {
      return {
        success: false,
        error: "Situação inválida. Use Ativa ou Inativa.",
      };
    }

    const denuncia = await prisma.denunciaCaoAgressivo.findUnique({
      where: { id: denunciaId },
      select: { id: true, situacao: true },
    });
    if (!denuncia) return { success: false, error: "Denúncia não encontrada." };

    const atual = denuncia.situacao === "Inativa" ? "Inativa" : "Ativa";
    if (atual === nova) {
      return {
        success: false,
        error: `A denúncia já está ${nova.toLowerCase()}.`,
      };
    }

    let textoJustificativa = null;
    if (nova === "Inativa") {
      textoJustificativa = String(justificativa || "").trim();
      if (textoJustificativa.length < 15) {
        return {
          success: false,
          error:
            "Informe a justificativa da inativação (mínimo 15 caracteres).",
        };
      }
      if (textoJustificativa.length > 500) {
        return {
          success: false,
          error: "A justificativa deve ter no máximo 500 caracteres.",
        };
      }
    }

    await prisma.denunciaCaoAgressivo.update({
      where: { id: denunciaId },
      data: {
        situacao: nova,
        // Reativar preserva a justificativa da última inativação.
        justificativaInativacao:
          nova === "Inativa" ? textoJustificativa : undefined,
      },
    });

    await registrarAuditoria({
      user,
      acao: nova === "Inativa" ? "DESATIVAR" : "REATIVAR",
      modulo: "CCZ",
      entidade: "Denuncia",
      entidadeId: denunciaId,
      descricao: `Denúncia ${denunciaId} ${nova === "Inativa" ? "inativada" : "reativada"}`,
      detalhes: { situacaoAnterior: atual, situacaoNova: nova },
    });

    revalidatePath("/ccz");
    return { success: true, data: { id: denunciaId, situacao: nova } };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao alterar situação da denúncia (CCZ):", error);
    return { success: false, error: "Erro ao alterar a situação da denúncia." };
  }
}

// ── SALVAR DENÚNCIA ──────────────────────────────────────────────────────────
export async function salvarDenuncia(dados) {
  try {
    const user = await requirePermissao(MODULOS.CCZ, "denuncias", "criar");

    // Gerar próximo ID no formato DEN-XX
    const denuncias = await prisma.denunciaCaoAgressivo.findMany({
      where: {
        id: {
          startsWith: "DEN-",
        },
      },
      orderBy: { id: "desc" },
      select: { id: true },
    });

    // Filtra apenas IDs no formato DEN-[número] e extrai o maior número
    let novoNumero = 1;
    for (const denuncia of denuncias) {
      const match = denuncia.id.match(/^DEN-(\d+)$/);
      if (match) {
        const numero = parseInt(match[1]);
        if (numero >= novoNumero) {
          novoNumero = numero + 1;
        }
      }
    }

    const novoId = `DEN-${String(novoNumero).padStart(2, "0")}`;

    const denuncia = await prisma.denunciaCaoAgressivo.create({
      data: {
        id: novoId,
        animalId: dados.animalId || null,
        cep: dados.cep ? soDigitos(dados.cep) : null,
        logradouro: dados.logradouro || null,
        numero: dados.numero || null,
        complemento: dados.complemento || null,
        bairro: dados.bairro || null,
        cidade: dados.cidade || "Muriaé",
        uf: dados.uf || "MG",
        pontoReferencia: dados.pontoReferencia || null,
        descricaoCao: dados.descricaoCao,
        causouRisco: dados.causouRisco,
        relato: dados.relato,
        tipo: dados.tipo || "AGRESSIVO",
      },
    });

    await registrarAuditoria({
      user,
      acao: "CRIAR",
      modulo: "CCZ",
      entidade: "Denuncia",
      entidadeId: novoId,
      descricao: `Denúncia ${novoId} registrada`,
      detalhes: { tipo: denuncia.tipo },
    });

    revalidatePath("/ccz");
    return { sucesso: true, data: denuncia };
  } catch (error) {
    console.error("Erro ao salvar denúncia:", error);
    return { sucesso: false, erro: error.message };
  }
}

// ── LISTAR DENÚNCIAS ─────────────────────────────────────────────────────────
export async function listarDenuncias(tipo) {
  try {
    await requirePermissao(MODULOS.CCZ, "denuncias", "visualizar");

    // Filtro por tipo ("AGRESSIVO" | "DOENTE"). Sem parâmetro (callers antigos),
    // retorna todas as denúncias.
    const denuncias = await prisma.denunciaCaoAgressivo.findMany({
      where: tipo ? { tipo } : undefined,
      include: {
        animal: true,
      },
      orderBy: { dataDenuncia: "desc" },
    });

    return { sucesso: true, data: denuncias };
  } catch (error) {
    console.error("Erro ao listar denúncias:", error);
    return { sucesso: false, erro: error.message };
  }
}
