import { NextResponse } from "next/server";
import { carregarSessao, primeiroAcessoPendente } from "@/lib/auth";
import { obterContextoEfetivo, MODULOS } from "@/lib/permissions";
import { MODULOS_CATALOGO, PERFIS_INFO } from "@/lib/permissoesCatalogo";

// ═══════════════════════════════════════════════════════════════════════════
// /api/me — contexto efetivo de acesso do usuário autenticado
// ─────────────────────────────────────────────────────────────────────────
// A sessão vem da fonte única (lib/auth): cookie presente, sessão registrada no
// banco, não expirada e usuário ativo.
//
// Devolve o que o usuário PODE fazer, já decidido no servidor:
//   • módulos com vínculo ativo, com perfis, escopo e serviços;
//   • permissões efetivas por módulo (formato "funcionalidade:permissao");
//   • a lista plana de permissões, para checagens rápidas na interface.
//
// A Sidebar e as telas NÃO recalculam nada: só consomem isto. Vínculo inativo,
// perfil desconhecido ou escopo contraditório ficam de fora (fail-closed).
// `role` e `isGestor` NÃO existem mais aqui: `users.role` foi removido do banco
// e a Gestão Geral é apenas o módulo GESTAO com suas permissões explícitas.
// ═══════════════════════════════════════════════════════════════════════════

export async function GET() {
  try {
    const ctx = await carregarSessao();
    if (!ctx) {
      return NextResponse.json({ error: "Sessão expirada" }, { status: 401 });
    }

    const user = ctx.user;
    // Estado de primeiro acesso: vem do banco (users.primeiro_acesso), não do
    // JWT. A tela de troca de senha e a página Início leem este campo.
    const primeiroAcesso = await primeiroAcessoPendente(ctx);
    const efetivo = await obterContextoEfetivo(user);

    const modulos = Object.values(efetivo.modulos).map((m) => ({
      modulo: m.modulo,
      nome: MODULOS_CATALOGO[m.modulo]?.nome || m.modulo,
      perfis: m.perfis,
      perfisNome: m.perfis.map((p) => PERFIS_INFO[p]?.nome || p),
      escopo: m.escopo,
      servicos: m.servicos,
      permissoes: m.permissoes,
    }));

    return NextResponse.json(
      {
        user: {
          id: user.id, // identificador interno (compatibilidade com o frontend)
          nomeCompleto: user.nome,
          cpf: user.cpf,
          login: user.login,
          tipoConta: user.tipoConta,
          cargo: user.cargo || null,
          primeiroAcesso,

          // ── Contexto efetivo (fonte única da UI) ──
          modulos,
          permissoes: efetivo.permissoes,
          // "Tem o módulo Gestão Geral" — só para rótulo/identificação visual.
          // NÃO é autorização: qualquer decisão usa `permissoes`/`modulos`.
          gestaoGeral: modulos.some((m) => m.modulo === MODULOS.GESTAO),
        },
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("Erro na rota /api/me:", error);
    return NextResponse.json({ error: "Erro interno no servidor" }, { status: 500 });
  }
}
