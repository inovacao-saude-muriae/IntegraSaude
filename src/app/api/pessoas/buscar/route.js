import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { usuarioDaSessao, requireAcessoPessoas } from "@/lib/auth";
import { MODULOS, usuarioTemPermissao } from "@/lib/permissions";

/**
 * GET /api/pessoas/buscar?termo=searchTerm
 * Search pessoas by name or CPF (alternative endpoint for legacy code)
 */
export async function GET(req) {
  try {
    // Quem opera Processos (Câmara Técnica) também busca o paciente no
    // cadastro único: a tela de Processos Cirúrgicos usa este endpoint.
    const sessao = await usuarioDaSessao();
    const podePorProcessos =
      sessao &&
      (await usuarioTemPermissao(
        sessao,
        MODULOS.PROCESSOS,
        "processo_judicial",
        "visualizar",
      ));
    if (!podePorProcessos) await requireAcessoPessoas();

    const { searchParams } = new URL(req.url);
    const termo = searchParams.get("termo");

    if (!termo || termo.trim().length < 2) {
      return NextResponse.json({ success: true, results: [] });
    }

    const searchTerm = termo.trim();
    // CPF é procurado pelos dígitos (o cadastro único guarda só números), para
    // que a busca aceite "910.000.009-40" e "91000000940".
    const digitos = searchTerm.replace(/\D/g, "");
    // Busca de pessoas não unificadas. `?incluirIndisponiveis=1` também traz as
    // falecidas (histórico de processo/bloqueio): o campo Situação Cadastral
    // informa a indisponibilidade e o backend bloqueia o novo vínculo.
    const incluirIndisponiveis = searchParams.get("incluirIndisponiveis") === "1";
    // Pessoa FALECIDA continua localizável por nome/CPF em todos os módulos:
    // pesquisa e consulta de histórico são permitidas. O bloqueio de novos
    // vínculos é decidido depois, pela situação (frontend e backend).
    const where = {
      ...(incluirIndisponiveis ? {} : { NOT: { situacao: "FALECIDO" } }),
      unificadoEmCpf: null,
      OR: [
        { nomeCompleto: { contains: searchTerm, mode: "insensitive" } },
        ...(digitos.length >= 3 ? [{ cpf: { contains: digitos } }] : []),
      ],
    };

    const pessoas = await prisma.pessoa.findMany({
      where,
      take: 20,
      orderBy: { nomeCompleto: "asc" },
      // A pasta GLOBAL de `pessoa.numero_pasta` não é mais enviada: cada módulo
      // tem a sua (Processos usa `processos_pastas`). O campo continua no banco
      // para compatibilidade, mas não é lido nem exibido por este endpoint.
      select: {
        cpf: true,
        nomeCompleto: true,
        dataNascimento: true,
        nomeMae: true,
        telefone: true,
        cns: true,
        sexo: true,
        // Situação cadastral (fonte única em `pessoa`): os módulos apenas exibem.
        situacao: true,
        ubsReferencia: {
          select: {
            id: true,
            nome: true,
            cnes: true,
          },
        },
        // Endereço atual (cadastro central) para o container de identificação.
        enderecos: {
          where: { enderecoAtual: true },
          take: 1,
          select: {
            logradouro: true,
            numero: true,
            complemento: true,
            bairro: true,
            cidade: true,
            uf: true,
            cep: true,
          },
        },
      },
    });

    return NextResponse.json({ success: true, results: pessoas });
  } catch (error) {
    console.error("[GET /api/pessoas/buscar]", error);
    const status = error.status || 500;
    return NextResponse.json(
      { success: false, error: error.message || "Erro ao buscar pessoas" },
      { status }
    );
  }
}
