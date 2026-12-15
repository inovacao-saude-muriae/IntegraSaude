import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAcessoModulo, requirePermissao } from "@/lib/auth";
import { MODULOS } from "@/lib/permissions";
import { registrarAuditoria } from "@/lib/audit";

const formatarData = (data) => {
  if (!data) return null;
  return new Date(data).toISOString().slice(0, 10);
};

// GET /api/ccz/animais/[id] - obter dados completos de um animal
export async function GET(request, context) {
  try {
    await requireAcessoModulo(MODULOS.CCZ);

    const { params } = context;
    const id = decodeURIComponent(params.id);


    if (!id) {
      return NextResponse.json({ error: "ID não informado" }, { status: 400 });
    }

    const animal = await prisma.animal.findUnique({
      where: { id },
      include: {
        tutor: {
          include: {
            pessoa: true,
          },
        },
      },
    });


    if (!animal) {
      return NextResponse.json({ error: "Animal não encontrado" }, { status: 404 });
    }

    const dados = {
      id: animal.id,
      nome: animal.nome || "",
      especie: animal.especie || "",
      sexo: animal.sexo === "F" ? "Fêmea" : "Macho",
      porte: animal.porte || "",
      idade: animal.idade || "",
      castrado: animal.castrado || "Não",
      fotoUrl: animal.fotoUrl || "",
      doencaCronica: animal.doencaCronica || "Não",
      apetiteNormal: animal.apetiteNormal || "Normal",
      sintomasVomitoDiarreia: animal.sintomasVomitoDiarreia || "Não",
      emTratamento: animal.emTratamento || "Não",
      qualTratamento: animal.qualTratamento || "",
      observacoes: animal.observacoes || "",
      dataCadastro: formatarData(animal.dataCadastro),
      // Dados do tutor
      tutor: animal.tutor ? {
        cpf: animal.tutor.pessoa?.cpf || "",
        nome: animal.tutor.pessoa?.nomeCompleto || "",
        telefone: animal.tutor.pessoa?.telefone || "",
      } : null,
    };

    return NextResponse.json(dados);
  } catch (error) {
    console.error("Erro ao obter animal:", error);
    return NextResponse.json(
      { error: error.message || "Erro ao carregar animal" },
      { status: 500 }
    );
  }
}

// DELETE /api/ccz/animais/[id] - excluir um animal
export async function DELETE(request, context) {
  // AUTORIZAÇÃO: excluir animal exige a permissão própria `animais:excluir`
  // (mesma regra da Server Action `excluirAnimal`). Ter acesso ao módulo CCZ
  // NÃO basta. A guarda é avaliada antes de qualquer leitura.
  let user;
  try {
    user = await requirePermissao(MODULOS.CCZ, "animais", "excluir");
  } catch (erro) {
    const status = erro?.status === 401 ? 401 : erro?.status === 403 ? 403 : 500;
    if (status === 500) console.error("Erro ao autorizar exclusão de animal:", erro);
    return NextResponse.json(
      {
        error:
          status === 401
            ? "Sessão inválida ou expirada."
            : status === 403
              ? "Acesso negado: você não tem permissão para esta operação."
              : "Erro ao excluir animal",
      },
      { status },
    );
  }

  try {
    const params = await context?.params;
    const id = decodeURIComponent(params?.id ?? "");

    if (!id) {
      return NextResponse.json({ error: "ID não informado" }, { status: 400 });
    }

    const animal = await prisma.animal.findUnique({
      where: { id },
      include: {
        procedimentos: { select: { id: true } },
        esporotricose: { select: { id: true } },
        leishmanioses: { select: { id: true } },
        fiscalizacoes: { select: { id: true } },
        fichasGrs: { select: { id: true } },
        denuncias: { select: { id: true } },
        termos: { select: { id: true } },
      },
    });

    if (!animal) {
      return NextResponse.json({ error: "Animal não encontrado" }, { status: 404 });
    }

    // O histórico do animal nunca é apagado (mesma regra de `excluirAnimal`):
    // qualquer uma das sete relações bloqueia a exclusão.
    const registros = [
      { nome: "procedimento(s)", qtd: animal.procedimentos?.length || 0 },
      { nome: "registro(s) de esporotricose", qtd: animal.esporotricose?.length || 0 },
      {
        nome: "fiscalização(ões) de leishmaniose",
        qtd: animal.leishmanioses?.length || 0,
      },
      { nome: "fiscalização(ões)", qtd: animal.fiscalizacoes?.length || 0 },
      { nome: "ficha(s) GRS", qtd: animal.fichasGrs?.length || 0 },
      { nome: "denúncia(s)", qtd: animal.denuncias?.length || 0 },
      { nome: "termo(s) de internação", qtd: animal.termos?.length || 0 },
    ].filter((r) => r.qtd > 0);

    if (registros.length > 0) {
      const total = registros.reduce((soma, r) => soma + r.qtd, 0);
      const lista = registros.map((r) => `${r.qtd} ${r.nome}`).join(", ");
      return NextResponse.json(
        {
          error: `Não é possível excluir este animal: existem ${total} registro(s) vinculado(s) (${lista}). O histórico do animal é preservado.`,
        },
        { status: 400 },
      );
    }

    await prisma.animal.delete({ where: { id } });

    await registrarAuditoria({
      user,
      acao: "EXCLUIR",
      modulo: "CCZ",
      entidade: "Animal",
      entidadeId: id,
      descricao: `Animal '${animal.nome || id}' excluído`,
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    // FK PROTECT/RESTRICT: a exclusion continua bloqueada no banco.
    if (error?.code === "P2003") {
      return NextResponse.json(
        {
          error:
            "Não é possível excluir este animal: existem registros vinculados a ele. O histórico é preservado.",
        },
        { status: 400 },
      );
    }
    console.error("Erro ao excluir animal:", error);
    return NextResponse.json({ error: "Erro ao excluir animal" }, { status: 500 });
  }
}
