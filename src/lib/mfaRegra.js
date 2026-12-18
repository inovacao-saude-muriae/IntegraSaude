/**
 * MFA por TOTP (RFC 6238) — regras PURAS, sem banco e sem Next.
 *
 * Tudo o que decide "este código vale?" está aqui, para poder ser testado sem
 * servidor. A parte com banco (gravar, contar tentativas, anti-replay) fica em
 * `src/lib/mfa.js`.
 *
 * Decisões:
 *  - janela de ±1 passo (30 s): tolera relógio adiantado/atrasado sem abrir
 *    90 segundos de validade;
 *  - anti-replay: o passo usado é gravado (`ultimo_passo`) e qualquer código
 *    de passo IGUAL OU ANTERIOR é recusado. Isso cobre reutilização e duas
 *    requisições simultâneas com o mesmo código (a segunda perde a corrida);
 *  - o emissor (`issuer`) identifica o sistema e o AMBIENTE, para o usuário
 *    não confundir TEST com PROD no autenticador.
 */
import { generateSecret as otpGenerateSecret, generateSync, generateURI } from "otplib";

/** Passo do TOTP, em segundos (padrão RFC 6238). */
export const PASSO_SEGUNDOS = 30;

/** Quantos passos para trás e para frente são aceitos. */
export const JANELA_PASSOS = 1;

/** Tentativas erradas antes de bloquear o desafio de MFA. */
export const MAXIMO_TENTATIVAS = 5;

/** Duração do bloqueio por tentativas, em ms (15 min). */
export const BLOQUEIO_MS = 15 * 60 * 1000;

/** Quantos códigos de recuperação são gerados. */
export const QUANTIDADE_RECUPERACAO = 10;

/** Ambientes reconhecidos no nome exibido no autenticador. */
export const AMBIENTES = Object.freeze({
  DEV: "DEV",
  TEST: "TEST",
  HOMOLOG: "HOMOLOG",
  PROD: "PROD",
});

/**
 * Descobre o ambiente a partir de variáveis já conhecidas do projeto.
 * `INTEGRASAUDE_AMBIENTE` (explícita) vence; sem ela, cai em NODE_ENV.
 * Pura: recebe o objeto de ambiente.
 *
 * @param {Record<string, string|undefined>} env
 * @returns {"DEV"|"TEST"|"HOMOLOG"|"PROD"}
 */
export function ambienteAtual(env = process.env) {
  const explicito = (env.INTEGRASAUDE_AMBIENTE || "").trim().toUpperCase();
  if (explicito === "DEV" || explicito === "TEST" || explicito === "HOMOLOG" || explicito === "PROD") {
    return explicito;
  }
  if (env.INTEGRASAUDE_AMBIENTE_TESTE === "1") return "TEST";
  if (env.NODE_ENV === "production") return "PROD";
  return "DEV";
}

/**
 * Nome exibido no autenticador: `IntegraSaúde · <AMBIENTE>`.
 * O ambiente vai no emissor porque é o que o app mostra na lista de contas;
 * o rótulo do usuário é o login (nunca nome de pessoa nem CPF).
 *
 * @param {string} [ambiente]
 * @returns {string}
 */
export function emissorMfa(ambiente = ambienteAtual()) {
  return `IntegraSaúde · ${ambiente}`;
}

/**
 * URI `otpauth://totp/...` para o QR Code e para a configuração manual.
 *
 * @param {object} p
 * @param {string} p.segredo  segredo base32
 * @param {string} p.rotulo   login do usuário
 * @param {string} [p.ambiente]
 * @returns {string}
 */
export function uriOtpAuth({ segredo, rotulo, ambiente = ambienteAtual() }) {
  const emissor = emissorMfa(ambiente);
  // generateURI já monta e codifica `otpauth://totp/<emissor>:<rótulo>` com
  // algorithm/digits/period explícitos. O rótulo é o LOGIN, nunca nome ou CPF.
  return generateURI({
    secret: segredo,
    label: rotulo,
    issuer: emissor,
    algorithm: "sha1",
    digits: 6,
    period: PASSO_SEGUNDOS,
  });
}

/** Gera um segredo base32 novo (160 bits, padrão do RFC 4226). */
export function gerarSegredo() {
  // 32 caracteres base32 = 160 bits, o recomendado pelo RFC 4226.
  return otpGenerateSecret();
}

/**
 * Passo (contador) do código informado, se ele for válido.
 * Percorre a janela do MAIS NOVO para o mais antigo: se o mesmo código servir
 * a dois passos (possível quando o código repete), devolve o maior, para não
 * permitir reuso logo em seguida.
 *
 * @param {string} codigo
 * @param {string} segredo
 * @param {number} [agoraMs]
 * @returns {number|null} o passo, ou null se o código não vale
 */
export function passoDoCodigo(codigo, segredo, agoraMs = Date.now()) {
  const limpo = String(codigo ?? "").replace(/\D/g, "");
  if (limpo.length !== 6) return null;
  const passoAtual = Math.floor(agoraMs / 1000 / PASSO_SEGUNDOS);
  for (let deslocamento = JANELA_PASSOS; deslocamento >= -JANELA_PASSOS; deslocamento -= 1) {
    const passo = passoAtual + deslocamento;
    let esperado;
    try {
      // A API funcional da v13 recebe `epoch` em SEGUNDOS (o instante dentro
      // do passo): o valor é `passo * 30`.
      esperado = generateSync({ secret: segredo, epoch: passo * PASSO_SEGUNDOS });
    } catch {
      return null;
    }
    if (esperado === limpo) return passo;
  }
  return null;
}

/**
 * O código é aceitável considerando o passo já usado por esta conta?
 *
 * Recusa código de passo igual ou anterior ao último aceito — é isto que
 * impede reutilizar o mesmo código e o que faz a segunda de duas requisições
 * simultâneas falhar.
 *
 * @param {string} codigo
 * @param {string} segredo
 * @param {number|null} ultimoPasso
 * @param {number} [agoraMs]
 * @returns {{ ok: boolean, passo?: number, motivo?: string }}
 */
export function avaliarCodigo(codigo, segredo, ultimoPasso, agoraMs = Date.now()) {
  if (!segredo) return { ok: false, motivo: "sem_segredo" };
  const passo = passoDoCodigo(codigo, segredo, agoraMs);
  if (passo === null) return { ok: false, motivo: "codigo_invalido" };
  if (ultimoPasso !== null && ultimoPasso !== undefined && passo <= ultimoPasso) {
    return { ok: false, motivo: "codigo_reutilizado", passo };
  }
  return { ok: true, passo };
}

/**
 * Códigos de recuperação em texto claro, para exibir UMA vez ao usuário.
 * 10 caracteres, sem vogais e sem caracteres ambíguos (0/O, 1/I/L) — são
 * digitados à mão em situação de emergência.
 *
 * @param {() => number} [aleatorio] fonte de bytes (injetável nos testes)
 * @returns {string[]}
 */
export function gerarCodigosRecuperacao(aleatorio = () => Math.random()) {
  const alfabeto = "BCDFGHJKMNPQRSTVWXZ23456789";
  const codigos = new Set();
  while (codigos.size < QUANTIDADE_RECUPERACAO) {
    let codigo = "";
    for (let i = 0; i < 10; i += 1) {
      codigo += alfabeto[Math.floor(aleatorio() * alfabeto.length)];
    }
    codigos.add(`${codigo.slice(0, 5)}-${codigo.slice(5)}`);
  }
  return [...codigos];
}

/** Normaliza o código de recuperação digitado (sem hífen, maiúsculo). */
export function normalizarCodigoRecuperacao(codigo) {
  return String(codigo ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

/**
 * Quantas tentativas ainda restam antes do bloqueio.
 * @param {number} tentativas
 * @returns {number}
 */
export function tentativasRestantes(tentativas) {
  return Math.max(0, MAXIMO_TENTATIVAS - (tentativas || 0));
}

/**
 * O desafio está bloqueado agora?
 * @param {Date|string|null} bloqueadoAte
 * @param {number} [agoraMs]
 * @returns {{ bloqueado: boolean, restanteMs: number }}
 */
export function situacaoBloqueioMfa(bloqueadoAte, agoraMs = Date.now()) {
  if (!bloqueadoAte) return { bloqueado: false, restanteMs: 0 };
  const fim = new Date(bloqueadoAte).getTime();
  if (Number.isNaN(fim) || fim <= agoraMs) return { bloqueado: false, restanteMs: 0 };
  return { bloqueado: true, restanteMs: fim - agoraMs };
}
