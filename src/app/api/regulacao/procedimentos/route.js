import { NextResponse } from "next/server";
import { requireAcessoModulo } from "@/lib/auth";
import { MODULOS } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

export async function GET(req) {
  try {
    await requireAcessoModulo(MODULOS.REGULACAO);

    const { searchParams } = new URL(req.url);
    const tipoExameId = searchParams.get("tipoExameId");

    const where = tipoExameId ? { tipoExameId: parseInt(tipoExameId) } : {};

    const procedimentos = await prisma.procedimento.findMany({
      where,
      include: { tipoExame: true },
      orderBy: { nome: "asc" },
    });

    return NextResponse.json({
      success: true,
      data: procedimentos.map((p) => ({
        id: p.id,
        nome: p.nome,
        valor: Number(p.valor),
        tipoExameId: p.tipoExameId,
        tipoExameNome: p.tipoExame.nome,
      })),
    });
  } catch (error) {
    // 401 sem sessão, 403 sem autorização e 500 só para erro interno.
    // A mensagem de erro interno não vai para o cliente.
    if (error?.status === 401 || error?.status === 403) {
      return NextResponse.json(
        { success: false, error: error.message },
        { status: error.status }
      );
    }
    console.error("Erro ao buscar procedimentos:", error);
    return NextResponse.json(
      { success: false, error: "Erro ao buscar procedimentos" },
      { status: 500 }
    );
  }
}
