/**
 * REGRA PURA do controle de tentativas de login.
 *
 * Separada da persistência de propósito: este arquivo não importa Prisma nem
 * toca banco, então a regra pode ser testada sem infraestrutura
 * (scripts/testes/lib-rate-limit.mjs). `src/lib/rateLimitLogin.js` reexporta
 * tudo daqui e acrescenta as operações de banco.
 *
 * Regras de ouro:
 *  - NUNCA guarda senha, token, hash ou qualquer credencial.
 *  - NUNCA revela se o usuário existe: a resposta de bloqueio é a mesma para
 *    login existente e inexistente.
 *  - Sem proxy confiável configurado, cabeçalho de IP não é aceito.
 */

// ── Regra pura (testável sem banco) ────────────────────────────────────────

/** Baldes e seus limites. Ajustáveis aqui, num só lugar. */
export const LIMITES = Object.freeze({
  // Varredura de muitos usuários a partir de um IP. Alto porque uma rede
  // institucional (NAT) compartilha um IP entre dezenas de pessoas.
  IP: { maxTentativas: 40, janelaMs: 5 * 60 * 1000, bloqueioMs: 15 * 60 * 1000 },
  // Ataque focado numa conta. Baixo, mas o bloqueio é curto e temporário.
  CONTA: { maxTentativas: 10, janelaMs: 15 * 60 * 1000, bloqueioMs: 15 * 60 * 1000 },
  // Ataque lento e focado. O mais apertado.
  IP_CONTA: { maxTentativas: 5, janelaMs: 10 * 60 * 1000, bloqueioMs: 10 * 60 * 1000 },
  // Desafio de segundo fator (código TOTP). Chaveado pela CONTA: quem já tem
  // a senha não pode ganhar tentativas ilimitadas de adivinhar o código, e
  // ninguém de fora consegue bloquear o MFA de outra pessoa (o balde não usa
  // IP). Cinco erros bloqueiam o desafio por 15 minutos.
  MFA: { maxTentativas: 5, janelaMs: 10 * 60 * 1000, bloqueioMs: 15 * 60 * 1000 },
});

/**
 * Bloqueio progressivo: a cada nova janela estourada, o tempo dobra até o teto.
 * Evita bloqueio permanente de conta (exigência do negócio).
 */
export const BLOQUEIO_MAXIMO_MS = 60 * 60 * 1000;

/** Quanto tempo os registros ficam guardados antes da limpeza automática. */
export const RETENCAO_MS = 24 * 60 * 60 * 1000;

/**
 * Calcula o bloqueio para a N-ésima vez que a janela estoura.
 * @param {number} vezes número de janelas já estouradas (1 = primeira)
 * @param {number} baseMs bloqueio base do balde
 * @returns {number} milissegundos de bloqueio
 */
export function duracaoBloqueio(vezes, baseMs) {
  const fator = 2 ** Math.max(0, Math.min(vezes - 1, 6));
  return Math.min(baseMs * fator, BLOQUEIO_MAXIMO_MS);
}

/**
 * Decide o próximo estado do balde a partir do estado atual e do instante.
 * Função PURA: não lê banco, não lê relógio.
 *
 * @param {{tentativas:number, janelaInicio:Date, bloqueadoAte:Date|null}|null} atual
 * @param {number} agora ms
 * @param {{maxTentativas:number, janelaMs:number, bloqueioMs:number}} limite
 * @returns {{tentativas:number, janelaInicio:Date, bloqueadoAte:Date|null, bloqueou:boolean}}
 */
export function proximoEstado(atual, agora, limite) {
  const janelaVencida =
    !atual || agora - new Date(atual.janelaInicio).getTime() >= limite.janelaMs;

  const tentativas = janelaVencida ? 1 : atual.tentativas + 1;
  const janelaInicio = janelaVencida ? new Date(agora) : new Date(atual.janelaInicio);

  if (tentativas < limite.maxTentativas) {
    return { tentativas, janelaInicio, bloqueadoAte: null, bloqueou: false };
  }

  // Quantas janelas já estouraram neste balde (progressão do bloqueio).
  const jaBloqueado =
    atual?.bloqueadoAte && new Date(atual.bloqueadoAte).getTime() > agora ? 1 : 0;
  const vezes = Math.max(1, Math.ceil(tentativas / limite.maxTentativas) + jaBloqueado);

  return {
    tentativas,
    janelaInicio,
    bloqueadoAte: new Date(agora + duracaoBloqueio(vezes, limite.bloqueioMs)),
    bloqueou: true,
  };
}

/**
 * Normaliza um IP recebido do cabeçalho ou da conexão.
 * Formatos inválidos viram `null` — nunca viram um balde próprio, para que
 * não exista caminho de escapar do limite inventando um valor.
 */
export function normalizarIp(valor) {
  if (!valor || typeof valor !== "string") return null;
  let ip = valor.trim();
  if (!ip) return null;
  // Remove a porta de "1.2.3.4:5678" (IPv4 com porta).
  const comPorta = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(ip);
  if (comPorta) ip = comPorta[1];
  // Remove colchetes de "[::1]:443".
  const ipv6Porta = /^\[([0-9a-fA-F:]+)\](?::\d+)?$/.exec(ip);
  if (ipv6Porta) ip = ipv6Porta[1];
  const ehIpv4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/.test(ip);
  const ehIpv6 = /^[0-9a-fA-F:]{2,45}$/.test(ip) && ip.includes(":");
  return ehIpv4 || ehIpv6 ? ip.toLowerCase() : null;
}

/**
 * Proxies confiáveis declarados no ambiente (`TRUSTED_PROXIES`, separado por
 * vírgula). Vazio significa: não confiar em cabeçalho nenhum de IP.
 */
export function proxiesConfiaveis() {
  return String(process.env.TRUSTED_PROXIES || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Extrai o IP do cliente considerando só proxies CONFIÁVEIS.
 *
 * Sem proxy confiável configurado, o cabeçalho é IGNORADO (fail-closed) — um
 * cliente pode enviar `X-Forwarded-For` com qualquer valor.
 *
 * Com proxies confiáveis, o cabeçalho só é aceito se a conexão veio de um
 * deles; percorre a lista da direita para a esquerda e devolve o primeiro IP
 * que NÃO seja proxy confiável (o endereço real do cliente).
 *
 * @param {{cabecalhos: Record<string,string|undefined>, ipDaConexao: string|null, proxiesConfiaveis: string[]}} entrada
 */
export function ipDoCliente({ cabecalhos, ipDaConexao, proxiesConfiaveis }) {
  const conexao = normalizarIp(ipDaConexao);
  const confiaveis = (proxiesConfiaveis || []).map((p) => p.trim().toLowerCase()).filter(Boolean);

  if (confiaveis.length === 0) {
    // Sem proxy declarado: o cabeçalho não vale nada.
    return conexao;
  }
  if (!conexao || !confiaveis.includes(conexao)) {
    // A conexão não veio de um proxy confiável: o cabeçalho não vale nada.
    return conexao;
  }

  const encaminhado = cabecalhos["x-forwarded-for"] || cabecalhos["x-real-ip"] || "";
  const saltos = String(encaminhado)
    .split(",")
    .map((s) => normalizarIp(s))
    .filter(Boolean);

  for (let i = saltos.length - 1; i >= 0; i -= 1) {
    if (!confiaveis.includes(saltos[i])) return saltos[i];
  }
  return conexao;
}

/** Chave do balde. O login é normalizado antes de entrar na chave. */
export function chaveDoBalde(tipo, { ip, login }) {
  if (tipo === "IP") return `ip:${ip}`;
  // MFA: balde próprio, por CONTA. Separado de `conta:` para que erros de
  // senha não bloqueiem o código e vice-versa.
  if (tipo === "MFA") return `mfa:${login}`;
  if (tipo === "CONTA") return `conta:${login}`;
  return `ipconta:${ip}|${login}`;
}

/**
 * Mensagem única de bloqueio — a MESMA para conta existente e inexistente.
 * É isso que impede o bloqueio de virar um oráculo de "esse usuário existe".
 */
export function mensagemBloqueio(restanteMs) {
  const minutos = Math.max(1, Math.ceil(restanteMs / 60000));
  return `Muitas tentativas. Tente novamente em ${minutos} minuto${minutos > 1 ? "s" : ""}.`;
}
