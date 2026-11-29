import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { usuarioDaSessao } from "@/lib/auth";
import { registrarAuditoria } from "@/lib/audit";
import {
  buscarPessoasRelatorio,
  montarRelatorio,
  permissoesDoRelatorio,
} from "@/lib/relatorioGeral";

// GET /api/gerenciamento/relatorio-geral?termo=...      → busca de pessoas
// GET /api/gerenciamento/relatorio-geral?cpf=...        → relatório completo
//
// A autorização é decidida NO SERVIDOR a cada chamada: a permissão
// `relatorios:visualizar` da Gestão Geral é obrigatória e cada módulo só é
// consultado se o usuário tiver `visualizar` na funcionalidade correspondente.
export async function GET(req) {
  try {
    const sessao = await usuarioDaSessao();
    if (!sessao) {
      return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
    }

    const permissoes = await permissoesDoRelatorio(sessao);
    if (!permissoes.RELATORIO) {
      return NextResponse.json(
        { error: "Sem permissão para o Relatório Geral" },
        { status: 403 },
      );
    }

    const { searchParams } = new URL(req.url);
    const termo = searchParams.get("termo");
    if (termo !== null) {
      const results = await buscarPessoasRelatorio(termo);
      return NextResponse.json({ success: true, results });
    }

    const cpf = String(searchParams.get("cpf") || "").replace(/\D/g, "");
    if (cpf.length !== 11) {
      return NextResponse.json({ error: "CPF inválido" }, { status: 400 });
    }

    const pessoa = await prisma.pessoa.findUnique({
      where: { cpf },
      select: { nomeCompleto: true },
    });
    if (!pessoa) {
      return NextResponse.json({ error: "Pessoa não encontrada" }, { status: 404 });
    }

    const relatorio = await montarRelatorio(cpf, permissoes);

    // Consulta a dado pessoal sensível: registrada na auditoria (sem o conteúdo).
    await registrarAuditoria({
      user: sessao,
      acao: "OUTRO",
      modulo: "GESTAO",
      entidade: "relatorio_geral",
      entidadeId: cpf,
      descricao: "Consulta ao Relatório Geral da pessoa",
      detalhes: {
        pessoaCpf: cpf,
        modulos: Object.keys(relatorio.modulos),
        restritos: relatorio.restritos,
        auditoriaIncluida: relatorio.permissoes.auditoria,
      },
    });

    return NextResponse.json(relatorio);
  } catch (error) {
    if ([400, 401, 403, 404].includes(error?.status)) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Erro no Relatório Geral:", error?.message);
    return NextResponse.json({ error: "Erro ao montar o relatório" }, { status: 500 });
  }
}
