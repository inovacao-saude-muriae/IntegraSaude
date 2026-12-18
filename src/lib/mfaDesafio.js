/**
 * DESAFIO DE SEGUNDO FATOR — cookie curto entre a senha correta e o código.
 *
 * Por que um cookie separado em vez de "sessão com marca de pendente": o
 * `session_token` é o que o proxy aceita para abrir páginas. Se ele fosse
 * emitido antes do código, quem tivesse só a senha já teria uma sessão válida
 * — e o segundo fator viraria decorativo. Aqui a senha correta NÃO cria sessão
 * nenhuma: cria um desafio de 5 minutos, de uso único, assinado com o mesmo
 * segredo do JWT e com finalidade própria (`finalidade: "mfa"`).
 *
 * Rejeições explícitas:
 *  - token de desafio apresentado como sessão (`carregarSessao` exige
 *    `userId`/`sessionId` e ausência de `finalidade`);
 *  - desafio reapresentado depois de consumido (o `jti` é gravado em
 *    `mfa_desafios_usados` e apagado junto com o vencimento).
 */
import crypto from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { prisma } from "@/lib/prisma";

export const MFA_DESAFIO_COOKIE = "mfa_desafio";

/** Quanto tempo o usuário tem para digitar o código. */
export const DESAFIO_DURACAO_MS = 5 * 60 * 1000;

/** Finalidade gravada no token — separa desafio de sessão. */
export const FINALIDADE_MFA = "mfa";

function segredoJwt() {
  const valor = process.env.JWT_SECRET;
  if (!valor) throw new Error("JWT_SECRET ausente");
  return new TextEncoder().encode(valor);
}

/**
 * Emite o desafio. Devolve o token e o instante de expiração.
 * @param {string} userId
 * @returns {Promise<{token: string, expiresAt: Date}>}
 */
export async function emitirDesafioMfa(userId) {
  const expiresAt = new Date(Date.now() + DESAFIO_DURACAO_MS);
  const token = await new SignJWT({ userId, finalidade: FINALIDADE_MFA })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .setJti(crypto.randomUUID())
    .sign(segredoJwt());
  return { token, expiresAt };
}

/**
 * Lê e valida o desafio. Devolve null se inválido, expirado, de outra
 * finalidade ou já consumido.
 *
 * @param {string|undefined} token
 * @returns {Promise<{userId: string, jti: string}|null>}
 */
export async function lerDesafioMfa(token) {
  if (!token) return null;
  let payload;
  try {
    ({ payload } = await jwtVerify(token, segredoJwt(), { algorithms: ["HS256"] }));
  } catch {
    return null;
  }
  if (payload.finalidade !== FINALIDADE_MFA) return null;
  if (!payload.userId || !payload.jti) return null;

  // Já usado? (uso único, mesmo dentro dos 5 minutos)
  const usado = await prisma.mfaDesafioUsado.findUnique({
    where: { jti: payload.jti },
    select: { jti: true },
  });
  if (usado) return null;

  return { userId: payload.userId, jti: payload.jti };
}

/**
 * Marca o desafio como consumido. A gravação é a corrida: duas requisições
 * simultâneas com o MESMO cookie tentam inserir o mesmo `jti` (chave única) e
 * apenas uma vence — a outra recebe erro de unicidade.
 *
 * @param {string} jti
 * @param {string} userId
 * @returns {Promise<boolean>} true se esta requisição consumiu o desafio
 */
export async function consumirDesafioMfa(jti, userId) {
  try {
    await prisma.mfaDesafioUsado.create({ data: { jti, userId } });
    return true;
  } catch {
    return false;
  }
}

/** Opções do cookie do desafio. */
export function opcoesCookieDesafio(expiresAt) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  };
}

/**
 * Limpa desafios usados cujo token já venceu.
 * Chamada na escrita (sem agendador).
 */
export async function limparDesafiosExpirados() {
  const corte = new Date(Date.now() - DESAFIO_DURACAO_MS * 2);
  await prisma.mfaDesafioUsado.deleteMany({ where: { criadoEm: { lt: corte } } });
}
