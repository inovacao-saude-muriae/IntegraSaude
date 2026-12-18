"use server";

/**
 * SERVER ACTIONS do segundo fator.
 *
 * Fluxo de login em duas etapas:
 *   1. `loginAction` confere a senha; se a conta tem MFA ativo, emite o
 *      desafio (cookie de 5 min) e NÃO cria sessão;
 *   2. `confirmarMfaAction` confere o código (ou um código de recuperação),
 *      consome o desafio e só então cria a sessão — exatamente como antes.
 *
 * Fluxo de cadastro (primeiro acesso administrativo e gestão pelo usuário):
 *   `iniciarCadastroMfaAction` → `confirmarCadastroMfaAction`.
 *
 * Nenhuma resposta, mensagem de erro ou registro de auditoria contém senha,
 * código ou segredo.
 */
import { cookies } from "next/headers";
import { headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import {
  carregarSessao,
  opcoesCookieSessao,
  SESSION_COOKIE,
  SESSION_DURATION_MS,
} from "@/lib/auth";
import { registrarAuditoria } from "@/lib/audit";
import { normalizarLogin } from "@/lib/loginUsuario";
import { normalizarIp, registrarFalha, verificarBloqueio, mensagemBloqueio } from "@/lib/rateLimitLogin";
import { limparAposSucesso } from "@/lib/rateLimitLogin";
import {
  consumirCodigoRecuperacao,
  confirmarCadastroMfa,
  desativarMfa,
  iniciarCadastroMfa,
  mfaObrigatorio,
  situacaoMfa,
  verificarCodigoMfa,
} from "@/lib/mfa";
import {
  consumirDesafioMfa,
  DESAFIO_DURACAO_MS,
  emitirDesafioMfa,
  lerDesafioMfa,
  limparDesafiosExpirados,
  MFA_DESAFIO_COOKIE,
  opcoesCookieDesafio,
} from "@/lib/mfaDesafio";
import { SignJWT } from "jose";
import crypto from "node:crypto";

const MSG_DESAFIO_EXPIRADO =
  "O tempo para informar o código terminou. Entre novamente com a sua senha.";
const MSG_CODIGO_INVALIDO = "Código inválido. Confira o aplicativo autenticador e tente novamente.";

/** IP confiável, como em `loginAction`: só o que o proxy carimbou. */
async function ipConfiavel() {
  const cabecalhos = await headers();
  return normalizarIp(cabecalhos.get("x-ip-resolvido")) || null;
}

/**
 * Passo 2 do login: valida o código e cria a sessão.
 * @param {FormData} formData
 */
export async function confirmarMfaAction(formData) {
  const codigo = String(formData.get("codigo") || "").trim();
  const recuperacao = String(formData.get("recuperacao") || "").trim();
  const cookieStore = await cookies();
  const desafioToken = cookieStore.get(MFA_DESAFIO_COOKIE)?.value;

  try {
    const desafio = await lerDesafioMfa(desafioToken);
    if (!desafio) {
      cookieStore.delete(MFA_DESAFIO_COOKIE);
      return { error: MSG_DESAFIO_EXPIRADO, expirado: true };
    }

    const user = await prisma.user.findUnique({ where: { id: desafio.userId } });
    if (!user || !user.ativo) {
      cookieStore.delete(MFA_DESAFIO_COOKIE);
      return { error: MSG_DESAFIO_EXPIRADO, expirado: true };
    }

    const ip = await ipConfiavel();
    const loginBalde = normalizarLogin(user.login);

    // Controle de tentativas: o balde `MFA` é por CONTA (nunca por IP), então
    // ninguém de fora consegue bloquear o segundo fator de outra pessoa.
    const bloqueio = await verificarBloqueio("MFA", { login: loginBalde });
    if (bloqueio.bloqueado) {
      return { error: mensagemBloqueio(bloqueio.restanteMs) };
    }

    // Uso único do desafio: duas abas com o mesmo cookie disputam o `jti`.
    if (!(await consumirDesafioMfa(desafio.jti, user.id))) {
      cookieStore.delete(MFA_DESAFIO_COOKIE);
      return { error: MSG_DESAFIO_EXPIRADO, expirado: true };
    }

    let validou = false;
    if (recuperacao) {
      const resultado = await consumirCodigoRecuperacao({ user, codigo: recuperacao, ip });
      validou = resultado.ok;
    } else {
      const resultado = await verificarCodigoMfa({ user, codigo, ip });
      validou = resultado.ok;
      if (!validou && resultado.motivo === "bloqueado") {
        return { error: mensagemBloqueio(resultado.restanteMs) };
      }
    }

    if (!validou) {
      await registrarFalha("MFA", { login: loginBalde });
      return { error: MSG_CODIGO_INVALIDO };
    }

    await limparAposSucesso({ ip, login: loginBalde }).catch(() => {});
    await limparDesafiosExpirados().catch(() => {});

    // Só agora a sessão existe.
    const secret = new TextEncoder().encode(process.env.JWT_SECRET);
    const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);
    const token = await new SignJWT({
      jti: crypto.randomUUID(),
      userId: user.id,
      nome: user.nome,
      cargo: user.cargo,
      primeiroAcesso: user.primeiroAcesso,
      // Marca da sessão: esta sessão cumpriu o segundo fator. Sem ela, uma
      // sessão criada só com senha (ou anterior à exigência) continua devendo
      // o MFA — é o que impede contorno por troca de senha ou por promoção.
      mfaVerificado: true,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("8h")
      .sign(secret);

    await prisma.session.create({ data: { userId: user.id, token, expiresAt } });
    await prisma.user.update({ where: { id: user.id }, data: { ultimoAcesso: new Date() } });

    cookieStore.set(SESSION_COOKIE, token, opcoesCookieSessao(expiresAt));
    cookieStore.delete(MFA_DESAFIO_COOKIE);

    await registrarAuditoria({
      user,
      acao: "LOGIN",
      modulo: "AUTH",
      entidade: "Sessão",
      entidadeId: user.id,
      descricao: "Login realizado com segundo fator",
      ip,
    });

    const vinculos = await prisma.userAcesso.findMany({
      where: { userCpf: user.id, ativo: true },
      select: { modulo: true },
    });
    return { success: true, modulos: vinculos.map((v) => v.modulo) };
  } catch (error) {
    console.error("Erro ao validar o segundo fator:", error?.message);
    return { error: "Não foi possível validar o código agora. Tente novamente." };
  }
}

/**
 * Cancela o desafio (o usuário desistiu e vai entrar de novo).
 */
export async function cancelarDesafioMfaAction() {
  const cookieStore = await cookies();
  cookieStore.delete(MFA_DESAFIO_COOKIE);
  return { success: true };
}

/**
 * Inicia o cadastro do segundo fator para o usuário da sessão.
 * Devolve o QR Code (data URL gerada internamente), o segredo para digitação
 * manual e o emissor. Nada é gravado na auditoria com o segredo.
 */
export async function iniciarCadastroMfaAction() {
  try {
    const ctx = await carregarSessao();
    if (!ctx) return { error: "Sessão inválida ou expirada." };

    // Já confirmado? Reconfigurar exige redefinição administrativa — evita que
    // alguém com a sessão aberta troque o segundo fator sem provar identidade.
    const situacao = await situacaoMfa(ctx.user.id);
    if (situacao.ativo) {
      return { error: "A verificação em duas etapas já está ativa nesta conta." };
    }

    const { segredo, uri, emissor } = await iniciarCadastroMfa({
      user: ctx.user,
      rotulo: ctx.user.login,
    });
    // QR Code gerado localmente — nenhum serviço externo recebe o segredo.
    const QRCode = (await import("qrcode")).default;
    const qrDataUrl = await QRCode.toDataURL(uri, { margin: 1, width: 240 });

    return { success: true, segredo, uri, emissor, qrDataUrl };
  } catch (error) {
    console.error("Erro ao iniciar o cadastro de MFA:", error?.message);
    return { error: "Não foi possível iniciar a configuração agora." };
  }
}

/**
 * Confirma o cadastro provando um código e devolve os códigos de recuperação
 * em claro (a única vez).
 * @param {FormData} formData
 */
export async function confirmarCadastroMfaAction(formData) {
  const codigo = String(formData.get("codigo") || "").trim();
  try {
    const ctx = await carregarSessao();
    if (!ctx) return { error: "Sessão inválida ou expirada." };
    const ip = await ipConfiavel();

    const resultado = await confirmarCadastroMfa({ user: ctx.user, codigo, ip });
    if (!resultado.ok) {
      if (resultado.motivo === "bloqueado") {
        return { error: mensagemBloqueio(resultado.restanteMs) };
      }
      return { error: MSG_CODIGO_INVALIDO };
    }
    return { success: true, codigosRecuperacao: resultado.codigosRecuperacao };
  } catch (error) {
    console.error("Erro ao confirmar o cadastro de MFA:", error?.message);
    return { error: "Não foi possível confirmar o código agora." };
  }
}

/**
 * Situação do MFA da própria conta (tela da conta).
 */
export async function situacaoMfaAction() {
  const ctx = await carregarSessao();
  if (!ctx) return { error: "Sessão inválida ou expirada." };
  const situacao = await situacaoMfa(ctx.user.id);
  return {
    success: true,
    ...situacao,
    obrigatorio: mfaObrigatorio({ tipoConta: ctx.user.tipoConta, acessos: ctx.user.acessos }),
  };
}

/**
 * Desativa o segundo fator da própria conta.
 * Exige confirmação de identidade: senha atual + código válido. A guarda de
 * `auth.js` também barra quem é obrigado a ter MFA — essa checagem existe para
 * que a mensagem apareça na tela, não como única barreira.
 * @param {FormData} formData
 */
export async function desativarMfaAction(formData) {
  const senha = String(formData.get("senha") || "");
  const codigo = String(formData.get("codigo") || "");
  try {
    const ctx = await carregarSessao();
    if (!ctx) return { error: "Sessão inválida ou expirada." };

    if (mfaObrigatorio({ tipoConta: ctx.user.tipoConta, acessos: ctx.user.acessos })) {
      return {
        error:
          "A verificação em duas etapas é obrigatória para contas administrativas. " +
          "Ela só pode ser redefinida pelo terminal.",
      };
    }

    const bcrypt = (await import("bcryptjs")).default;
    const senhaOk = await bcrypt.compare(senha, ctx.user.senhaHash);
    if (!senhaOk) return { error: "Senha incorreta." };

    const ip = await ipConfiavel();
    const resultado = await verificarCodigoMfa({ user: ctx.user, codigo, ip });
    if (!resultado.ok) return { error: MSG_CODIGO_INVALIDO };

    await desativarMfa({ user: ctx.user, ip });
    return { success: true };
  } catch (error) {
    console.error("Erro ao desativar MFA:", error?.message);
    return { error: "Não foi possível desativar agora." };
  }
}

/**
 * Emite o desafio de segundo fator. Usada por `loginAction` — não é chamada
 * direto pela interface.
 * @param {object} user
 */
export async function abrirDesafioMfa(user) {
  const { token, expiresAt } = await emitirDesafioMfa(user.id);
  const cookieStore = await cookies();
  cookieStore.set(MFA_DESAFIO_COOKIE, token, opcoesCookieDesafio(expiresAt));
  return { segundos: Math.floor(DESAFIO_DURACAO_MS / 1000) };
}
