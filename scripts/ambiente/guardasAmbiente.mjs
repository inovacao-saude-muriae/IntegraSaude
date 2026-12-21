// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — GUARDAS CONTRA OPERAÇÃO NO AMBIENTE ERRADO
// ═══════════════════════════════════════════════════════════════════════════
// Funções PURAS (sem conexão, sem I/O) que respondem uma única pergunta:
// "este alvo é realmente o do ambiente declarado?".
//
// Elas NÃO substituem as guardas já existentes — são a camada comum que
// `guardaMigracao.mjs` e `guardaAmbienteTeste.mjs` usam para não duplicar
// regra. A recusa é sempre por padrão (fail-closed): nada é liberado por
// omissão.
//
// Regras:
//   • ambiente declarado precisa existir em `ambientes.mjs`;
//   • o host precisa ser o do ambiente: local para dev/test; para homolog e
//     prod, o host declarado no arquivo do servidor (nunca a máquina local);
//   • homolog e prod são REMOTOS: só aceitam migração de dentro da VPS;
//   • o banco precisa ser exatamente o do ambiente;
//   • a porta precisa ser a do ambiente;
//   • produção exige confirmação explícita do nome do banco;
//   • o usuário da URL precisa ser o de migração, nunca o da aplicação.
// ═══════════════════════════════════════════════════════════════════════════

import {
  AMBIENTES,
  MARCADOR_MIGRACAO,
  ORDEM_AMBIENTES,
  POSTGRES_VERSAO,
  ehLocal,
  exigeBackup,
  exigeBackupExternoCifrado,
} from "./ambientes.mjs";

/** Erro de guarda de ambiente (falha fechada, sem abrir conexão). */
export class ErroGuardaAmbiente extends Error {
  constructor(motivo) {
    super(`\n⛔ OPERAÇÃO RECUSADA — nenhuma conexão foi aberta.\n   ${motivo}\n`);
    this.name = "ErroGuardaAmbiente";
    this.motivo = motivo;
  }
}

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

const HOSTS_LOCAIS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/**
 * Valida o alvo de um ambiente. Nenhuma conexão é aberta.
 *
 * @param {string} nome  ambiente declarado (dev|test|homolog|prod)
 * @param {Record<string,string|undefined>} env
 * @returns {{ok: boolean, erro?: string, alvo?: object, definicao?: object}}
 */
export function validarAlvoDoAmbiente(nome, env = process.env) {
  const definicao = AMBIENTES[nome];
  if (!definicao) {
    return { ok: false, erro: `Ambiente desconhecido: "${nome}". Aceitos: ${ORDEM_AMBIENTES.join(", ")}.` };
  }

  const a = analisarUrl(env.DATABASE_URL);
  if (typeof a === "string") return { ok: false, erro: `DATABASE_URL: ${a}` };
  const b = analisarUrl(env.DIRECT_URL);
  if (typeof b === "string") return { ok: false, erro: `DIRECT_URL: ${b}` };

  if (a.host !== b.host || a.porta !== b.porta || a.banco !== b.banco) {
    return {
      ok: false,
      erro:
        "DATABASE_URL e DIRECT_URL apontam para alvos diferentes.\n" +
        `   DATABASE_URL: ${a.host}:${a.porta}/${a.banco}\n` +
        `   DIRECT_URL:   ${b.host}:${b.porta}/${b.banco}`,
    };
  }

  if (a.banco !== definicao.banco) {
    return {
      ok: false,
      erro: `Banco "${a.banco}" não é o do ambiente "${nome}" (${definicao.banco}).`,
    };
  }
  if (a.porta !== definicao.porta) {
    return {
      ok: false,
      erro: `Porta ${a.porta} não é a do ambiente "${nome}" (${definicao.porta}).`,
    };
  }

  // Host: local nos ambientes locais; nos remotos, exatamente o host
  // declarado pelo servidor. Nunca um host local para homolog/prod.
  if (ehLocal(nome)) {
    if (!HOSTS_LOCAIS.has(a.host)) {
      return { ok: false, erro: `O ambiente "${nome}" é local, mas a URL aponta para "${a.host}".` };
    }
  } else {
    if (HOSTS_LOCAIS.has(a.host)) {
      return {
        ok: false,
        erro:
          `O ambiente "${nome}" roda na VPS, mas a URL aponta para "${a.host}" (máquina local).\n` +
          "   Operação recusada para não gravar no banco errado.",
      };
    }
    const hostDeclarado = String(
      definicao.host || env.INTEGRASAUDE_HOST_AMBIENTE || "",
    ).toLowerCase();
    if (!hostDeclarado) {
      return {
        ok: false,
        erro:
          `O host do ambiente "${nome}" não está declarado no repositório.\n` +
          "   Declare-o no arquivo de ambiente do servidor (INTEGRASAUDE_HOST_AMBIENTE).",
      };
    }
    if (a.host !== hostDeclarado) {
      return {
        ok: false,
        erro: `Host "${a.host}" não é o do ambiente "${nome}" (${hostDeclarado}).`,
      };
    }
  }

  // Credencial: o usuário de migração é o único que executa DDL.
  if (definicao.usuarioMigracao && a.usuario !== definicao.usuarioMigracao) {
    return {
      ok: false,
      erro:
        `A operação exige o usuário "${definicao.usuarioMigracao}", mas a URL usa "${a.usuario}".\n` +
        "   O usuário da aplicação não executa DDL.",
    };
  }

  // Produção: confirmação explícita do nome do banco, fora do arquivo.
  if (nome === "prod") {
    const confirmado = String(env.INTEGRASAUDE_CONFIRMAR_BANCO ?? "").trim();
    if (confirmado !== definicao.banco) {
      return {
        ok: false,
        erro:
          `Operação em PRODUÇÃO exige confirmação explícita.\n` +
          `   Use: INTEGRASAUDE_CONFIRMAR_BANCO=${definicao.banco}`,
      };
    }
  }

  return { ok: true, alvo: a, definicao };
}

/**
 * Exige que o alvo seja o do ambiente declarado. Lança em erro.
 * @param {string} nome
 * @param {Record<string,string|undefined>} [env]
 */
export function exigirAlvoDoAmbiente(nome, env = process.env) {
  const r = validarAlvoDoAmbiente(nome, env);
  if (!r.ok) throw new ErroGuardaAmbiente(r.erro);
  return r;
}

/**
 * Resumo do ambiente para log (nunca imprime URL nem senha).
 * @param {string} nome
 */
export function resumoAmbiente(nome) {
  const d = AMBIENTES[nome];
  if (!d) return `ambiente desconhecido: ${nome}`;
  return {
    ambiente: d.nome,
    rotulo: d.rotulo,
    banco: d.banco,
    porta: d.porta,
    local: d.local,
    remoto: d.remoto,
    permanente: d.permanente,
    postgres: POSTGRES_VERSAO,
    exigeBackup: exigeBackup(nome),
    backupExternoCifrado: exigeBackupExternoCifrado(nome),
    marcador: MARCADOR_MIGRACAO,
  };
}
