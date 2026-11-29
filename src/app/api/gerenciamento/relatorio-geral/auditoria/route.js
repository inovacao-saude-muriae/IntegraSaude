import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { usuarioDaSessao } from "@/lib/auth";
import { registrarAuditoria } from "@/lib/audit";
import {
  consultarAuditoriaPessoa,
  exportarAuditoriaPessoa,
  permissoesDoRelatorio,
} from "@/lib/relatorioGeral";

// GET /api/gerenciamento/relatorio-geral/auditoria?cpf=...&...  → página
// GET ...&exportar=1                                            → todas as linhas
//
// Duas permissões distintas: `auditoria:visualizar` para a lista e
// `auditoria:exportar` para a exportação. Ambas checadas aqui, no servidor.
export async function GET(req) {
  try {
    const sessao = await usuarioDaSessao();
    if (!sessao) {
      return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
    }

    const permissoes = await permissoesDoRelatorio(sessao);
    const { searchParams } = new URL(req.url);
    const exportar = searchParams.get("exportar") === "1";

    if (exportar && !permissoes.AUDITORIA_EXPORTAR) {
      return NextResponse.json(
        { error: "Sem permissão para exportar a auditoria" },
        { status: 403 },
      );
    }
    if (!permissoes.AUDITORIA) {
      return NextResponse.json(
        { error: "Sem permissão para visualizar a auditoria" },
        { status: 403 },
      );
    }

    const cpf = String(searchParams.get("cpf") || "").replace(/\D/g, "");
    // Vínculos indiretos: a pessoa como tutora → animais → registros do CCZ.
    const animais = await prisma.animal.findMany({
      where: { pessoaCpf: cpf },
      select: { id: true },
    });
    const filtros = {
      cpf,
      animais: animais.map((a) => a.id),
      modulo: searchParams.get("modulo") || "",
      funcionalidade: searchParams.get("funcionalidade") || "",
      acao: searchParams.get("acao") || "",
      usuario: searchParams.get("usuario") || "",
      dataInicio: searchParams.get("dataInicio") || "",
      dataFim: searchParams.get("dataFim") || "",
    };

    if (exportar) {
      const resultado = await exportarAuditoriaPessoa(filtros);
      const pessoa = await prisma.pessoa.findUnique({
        where: { cpf },
        select: { nomeCompleto: true },
      });
      await registrarAuditoria({
        user: sessao,
        acao: "OUTRO",
        modulo: "GESTAO",
        entidade: "relatorio_geral_auditoria",
        entidadeId: cpf,
        descricao: "Exportação da auditoria da pessoa",
        detalhes: { pessoaCpf: cpf, registros: resultado.itens.length, filtros },
      });
      return NextResponse.json({
        ...resultado,
        pessoa: pessoa?.nomeCompleto || "",
        geradoEm: new Date().toISOString(),
      });
    }

    const resultado = await consultarAuditoriaPessoa({
      ...filtros,
      page: searchParams.get("page"),
      limit: searchParams.get("limit"),
    });
    return NextResponse.json(resultado);
  } catch (error) {
    if ([400, 401, 403, 404].includes(error?.status)) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Erro na auditoria do Relatório Geral:", error?.message);
    return NextResponse.json({ error: "Erro ao consultar a auditoria" }, { status: 500 });
  }
}
