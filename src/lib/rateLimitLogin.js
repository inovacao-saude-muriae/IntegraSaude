/**
 * Controle PERSISTENTE de tentativas de login.
 *
 * A REGRA (limites, progressão, IP, chave) vive em `rateLimitRegra.js` e é
 * reexportada aqui. Este arquivo só acrescenta o que precisa de banco.
 *
 * Antes: um `Map` na memória de `src/app/actions/auth.js` — zerava a cada
 * reinício, não valia entre instâncias e não deixava rastro.
 *
 * Agora: um registro por "balde" na tabela `tentativas_login`, contado e
 * bloqueado por UPSERT atômico. Um único lugar decide; as Server Actions só
 * chamam `verificarBloqueio`, `registrarFalha` e `limparAposSucesso`.
 *
 * Regras de ouro:
 *  - NUNCA guarda senha, token, hash ou qualquer credencial.
 *  - NUNCA revela se o usuário existe: a resposta de bloqueio é a mesma para
 *    login existente e inexistente.
 *  - Falha do banco NÃO libera o login (fail-closed): quem chama recebe um
 *    erro e recusa a autenticação.
 */

import { prisma } from "@/lib/prisma";
import { LIMITES, chaveDoBalde, RETENCAO_MS } from "@/lib/rateLimitRegra";

export {
  LIMITES,
  BLOQUEIO_MAXIMO_MS,
  RETENCAO_MS,
  duracaoBloqueio,
  proximoEstado,
  normalizarIp,
  ipDoCliente,
  chaveDoBalde,
  mensagemBloqueio,
} from "@/lib/rateLimitRegra";

// ── Persistência ───────────────────────────────────────────────────────────

/**
 * Consulta o bloqueio ativo de um balde.
 * Erro de banco sobe para quem chamou (fail-closed), nunca vira "liberado".
 */
export async function verificarBloqueio(tipo, dados, agora = Date.now()) {
  const chave = chaveDoBalde(tipo, dados);
  const registro = await prisma.tentativaLogin.findUnique({
    where: { chave },
    select: { bloqueadoAte: true },
  });
  const ate = registro?.bloqueadoAte ? new Date(registro.bloqueadoAte).getTime() : 0;
  if (ate > agora) {
    return { bloqueado: true, restanteMs: ate - agora };
  }
  return { bloqueado: false, restanteMs: 0 };
}

/**
 * Registra uma falha de autenticação e devolve o estado resultante.
 *
 * Um único UPSERT atômico: dois processos concorrentes não conseguem, juntos,
 * ultrapassar o limite sem que o contador reflita isso.
 */
export async function registrarFalha(tipo, dados, agora = Date.now()) {
  const limite = LIMITES[tipo];
  const chave = chaveDoBalde(tipo, dados);
  const janelaInicio = new Date(agora - limite.janelaMs);

  // ON CONFLICT: soma 1 se a janela está viva, reinicia se venceu.
  const linhas = await prisma.$queryRaw`
    INSERT INTO tentativas_login
      (id, chave, tipo, ip, login, tentativas, janela_inicio, bloqueado_ate, criado_em, atualizado_em)
    VALUES
      (gen_random_uuid(), ${chave}, ${tipo}::"TipoBaldeTentativa", ${dados.ip ?? null},
       ${dados.login ?? null}, 1, ${new Date(agora)}, NULL, ${new Date(agora)}, ${new Date(agora)})
    ON CONFLICT (chave) DO UPDATE SET
      tentativas = CASE
        WHEN tentativas_login.janela_inicio <= ${janelaInicio} THEN 1
        ELSE tentativas_login.tentativas + 1
      END,
      janela_inicio = CASE
        WHEN tentativas_login.janela_inicio <= ${janelaInicio} THEN ${new Date(agora)}
        ELSE tentativas_login.janela_inicio
      END,
      bloqueado_ate = CASE
        WHEN (CASE WHEN tentativas_login.janela_inicio <= ${janelaInicio} THEN 1
                   ELSE tentativas_login.tentativas + 1 END) >= ${limite.maxTentativas}
          THEN ${new Date(agora + limite.bloqueioMs)}
        ELSE tentativas_login.bloqueado_ate
      END,
      atualizado_em = ${new Date(agora)}
    RETURNING tentativas, bloqueado_ate;
  `;

  const linha = linhas[0];
  const ate = linha?.bloqueado_ate ? new Date(linha.bloqueado_ate).getTime() : 0;
  return {
    tentativas: Number(linha?.tentativas ?? 1),
    bloqueado: ate > agora,
    restanteMs: Math.max(0, ate - agora),
  };
}

/**
 * Autenticação bem-sucedida: zera os baldes da CONTA e de IP+CONTA.
 * O balde de IP NÃO é zerado — ele conta a varredura de usuários, e um login
 * correto de um usuário legítimo não deve apagar o rastro de quem varre.
 */
export async function limparAposSucesso({ ip, login }) {
  // Sem IP confiável só existe o balde da conta (ver loginAction).
  const chaves = ip
    ? [chaveDoBalde("CONTA", { ip, login }), chaveDoBalde("IP_CONTA", { ip, login })]
    : [chaveDoBalde("CONTA", { ip, login })];
  await prisma.tentativaLogin.deleteMany({ where: { chave: { in: chaves } } });
}

/**
 * Limpeza automática dos registros expirados.
 * Chamada na escrita (sem agendador): custa um DELETE indexado.
 */
export async function limparExpirados(agora = Date.now()) {
  const corte = new Date(agora - RETENCAO_MS);
  const { count } = await prisma.tentativaLogin.deleteMany({
    where: { atualizadoEm: { lt: corte } },
  });
  return count;
}
