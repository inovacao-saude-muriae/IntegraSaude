/**
 * MFA — operações com BANCO. Regras puras em `mfaRegra.js`, cifra em
 * `mfaCifra.js`.
 *
 * Invariantes:
 *  - o segredo TOTP nunca é gravado em claro nem devolvido para a interface;
 *  - `confirmado_em` preenchido = MFA ATIVO. Cadastro em andamento (segredo
 *    gravado, sem código provado) NÃO conta como ativo;
 *  - anti-replay: o passo aceito é gravado e qualquer código de passo igual ou
 *    anterior é recusado, inclusive em duas requisições simultâneas (o UPDATE
 *    condicional é a corrida: só uma vence);
 *  - nenhuma função daqui registra senha, código ou segredo em auditoria.
 */
import crypto from "node:crypto";
// Imports RELATIVOS de propósito: este módulo é exercitado também fora do
// bundler (testes de integração em Node puro), onde o alias "@/..." não
// resolve. Nada aqui depende de `next/headers`.
import { prisma } from "./prisma.js";
import { registrarAuditoria, registrarAuditoriaSistema } from "./audit.js";
import { adminDeAcessos } from "./gestorGuard.js";
import { decifrarSegredo, cifrarSegredo, VERSAO_CORRENTE } from "./mfaCifra.js";
import {
  avaliarCodigo,
  gerarCodigosRecuperacao,
  gerarSegredo,
  normalizarCodigoRecuperacao,
  situacaoBloqueioMfa,
  uriOtpAuth,
  ambienteAtual,
  BLOQUEIO_MS,
  MAXIMO_TENTATIVAS,
} from "./mfaRegra.js";

/** Hash do código de recuperação. O claro nunca é gravado. */
function hashRecuperacao(userId, codigo) {
  return crypto
    .createHash("sha256")
    .update(`mfa-recuperacao|${userId}|${normalizarCodigoRecuperacao(codigo)}`)
    .digest("hex");
}

/**
 * A conta precisa de MFA?
 *
 * Regra única, derivada da arquitetura de permissões EXISTENTE — nenhum perfil
 * novo, nenhuma lista de nomes. Obrigatório para:
 *  - a conta administrativa inicial (a de tipo TECNICA, provisionada pelo
 *    bootstrap);
 *  - quem tem privilégio administrativo efetivo hoje, ou seja, `adminDeAcessos`
 *    (permissão `usuarios:editar` do módulo GESTAO) — o que inclui os
 *    administradores de módulo que recebem esse poder.
 *
 * `estado` traz os vínculos já carregados (evita segunda consulta).
 *
 * @param {{tipoConta?: string, acessos?: Array}} estado
 * @returns {boolean}
 */
export function mfaObrigatorio(estado) {
  if (!estado) return false;
  if (estado.tipoConta === "TECNICA") return true;
  return adminDeAcessos(estado.acessos || []);
}

/**
 * A conta está com o segundo fator PENDENTE?
 *
 * Pendente = precisa (regra `mfaObrigatorio`) e ainda não tem MFA confirmado.
 * É o estado que bloqueia navegação e operações até o cadastro terminar.
 *
 * Recebe o usuário com `acessos` já carregados — nenhuma consulta extra além
 * da linha de MFA.
 *
 * @param {{id: string, tipoConta?: string, acessos?: Array}} user
 * @returns {Promise<boolean>}
 */
export async function mfaPendentePara(user) {
  if (!user) return false;

  // Quem já configurou o segundo fator NUNCA está dispensado dele — inclusive
  // quem passou a ter privilégio administrativo DEPOIS de cadastrar. A
  // sessão nasce com `mfa_verificado`; sem essa marca, a exigência continua.
  const situacao = await situacaoMfa(user.id);
  if (situacao.ativo) {
    return !(await sessaoCumpriuMfa(user.id));
  }

  // Sem cadastro: a exigência vale para quem é obrigado (conta técnica ou
  // privilégio administrativo efetivo). Os demais seguem sem segundo fator.
  return mfaObrigatorio({ tipoConta: user.tipoConta, acessos: user.acessos });
}

/**
 * A sessão atual já cumpriu o segundo fator?
 *
 * A marca vai no TOKEN da sessão (`mfa_verificado`), não em cookie separado:
 * assim ela nasce junto da sessão em `confirmarMfaAction`, morre com ela na
 * revogação e não pode ser forjada. Sessões criadas antes da exigência não
 * têm a marca — e por isso continuam devendo o segundo fator.
 */
async function sessaoCumpriuMfa(userId) {
  const { cookies } = await import("next/headers");
  const token = (await cookies()).get("session_token")?.value;
  if (!token) return false;
  try {
    const { jwtVerify } = await import("jose");
    const { payload } = await jwtVerify(
      token,
      new TextEncoder().encode(process.env.JWT_SECRET),
    );
    return payload?.userId === userId && payload?.mfaVerificado === true;
  } catch {
    return false;
  }
}

/**
 * Situação do MFA de uma conta, para a interface e para o proxy.
 *
 * @param {string} userId
 * @returns {Promise<{cadastrado: boolean, ativo: boolean, confirmadoEm: Date|null}>}
 */
export async function situacaoMfa(userId) {
  const linha = await prisma.mfaCredencial.findUnique({
    where: { userId },
    select: { ativo: true, confirmadoEm: true },
  });
  const ativo = Boolean(linha?.ativo && linha.confirmadoEm);
  return {
    cadastrado: Boolean(linha),
    ativo,
    confirmadoEm: linha?.confirmadoEm ?? null,
  };
}

/**
 * Cria (ou refaz) o cadastro PENDENTE e devolve o que a tela precisa.
 * O segredo só sai daqui uma vez, no cadastro; depois nunca mais.
 *
 * @param {{user: object, rotulo: string}} p
 * @returns {Promise<{segredo: string, uri: string, emissor: string}>}
 */
export async function iniciarCadastroMfa({ user, rotulo }) {
  const segredo = gerarSegredo();
  const cifrado = cifrarSegredo(segredo);
  const ambiente = ambienteAtual();

  await prisma.mfaCredencial.upsert({
    where: { userId: user.id },
    create: {
      userId: user.id,
      segredoCifrado: cifrado,
      chaveVersao: VERSAO_CORRENTE,
      ativo: false,
      confirmadoEm: null,
      tentativas: 0,
      bloqueadoAte: null,
    },
    // Recadastro: o segredo anterior deixa de valer imediatamente.
    update: {
      segredoCifrado: cifrado,
      chaveVersao: VERSAO_CORRENTE,
      ativo: false,
      confirmadoEm: null,
      ultimoPasso: null,
      tentativas: 0,
      bloqueadoAte: null,
    },
  });

  return {
    segredo,
    uri: uriOtpAuth({ segredo, rotulo, ambiente }),
    emissor: `IntegraSaúde · ${ambiente}`,
  };
}

/**
 * Confirma o cadastro provando um código. Ao confirmar, devolve os códigos de
 * recuperação em claro — a ÚNICA vez em que eles existem fora do hash.
 *
 * @param {{user: object, codigo: string, ip?: string|null}} p
 * @returns {Promise<{ok: boolean, motivo?: string, codigosRecuperacao?: string[]}>}
 */
export async function confirmarCadastroMfa({ user, codigo, ip = null }) {
  const linha = await prisma.mfaCredencial.findUnique({ where: { userId: user.id } });
  if (!linha) return { ok: false, motivo: "sem_cadastro" };

  const bloqueio = situacaoBloqueioMfa(linha.bloqueadoAte);
  if (bloqueio.bloqueado) return { ok: false, motivo: "bloqueado", restanteMs: bloqueio.restanteMs };

  const segredo = decifrarSegredo(linha.segredoCifrado);
  const avaliacao = avaliarCodigo(codigo, segredo, linha.ultimoPasso);
  if (!avaliacao.ok) {
    await contarTentativaMfa(user.id, linha);
    return { ok: false, motivo: avaliacao.motivo };
  }

  const codigos = gerarCodigosRecuperacao(() => crypto.randomBytes(4).readUInt32BE(0) / 2 ** 32);

  await prisma.$transaction(async (tx) => {
    await tx.mfaCredencial.update({
      where: { userId: user.id },
      data: {
        ativo: true,
        confirmadoEm: new Date(),
        ultimoPasso: BigInt(avaliacao.passo),
        tentativas: 0,
        bloqueadoAte: null,
      },
    });
    // Lista nova a cada confirmação: a anterior deixa de valer.
    await tx.mfaCodigoRecuperacao.deleteMany({ where: { userId: user.id } });
    await tx.mfaCodigoRecuperacao.createMany({
      data: codigos.map((c) => ({ userId: user.id, codigoHash: hashRecuperacao(user.id, c) })),
    });
  });

  await registrarAuditoria({
    user,
    acao: "MFA_ATIVAR",
    modulo: "AUTH",
    entidade: "MFA",
    entidadeId: user.id,
    descricao: "Segundo fator cadastrado e confirmado",
    ip,
  });

  return { ok: true, codigosRecuperacao: codigos };
}

/**
 * Incrementa tentativas e, ao atingir o limite, bloqueia o desafio.
 * Não mexe em `ultimo_passo` (código errado não consome passo válido).
 */
async function contarTentativaMfa(userId, linha) {
  const tentativas = (linha?.tentativas || 0) + 1;
  const dados = { tentativas };
  if (tentativas >= MAXIMO_TENTATIVAS) {
    dados.bloqueadoAte = new Date(Date.now() + BLOQUEIO_MS);
    dados.tentativas = 0;
  }
  await prisma.mfaCredencial.update({ where: { userId }, data: dados });
}

/**
 * Verifica um código TOTP no login.
 *
 * O UPDATE condicional (`WHERE ultimo_passo IS NULL OR ultimo_passo < passo`)
 * é o que garante anti-replay sob concorrência: duas requisições simultâneas
 * com o MESMO código tentam gravar o mesmo passo e apenas uma afeta linha.
 *
 * @param {{user: object, codigo: string, ip?: string|null}} p
 * @returns {Promise<{ok: boolean, motivo?: string, restanteMs?: number}>}
 */
export async function verificarCodigoMfa({ user, codigo, ip = null }) {
  const linha = await prisma.mfaCredencial.findUnique({ where: { userId: user.id } });
  if (!linha || !linha.ativo || !linha.confirmadoEm) {
    return { ok: false, motivo: "mfa_nao_ativo" };
  }

  const bloqueio = situacaoBloqueioMfa(linha.bloqueadoAte);
  if (bloqueio.bloqueado) return { ok: false, motivo: "bloqueado", restanteMs: bloqueio.restanteMs };

  const segredo = decifrarSegredo(linha.segredoCifrado);
  const avaliacao = avaliarCodigo(codigo, segredo, linha.ultimoPasso);

  if (!avaliacao.ok) {
    await contarTentativaMfa(user.id, linha);
    await registrarAuditoria({
      user,
      acao: "MFA_FALHA",
      modulo: "AUTH",
      entidade: "MFA",
      entidadeId: user.id,
      descricao: `Código de segundo fator recusado (${avaliacao.motivo})`,
      ip,
    });
    return { ok: false, motivo: avaliacao.motivo };
  }

  const afetadas = await prisma.$executeRaw`
    UPDATE mfa_credenciais
       SET ultimo_passo = ${BigInt(avaliacao.passo)},
           tentativas = 0,
           bloqueado_ate = NULL,
           updated_at = now()
     WHERE user_id = ${user.id}
       AND (ultimo_passo IS NULL OR ultimo_passo < ${BigInt(avaliacao.passo)})
  `;
  if (afetadas === 0) {
    // Outra requisição usou este mesmo passo primeiro: código já consumido.
    await registrarAuditoria({
      user,
      acao: "MFA_FALHA",
      modulo: "AUTH",
      entidade: "MFA",
      entidadeId: user.id,
      descricao: "Código de segundo fator já utilizado",
      ip,
    });
    return { ok: false, motivo: "codigo_reutilizado" };
  }

  await registrarAuditoria({
    user,
    acao: "MFA_VALIDAR",
    modulo: "AUTH",
    entidade: "MFA",
    entidadeId: user.id,
    descricao: "Segundo fator validado",
    ip,
  });
  return { ok: true };
}

/**
 * Consome um código de recuperação (uso único).
 * @param {{user: object, codigo: string, ip?: string|null}} p
 * @returns {Promise<{ok: boolean, motivo?: string}>}
 */
export async function consumirCodigoRecuperacao({ user, codigo, ip = null }) {
  const hash = hashRecuperacao(user.id, codigo);
  const linha = await prisma.mfaCodigoRecuperacao.findFirst({
    where: { userId: user.id, codigoHash: hash },
    select: { id: true, usadoEm: true },
  });
  if (!linha || linha.usadoEm) {
    await registrarAuditoria({
      user,
      acao: "MFA_RECUPERACAO_FALHA",
      modulo: "AUTH",
      entidade: "MFA",
      entidadeId: user.id,
      descricao: "Código de recuperação inválido ou já usado",
      ip,
    });
    return { ok: false, motivo: "codigo_invalido" };
  }

  // Uso único sob concorrência: só a requisição que marcar `usado_em` vence.
  const afetadas = await prisma.$executeRaw`
    UPDATE mfa_codigos_recuperacao
       SET usado_em = now()
     WHERE id = ${linha.id} AND usado_em IS NULL
  `;
  if (afetadas === 0) return { ok: false, motivo: "codigo_invalido" };

  await registrarAuditoria({
    user,
    acao: "MFA_RECUPERACAO",
    modulo: "AUTH",
    entidade: "MFA",
    entidadeId: user.id,
    descricao: "Acesso liberado por código de recuperação",
    ip,
  });
  return { ok: true };
}

/**
 * Quantos códigos de recuperação ainda restam.
 * @param {string} userId
 * @returns {Promise<number>}
 */
export async function recuperacaoRestante(userId) {
  return prisma.mfaCodigoRecuperacao.count({
    where: { userId, usadoEm: null },
  });
}

/**
 * Desliga o MFA do próprio usuário. Exige confirmação de identidade (senha e
 * código) — feita pelo chamador. Apaga segredo e códigos.
 *
 * @param {{user: object, ip?: string|null}} p
 */
export async function desativarMfa({ user, ip = null }) {
  await prisma.$transaction(async (tx) => {
    await tx.mfaCredencial.deleteMany({ where: { userId: user.id } });
    await tx.mfaCodigoRecuperacao.deleteMany({ where: { userId: user.id } });
  });
  await registrarAuditoria({
    user,
    acao: "MFA_DESATIVAR",
    modulo: "AUTH",
    entidade: "MFA",
    entidadeId: user.id,
    descricao: "Segundo fator desativado pelo próprio usuário",
    ip,
  });
}

/**
 * Redefinição administrativa pelo terminal: apaga o MFA e REVOGA todas as
 * sessões da conta. A próxima entrada exige a senha e um novo cadastro.
 *
 * Não gera códigos novos: quem redefine é o operador do servidor, e o usuário
 * cadastra o segundo fator no próximo acesso.
 *
 * @param {{prismaClient?: object, userId: string, origem: string}} p
 * @returns {Promise<{sessoesRevogadas: number}>}
 */
export async function redefinirMfaAdministrativo({ prismaClient = prisma, userId, origem }) {
  return prismaClient.$transaction(async (tx) => {
    await tx.mfaCredencial.deleteMany({ where: { userId } });
    await tx.mfaCodigoRecuperacao.deleteMany({ where: { userId } });
    const sessoes = await tx.session.deleteMany({ where: { userId } });
    // Auditoria na MESMA transação: sem executor humano, `sistema:<script>`.
    await registrarAuditoriaSistema({
      prisma: tx,
      origem,
      acao: "RECUPERACAO_MFA",
      modulo: "AUTH",
      entidade: "MFA",
      entidadeId: userId,
      descricao: "Segundo fator redefinido pelo terminal; sessões revogadas",
    });
    return { sessoesRevogadas: sessoes.count };
  });
}
