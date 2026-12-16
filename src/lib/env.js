/**
 * Valida se todas as variáveis de ambiente obrigatórias estão definidas.
 *
 * Em produção o processo FALHA (fail-closed) quando o JWT_SECRET está ausente,
 * é um placeholder conhecido, é curto demais ou não tem entropia suficiente —
 * um segredo fraco permite forjar cookies de sessão. Em desenvolvimento e em
 * teste apenas avisa, para não quebrar a máquina de quem está trabalhando.
 *
 * @throws {Error} Se alguma variável obrigatória estiver faltando ou o segredo for inseguro em produção
 */
export function validateEnv() {
  const required = [
    'DATABASE_URL',
    'JWT_SECRET',
  ];


  // Verificar variáveis obrigatórias
  const missing = required.filter(key => !process.env[key]);

  if (missing.length > 0) {
    throw new Error(
      `❌ Variáveis de ambiente OBRIGATÓRIAS faltando:\n` +
      `   ${missing.join('\n   ')}\n\n` +
      `💡 Solução:\n` +
      `   1. Copie o arquivo .env.example para .env\n` +
      `   2. Preencha os valores das variáveis\n` +
      `   3. Reinicie o servidor\n`
    );
  }

  // Segredo JWT: em produção, qualquer fragilidade bloqueia a subida.
  const problemaSegredo = problemaNoSegredo(process.env.JWT_SECRET);
  if (problemaSegredo) {
    const mensagem =
      `❌ JWT_SECRET inseguro: ${problemaSegredo}\n\n` +
      `💡 Gere um segredo exclusivo com:\n` +
      `   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"\n` +
      `   e guarde o valor apenas no .env do servidor (nunca no repositório).\n`;
    if (isProduction()) throw new Error(mensagem);
    console.warn(`⚠️  ${mensagem}`);
  }

  // Validar DATABASE_URL tem formato correto
  if (process.env.DATABASE_URL && !process.env.DATABASE_URL.startsWith('postgresql://')) {
    throw new Error(
      `❌ DATABASE_URL deve começar com 'postgresql://'\n` +
      `   Formato esperado: postgresql://user:password@host:5432/database\n`
    );
  }

  if (process.env.NODE_ENV === 'development') {
    console.log('✅ Variáveis de ambiente validadas com sucesso!');
  }
}

/** Comprimento mínimo do segredo JWT. */
export const TAMANHO_MINIMO_SEGREDO = 32;

/**
 * Valores públicos que nunca podem servir como segredo — aparecem em exemplos,
 * documentação e tutoriais. Comparados em minúsculas, sem os prefixos usuais.
 */
export const SEGREDOS_PUBLICOS = Object.freeze([
  'troque-por-um-segredo-aleatorio-com-pelo-menos-32-caracteres',
  'gere-um-segredo-exclusivo-dos-testes-com-48-bytes',
  'seu-segredo',
  'seu_segredo',
  'sua-chave-secreta',
  'your-secret',
  'your_secret',
  'changeme',
  'change-me',
  'secret',
  'segredo',
  'jwt-secret',
  'jwt_secret',
  'exemplo',
  'example',
  'teste',
  'test',
  'dev',
  'development',
]);

/**
 * Diz o que há de errado com o segredo, ou `null` se ele é aceitável.
 * Função pura: recebe o valor, não lê `process.env`.
 * @param {string|undefined} segredo
 * @returns {string|null}
 */
export function problemaNoSegredo(segredo) {
  const valor = typeof segredo === 'string' ? segredo.trim() : '';
  if (!valor) return 'não está definido.';
  if (valor.length < TAMANHO_MINIMO_SEGREDO) {
    return `tem ${valor.length} caracteres (mínimo ${TAMANHO_MINIMO_SEGREDO}).`;
  }
  const normalizado = valor.toLowerCase();
  if (SEGREDOS_PUBLICOS.includes(normalizado)) {
    return 'é um valor de exemplo público, conhecido por qualquer pessoa.';
  }
  // Um único caractere repetido, ou uma sequência trivial, não tem entropia.
  if (new Set(valor).size < 8) {
    return 'usa menos de 8 caracteres distintos (sem entropia suficiente).';
  }
  return null;
}

/**
 * Obtém uma variável de ambiente com valor padrão
 * @param {string} key - Nome da variável
 * @param {string} defaultValue - Valor padrão se não existir
 * @returns {string}
 */
export function getEnv(key, defaultValue = '') {
  return process.env[key] || defaultValue;
}

/**
 * Verifica se está em ambiente de produção
 * @returns {boolean}
 */
export function isProduction() {
  return process.env.NODE_ENV === 'production';
}

/**
 * Verifica se está em ambiente de desenvolvimento
 * @returns {boolean}
 */
export function isDevelopment() {
  return process.env.NODE_ENV === 'development';
}
