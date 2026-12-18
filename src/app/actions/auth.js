"use server";

import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import bcrypt from "bcryptjs";
import { cookies, headers } from "next/headers";
import { SignJWT } from "jose";
import { registrarAuditoria } from "@/lib/audit";
import { normalizarLogin } from "@/lib/loginUsuario";
import { situacaoMfa } from "@/lib/mfa";
import { abrirDesafioMfa } from "@/app/actions/mfa";
import {
  normalizarIp,
  verificarBloqueio,
  registrarFalha,
  limparAposSucesso,
  limparExpirados,
  mensagemBloqueio,
} from "@/lib/rateLimitLogin";
import {
  carregarSessao,
  opcoesCookieSessao,
  SESSION_COOKIE,
  SESSION_DURATION_MS,
} from "@/lib/auth";

// Rate limit PERSISTENTE (src/lib/rateLimitLogin.js). Antes era um Map na
// memória do processo: zerava a cada reinício e não valia entre instâncias.
// Agora o contador vive no PostgreSQL e a decisão é a mesma para todas elas.

export async function loginAction(formData) {

  // O IP vem de `x-forwarded-for`, que o PROXY SOBRESCREVE com o endereço
  // resolvido (com a lista de proxies confiáveis) em toda requisição.
  //
  // Por que não confiar no valor do cliente: o Next só preenche este cabeçalho
  // a partir do socket quando ele NÃO veio (base-server.js), então quem manda
  // o cabeçalho escolhe o próprio IP. O proxy é a única fonte confiável; se
  // ele não rodou (ex.: requisição direta), o valor é tratado como não
  // confiável e cai no balde comum.
  const cabecalhos = await headers();
  // Só o valor que o PROXY carimbou é aceito. Se ele não estiver presente
  // (requisição que não passou pelo proxy), o balde é "desconhecido" —
  // fail-closed: nunca usar o cabeçalho cru do cliente.
  // `null` (não "desconhecido"): sem IP confiável não existe balde de IP. Usar
  // um valor único para todos transformaria 40 falhas de QUALQUER origem num
  // bloqueio coletivo de 15 minutos para todo mundo (negação de serviço
  // trivial). Sem IP, valem só os baldes por CONTA, que continuam protegendo
  // cada conta individualmente.
  const ip = normalizarIp(cabecalhos.get("x-ip-resolvido")) || null;
  const baldes = ip ? ["IP", "CONTA", "IP_CONTA"] : ["CONTA"];

  const loginInput = formData.get("cpf")?.trim(); // Pode ser CPF ou username
  const senha = formData.get("senha");

  if (!loginInput) {
    return { error: "Informe seu CPF ou nome de usuário." };
  }

  if (!senha) {
    return { error: "Informe a sua senha de acesso." };
  }

  // A chave do balde usa o login normalizado. Vale para usuário existente e
  // inexistente: a resposta de bloqueio não revela quem existe.
  const loginBalde = normalizarLogin(loginInput);

  try {
    // Bloqueio ativo? Erro de banco aqui sobe e recusa o login (fail-closed).
    for (const tipo of baldes) {
      const dados = { ip, login: loginBalde };
      const { bloqueado, restanteMs } = await verificarBloqueio(tipo, dados);
      if (bloqueado) {
        return { error: mensagemBloqueio(restanteMs) };
      }
    }

    // 1. Busca o usuário pelo identificador de autenticação (`users.login`).
    //    CPF para as contas pessoais; login institucional `nome.sobrenome`
    //    para a conta técnica. `users.username` NÃO autentica: é espelho
    //    histórico do login e aceitá-lo dobraria a superfície de ataque.
    const user = await prisma.user.findUnique({
      where: { login: normalizarLogin(loginInput) },
    });

    if (!user || !user.ativo) {
      await registrarFalhaEmTodosOsBaldes({ ip, login: loginBalde });
      return { error: "Usuário não encontrado ou inativo no sistema." };
    }

    // 2. Valida o hash da senha
    const senhaValida = await bcrypt.compare(senha, user.senhaHash);
    if (!senhaValida) {
      await registrarFalhaEmTodosOsBaldes({ ip, login: loginBalde });
      return { error: "Senha incorreta. Tente novamente." };
    }

    // ── SEGUNDO FATOR ──────────────────────────────────────────────────────
    // Senha correta NÃO cria sessão quando a conta tem MFA ativo: emite o
    // desafio (cookie de 5 min) e a tela pede o código. A sessão só nasce em
    // `confirmarMfaAction`, depois de um código válido. Deixar a sessão para
    // depois é o que impede a senha sozinha de valer como autenticação.
    const mfa = await situacaoMfa(user.id);
    if (mfa.ativo) {
      await limparAposSucesso({ ip, login: loginBalde }).catch(() => {});
      await abrirDesafioMfa(user);
      await registrarAuditoria({
        user,
        acao: "LOGIN",
        modulo: "AUTH",
        entidade: "Sessão",
        entidadeId: user.id,
        descricao: "Senha conferida; aguardando segundo fator",
        ip,
      });
      return { success: false, mfaDesafio: true };
    }

    // Login bem-sucedido: zera os baldes da conta (o de IP continua contando
    // a varredura). Nunca impede o login por causa da limpeza.
    await limparAposSucesso({ ip, login: loginBalde }).catch(() => {});
    // Limpeza automática dos registros expirados, aproveitando a escrita.
    await limparExpirados().catch(() => {});

    // 3. Gera JWT assinado com informações do usuário
    const secret = new TextEncoder().encode(process.env.JWT_SECRET);
    const expiresAt = new Date(Date.now() + SESSION_DURATION_MS); // 8 horas de sessão
    
    // O JWT carrega IDENTIDADE e estado de conta — nunca perfil de acesso.
    // Autorização é lida do banco a cada requisição (lib/permissions), então
    // revogar um vínculo vale imediatamente, sem esperar o token expirar.
    const token = await new SignJWT({
      // `jti` único: sem ele o token é DETERMINÍSTICO dentro do mesmo segundo
      // (mesmas claims + iat em segundos), e dois logins do mesmo usuário no
      // mesmo segundo colidem em `session_token` (unique) — o segundo recebia
      // "Erro interno ao tentar realizar login". Também permite revogar uma
      // sessão específica sem tocar nas outras.
      jti: crypto.randomUUID(),
      userId: user.id,
      nome: user.nome,
      cargo: user.cargo,
      primeiroAcesso: user.primeiroAcesso,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("8h")
      .sign(secret);

    // 4. Salva a sessão no banco
    await prisma.session.create({
      data: {
        userId: user.id,
        token,
        expiresAt,
      },
    });

    // 5. Atualiza o registro do último acesso
    await prisma.user.update({
      where: { id: user.id },
      data: { ultimoAcesso: new Date() },
    });

    // 6. Salva o Cookie HTTP-Only com o JWT
    const cookieStore = await cookies();
    cookieStore.set(SESSION_COOKIE, token, opcoesCookieSessao(expiresAt));

    await registrarAuditoria({
      user,
      acao: "LOGIN",
      modulo: "AUTH",
      entidade: "Sessão",
      entidadeId: user.id,
      descricao: "Login realizado",
      ip,
    });

    // Módulos com vínculo ativo — a tela de login usa isto para escolher o
    // destino, sem conhecer perfil nenhum.
    const vinculos = await prisma.userAcesso.findMany({
      where: { userCpf: user.id, ativo: true },
      select: { modulo: true },
    });

    return { success: true, modulos: vinculos.map((v) => v.modulo) };
  } catch (error) {
    console.error("Erro na ação de login:", error);
    await registrarFalhaEmTodosOsBaldes({ ip, login: loginBalde }).catch(() => {});
    return { error: "Erro interno ao tentar realizar login." };
  }
}

/**
 * Registra a falha nos três baldes (IP, conta e IP+conta).
 * Uma falha de banco aqui NÃO pode virar "login liberado": o erro sobe e o
 * chamador recusa a autenticação.
 */
async function registrarFalhaEmTodosOsBaldes(dados) {
  // Sem IP confiável (`dados.ip` nulo) não há balde de IP nem de IP+conta: um
  // balde único para todos seria bloqueio coletivo. Só a conta é contada.
  const tipos = dados?.ip ? ["IP", "CONTA", "IP_CONTA"] : ["CONTA"];
  for (const tipo of tipos) {
    await registrarFalha(tipo, dados);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// LOGOUT — encerramento REAL da sessão
// ─────────────────────────────────────────────────────────────────────────
// Antes, o botão "Sair" só apagava uma chave do localStorage e navegava para
// /login: o cookie e a linha em user_sessions continuavam válidos (o token
// seguia reutilizável por até 8h). Agora:
//   1. a sessão é apagada do banco (token deixa de existir → não reutilizável);
//   2. o cookie é removido da resposta;
//   3. o encerramento é registrado na auditoria.
// Idempotente: sem sessão válida, apenas limpa o cookie e sai.
// ═══════════════════════════════════════════════════════════════════════════
export async function logoutAction() {
  try {
    const ctx = await carregarSessao();

    if (ctx) {
      await prisma.session.delete({ where: { id: ctx.session.id } }).catch(() => {});
      await registrarAuditoria({
        user: ctx.user,
        acao: "ENCERRAR",
        modulo: "AUTH",
        entidade: "Sessão",
        entidadeId: ctx.user.id,
        descricao: "Logout: sessão encerrada",
      });
    }

    const cookieStore = await cookies();
    cookieStore.delete(SESSION_COOKIE);

    return { success: true };
  } catch (error) {
    console.error("Erro no logout:", error);
    // Mesmo em erro, remove o cookie: nunca deixa o usuário "preso" logado.
    try {
      const cookieStore = await cookies();
      cookieStore.delete(SESSION_COOKIE);
    } catch {}
    return { success: false };
  }
}
