"use server";

// ═══════════════════════════════════════════════════════════════════════════
// CCZ › TUTORES — AÇÕES (Pessoa Central + endereço + ccz_tutores)
// ─────────────────────────────────────────────────────────────────────────
// Listagem de tutores com seus animais, cadastro/edição e exclusão de tutor.
// Extraído de `actions.js` sem alterar implementação, assinatura, permissões,
// validação de CPF e da situação cadastral, transações, gravação de endereço,
// vínculos tutor↔animal, auditoria, revalidação de rotas, tratamento de erros
// nem estrutura dos retornos.
// O CPF é a chave da Pessoa Central: nenhum dado pessoal é duplicado aqui.
// ═══════════════════════════════════════════════════════════════════════════

import { prisma } from "@/lib/prisma";
import { requirePermissao } from "@/lib/auth";
import { registrarAuditoria } from "@/lib/audit";
import { MODULOS } from "@/lib/permissions";
import { revalidatePath } from "next/cache";
import { normalizarCpfChave } from "@/lib/cpf";
import { validarPessoaParaVinculo } from "@/lib/situacaoPessoaGuard";
import {
  soDigitos,
  validarCpf,
  upsertPessoaTx,
  gravarEnderecoTx,
} from "@/lib/pessoa";

// Formata a data (YYYY-MM-DD) usada pelos inputs type="date".
const dataParaInput = (data) => {
  if (!data) return "";
  return new Date(data).toISOString().slice(0, 10);
};

// Monta o objeto serializável de uma pessoa + endereço atual (+ dados de tutor).
const serializarPessoa = (pessoa) => {
  const endereco = pessoa.enderecos?.[0] || null;
  const tutor = pessoa.tutor || null;
  return {
    cpf: pessoa.cpf,
    nomeCompleto: pessoa.nomeCompleto,
    situacao: pessoa.situacao || "ATIVO",
    ativo: pessoa.ativo !== false,
    sexo: pessoa.sexo || "Masculino",
    dataNascimento: dataParaInput(pessoa.dataNascimento),
    nomeMae: pessoa.nomeMae || "",
    telefone: pessoa.telefone || "",
    cns: pessoa.cns || "",
    logradouro: endereco?.logradouro || "",
    numero: endereco?.numero || "",
    complemento: endereco?.complemento || "",
    bairro: endereco?.bairro || "",
    cidade: endereco?.cidade || "Muriaé",
    uf: endereco?.uf || "MG",
    cep: endereco?.cep || "",
    // Dados complementares específicos do CCZ (preenche o form ao reabrir).
    jaEhTutor: Boolean(tutor),
    rg: tutor?.rg || "",
    tutorSexo: tutor?.sexo || "",
    profissao: tutor?.profissao || "",
    telefoneSecundario: tutor?.telefoneSecundario || "",
    pontoReferencia: tutor?.pontoReferencia || "",
    observacoes: tutor?.observacoes || "",
  };
};

// ── LISTAR TUTORES COM SEUS ANIMAIS (aba Tutor > Lista) ─────────────────────
export async function listarTutoresComAnimais() {
  try {
    await requirePermissao(MODULOS.CCZ, "tutores", "visualizar");

    const tutores = await prisma.tutor.findMany({
      include: {
        pessoa: true,
        animais: { orderBy: { dataCadastro: "desc" } },
      },
      orderBy: { pessoa: { nomeCompleto: "asc" } },
    });

    const data = tutores.map((t) => ({
      pessoaCpf: t.pessoaCpf,
      nome: t.pessoa?.nomeCompleto || "",
      situacao: t.pessoa?.situacao || "ATIVO",
      cpf: t.pessoa?.cpf || "",
      cns: t.pessoa?.cns || "",
      telefone: t.pessoa?.telefone || "",
      animais: (t.animais || []).map((a) => ({
        id: a.id,
        nome: a.nome || "",
        especie: a.especie || "",
        sexo: a.sexo === "F" ? "Fêmea" : "Macho",
        porte: a.porte || "",
        idade: a.idade || "",
        castrado: a.castrado || "Não",
      })),
    }));

    return { success: true, data };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao listar tutores com animais (CCZ):", error);
    return { success: false, error: "Erro ao carregar os tutores." };
  }
}

// ── SALVAR TUTOR (Pessoa + Endereço + ccz_tutores) ──────────────────────────
export async function salvarTutor(dados) {
  try {
    const user = await requirePermissao(MODULOS.CCZ, "tutores", "criar");

    if (!validarCpf(dados.cpf)) {
      return {
        success: false,
        error: "CPF inválido. Verifique os dígitos informados.",
      };
    }
    if (!dados.nomeCompleto?.trim()) {
      return { success: false, error: "Nome completo é obrigatório." };
    }
    if (!dados.dataNascimento) {
      return { success: false, error: "Data de nascimento é obrigatória." };
    }
    if (!soDigitos(dados.telefone)) {
      return { success: false, error: "Telefone é obrigatório." };
    }

    const cpf = soDigitos(dados.cpf);

    // A Pessoa é a MESMA do Cadastro de Pacientes (fonte única). Em cadastro
    // novo, um CPF que já existe é reaproveitado — nunca duplicado.
    const pessoaExistente = await prisma.pessoa.findUnique({
      where: { cpf },
      select: {
        cpf: true,
        nomeCompleto: true,
        situacao: true,
        unificadoEmCpf: true,
      },
    });
    if (pessoaExistente?.unificadoEmCpf) {
      return {
        success: false,
        error: `Este CPF pertence a um cadastro unificado em ${pessoaExistente.nomeCompleto}. Selecione o cadastro principal pela busca.`,
      };
    }
    if (pessoaExistente && !dados.jaEhTutor) {
      // Regra central de novo vínculo (mesma função dos demais módulos).
      const aptoTutor = await validarPessoaParaVinculo(pessoaExistente.cpf);
      if (!aptoTutor.ok) return { success: false, error: aptoTutor.error };
    }
    const pessoaJaExiste = Boolean(pessoaExistente);

    // O formulário do tutor é EXATAMENTE o do paciente (Pessoa central): os
    // campos complementares de `ccz_tutores` deixaram de ser editados. Os dados
    // já gravados permanecem na tabela (nada é apagado); só não são tocados.
    // Situação cadastral: gravada apenas na CRIAÇÃO da pessoa (alterá-la exige
    // confirmação e justificativa, em alterarSituacaoPessoa).
    const dadosPessoa = { ...dados };
    delete dadosPessoa.situacao;

    await prisma.$transaction(async (tx) => {
      await upsertPessoaTx(tx, pessoaJaExiste ? dadosPessoa : dados);
      await gravarEnderecoTx(tx, cpf, dados);
      // Vínculo de tutor: cria só a chave quando ainda não existir; em update
      // não há campo do formulário a gravar (preserva o que já estava lá).
      await tx.tutor.upsert({
        where: { pessoaCpf: cpf },
        update: {},
        create: { pessoaCpf: cpf },
      });
    });

    await registrarAuditoria({
      user,
      acao: pessoaJaExiste ? "EDITAR" : "CRIAR",
      modulo: "CCZ",
      entidade: "Tutor",
      entidadeId: cpf,
      descricao: `Tutor '${String(dados.nomeCompleto).trim()}' ${pessoaJaExiste ? "atualizado" : "cadastrado"}`,
    });

    revalidatePath("/ccz");
    return { success: true, data: { pessoaCpf: cpf } };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    if (error.code === "P2002") {
      return { success: false, error: "CPF ou CNS já cadastrado." };
    }
    if (error.code === "P2003") {
      return { success: false, error: "Registro vinculado inválido." };
    }
    console.error("Erro ao salvar tutor (CCZ):", error);
    return { success: false, error: error.message || "Erro ao salvar tutor." };
  }
}

export async function listarTutores() {
  try {
    await requirePermissao(MODULOS.CCZ, "tutores", "visualizar");

    const tutores = await prisma.tutor.findMany({
      include: { pessoa: true },
      orderBy: { pessoa: { nomeCompleto: "asc" } },
    });

    const data = tutores.map((t) => ({
      pessoaCpf: t.pessoaCpf,
      nome: t.pessoa?.nomeCompleto || "",
      telefone: t.pessoa?.telefone || "",
      rg: t.rg || "",
    }));

    return { success: true, data };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao listar tutores (CCZ):", error);
    return { success: false, error: "Erro ao carregar os tutores." };
  }
}

export async function excluirTutor(pessoaCpf) {
  try {
    const user = await requirePermissao(MODULOS.CCZ, "tutores", "excluir");
    const cpf = normalizarCpfChave(pessoaCpf);

    const tutor = await prisma.tutor.findUnique({
      where: { pessoaCpf: cpf },
      include: {
        pessoa: { select: { nomeCompleto: true } },
        _count: { select: { animais: true } },
      },
    });
    if (!tutor) {
      return { success: false, error: "Tutor não encontrado." };
    }

    const animais = tutor._count?.animais || 0;
    if (animais > 0) {
      return {
        success: false,
        error:
          `Este tutor possui ${animais} animal(is) vinculado(s). ` +
          "Transfira ou desvincule os animais antes de excluir o vínculo de tutor.",
        animais,
      };
    }

    // Sem dependências: remove só o vínculo de tutor.
    await prisma.tutor.delete({ where: { pessoaCpf: cpf } });

    await registrarAuditoria({
      user,
      acao: "EXCLUIR",
      modulo: "CCZ",
      entidade: "Tutor",
      entidadeId: cpf,
      descricao: `Vínculo de tutor de '${tutor.pessoa?.nomeCompleto || cpf}' excluído (cadastro de pessoa preservado)`,
    });

    revalidatePath("/gerenciamento/tutores");
    revalidatePath("/ccz");
    return { success: true };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    if (error.code === "P2003" || error.code === "P2014") {
      return {
        success: false,
        error: "Este tutor possui registros vinculados. Nada foi excluído.",
      };
    }
    console.error("Erro ao excluir tutor (CCZ):", error);
    return { success: false, error: "Erro ao excluir o tutor." };
  }
}
