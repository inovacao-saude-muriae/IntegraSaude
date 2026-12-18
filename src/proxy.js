import { NextResponse } from "next/server";
import { jwtVerify } from "jose";
import { exigenciaDeModulo } from "@/lib/mapaRotasModulos";
import { contextoDeModulos, sessaoViva } from "@/lib/contextoProxy";
import { mfaPendentePara } from "@/lib/mfa";
import { ipDoCliente, proxiesConfiaveis } from "@/lib/rateLimitRegra";

// ═══════════════════════════════════════════════════════════════════════════
// PROXY — PROTEÇÃO DE ENTRADA
// ─────────────────────────────────────────────────────────────────────────
// Next 16 renomeou a convenção `middleware.js` -> `proxy.js` (export `proxy`).
//
// Três camadas, uma fonte de verdade:
//
//   proxy    → sessão válida + vínculo com o módulo da rota   (aqui)
//   layouts  → a mesma regra, perto dos dados                 (AcessoNegadoModulo)
//   backend  → requirePermissao / temPermissaoPura            (lib/auth.js)
//
// O proxy NÃO tem lista própria de permissões: usa `lib/mapaRotasModulos`
// (rota → módulo, projeção da árvore de rotas) e `lib/contextoProxy`
// (módulos do usuário, lidos de `user_acessos` — a mesma fonte de
// `lib/permissions.js`). Revogar um vínculo ou desativar a conta vale já na
// requisição seguinte: nada de permissão "congelada" em JWT/cookie.
//
// O proxy NÃO substitui `requirePermissao`: quem decide se a pessoa pode
// EXCLUIR, EDITAR ou CANCELAR continua sendo o backend, por funcionalidade e
// permissão do catálogo.
//
// Rotas públicas passam direto. `/api` não é autorizada aqui (cada rota
// responde 401/403 sozinha), mas passa pela checagem de PRIMEIRO ACESSO.
//
// PRIMEIRO ACESSO (regra única, para todos os módulos):
//   users.primeiro_acesso = true  →  só /trocar-senha, /login, logout e as
//   rotas de sessão (/api/me). Qualquer outra página é redirecionada para
//   /trocar-senha, e qualquer outra API responde 403. A checagem vem do banco
//   (`contextoDeModulos`), nunca do JWT, e termina no instante em que a troca
//   é gravada.
// ═══════════════════════════════════════════════════════════════════════════

const ROTAS_PUBLICAS = ["/login", "/acesso-negado"];

// A única página liberada enquanto a troca de senha obrigatória está pendente.
// (A lista oficial fica em lib/auth — ROTAS_PRIMEIRO_ACESSO —, mas o proxy não
// importa lib/auth para não arrastar `next/headers`/Prisma para o bundle do
// proxy; a regra é a mesma e há teste cobrindo as duas.)
function ehRotaDeTrocaDeSenha(pathname) {
  const limpo = String(pathname || "").split("?")[0].split("#")[0];
  return limpo === "/trocar-senha" || limpo.startsWith("/trocar-senha/");
}

// Mesma ideia para o segundo fator pendente: a ÚNICA página liberada é a
// configuração do MFA. Duplicada de lib/auth (ROTAS_MFA) pelo mesmo motivo —
// o proxy não importa lib/auth — e coberta por teste que compara as listas.
function ehRotaDeMfa(pathname) {
  const limpo = String(pathname || "").split("?")[0].split("#")[0];
  return limpo === "/configurar-mfa" || limpo.startsWith("/configurar-mfa/");
}

function ehPublica(pathname) {
  return (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/api") ||
    ROTAS_PUBLICAS.some((p) => pathname === p || pathname.startsWith(`${p}/`))
  );
}

function irParaLogin(request, pathname, extra = {}) {
  const loginUrl = new URL("/login", request.url);
  loginUrl.searchParams.set("redirect", pathname);
  for (const [k, v] of Object.entries(extra)) loginUrl.searchParams.set(k, v);
  return NextResponse.redirect(loginUrl);
}

/**
 * Carimba o IP já resolvido num cabeçalho que o cliente NÃO controla.
 *
 * A Server Action não recebe o endereço do socket, e `x-real-ip`/
 * `x-forwarded-for` chegam como o cliente quiser. Quem resolve o IP de
 * verdade é este ponto único (com a lista de proxies confiáveis), e o login
 * passa a ler `x-ip-resolvido` — que é sempre reescrito aqui, nunca herdado.
 */
function comIpResolvido(request, response) {
  // Sem TRUSTED_PROXIES configurado, NÃO existe IP confiável: o proxy não
  // recebe o endereço do socket e todo cabeçalho de IP vem do cliente. Nesse
  // caso o balde é "desconhecido" (fail-closed) — a proteção por conta e por
  // IP+conta continua valendo, e ninguém escapa inventando um IP.
  //
  // Com TRUSTED_PROXIES declarado, o operador AFIRMA que toda entrada passa
  // pelo proxy e que o proxy reescreve o cabeçalho de IP — é a única fonte
  // possível, já que o proxy não recebe o endereço do socket. Declarar o
  // proxy errado é o que quebra a proteção; por isso o requisito está
  // documentado em docs/SEGURANCA.md e no .env.example.
  const confiaveis = proxiesConfiaveis();
  const ip = confiaveis.length
    ? ipDoCliente({
        cabecalhos: {
          "x-forwarded-for": request.headers.get("x-forwarded-for") || undefined,
          "x-real-ip": request.headers.get("x-real-ip") || undefined,
        },
        ipDaConexao: confiaveis[0],
        proxiesConfiaveis: confiaveis,
      })
    : null;
  const headers = new Headers(request.headers);
  // Sobrescreve o PRÓPRIO x-forwarded-for: é o cabeçalho que o Next repassa às
  // Server Actions. Assim o valor que o cliente mandou é descartado e a action
  // lê o IP resolvido aqui. `x-real-ip` também é reescrito pelo mesmo motivo.
  if (ip) {
    headers.set("x-forwarded-for", ip);
    headers.set("x-real-ip", ip);
  }
  headers.set("x-ip-resolvido", ip || "desconhecido");
  return NextResponse.next({ request: { headers } });
}

export async function proxy(request) {
  const token = request.cookies.get("session_token")?.value;
  const { pathname } = request.nextUrl;

  // ── 1. Públicas: seguem sem intervenção ────────────────────────────────
  // (o IP resolvido é carimbado mesmo assim: o login é uma rota pública)
  if (ehPublica(pathname)) return comIpResolvido(request, request);

  // A API não é autorizada pelo proxy: cada rota decide com as próprias
  // guardas (requirePermissao). O bloqueio do primeiro acesso na API é feito
  // por essas guardas (ver lib/auth), não aqui.
  if (pathname.startsWith("/api")) return comIpResolvido(request, request);

  // ── 2. Sem token → login (páginas) / 401 (API) ─────────────────────────
  // (O matcher não exclui /api; a liberação é feita aqui para que o proxy não
  // redirecione chamadas de API sem token para /login.)
  if (!token) return irParaLogin(request, pathname);

  // ── 3. Token válido → identidade propagada (nunca autorização) ─────────
  let payload;
  try {
    const secret = new TextEncoder().encode(process.env.JWT_SECRET);
    ({ payload } = await jwtVerify(token, secret));
  } catch (error) {
    console.error("[Proxy] Erro ao verificar token:", error.message);
    const response = irParaLogin(request, pathname, { error: "session_expired" });
    response.cookies.delete("session_token");
    return response;
  }

  // ── 3b. A sessão ainda existe no banco? ────────────────────────────────
  // O JWT prova a emissão, não a validade: logout, troca de senha,
  // redefinição e desativação apagam a linha de `user_sessions`. Sem esta
  // consulta, o cookie copiado antes do logout continuaria abrindo páginas
  // até o JWT expirar. Mesma fonte de `carregarSessao` (lib/auth).
  let viva;
  try {
    viva = await sessaoViva(token);
  } catch (error) {
    // Banco fora do ar: não libera por otimismo (fail-closed).
    console.error("[Proxy] Erro ao conferir a sessão:", error.message);
    return new NextResponse(
      "Não foi possível verificar a sua sessão agora. Tente novamente em instantes.",
      { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } },
    );
  }
  if (!viva) {
    const response = irParaLogin(request, pathname, { error: "session_expired" });
    response.cookies.delete("session_token");
    return response;
  }

  const headers = new Headers(request.headers);
  headers.set("x-user-id", payload.userId);
  headers.set("x-user-name", payload.nome || "Usuário");

  // ── 4. Contexto do banco: conta ativa, vínculos e primeiro acesso ──────
  let contexto;
  try {
    contexto = await contextoDeModulos(payload.userId);
  } catch (error) {
    // Banco fora do ar: não libera nada por "otimismo" (fail-closed).
    console.error("[Proxy] Erro ao carregar vínculos:", error.message);
    return new NextResponse(
      "Não foi possível verificar o seu acesso agora. Tente novamente em instantes.",
      { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } },
    );
  }

  // Conta desativada/sem usuário: sessão não vale mais.
  if (!contexto.ativo) {
    const response = irParaLogin(request, pathname, { error: "session_expired" });
    response.cookies.delete("session_token");
    return response;
  }

  // ── 5. PRIMEIRO ACESSO: só a troca de senha (e a sessão) é liberada ────
  // Regra única, válida para qualquer módulo e para qualquer URL digitada
  // à mão. Nunca redireciona /trocar-senha para ela mesma (sem loop).
  if (contexto.primeiroAcesso) {
    if (ehRotaDeTrocaDeSenha(pathname)) {
      return NextResponse.next({ request: { headers } });
    }
    const url = new URL("/trocar-senha", request.url);
    return NextResponse.redirect(url);
  }

  // ── 5b. SEGUNDO FATOR PENDENTE: só a configuração do MFA é liberada ────
  // Regra única, como a do primeiro acesso: vale para qualquer URL digitada à
  // mão. Quem é obrigado a ter MFA (conta administrativa inicial e quem tem
  // privilégio administrativo efetivo) não navega para nada antes de
  // confirmar um código. As OPERAÇÕES também são bloqueadas, em `auth.js`
  // (`MFA_PENDENTE`), porque chamar a API direto não pode contornar isto.
  if (await mfaPendentePara(contexto.usuario)) {
    if (ehRotaDeMfa(pathname)) {
      return NextResponse.next({ request: { headers } });
    }
    const url = new URL("/configurar-mfa", request.url);
    return NextResponse.redirect(url);
  }

  // ── 7. Rota sem módulo (dashboard, trocar-senha, raiz): só sessão ──────
  const { exigencia, mapeada } = exigenciaDeModulo(pathname);
  if (!exigencia) {
    // Rota não mapeada: o proxy não inventa regra. A proteção continua nos
    // layouts do módulo e nas guardas do backend.
    if (!mapeada) {
      console.warn(`[Proxy] Rota sem módulo no mapa: ${pathname}`);
    }
    return NextResponse.next({ request: { headers } });
  }

  // ── 8. Autorização de ENTRADA por módulo (fonte: user_acessos) ─────────

  const permitido = exigencia.modulos.some((m) => contexto.modulos.includes(m));
  if (!permitido) {
    // 403 real, sem dado nenhum no corpo, sem ciclo de redirect (a página de
    // acesso negado é pública e não passa por esta checagem).
    const url = new URL("/acesso-negado", request.url);
    url.searchParams.set("rota", pathname);
    url.searchParams.set("modulo", exigencia.modulos.join(" ou "));
    return NextResponse.rewrite(url, { status: 403 });
  }

  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|img).*)"],
};
