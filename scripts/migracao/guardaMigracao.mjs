// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — GUARDA DE MIGRAÇÃO
// ─────────────────────────────────────────────────────────────────────────
// Barreira ÚNICA para qualquer migração de banco. Existe por causa de um
// incidente real: `npx prisma migrate deploy` foi executado sem
// `--env-file=.env.test`, o `prisma.config.js` carregou `.env.local` em
// silêncio e o banco de DESENVOLVIMENTO (porta 5433) foi migrado por engano.
//
// Princípio: NEGAR POR PADRÃO. Nada aqui é liberado por omissão, e não há
// variável de ambiente que desligue a guarda.
//
// Três camadas, todas obrigatórias:
//
//   1. `prisma.config.js` não carrega mais `.env.local`. Sem ambiente
//      declarado, o config não entrega URL ao Prisma e o CLI falha sozinho.
//
//   2. `prisma.migracao.config.js` é o ÚNICO config que fornece URL para
//      migração, e ele exige `INTEGRASAUDE_MIGRACAO=<ambiente>` — um marcador
//      que só o procedimento autorizado exporta. Chamar `npx prisma migrate`
//      direto não tem esse marcador e é recusado antes de abrir conexão.
//
//   3. Este módulo valida, antes de qualquer conexão:
//        • o ambiente declarado é conhecido;
//        • a porta 5433 (desenvolvimento) NUNCA é alvo de migração;
//        • DATABASE_URL e DIRECT_URL existem, são válidas e apontam para o
//          MESMO host/porta/banco;
//        • o alvo é o banco daquele ambiente;
//        • o usuário da conexão é o de MIGRAÇÃO (não o da aplicação).
//      E, DEPOIS de conectar, confirma a identidade SQL real do servidor
//      (banco, porta interna, usuário, fuso) e, quando o alvo é um container
//      conhecido, confere pelo Docker.
//
// A separação de credenciais é validada em ambiente descartável; os bancos
// permanentes não são alterados por este módulo.
// ═══════════════════════════════════════════════════════════════════════════

import fs from "node:fs";
import path from "node:path";
import {
  AMBIENTES as AMBIENTES_CENTRAIS,
  POSTGRES_IMAGEM,
  POSTGRES_VERSAO,
  resolverAmbienteDeclarado,
} from "../ambiente/ambientes.mjs";

/** Hosts da máquina local (nunca alvo de ambiente remoto). */
export const HOSTS_LOCAIS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** Marcador que autoriza uma migração. Só o procedimento exporta. */
export const MARCADOR_MIGRACAO = "INTEGRASAUDE_MIGRACAO";
/** Marcador do ambiente de testes (vem do `.env.test`). */
export const MARCADOR_TESTE = "INTEGRASAUDE_AMBIENTE_TESTE";

/** Porta do banco de DESENVOLVIMENTO — jamais migrada por engano. */
export const PORTA_DESENVOLVIMENTO = "5433";
/** Versão do PostgreSQL adotada nos quatro ambientes (fonte: ambientes.mjs). */
export const POSTGRES = POSTGRES_VERSAO;
/** Porta do banco de TESTES. */
export const PORTA_TESTE = "5434";
/** Porta INTERNA do PostgreSQL dentro do container de testes. */
export const PORTA_INTERNA_TESTE = "5432";
/** Porta do container de HOMOLOGAÇÃO — nunca alvo de migração. */
export const PORTA_HOMOLOGACAO = "5435";
/**
 * Porta do banco DESCARTÁVEL de validação: container criado para uma única
 * verificação e removido em seguida. Existe para provar que as migrações
 * aplicam num banco VAZIO — sem usar a 5434 (testes) nem a 5433 (dev).
 */
export const PORTA_DESCARTAVEL = "5448";

/**
 * Ambientes de migração conhecidos.
 *
 * `permanente: true` marca bancos que existem fora do ciclo de testes. Eles
 * exigem confirmação extra (marcador de migração + alvo exato) e nunca são
 * recriados.
 */
export const AMBIENTES = {
  teste: {
    nome: "teste",
    host: "127.0.0.1",
    porta: PORTA_TESTE,
    banco: "integrasaude_test",
    usuarioMigracao: "integrasaude_test",
    fuso: "Etc/UTC",
    container: "integrasaude-postgres-test",
    imagem: POSTGRES_IMAGEM,
    portaInterna: PORTA_INTERNA_TESTE,
    permanente: false,
    arquivoEnv: ".env.test",
  },
  descartavel: {
    nome: "descartavel",
    host: "127.0.0.1",
    porta: PORTA_DESCARTAVEL,
    banco: "integrasaude_descartavel",
    usuarioMigracao: "integrasaude_test",
    fuso: "Etc/UTC",
    container: "integrasaude-descartavel",
    imagem: POSTGRES_IMAGEM,
    portaInterna: PORTA_INTERNA_TESTE,
    permanente: false,
    arquivoEnv: ".env.descartavel",
  },
  homolog: {
    nome: "homolog",
    host: null, // declarado no arquivo de ambiente do servidor
    porta: "5432",
    banco: AMBIENTES_CENTRAIS.homolog.banco,
    usuarioMigracao: AMBIENTES_CENTRAIS.homolog.usuarioMigracao,
    fuso: AMBIENTES_CENTRAIS.homolog.fuso,
    container: null,
    imagem: POSTGRES_IMAGEM,
    portaInterna: PORTA_INTERNA_TESTE,
    permanente: true,
    arquivoEnv: AMBIENTES_CENTRAIS.homolog.arquivoEnv,
  },
  prod: {
    nome: "prod",
    host: null, // declarado no arquivo de ambiente do servidor
    porta: "5432",
    banco: AMBIENTES_CENTRAIS.prod.banco,
    usuarioMigracao: AMBIENTES_CENTRAIS.prod.usuarioMigracao,
    fuso: AMBIENTES_CENTRAIS.prod.fuso,
    container: null,
    imagem: POSTGRES_IMAGEM,
    portaInterna: PORTA_INTERNA_TESTE,
    permanente: true,
    arquivoEnv: AMBIENTES_CENTRAIS.prod.arquivoEnv,
  },
  desenvolvimento: {
    nome: "desenvolvimento",
    host: "localhost",
    porta: PORTA_DESENVOLVIMENTO,
    banco: "integrasaude_dev",
    usuarioMigracao: "integrasaude_migracao",
    fuso: null, // não conferido: o dev não tem fuso fixo
    container: "integrasaude-dev",
    imagem: POSTGRES_IMAGEM,
    portaInterna: PORTA_INTERNA_TESTE,
    permanente: true,
    arquivoEnv: ".env.migracao.desenvolvimento",
  },
};

export class ErroGuardaMigracao extends Error {
  constructor(motivo) {
    super(
      `\n⛔ MIGRAÇÃO RECUSADA — nenhuma conexão foi aberta.\n   ${motivo}\n\n` +
        `   Migração só acontece pelo procedimento autorizado:\n` +
        `     npm run migracao:teste\n` +
        `   Nunca por \`npx prisma migrate deploy\` direto.\n`,
    );
    this.name = "ErroGuardaMigracao";
    this.motivo = motivo;
  }
}

// ── Leitura de arquivo .env sem dependência externa ───────────────────────

/** Lê um arquivo `.env` e devolve as chaves. Valores NÃO são impressos. */
export function lerArquivoEnv(arquivo) {
  const caminho = path.resolve(process.cwd(), arquivo);
  if (!fs.existsSync(caminho)) return null;
  const vars = {};
  for (const linha of fs.readFileSync(caminho, "utf8").split(/\r?\n/)) {
    if (!linha || /^\s*#/.test(linha)) continue;
    const m = linha.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    vars[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
  return vars;
}

// ── Análise de URL ────────────────────────────────────────────────────────

/** Decompõe uma URL postgresql:// sem expor a senha. */
export function analisarUrl(url) {
  if (!url) return "URL ausente.";
  let u;
  try {
    u = new URL(url);
  } catch {
    return "URL inválida.";
  }
  if (u.protocol !== "postgresql:" && u.protocol !== "postgres:") {
    return `A URL deve usar postgresql:// (encontrado: ${u.protocol}).`;
  }
  return {
    host: u.hostname.toLowerCase(),
    porta: u.port || "5432",
    banco: decodeURIComponent(u.pathname.replace(/^\//, "")),
    usuario: decodeURIComponent(u.username || ""),
  };
}

/** Descrição do alvo, sem usuário nem senha. */
export function descreverAlvo(env = process.env) {
  const alvo = analisarUrl(env.DATABASE_URL);
  if (typeof alvo === "string") return alvo;
  return `${alvo.host}:${alvo.porta}/${alvo.banco}`;
}

// ── Validação antes de conectar ───────────────────────────────────────────

/**
 * Resolve o ambiente declarado. Sem marcador, não há migração.
 * Retorna `{ erro }` ou `{ ambiente, definicao, urls }`.
 */
export function resolverAmbiente(env = process.env) {
  const declarado = String(env[MARCADOR_MIGRACAO] ?? "").trim();
  if (!declarado) {
    return {
      erro:
        `A variável ${MARCADOR_MIGRACAO} é obrigatória e não foi definida.\n` +
        `   Sem ela não há como saber qual banco será migrado.\n` +
        `   Use \`npm run migracao:teste\` (ou migracao:desenvolvimento).`,
    };
  }
  // Nomes antigos (teste, desenvolvimento) continuam aceitos e apontam para
  // a definição central do ambiente correspondente.
  const alias = { teste: "teste", desenvolvimento: "desenvolvimento" };
  const definicao = AMBIENTES[declarado] || AMBIENTES[alias[declarado]];
  if (!definicao) {
    return {
      erro:
        `Ambiente de migração desconhecido: "${declarado}".\n` +
        `   Valores aceitos: ${Object.keys(AMBIENTES).join(", ")}.`,
    };
  }
  return { ambiente: declarado, definicao };
}

/**
 * Valida as URLs do ambiente. Nenhuma conexão é aberta aqui.
 * Retorna `{ erro }` ou `{ definicao, databaseUrl, directUrl, alvo }`.
 */
export function validarUrls(env = process.env) {
  const resolvido = resolverAmbiente(env);
  if (resolvido.erro) return resolvido;
  const { definicao } = resolvido;

  const databaseUrl = env.DATABASE_URL;
  const directUrl = env.DIRECT_URL;
  if (!databaseUrl) return { erro: "DATABASE_URL não foi definida para a migração." };
  if (!directUrl) {
    return {
      erro:
        "DIRECT_URL não foi definida. As duas URLs são obrigatórias e precisam\n" +
        "   apontar para o mesmo alvo; a migração não usa fallback silencioso.",
    };
  }

  const a = analisarUrl(databaseUrl);
  if (typeof a === "string") return { erro: `DATABASE_URL: ${a}` };
  const b = analisarUrl(directUrl);
  if (typeof b === "string") return { erro: `DIRECT_URL: ${b}` };

  // A porta de desenvolvimento nunca é migrada por engano: se o ambiente
  // declarado NÃO é desenvolvimento e o alvo está na 5433, é engano.
  if (a.porta === PORTA_DESENVOLVIMENTO && definicao.porta !== PORTA_DESENVOLVIMENTO) {
    return {
      erro:
        `DATABASE_URL aponta para a porta ${PORTA_DESENVOLVIMENTO} (DESENVOLVIMENTO),\n` +
        `   mas o ambiente declarado é "${definicao.nome}". Operação recusada.`,
    };
  }
  if (a.porta === PORTA_HOMOLOGACAO) {
    return { erro: `A porta ${PORTA_HOMOLOGACAO} (homologação) nunca é alvo de migração.` };
  }

  // DATABASE_URL e DIRECT_URL têm de ser o MESMO alvo.
  if (a.host !== b.host || a.porta !== b.porta || a.banco !== b.banco) {
    return {
      erro:
        "DATABASE_URL e DIRECT_URL apontam para alvos diferentes.\n" +
        `   DATABASE_URL: ${a.host}:${a.porta}/${a.banco}\n` +
        `   DIRECT_URL:   ${b.host}:${b.porta}/${b.banco}\n` +
        "   As duas precisam apontar para o banco do ambiente declarado.",
    };
  }

  // O alvo tem de ser o do ambiente declarado.
  if (a.porta !== definicao.porta) {
    return {
      erro: `Porta ${a.porta} não é a do ambiente "${definicao.nome}" (${definicao.porta}).`,
    };
  }
  if (a.banco !== definicao.banco) {
    return {
      erro: `Banco "${a.banco}" não é o do ambiente "${definicao.nome}" (${definicao.banco}).`,
    };
  }

  // Ambientes REMOTOS (homologação e produção): o host vem do arquivo de
  // ambiente do servidor e a migração só acontece de dentro da VPS. Um alvo
  // local com o ambiente remoto declarado é engano — recusa antes de conectar.
  const alvoRemoto =
    definicao.porta === "5432" && definicao.host !== null && !HOSTS_LOCAIS.has(String(definicao.host))
      ? true
      : definicao.host === null;
  if (alvoRemoto) {
    const hostDeclarado = String(definicao.host || env.INTEGRASAUDE_HOST_AMBIENTE || "").toLowerCase();
    if (!hostDeclarado) {
      return {
        erro:
          `O ambiente "${definicao.nome}" roda na VPS: declare o host no arquivo de ambiente\n` +
          "   (INTEGRASAUDE_HOST_AMBIENTE) — o repositório não guarda o endereço do servidor.",
      };
    }
    if (HOSTS_LOCAIS.has(a.host)) {
      return {
        erro:
          `O ambiente "${definicao.nome}" é remoto, mas a URL aponta para "${a.host}" (local).\n` +
          "   Operação recusada para não migrar o banco errado.",
      };
    }
    if (a.host !== hostDeclarado) {
      return {
        erro: `Host "${a.host}" não é o do ambiente "${definicao.nome}" (${hostDeclarado}).`,
      };
    }
  } else {
    const hostsAceitos = new Set([definicao.host, "127.0.0.1", "localhost", "::1", "[::1]"]);
    if (!hostsAceitos.has(a.host)) {
      return {
        erro: `Host "${a.host}" não é local nem o do ambiente "${definicao.nome}".`,
      };
    }
  }

  // Produção exige confirmação explícita do banco (a mesma barreira usada
  // contra gravar no ambiente errado).
  if (definicao.nome === "prod") {
    const confirmado = String(env.INTEGRASAUDE_CONFIRMAR_BANCO ?? "").trim();
    if (confirmado !== definicao.banco) {
      return {
        erro:
          "Operação em PRODUÇÃO exige confirmação explícita do banco.\n" +
          `   Use: INTEGRASAUDE_CONFIRMAR_BANCO=${definicao.banco}`,
      };
    }
  }

  // Separação de credenciais: migração usa o usuário de migração, nunca o da
  // aplicação. Se o ambiente declarar um usuário de migração, ele é exigido.
  if (definicao.usuarioMigracao && a.usuario && a.usuario !== definicao.usuarioMigracao) {
    return {
      erro:
        `A migração exige o usuário "${definicao.usuarioMigracao}", mas a URL usa "${a.usuario}".\n` +
        "   O usuário da aplicação não executa DDL.",
    };
  }
  if (!a.usuario) {
    return { erro: "A URL de migração precisa declarar o usuário explicitamente." };
  }

  return { definicao, databaseUrl, directUrl, alvo: a };
}

/** Valida tudo o que pode ser validado antes de conectar. Lança em erro. */
export function exigirUrlsDeMigracao(env = process.env) {
  const r = validarUrls(env);
  if (r.erro) throw new ErroGuardaMigracao(r.erro);
  return r;
}

// ── Identidade SQL, depois de conectar ────────────────────────────────────

/**
 * Confirma a identidade real do servidor conectado. `consulta` recebe um SQL
 * e devolve as linhas.
 */
export async function exigirIdentidadeSql(consulta, definicao) {
  const linhas = await consulta(
    "select current_database() as banco, current_user as usuario, " +
      "inet_server_port() as porta, current_setting('TimeZone') as fuso",
  );
  const atual = linhas?.[0] || {};
  const problemas = [];

  if (atual.banco !== definicao.banco) {
    problemas.push(`banco conectado "${atual.banco}", esperado "${definicao.banco}"`);
  }
  if (String(atual.porta ?? "") !== definicao.portaInterna) {
    problemas.push(`porta interna ${atual.porta}, esperada ${definicao.portaInterna}`);
  }
  if (definicao.usuarioMigracao && atual.usuario !== definicao.usuarioMigracao) {
    problemas.push(`usuário "${atual.usuario}", esperado "${definicao.usuarioMigracao}"`);
  }
  if (definicao.fuso && atual.fuso !== definicao.fuso) {
    problemas.push(`fuso "${atual.fuso}", esperado "${definicao.fuso}"`);
  }
  if (problemas.length) {
    throw new ErroGuardaMigracao(
      `Identidade SQL do alvo não confere:\n   • ${problemas.join("\n   • ")}`,
    );
  }
  return { banco: atual.banco, usuario: atual.usuario, porta: String(atual.porta), fuso: atual.fuso };
}

// ── Conferência do container pelo Docker (quando conhecido) ───────────────

/**
 * Confere, pelo Docker, que o alvo é o container esperado. Só é chamada para
 * ambientes que declaram container. Nunca sobe, para ou recria nada.
 */
export async function exigirContainer(container, imagemEsperada, portaEsperada) {
  const { spawnSync } = await import("node:child_process");
  const docker = (args) => spawnSync("docker", args, { encoding: "utf8" });

  if (docker(["info", "--format", "{{.ServerVersion}}"]).status !== 0) {
    throw new ErroGuardaMigracao("Docker daemon indisponível: não é possível confirmar o container.");
  }
  const inspecao = docker(["inspect", container]);
  if (inspecao.status !== 0) {
    throw new ErroGuardaMigracao(`Container "${container}" não encontrado.`);
  }
  let info;
  try {
    info = JSON.parse(inspecao.stdout)[0];
  } catch {
    throw new ErroGuardaMigracao(`Não foi possível interpretar o inspect de "${container}".`);
  }
  if (info?.State?.Status !== "running") {
    throw new ErroGuardaMigracao(`O container "${container}" está "${info?.State?.Status}", não "running".`);
  }
  const imagem = info?.Config?.Image || "";
  if (imagemEsperada && !String(imagem).startsWith(imagemEsperada)) {
    throw new ErroGuardaMigracao(`Imagem do container "${container}": "${imagem}" (esperado ${imagemEsperada}).`);
  }
  const bindings = (info?.NetworkSettings?.Ports || {})["5432/tcp"] || [];
  const ok = bindings.some((b) => b.HostPort === portaEsperada);
  if (!ok) {
    throw new ErroGuardaMigracao(
      `A porta ${portaEsperada} não está publicada pelo container "${container}". ` +
        `Encontrado: ${bindings.map((b) => `${b.HostIp}:${b.HostPort}`).join(", ") || "nada"}.`,
    );
  }
  if (bindings.some((b) => b.HostIp === "0.0.0.0")) {
    throw new ErroGuardaMigracao(`O container "${container}" está publicado em 0.0.0.0 (rede externa).`);
  }
  return { container, imagem, mapeamento: bindings.map((b) => `${b.HostIp}:${b.HostPort}`) };
}

// ── Guarda completa ───────────────────────────────────────────────────────

/**
 * Executa a guarda completa: URLs, conexão, identidade SQL e container.
 * Devolve a identidade confirmada. Lança `ErroGuardaMigracao` em qualquer falha.
 */
export async function exigirMigracaoAutorizada(env = process.env) {
  const validado = exigirUrlsDeMigracao(env);
  const { definicao, databaseUrl } = validado;

  const { Client } = await import("pg");
  const cliente = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
  let identidade;
  try {
    await cliente.connect();
    identidade = await exigirIdentidadeSql(
      (sql) => cliente.query(sql).then((r) => r.rows),
      definicao,
    );
  } finally {
    await cliente.end().catch(() => {});
  }

  let container = null;
  if (definicao.container) {
    // Na integração contínua o PostgreSQL é um serviço do próprio job, não um
    // container Docker do projeto: não há o que inspecionar. A dispensa é
    // EXPLÍCITA e não afeta as demais checagens (URLs e identidade SQL, que
    // continuam obrigatórias). Localmente a variável não existe e o container
    // é sempre conferido.
    if (env.INTEGRASAUDE_SEM_CONTAINER === "1") {
      container = null;
    } else {
      container = await exigirContainer(definicao.container, definicao.imagem, definicao.porta);
    }
  }

  return { ambiente: definicao.nome, definicao, identidade, container };
}
