"use server";

// ═══════════════════════════════════════════════════════════════════════════
// CATÁLOGO DE SERVIÇOS DA JUNTA — fonte única de leitura e criação
//
// `junta_servicos` + `junta_especialidades` são o catálogo oficial de Serviços
// e Especialidades (Gerenciamento › Serviços e Especialidades e a aba da Junta
// Reguladora usam o MESMO registro). Este módulo é o único lugar que fala com
// essas duas tabelas para catálogo — o cadastro manual
// (junta-reguladora/servicosActions) e a importação por planilha
// (gerenciamento/servicos-especialidades/servicosImportacao) passam por aqui.
//
// Regras:
//   • nome único: comparação sem acento e sem caixa, gravação em CAIXA ALTA;
//   • nada é reativado nem renomeado por aqui;
//   • especialidade sempre pertence a um serviço.
// ═══════════════════════════════════════════════════════════════════════════

import { prisma } from "@/lib/prisma";
import { normalizarNomeCaixaAlta } from "@/lib/nomeCaixaAlta";

/** Comparação de nome sem acento e sem caixa (só para casar, nunca para gravar). */
async function chaveNomeServico(valor) {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

/**
 * Catálogo completo para conferência e classificação.
 * Devolve serviços (todos, ativos e inativos) e especialidades com o nome do
 * serviço ao qual pertencem.
 */
export async function carregarCatalogoServicos() {
  const [servicos, especialidades] = await Promise.all([
    prisma.servico.findMany({
      select: { id: true, nome: true, ativo: true },
      orderBy: { nome: "asc" },
    }),
    prisma.especialidade.findMany({
      select: { id: true, nome: true, ativo: true, servicoId: true, servico: { select: { nome: true } } },
      orderBy: { nome: "asc" },
    }),
  ]);

  return {
    servicos,
    especialidades: especialidades.map((e) => ({
      id: e.id,
      nome: e.nome,
      ativo: e.ativo,
      servicoId: e.servicoId,
      servicoNome: e.servico?.nome || "",
    })),
  };
}

/**
 * Garante que o serviço exista (nome único, sem diferenciar acento/caixa).
 * Devolve { id, criado }. Não reativa um serviço inativo.
 */
export async function criarServicoTx(nome, db = prisma) {
  const limpo = normalizarNomeCaixaAlta(nome);
  if (!limpo) throw new Error("Informe o serviço.");

  const alvo = chaveNomeServico(limpo);
  const existentes = await db.servico.findMany({
    select: { id: true, nome: true },
  });
  const existente = existentes.find((s) => chaveNomeServico(s.nome) === alvo);
  if (existente) return { id: existente.id, criado: false };

  // upsert: se a linha foi criada por outra transação entre a conferência e
  // esta gravação, o banco devolve o registro existente em vez de estourar a
  // unicidade de `nome`.
  const novo = await db.servico.upsert({
    where: { nome: limpo },
    update: {},
    create: { nome: limpo },
  });
  return { id: novo.id, criado: true };
}

/**
 * Garante que a especialidade exista dentro do serviço (nome único no serviço,
 * sem diferenciar acento/caixa). Devolve { id, criado }.
 */
export async function criarEspecialidadeTx(servicoId, nome, db = prisma) {
  const limpo = normalizarNomeCaixaAlta(nome);
  if (!limpo) throw new Error("Informe a especialidade.");

  const alvo = chaveNomeServico(limpo);
  const existentes = await db.especialidade.findMany({
    where: { servicoId: Number(servicoId) },
    select: { id: true, nome: true },
  });
  const existente = existentes.find((e) => chaveNomeServico(e.nome) === alvo);
  if (existente) return { id: existente.id, criado: false };

  const nova = await db.especialidade.create({
    data: { nome: limpo, servicoId: Number(servicoId) },
  });
  return { id: nova.id, criado: true };
}
