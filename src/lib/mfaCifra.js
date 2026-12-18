/**
 * Cifra dos segredos de MFA — AES-256-GCM com chave INDEPENDENTE do JWT.
 *
 * Por que uma chave própria: o `JWT_SECRET` assina cookies; se ele vazar, o
 * atacante forja sessões, mas não deve conseguir LER os segredos TOTP de
 * ninguém (e vice-versa). Chave separada e diferente em cada ambiente
 * (DEV/TEST/HOMOLOG/PROD) garante que um segredo copiado de um banco não serve
 * em outro.
 *
 * Formato gravado (texto único, versionado para permitir rotação):
 *
 *     v1.<base64(iv)>.<base64(tag)>.<base64(cifrado)>
 *
 * `key_version` é o prefixo `v1`: trocar a chave gera `v2` e o código continua
 * lendo as duas enquanto a rotação não termina.
 *
 * Fail-closed: em produção, sem chave válida, as funções LANÇAM. Nunca gravar
 * segredo em claro, nunca aceitar chave fraca.
 */
import crypto from "node:crypto";

/** Nome da variável com a chave (32 bytes em base64). */
export const VARIAVEL_CHAVE = "MFA_CHAVE_CIFRA";

/** Versão corrente do formato. */
export const VERSAO_CORRENTE = "v1";

/** Tamanho exigido: 32 bytes = AES-256. */
export const TAMANHO_CHAVE_BYTES = 32;

const IV_BYTES = 12; // GCM: 96 bits é o tamanho recomendado
const TAG_BYTES = 16;

/**
 * A chave configurada é utilizável?
 * Pura: recebe o valor cru (ou undefined) e devolve o diagnóstico.
 *
 * @param {string|undefined} valor
 * @returns {{ ok: boolean, motivo?: string, chave?: Buffer }}
 */
export function avaliarChaveCifra(valor) {
  if (!valor) {
    return { ok: false, motivo: `variável ${VARIAVEL_CHAVE} ausente` };
  }
  let chave;
  try {
    chave = Buffer.from(valor.trim(), "base64");
  } catch {
    return { ok: false, motivo: `${VARIAVEL_CHAVE} não é base64 válido` };
  }
  if (chave.length !== TAMANHO_CHAVE_BYTES) {
    return {
      ok: false,
      motivo: `${VARIAVEL_CHAVE} deve ter ${TAMANHO_CHAVE_BYTES} bytes em base64 (tem ${chave.length})`,
    };
  }
  return { ok: true, chave };
}

/**
 * Devolve a chave ou lança. Usada nas operações de escrita e leitura.
 * @param {string|undefined} valor
 * @returns {Buffer}
 */
export function exigirChaveCifra(valor = process.env[VARIAVEL_CHAVE]) {
  const avaliacao = avaliarChaveCifra(valor);
  if (!avaliacao.ok) {
    const mensagem =
      `❌ ${avaliacao.motivo}.\n` +
      `   Gere uma chave EXCLUSIVA para este ambiente com:\n` +
      `   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"\n` +
      `   Ela nunca é o JWT_SECRET e nunca vai para o repositório.`;
    // Fail-closed em QUALQUER ambiente: sem chave não há MFA, e sem MFA um
    // administrador não entra. Não existe caminho de "só em produção".
    throw new Error(mensagem);
  }
  return avaliacao.chave;
}

/**
 * Cifra um texto (o segredo TOTP em base32).
 * @param {string} texto
 * @param {{ chave?: Buffer, versao?: string }} [opcoes]
 * @returns {string} `v1.iv.tag.cifrado` em base64
 */
export function cifrarSegredo(texto, opcoes = {}) {
  const chave = opcoes.chave || exigirChaveCifra();
  const versao = opcoes.versao || VERSAO_CORRENTE;
  const iv = crypto.randomBytes(IV_BYTES);
  const cifra = crypto.createCipheriv("aes-256-gcm", chave, iv);
  const cifrado = Buffer.concat([
    cifra.update(Buffer.from(texto, "utf8")),
    cifra.final(),
  ]);
  const tag = cifra.getAuthTag();
  return [
    versao,
    iv.toString("base64"),
    tag.toString("base64"),
    cifrado.toString("base64"),
  ].join(".");
}

/**
 * Decifra o texto gravado. Lança se o formato for inválido ou a autenticação
 * (tag GCM) falhar — indício de chave errada ou dado adulterado.
 *
 * @param {string} gravado
 * @param {{ chave?: Buffer }} [opcoes]
 * @returns {string}
 */
export function decifrarSegredo(gravado, opcoes = {}) {
  if (typeof gravado !== "string") {
    throw new Error("Segredo de MFA em formato inválido");
  }
  const partes = gravado.split(".");
  if (partes.length !== 4) {
    throw new Error("Segredo de MFA em formato inválido");
  }
  const [versao, ivB64, tagB64, cifradoB64] = partes;
  if (!/^v\d+$/.test(versao)) {
    throw new Error(`Versão de cifra desconhecida: ${versao}`);
  }
  const chave = opcoes.chave || exigirChaveCifra();
  const iv = Buffer.from(ivB64, "base64");
  const tag = Buffer.from(tagB64, "base64");
  const cifrado = Buffer.from(cifradoB64, "base64");
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new Error("Segredo de MFA em formato inválido");
  }
  const decifra = crypto.createDecipheriv("aes-256-gcm", chave, iv);
  decifra.setAuthTag(tag);
  return Buffer.concat([decifra.update(cifrado), decifra.final()]).toString("utf8");
}

/**
 * Compara dois textos em tempo constante (evita vazar posição por tempo).
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function iguaisEmTempoConstante(a, b) {
  const bufA = Buffer.from(String(a ?? ""), "utf8");
  const bufB = Buffer.from(String(b ?? ""), "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
