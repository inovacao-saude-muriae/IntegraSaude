// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — CONFIGURAÇÃO CENTRALIZADA DOS QUATRO AMBIENTES
// ═══════════════════════════════════════════════════════════════════════════
// Fonte ÚNICA da definição dos ambientes (dev, test, homolog, prod).
// Tudo o que já existia continua valendo: `guardaMigracao.mjs` e
// `guardaAmbienteTeste.mjs` derivam suas tabelas daqui, sem segunda regra.
//
// Regras desta tabela:
//   • PostgreSQL na MESMA versão nos quatro ambientes (POSTGRES_VERSAO);
//   • banco de desenvolvimento tem nome definitivo: `integrasaude_dev`;
//   • homologação e produção ficam na VPS, com PostgreSQL SEM exposição
//     pública — migração só por dentro da infraestrutura (`remoto: true`);
//   • produção é `permanente` e exige confirmação digitada;
//   • credenciais são exclusivas por ambiente (usuário de migração próprio,
//     diferente do usuário da aplicação);
//   • nenhum valor secreto vive neste arquivo — apenas nomes e alvos.
//
// Módulo puro (sem I/O, sem conexão): pode ser importado por testes.
// ═══════════════════════════════════════════════════════════════════════════

/** Versão do PostgreSQL adotada nos quatro ambientes. */
export const POSTGRES_VERSAO = "18";

/** Imagem oficial usada nos containers locais. */
export const POSTGRES_IMAGEM = `postgres:${POSTGRES_VERSAO}`;

/** Ambientes conhecidos, na ordem do ciclo de vida. */
export const ORDEM_AMBIENTES = ["dev", "test", "homolog", "prod"];

/**
 * Definição de cada ambiente.
 *
 * `local`      — roda na máquina de desenvolvimento;
 * `remoto`     — roda na VPS; a migração acontece dentro da infraestrutura,
 *                sem porta pública do PostgreSQL;
 * `permanente` — banco que existe fora do ciclo de testes (exige confirmação);
 * `migravel`   — aceita migração pelo procedimento protegido;
 * `dados`      — regra de dados aceita no ambiente;
 * `backup`     — exigência de backup;
 * `arquivoEnv` — nome do arquivo de ambiente lido pelo procedimento.
 */
export const AMBIENTES = {
  dev: {
    nome: "dev",
    rotulo: "Desenvolvimento",
    local: true,
    remoto: false,
    permanente: false,
    migravel: true,
    host: "127.0.0.1",
    porta: "5433",
    banco: "integrasaude_dev",
    usuarioMigracao: "integrasaude_migracao",
    usuarioApp: "integrasaude_app",
    container: "integrasaude_db",
    imagem: POSTGRES_IMAGEM,
    portaInterna: "5432",
    fuso: null,
    arquivoEnv: ".env.migracao.desenvolvimento",
    dados: "desenvolvimento",
    backup: "opcional",
  },
  test: {
    nome: "test",
    rotulo: "Testes",
    local: true,
    remoto: false,
    permanente: false,
    migravel: true,
    host: "127.0.0.1",
    porta: "5434",
    banco: "integrasaude_test",
    usuarioMigracao: "integrasaude_test",
    usuarioApp: "integrasaude_test_app",
    container: "integrasaude-postgres-test",
    imagem: POSTGRES_IMAGEM,
    portaInterna: "5432",
    fuso: "Etc/UTC",
    arquivoEnv: ".env.test",
    dados: "ficticios",
    backup: "nenhum",
  },
  homolog: {
    nome: "homolog",
    rotulo: "Homologação",
    local: false,
    remoto: true,
    permanente: true,
    migravel: true,
    // Host real vem do arquivo de ambiente do servidor (nunca do repositório).
    host: null,
    porta: "5432",
    banco: "integrasaude_homolog",
    usuarioMigracao: "integrasaude_migracao",
    usuarioApp: "integrasaude_app",
    container: null,
    imagem: POSTGRES_IMAGEM,
    portaInterna: "5432",
    fuso: "America/Sao_Paulo",
    arquivoEnv: ".env.homolog",
    dados: "ficticios_ou_anonimizados",
    backup: "obrigatorio",
  },
  prod: {
    nome: "prod",
    rotulo: "Produção",
    local: false,
    remoto: true,
    permanente: true,
    migravel: true,
    host: null,
    porta: "5432",
    banco: "integrasaude_prod",
    usuarioMigracao: "integrasaude_migracao",
    usuarioApp: "integrasaude_app",
    container: null,
    imagem: POSTGRES_IMAGEM,
    portaInterna: "5432",
    fuso: "America/Sao_Paulo",
    arquivoEnv: ".env.production",
    dados: "reais",
    backup: "externo_cifrado",
  },
};

/** Ambientes que NÃO são produção (para o selo visual na interface). */
export const AMBIENTES_NAO_PRODUTIVOS = ["dev", "test", "homolog"];

/** Marcador de migração (o mesmo de `guardaMigracao.mjs`). */
export const MARCADOR_MIGRACAO = "INTEGRASAUDE_MIGRACAO";

/**
 * Resolve o nome do ambiente a partir do marcador explícito.
 * Aceita as formas antigas (`teste`, `desenvolvimento`) para não quebrar
 * quem já usa os comandos existentes.
 *
 * @param {Record<string,string|undefined>} [env]
 * @returns {{ambiente?: string, erro?: string}}
 */
export function resolverAmbienteDeclarado(env = process.env) {
  const bruto = String(env[MARCADOR_MIGRACAO] ?? "").trim();
  if (!bruto) {
    return { erro: `A variável ${MARCADOR_MIGRACAO} é obrigatória e não foi definida.` };
  }
  const alias = { teste: "test", desenvolvimento: "dev", descartavel: "descartavel" };
  const nome = alias[bruto] || bruto;
  if (nome === "descartavel") return { ambiente: "descartavel" };
  if (!AMBIENTES[nome]) {
    return { erro: `Ambiente desconhecido: "${bruto}". Aceitos: ${ORDEM_AMBIENTES.join(", ")}.` };
  }
  return { ambiente: nome };
}

/**
 * Descrição do ambiente para exibição (sem usuário, sem senha, sem URL).
 * @param {string} nome
 */
export function descreverAmbiente(nome) {
  const d = AMBIENTES[nome];
  if (!d) return `ambiente desconhecido: ${nome}`;
  return `${d.rotulo} (${d.nome}) · banco ${d.banco} · PostgreSQL ${POSTGRES_VERSAO}`;
}

/** O ambiente é local? */
export function ehLocal(nome) {
  return Boolean(AMBIENTES[nome]?.local);
}

/** O ambiente exige backup antes de qualquer migração? */
export function exigeBackup(nome) {
  const b = AMBIENTES[nome]?.backup;
  return b === "obrigatorio" || b === "externo_cifrado";
}

/** Produção exige backup externo e cifrado. */
export function exigeBackupExternoCifrado(nome) {
  return AMBIENTES[nome]?.backup === "externo_cifrado";
}

/** O ambiente é não produtivo (recebe o selo visual na interface)? */
export function ehNaoProdutivo(nome) {
  return AMBIENTES_NAO_PRODUTIVOS.includes(nome);
}
