import "server-only";
// ═══════════════════════════════════════════════════════════════════════════
// CONTEXTO DO PROXY — projeção MÍNIMA do contexto de autorização
// ─────────────────────────────────────────────────────────────────────────
// O proxy roda no runtime do servidor (Node) e pode consultar o banco. Mas ele
// NÃO deve fazer a autorização: isso continua em `lib/permissions.js`
// (`temPermissaoPura`, `requirePermissao`).
//
// O que este módulo faz é só uma PROJEÇÃO: quais módulos o usuário tem, agora,
// segundo o vínculo gravado no banco. É a MESMA fonte (`user_acessos`) e a
// MESMA regra de "vínculo vale" de `permissions.js` — nada é decidido a partir
// de JWT/cookie, então revogação e desativação valem na requisição seguinte.
//
// Custo: 1 query indexada por `cpf` (índice `idx_user_acesso_cpf`), só em
// navegação de página — nunca em `/api` (o proxy libera a API antes daqui).
// ═══════════════════════════════════════════════════════════════════════════

import { prisma } from "@/lib/prisma";
import { MODULOS } from "@/lib/permissoesCatalogo";

/**
 * Sessão ainda válida no banco para este token?
 *
 * O JWT só prova que o token foi emitido por nós; ele NÃO prova que a sessão
 * continua existindo. Logout, troca de senha, redefinição de senha e
 * desativação apagam a linha de `user_sessions` — e é esta consulta que faz a
 * revogação valer já na requisição seguinte. Sem ela, um cookie copiado antes
 * do logout continuaria abrindo páginas até o JWT expirar.
 *
 * @param {string} token JWT exatamente como veio no cookie
 * @returns {Promise<boolean>}
 */
export async function sessaoViva(token) {
  if (!token) return false;
  const sessao = await prisma.session.findUnique({
    where: { token },
    select: { expiresAt: true, userId: true },
  });
  if (!sessao) return false;
  if (!sessao.expiresAt || new Date(sessao.expiresAt) <= new Date()) return false;
  return true;
}

/**
 * @param {string} userId identificador interno (`users.id`)
 * @returns {Promise<{ativo: boolean, modulos: string[], primeiroAcesso: boolean}>}
 */
export async function contextoDeModulos(userId) {
  if (!userId) return { ativo: false, modulos: [], primeiroAcesso: false, usuario: null };

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      ativo: true,
      primeiroAcesso: true,
      // Para a regra do segundo fator: a conta inicial é TECNICA e quem tem
      // privilégio administrativo efetivo vem de `acessos`.
      tipoConta: true,
      acessos: true,
    },
  });
  // Conta desativada perde tudo na hora, mesmo com token ainda válido.
  if (!user || user.ativo !== true) {
    return { ativo: false, modulos: [], primeiroAcesso: false, usuario: null };
  }

  // Troca de senha pendente: o proxy manda para /trocar-senha em vez de
  // autorizar a rota. Vem da coluna `users.primeiro_acesso` (fonte única),
  // nunca do JWT — assim a liberação vale já na requisição seguinte.
  const primeiroAcesso = user.primeiroAcesso === true;

  const vinculos = await prisma.userAcesso.findMany({
    where: { userCpf: userId, ativo: true },
    select: { modulo: true, perfil: true },
  });

  // Mesma regra de `vinculosAtivos` + perfil conhecido: vínculo sem perfil não
  // abre nada (fail-closed). Gestão Geral é um módulo como qualquer outro —
  // não abre nenhum módulo operacional por si.
  const modulos = new Set();
  for (const v of vinculos) {
    if (!v.perfil) continue;
    if (!Object.values(MODULOS).includes(v.modulo)) continue;
    modulos.add(v.modulo);
  }

  return { ativo: true, modulos: [...modulos], primeiroAcesso, usuario: user };
}
