"use server";

// ═══════════════════════════════════════════════════════════════════════════
// CCZ › ANIMAIS E PESSOAS — BUSCAS (somente leitura)
// ─────────────────────────────────────────────────────────────────────────
// Busca suspensa de pessoas (tutor), busca de animais para os seletores dos
// cadastros e leitura de um animal para o formulário de edição. Extraído de
// `actions.js` sem alterar implementação, assinatura, permissões, consultas,
// normalização de dados, tratamento de erros nem estrutura dos retornos.
// Nenhuma função aqui grava.
// ═══════════════════════════════════════════════════════════════════════════

import { prisma } from "@/lib/prisma";
import { requirePermissao } from "@/lib/auth";
import { MODULOS } from "@/lib/permissions";
import { soDigitos } from "@/lib/pessoa";

// ── BUSCAR PESSOAS (autocomplete do campo "Nome completo" do Tutor) ─────────
export async function buscarPessoasCCZ(termo = "") {
  try {
    await requirePermissao(MODULOS.CCZ, "tutores", "visualizar");

    const termoLimpo = String(termo || "").trim();
    const termoDigitos = soDigitos(termoLimpo);

    // Situação cadastral (fonte única): a busca mostra também as pessoas
    // FALECIDAS (pesquisa e consulta são permitidas); o vínculo novo é
    // bloqueado depois, com a mensagem única. Unificadas ficam fora.
    const where = termoLimpo
      ? {
          unificadoEmCpf: null,
          OR: [
            { nomeCompleto: { contains: termoLimpo, mode: "insensitive" } },
            ...(termoDigitos ? [{ cpf: { contains: termoDigitos } }] : []),
          ],
        }
      : { unificadoEmCpf: null };

    const pessoas = await prisma.pessoa.findMany({
      where,
      orderBy: { nomeCompleto: "asc" },
      take: 8,
      include: {
        enderecos: { where: { enderecoAtual: true }, take: 1 },
        tutor: true,
      },
    });

    return { success: true, data: pessoas.map(serializarPessoa) };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao buscar pessoas (CCZ):", error);
    return { success: false, error: "Erro ao buscar pessoas." };
  }
}


// ── OBTER UM ANIMAL (para carregar no formulário de edição) ─────────────────
export async function obterAnimal(id) {
  try {
    await requirePermissao(MODULOS.CCZ, "animais", "visualizar");

    const animalId = String(id || "").trim();
    if (!animalId)
      return { success: false, error: "Id do animal não informado." };

    const a = await prisma.animal.findUnique({
      where: { id: animalId },
      include: { tutor: { include: { pessoa: true } } },
    });
    if (!a) return { success: false, error: "Animal não encontrado." };

    // "Doença crônica: ..." foi concatenada em observacoes ao salvar; aqui
    // separamos de volta para preencher o campo "qual doença" na edição.
    let qualDoenca = "";
    let observacoes = a.observacoes || "";
    const m = observacoes.match(/^Doença crônica:\s*(.*)(?:\n([\s\S]*))?$/);
    if (a.doencaCronica === "Sim" && m) {
      qualDoenca = (m[1] || "").trim();
      observacoes = (m[2] || "").trim();
    }

    const data = {
      fotoUrl: a.fotoUrl || "",
      id: a.id,
      nome: a.nome || "",
      especie: a.especie || "",
      sexo: a.sexo === "F" ? "Fêmea" : "Macho",
      porte: a.porte || "",
      idade: a.idade || "",
      possuiResponsavel: a.possuiResponsavel === "Sim" ? "Sim" : "Não",
      pessoaCpf: a.pessoaCpf || "",
      tutorNome: a.tutor?.pessoa?.nomeCompleto || "",
      // Os campos de raça/pelagem e identificação passaram a ser cadastrais:
      // sem eles aqui, a edição pela ficha apagaria o que já estava gravado.
      raca: a.raca || "",
      pelagem: a.pelagem || "",
      possuiIdentificacao: a.possuiIdentificacao || "Não",
      castrado: a.castrado || "Não",
      doencaCronica: a.doencaCronica || "Não",
      qualDoenca,
      apetiteNormal: a.apetiteNormal || "Sim",
      sintomasVomitoDiarreia: a.sintomasVomitoDiarreia || "Não",
      emTratamento: a.emTratamento || "Não",
      qualTratamento: a.qualTratamento || "",
      observacoes,
      situacao: a.situacao || "",
      // Data de devolução (YYYY-MM-DD para o input type="date"); vazio se nula.
      dataDevolucao: a.dataDevolucao
        ? new Date(a.dataDevolucao).toISOString().slice(0, 10)
        : "",
    };

    return { success: true, data };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao obter animal (CCZ):", error);
    return { success: false, error: "Erro ao carregar o animal." };
  }
}


// ── BUSCAR ANIMAIS (autocomplete do seletor de animal em Procedimentos) ─────
export async function buscarAnimaisCCZ(termo = "") {
  try {
    await requirePermissao(MODULOS.CCZ, "animais", "visualizar");

    const termoLimpo = String(termo || "").trim();

    const where = termoLimpo
      ? {
          OR: [
            { nome: { contains: termoLimpo, mode: "insensitive" } },
            { id: { contains: termoLimpo, mode: "insensitive" } },
            { especie: { contains: termoLimpo, mode: "insensitive" } },
          ],
        }
      : {};

    const animais = await prisma.animal.findMany({
      where,
      orderBy: { dataCadastro: "desc" },
      take: 8,
      include: { tutor: { include: { pessoa: true } } },
    });

    const data = animais.map((a) => ({
      id: a.id,
      nome: a.nome || "",
      especie: a.especie || "",
      sexo: a.sexo === "F" ? "Fêmea" : "Macho",
      porte: a.porte || "",
      tutorNome: a.tutor?.pessoa?.nomeCompleto || "",
      pessoaCpf: a.tutor?.pessoaCpf || "",
    }));

    return { success: true, data };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao buscar animais (CCZ):", error);
    return { success: false, error: "Erro ao buscar animais." };
  }
}

