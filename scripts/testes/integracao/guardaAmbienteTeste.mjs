// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — GUARDA DE AMBIENTE DE TESTES DE INTEGRAÇÃO
// ─────────────────────────────────────────────────────────────────────────
// Toda operação com banco no ambiente de testes (preparação, migração, dados
// fictícios, limpeza) passa por `exigirAmbienteDeTeste()` ANTES de qualquer
// conexão. Se qualquer condição falhar, o processo aborta com exit 1.
//
// Regras verificadas:
//   1. O ambiente é explicitamente de teste (INTEGRASAUDE_AMBIENTE_TESTE=1
//      E NODE_ENV=test).
//   2. O hostname é local (localhost, 127.0.0.1 ou ::1).
//   3. A porta é exclusivamente 5434.
//   4. O nome do banco é exclusivamente `integrasaude_test`.
//   5. A conexão não é a de desenvolvimento (lida de `.env.local`, se houver).
//   6. Nenhuma URL aponta para servidor remoto.
//   7. A identidade do banco conectado corresponde à configuração esperada
//      (checagem feita depois da conexão, por `verificarIdentidadeBanco`).
//
// A proteção NÃO é desativável por variável de ambiente: não existe bypass.
// Para rodar em outro alvo, é preciso editar esta guarda deliberadamente.
// ═══════════════════════════════════════════════════════════════════════════

import fs from "node:fs";
import path from "node:path";

/** Porta e banco únicos aceitos no ambiente de testes. */
export const PORTA_TESTE = "5434";
export const BANCO_TESTE = "integrasaude_test";
/** Marcador que só existe no `.env.test`. */
export const MARCADOR_AMBIENTE = "INTEGRASAUDE_AMBIENTE_TESTE";

const HOSTS_LOCAIS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export class ErroGuardaAmbiente extends Error {
  constructor(motivo) {
    super(
      `\n⛔ AMBIENTE DE TESTES NÃO CONFIRMADO — operação abortada.\n   ${motivo}\n` +
        `\n   Nenhuma conexão foi aberta e nenhum dado foi alterado.\n`,
    );
    this.name = "ErroGuardaAmbiente";
    this.motivo = motivo;
  }
}

/** Aborta o processo se o ambiente de testes não for comprovado. */
export function exigirAmbienteDeTeste(env = process.env) {
  const falha = validarAmbiente(env);
  if (falha) throw new ErroGuardaAmbiente(falha);
  return descreverAlvo(env);
}

/**
 * Valida o ambiente sem lançar. Retorna `null` quando tudo está correto ou a
 * descrição da primeira falha encontrada.
 */
export function validarAmbiente(env = process.env) {
  // 1. Marcador explícito de teste.
  if (String(env[MARCADOR_AMBIENTE] ?? "") !== "1") {
    return `A variável ${MARCADOR_AMBIENTE}=1 é obrigatória. Ela existe apenas em .env.test.`;
  }
  if (String(env.NODE_ENV ?? "") !== "test") {
    return `NODE_ENV deve ser "test" (valor atual: ${env.NODE_ENV ?? "ausente"}).`;
  }

  // 2-4, 6. Forma da URL de testes.
  const alvo = analisarUrl(env.DATABASE_URL);
  if (typeof alvo === "string") return alvo;
  if (alvo.porta !== PORTA_TESTE) {
    return `A porta do banco de testes deve ser ${PORTA_TESTE} (valor atual: ${alvo.porta}).`;
  }
  if (alvo.banco !== BANCO_TESTE) {
    return `O banco de testes deve se chamar ${BANCO_TESTE} (valor atual: ${alvo.banco}).`;
  }
  if (!HOSTS_LOCAIS.has(alvo.host)) {
    return `O host deve ser local (localhost, 127.0.0.1 ou ::1). Valor atual: ${alvo.host}.`;
  }

  // A URL direta, quando usada pelas migrações, precisa ser o mesmo alvo.
  if (env.DIRECT_URL) {
    const direto = analisarUrl(env.DIRECT_URL);
    if (typeof direto === "string") return `DIRECT_URL inválida: ${direto}`;
    if (direto.host !== alvo.host || direto.porta !== alvo.porta || direto.banco !== alvo.banco) {
      return "DIRECT_URL aponta para um alvo diferente de DATABASE_URL. As duas devem ser o banco de testes.";
    }
  }

  // 5. A conexão não pode ser a de desenvolvimento.
  const conexaoDev = lerConexaoDeDesenvolvimento(env);
  if (conexaoDev) {
    const dev = analisarUrl(conexaoDev);
    if (typeof dev !== "string" && dev.host === alvo.host && dev.porta === alvo.porta && dev.banco === alvo.banco) {
      return "A conexão de testes é idêntica à conexão de desenvolvimento (.env.local). Abortando.";
    }
  }

  return null;
}

/** Decompõe uma URL postgresql:// sem expor a senha. */
export function analisarUrl(url) {
  if (!url) return "DATABASE_URL ausente.";
  let u;
  try {
    u = new URL(url);
  } catch {
    return "DATABASE_URL não é uma URL válida.";
  }
  if (u.protocol !== "postgresql:" && u.protocol !== "postgres:") {
    return `DATABASE_URL deve usar o protocolo postgresql:// (valor atual: ${u.protocol}).`;
  }
  const banco = decodeURIComponent(u.pathname.replace(/^\//, ""));
  return {
    host: u.hostname.toLowerCase(),
    porta: u.port || "5432",
    banco,
  };
}

/** Descrição do alvo, sem usuário nem senha. */
export function descreverAlvo(env = process.env) {
  const alvo = analisarUrl(env.DATABASE_URL);
  if (typeof alvo === "string") return alvo;
  return `${alvo.host}:${alvo.porta}/${alvo.banco}`;
}

/**
 * Lê `DATABASE_URL` de `.env.local` (desenvolvimento) apenas para comparação.
 * Nunca a utiliza como conexão.
 */
function lerConexaoDeDesenvolvimento(env) {
  const arquivo = env.INTEGRASAUDE_ENV_DESENVOLVIMENTO || path.resolve(process.cwd(), ".env.local");
  try {
    if (!fs.existsSync(arquivo)) return null;
    const linha = fs
      .readFileSync(arquivo, "utf8")
      .split(/\r?\n/)
      .find((l) => /^\s*DATABASE_URL\s*=/.test(l));
    if (!linha) return null;
    return linha
      .replace(/^\s*DATABASE_URL\s*=\s*/, "")
      .trim()
      .replace(/^["']|["']$/g, "");
  } catch {
    return null;
  }
}

/**
 * Depois de conectar, confirma que o banco aberto é realmente o de testes.
 * `consulta` recebe um SQL e devolve as linhas — assim a guarda não depende de
 * nenhuma biblioteca específica.
 */
export async function verificarIdentidadeBanco(consulta) {
  const linhas = await consulta(
    "select current_database() as banco, inet_server_addr()::text as endereco, inet_server_port() as porta",
  );
  const atual = linhas?.[0] || {};
  const banco = atual.banco;
  const porta = atual.porta != null ? String(atual.porta) : "";

  if (banco !== BANCO_TESTE) {
    throw new ErroGuardaAmbiente(
      `O banco conectado é "${banco}", não "${BANCO_TESTE}". Provável configuração errada.`,
    );
  }
  if (porta && porta !== PORTA_TESTE) {
    throw new ErroGuardaAmbiente(
      `O servidor conectado responde na porta ${porta}, não ${PORTA_TESTE}.`,
    );
  }
  return { banco, endereco: atual.endereco || "local", porta };
}

/** Executa uma operação com guarda: valida antes e nunca segue em caso de falha. */
export async function comGuarda(operacao) {
  exigirAmbienteDeTeste();
  return operacao();
}
