// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — TESTES DAS GUARDAS DE AMBIENTE
// ═══════════════════════════════════════════════════════════════════════════
// Provas puras (sem banco, sem rede, sem escrita): cada caso monta um objeto
// de ambiente em memória e verifica a RECUSA ou a ACEITAÇÃO da guarda.
//
// Execução: node scripts/testes/ambiente.mjs
// ═══════════════════════════════════════════════════════════════════════════

import {
  AMBIENTES,
  ORDEM_AMBIENTES,
  POSTGRES_VERSAO,
  ehNaoProdutivo,
  exigeBackup,
  exigeBackupExternoCifrado,
  resolverAmbienteDeclarado,
} from "../ambiente/ambientes.mjs";
import {
  analisarUrl,
  validarAlvoDoAmbiente,
} from "../ambiente/guardasAmbiente.mjs";
import { validarUrls } from "../migracao/guardaMigracao.mjs";

let ok = 0;
let falhas = 0;
const problemas = [];

function check(nome, cond, extra = "") {
  if (cond) {
    ok += 1;
    console.log(`  OK   ${nome}`);
  } else {
    falhas += 1;
    problemas.push(nome);
    console.log(`  FALHA ${nome}${extra ? ` — ${extra}` : ""}`);
  }
}

const url = (u, s, h, p, b) => `postgresql://${u}:${s}@${h}:${p}/${b}?schema=public`;

function envAlvo(ambiente, extra = {}) {
  const d = AMBIENTES[ambiente];
  const host = d.local ? "127.0.0.1" : "vps.integra.exemplo";
  return {
    INTEGRASAUDE_MIGRACAO: ambiente,
    INTEGRASAUDE_HOST_AMBIENTE: d.local ? undefined : host,
    DATABASE_URL: url(d.usuarioMigracao, "senha", host, d.porta, d.banco),
    DIRECT_URL: url(d.usuarioMigracao, "senha", host, d.porta, d.banco),
    ...extra,
  };
}

console.log("\n── Configuração central dos ambientes ──\n");

check("quatro ambientes definidos", ORDEM_AMBIENTES.length === 4 && ORDEM_AMBIENTES.every((n) => AMBIENTES[n]));
check("versão única do PostgreSQL nos quatro ambientes", POSTGRES_VERSAO === "18");
check(
  "todos os ambientes usam a mesma imagem do PostgreSQL",
  ORDEM_AMBIENTES.every((n) => AMBIENTES[n].imagem === `postgres:${POSTGRES_VERSAO}`),
);
check("banco de desenvolvimento é integrasaude_dev", AMBIENTES.dev.banco === "integrasaude_dev");
check("banco de testes é integrasaude_test", AMBIENTES.test.banco === "integrasaude_test");
check("banco de homologação é integrasaude_homolog", AMBIENTES.homolog.banco === "integrasaude_homolog");
check("banco de produção é integrasaude_prod", AMBIENTES.prod.banco === "integrasaude_prod");
check("bancos têm nomes distintos", new Set(ORDEM_AMBIENTES.map((n) => AMBIENTES[n].banco)).size === 4);
check("dev e test são locais", AMBIENTES.dev.local && AMBIENTES.test.local);
check("homolog e prod são remotos", AMBIENTES.homolog.remoto && AMBIENTES.prod.remoto);
check("homolog e prod são permanentes", AMBIENTES.homolog.permanente && AMBIENTES.prod.permanente);
check("homolog e prod não têm host no repositório", AMBIENTES.homolog.host === null && AMBIENTES.prod.host === null);
check(
  "usuário de migração difere do usuário da aplicação",
  ORDEM_AMBIENTES.every((n) => AMBIENTES[n].usuarioMigracao !== AMBIENTES[n].usuarioApp),
);
check("homologação aceita só dados fictícios ou anonimizados", AMBIENTES.homolog.dados === "ficticios_ou_anonimizados");
check("produção exige backup externo e cifrado", exigeBackupExternoCifrado("prod"));
check("homologação exige backup", exigeBackup("homolog"));
check("produção não é ambiente não produtivo", !ehNaoProdutivo("prod"));
check("dev, test e homolog são não produtivos", ["dev", "test", "homolog"].every(ehNaoProdutivo));

console.log("\n── Resolução do ambiente declarado ──\n");

check("sem marcador é recusado", resolverAmbienteDeclarado({}).erro);
check("ambiente desconhecido é recusado", resolverAmbienteDeclarado({ INTEGRASAUDE_MIGRACAO: "staging" }).erro);
check("teste (nome antigo) resolve para test", resolverAmbienteDeclarado({ INTEGRASAUDE_MIGRACAO: "teste" }).ambiente === "test");
check(
  "desenvolvimento (nome antigo) resolve para dev",
  resolverAmbienteDeclarado({ INTEGRASAUDE_MIGRACAO: "desenvolvimento" }).ambiente === "dev",
);
check("prod resolve para prod", resolverAmbienteDeclarado({ INTEGRASAUDE_MIGRACAO: "prod" }).ambiente === "prod");

console.log("\n── Guarda: alvo correto é aceito ──\n");

for (const nome of ORDEM_AMBIENTES) {
  const extra = nome === "prod" ? { INTEGRASAUDE_CONFIRMAR_BANCO: "integrasaude_prod" } : {};
  const r = validarAlvoDoAmbiente(nome, envAlvo(nome, extra));
  check(`alvo correto de ${nome} é aceito`, r.ok, r.erro || "");
}

console.log("\n── Guarda: alvo errado é recusado ──\n");

{
  const dev = envAlvo("dev");
  check(
    "dev apontando para o banco de testes é recusado",
    !validarAlvoDoAmbiente("dev", {
      ...dev,
      DATABASE_URL: url("integrasaude_migracao", "s", "127.0.0.1", "5434", "integrasaude_test"),
      DIRECT_URL: url("integrasaude_migracao", "s", "127.0.0.1", "5434", "integrasaude_test"),
    }).ok,
  );
  check(
    "dev com o nome antigo do banco (integrasaude) é recusado",
    !validarAlvoDoAmbiente("dev", {
      ...dev,
      DATABASE_URL: url("integrasaude_migracao", "s", "localhost", "5433", "integrasaude"),
      DIRECT_URL: url("integrasaude_migracao", "s", "localhost", "5433", "integrasaude"),
    }).ok,
  );
  check(
    "dev apontando para host remoto é recusado",
    !validarAlvoDoAmbiente("dev", {
      ...dev,
      DATABASE_URL: url("integrasaude_migracao", "s", "vps.integra.exemplo", "5433", "integrasaude_dev"),
      DIRECT_URL: url("integrasaude_migracao", "s", "vps.integra.exemplo", "5433", "integrasaude_dev"),
    }).ok,
  );
}

{
  const homolog = envAlvo("homolog");
  check(
    "homolog com host local é recusado (é ambiente da VPS)",
    !validarAlvoDoAmbiente("homolog", {
      ...homolog,
      DATABASE_URL: url("integrasaude_migracao", "s", "127.0.0.1", "5432", "integrasaude_homolog"),
      DIRECT_URL: url("integrasaude_migracao", "s", "127.0.0.1", "5432", "integrasaude_homolog"),
    }).ok,
  );
  check(
    "homolog com banco de produção é recusado",
    !validarAlvoDoAmbiente("homolog", {
      ...homolog,
      DATABASE_URL: url("integrasaude_migracao", "s", "vps.integra.exemplo", "5432", "integrasaude_prod"),
      DIRECT_URL: url("integrasaude_migracao", "s", "vps.integra.exemplo", "5432", "integrasaude_prod"),
    }).ok,
  );
  check(
    "homolog sem host declarado é recusado",
    !validarAlvoDoAmbiente("homolog", { ...homolog, INTEGRASAUDE_HOST_AMBIENTE: undefined }).ok,
  );
  check(
    "homolog com host diferente do declarado é recusado",
    !validarAlvoDoAmbiente("homolog", { ...homolog, INTEGRASAUDE_HOST_AMBIENTE: "outro.exemplo" }).ok,
  );
}

{
  const prod = envAlvo("prod");
  check("prod sem confirmação do banco é recusado", !validarAlvoDoAmbiente("prod", prod).ok);
  check(
    "prod com confirmação de outro banco é recusado",
    !validarAlvoDoAmbiente("prod", { ...prod, INTEGRASAUDE_CONFIRMAR_BANCO: "integrasaude_homolog" }).ok,
  );
  check(
    "prod com usuário da aplicação é recusado",
    !validarAlvoDoAmbiente("prod", {
      ...prod,
      INTEGRASAUDE_CONFIRMAR_BANCO: "integrasaude_prod",
      DATABASE_URL: url("integrasaude_app", "s", "vps.integra.exemplo", "5432", "integrasaude_prod"),
      DIRECT_URL: url("integrasaude_app", "s", "vps.integra.exemplo", "5432", "integrasaude_prod"),
    }).ok,
  );
  check(
    "prod com DATABASE_URL e DIRECT_URL em bancos diferentes é recusado",
    !validarAlvoDoAmbiente("prod", {
      ...prod,
      INTEGRASAUDE_CONFIRMAR_BANCO: "integrasaude_prod",
      DIRECT_URL: url("integrasaude_migracao", "s", "vps.integra.exemplo", "5432", "integrasaude_homolog"),
    }).ok,
  );
  check(
    "prod com porta errada é recusado",
    !validarAlvoDoAmbiente("prod", {
      ...prod,
      INTEGRASAUDE_CONFIRMAR_BANCO: "integrasaude_prod",
      DATABASE_URL: url("integrasaude_migracao", "s", "vps.integra.exemplo", "5433", "integrasaude_prod"),
      DIRECT_URL: url("integrasaude_migracao", "s", "vps.integra.exemplo", "5433", "integrasaude_prod"),
    }).ok,
  );
}

console.log("\n── Guarda de migração (guardaMigracao.mjs) ──\n");

check(
  "migração de prod sem confirmação é recusada",
  Boolean(validarUrls({ ...envAlvo("prod"), INTEGRASAUDE_MIGRACAO: "prod" }).erro),
);
check(
  "migração de prod confirmada é aceita",
  !validarUrls({ ...envAlvo("prod"), INTEGRASAUDE_CONFIRMAR_BANCO: "integrasaude_prod" }).erro,
);
check(
  "migração de homolog com host local é recusada",
  Boolean(
    validarUrls({
      INTEGRASAUDE_MIGRACAO: "homolog",
      DATABASE_URL: url("integrasaude_migracao", "s", "127.0.0.1", "5432", "integrasaude_homolog"),
      DIRECT_URL: url("integrasaude_migracao", "s", "127.0.0.1", "5432", "integrasaude_homolog"),
    }).erro,
  ),
);
check(
  "migração de homolog com host declarado é aceita",
  !validarUrls(envAlvo("homolog")).erro,
);
check(
  "migração de desenvolvimento aponta para integrasaude_dev",
  !validarUrls({ ...envAlvo("dev"), INTEGRASAUDE_MIGRACAO: "desenvolvimento" }).erro,
);
check(
  "migração de testes continua recusando a porta 5433",
  Boolean(
    validarUrls({
      INTEGRASAUDE_MIGRACAO: "teste",
      DATABASE_URL: url("integrasaude_test", "s", "127.0.0.1", "5433", "integrasaude_dev"),
      DIRECT_URL: url("integrasaude_test", "s", "127.0.0.1", "5433", "integrasaude_dev"),
    }).erro,
  ),
);
check(
  "a porta 5435 continua proibida para migração",
  Boolean(
    validarUrls({
      INTEGRASAUDE_MIGRACAO: "teste",
      DATABASE_URL: url("integrasaude_test", "s", "127.0.0.1", "5435", "integrasaude_test"),
      DIRECT_URL: url("integrasaude_test", "s", "127.0.0.1", "5435", "integrasaude_test"),
    }).erro,
  ),
);

console.log("\n── Análise de URL ──\n");

check("URL sem senha não é impressa", !String(analisarUrl("postgresql://u:segredo@h:5432/b")).includes("segredo"));
check("URL inválida é recusada", typeof analisarUrl("mysql://x") === "string");

console.log(`\n── Resultado: ${ok} OK · ${falhas} FALHA ──\n`);
if (falhas) {
  console.log("Falhas: " + problemas.join(" | ") + "\n");
  process.exitCode = 1;
}
