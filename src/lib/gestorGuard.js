/**
 * Autoproteção administrativa — SEM `users.role`.
 *
 * Antes esta guarda existia para proteger o perfil legado `GESTOR`
 * (não desativar a si mesmo, não deixar o sistema sem gestor). Com a
 * arquitetura definitiva a pergunta certa é outra: **não deixar o sistema sem
 * ninguém capaz de administrar acessos**. Quem pode isso é quem tem a permissão
 * `usuarios:editar` do módulo GESTAO — exatamente a permissão que as rotas de
 * desativação e de gravação de acessos exigem (`requirePermissaoGestao`).
 *
 * Regras (lançam GestorGuardError e nada é escrito):
 *  1. Ninguém desativa a si mesmo.
 *  2. Nunca desativar o último administrador de acessos ativo.
 */
import { permissoesEfetivas } from "./permissoesCatalogo.js";

export const MSG_AUTO_DESATIVAR = "Você não pode desativar a sua própria conta.";
export const MSG_ULTIMO_ADMIN =
  "Não é possível: este é o último usuário ativo capaz de administrar acessos. " +
  "Conceda essa permissão a outra pessoa antes.";

// Erro de regra de negócio com status HTTP (409 recusa, 404 não encontrado).
/**
 * Trava TODA operação que possa remover privilégio administrativo. É o
 * primeiro passo da transação, antes de qualquer escrita e antes da leitura
 * de estado.
 *
 * A trava é CONSULTIVA (`pg_advisory_xact_lock`) porque trava de linha não
 * serve: `FOR UPDATE` só bloqueia quando as duas transações pegam a MESMA
 * linha, e dois administradores agindo um sobre o outro travam linhas
 * diferentes (as do outro) — nenhuma espera, as duas leem o mesmo estado
 * antigo e as duas confirmam. A consultiva é global, vale para qualquer
 * operação que tire privilégio e cai no commit/rollback.
 *
 * Duas medidas, provadas necessárias em teste:
 *  1. CONFIRMAÇÃO DA VISÃO antes da trava. Uma consulta com argumentos
 *     (`WHERE 1 = 0`) faz o driver renovar o retrato da transação; sem ela, a
 *     transação que esperou a trava lia o estado ANTERIOR ao commit da outra
 *     e as duas remoções passavam. A trava sozinha não resolve.
 *  2. REPETIÇÃO da checagem em falha de escrita (P2002/P2025/P2034): quando
 *     a escrita colide com a transação concorrente, a transação inteira é
 *     refeita uma vez, já decidindo sobre o estado novo.
 *
 * O `::text` é obrigatório: o Prisma não desserializa o retorno `void`.
 */
const CHAVE_TRAVA_GESTAO = "acessos:gestao";

export async function travarGestao(tx) {
  // Serialização global das operações que podem tirar privilégio
  // administrativo. É o PRIMEIRO comando da transação: a espera fica no
  // próprio `BEGIN`, antes de qualquer leitura de estado.
  await tx.$queryRawUnsafe(
    `SELECT pg_advisory_xact_lock(hashtext('${CHAVE_TRAVA_GESTAO}'))::text AS trava`,
  );
}

/**
 * Executa `operacao(tx)` numa transação serializada pela trava de gestão.
 * Repete UMA vez quando a escrita colide com a transação concorrente — o
 * único resultado aceitável é a segunda execução decidir sobre o estado já
 * gravado, nunca duas operações conflitantes passarem.
 *
 * @param {object} prisma cliente Prisma
 * @param {(tx) => Promise<any>} operacao
 */
export async function emTransacaoGestao(prisma, operacao) {
  return prisma.$transaction(async (tx) => {
    await travarGestao(tx);
    return operacao(tx);
  });
}

export class GestorGuardError extends Error {
  constructor(message, status = 409) {
    super(message);
    this.name = "GestorGuardError";
    this.status = status;
  }
}

/**
 * O vínculo GESTAO do usuário permite editar acessos?
 * Exportada para que a gravação de acessos possa reavaliar o estado
 * RESULTANTE da operação (perfil, permissões, remoções, vínculo removido).
 */
export function adminDeAcessos(acessos) {
  const doModulo = (acessos || []).filter(
    (a) => a.modulo === "GESTAO" && a.ativo !== false,
  );
  return doModulo.some((a) =>
    permissoesEfetivas(a.modulo, a.perfil, a.permissoes, a.removidas).includes(
      "usuarios:editar",
    ),
  );
}

/**
 * DEVE ser chamada DENTRO de `prisma.$transaction` (recebe o `tx`), na mesma
 * transação da escrita. Trava (`FOR UPDATE`) as linhas de `user_acessos` do
 * módulo GESTAO para serializar operações concorrentes: a segunda transação
 * espera a primeira confirmar e reavalia quem continua administrando.
 *
 * @param tx transação do Prisma
 * @param {{executorCpf: string, alvoCpf: string, desativar?: boolean,
 *          alvoObrigatorio?: boolean}} opts
 * @returns usuário alvo (estado atual, já sob trava) ou null
 */
export async function validarAlteracaoGestor(
  tx,
  { executorCpf, alvoCpf, desativar = false, alvoObrigatorio = true },
) {
  // Serializa com TODAS as operações que possam remover privilégio
  // administrativo: uma desativação e uma troca de perfil simultâneas sobre o
  // mesmo alvo se cruzam e as duas passam sem esta trava.
  await travarGestao(tx);

  // Contagem DEPOIS da trava: aqui já se vê tudo o que foi confirmado.
  const vinculos = await tx.$queryRaw`
    SELECT a.id, a.user_cpf, a.perfil, a.permissoes, a.removidas, a.ativo, u.ativo AS user_ativo
      FROM user_acessos a
      JOIN users u ON u.id = a.user_cpf
     WHERE a.modulo = 'GESTAO' AND a.ativo = true
  `;

  // Quem de fato administra é a UNIÃO de dois critérios: o pacote do perfil
  // (ADMINISTRADOR) e as concessões gravadas em `permissoes`. O perfil sozinho
  // não basta: ele pode ter sido rebaixado a OPERADOR com `usuarios:editar`
  // concedido à parte — e essa pessoa continua capaz de administrar.
  const idsAdministradores = new Set(
    vinculos
      // Vínculo ATIVO e conta ATIVA: `adminDeAcessos` decide pelo PERFIL, e
      // um vínculo desativado continuaria "administrador" na contagem.
      .filter((v) => v.ativo === true && v.user_ativo === true)
      .filter((v) => adminDeAcessos([{ ...v, modulo: "GESTAO", ativo: v.ativo }]))
      .map((v) => v.user_cpf),
  );

  const alvo = await tx.user.findUnique({ where: { id: alvoCpf } });
  if (!alvo) {
    if (alvoObrigatorio) throw new GestorGuardError("Usuário não encontrado", 404);
    return null;
  }

  // A conta é identificada por `id`. `executorCpf` chega como `user.cpf`, que
  // é NULL em contas criadas sem CPF (provisionamento por login) — comparar
  // `alvo.id === null` deixava o administrador desativar a PRÓPRIA conta.
  // Resolve o executor pelo `id` primeiro e cai para o `cpf` (contas antigas).
  const executorId = executorCpf
    ? (
        await tx.user.findFirst({
          where: { OR: [{ id: String(executorCpf) }, { cpf: String(executorCpf) }] },
          select: { id: true },
        })
      )?.id
    : null;

  if (executorId && alvo.id === executorId && desativar) {
    throw new GestorGuardError(MSG_AUTO_DESATIVAR);
  }

  // Quantos administradores de acessos continuariam ativos depois da operação?
  // (mesma contagem unificada usada por `validarRestouAdministrador`)
  const alvoAdmin = idsAdministradores.has(alvoCpf);
  const outrosAdmins = new Set([...idsAdministradores].filter((id) => id !== alvoCpf));

  if (alvoAdmin && desativar && outrosAdmins.size === 0) {
    throw new GestorGuardError(MSG_ULTIMO_ADMIN);
  }

  return alvo;
}

/**
 * Recusa a operação quando ela deixaria o sistema SEM ninguém capaz de
 * administrar acessos. Diferente de `validarAlteracaoGestor`, olha o estado
 * RESULTANTE: alterar perfil, remover permissão ou apagar o vínculo GESTAO
 * também podem tirar a capacidade administrativa.
 *
 * DEVE ser chamada DENTRO da mesma transação da escrita (recebe `tx`), depois
 * da trava das linhas de `user_acessos` do módulo GESTAO.
 *
 * @param tx          transação do Prisma
 * @param {object} p
 * @param {string} p.alvoCpf          conta que está sendo alterada
 * @param {object} p.estadoResultante vínculos GESTAO do alvo APÓS a operação
 *                                    (ausente/vazio = sem vínculo GESTAO)
 */
export async function validarRestouAdministrador(tx, { alvoCpf, estadoResultante }) {
  // ── CAUSA RAIZ DO 200/200 ──────────────────────────────────────────────
  // `FOR UPDATE` só serializa quando as DUAS transações travam a MESMA linha.
  // Travar todas as linhas de GESTAO NÃO serve: cada operação bloqueia só as
  // linhas que o SEU filtro encontrou e, quando dois administradores agem um
  // sobre o outro, cada transação trava apenas a linha do outro — impasse
  // perfeito, nenhuma espera, as duas leem o mesmo estado antigo e as duas
  // confirmam (0 administradores restantes).
  //
  // A serialização é feita por uma trava consultiva de TRANSAÇÃO, uma única
  // chave para toda operação que possa tirar privilégio administrativo. Ela é
  // global, não depende de quais linhas cada operação tocou, e é liberada
  // automaticamente no commit/rollback.
  await travarGestao(tx);

  // Trava de LINHA nos VÍNCULOS do módulo GESTAO (não em `users`: a leitura
  // de `users` não bloqueia ninguém). É a linha de `user_acessos` que a
  // operação concorrente apaga ou atualiza; travar todas elas em ordem de
  // `id` faz a segunda transação ESPERAR a primeira e reavaliar o estado já
  // gravado.
  await tx.$queryRaw`
    SELECT id FROM user_acessos WHERE modulo = 'GESTAO' ORDER BY id FOR UPDATE
  `;

  // Contagem DEPOIS da trava: aqui já se vê tudo o que foi confirmado.
  const vinculos = await tx.$queryRaw`
    SELECT a.id, a.user_cpf, a.perfil, a.permissoes, a.removidas, a.ativo, u.ativo AS user_ativo
      FROM user_acessos a
      JOIN users u ON u.id = a.user_cpf
     WHERE a.modulo = 'GESTAO' AND a.ativo = true
  `;

  // Quem de fato administra é a UNIÃO de dois critérios: o pacote do perfil
  // (ADMINISTRADOR) e as concessões gravadas em `permissoes`. O perfil sozinho
  // não basta: ele pode ter sido rebaixado a OPERADOR com `usuarios:editar`
  // concedido à parte — e essa pessoa continua capaz de administrar.
  const idsAdministradores = new Set(
    vinculos
      // Vínculo ATIVO e conta ATIVA: `adminDeAcessos` decide pelo PERFIL, e
      // um vínculo desativado continuaria "administrador" na contagem.
      .filter((v) => v.ativo === true && v.user_ativo === true)
      .filter((v) => adminDeAcessos([{ ...v, modulo: "GESTAO", ativo: v.ativo }]))
      .map((v) => v.user_cpf),
  );

  const alvo = await tx.user.findUnique({
    where: { id: alvoCpf },
    select: { id: true, ativo: true },
  });
  if (!alvo) throw new GestorGuardError("Usuário não encontrado", 404);

  // O alvo continua administrando depois da operação?
  const alvoAindaAdmin =
    alvo.ativo === true &&
    adminDeAcessos(
      (estadoResultante || []).map((v) => ({
        modulo: "GESTAO",
        ativo: v.ativo !== false,
        perfil: v.perfil,
        permissoes: v.permissoes || [],
        removidas: v.removidas || [],
      })),
    );

  const outros = new Set([...idsAdministradores].filter((id) => id !== alvoCpf));

  if (!alvoAindaAdmin && outros.size === 0) {
    throw new GestorGuardError(MSG_ULTIMO_ADMIN);
  }
}
