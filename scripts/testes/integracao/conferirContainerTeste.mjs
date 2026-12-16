// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — CONFERÊNCIA DO CONTAINER DE TESTES (Docker)
// ─────────────────────────────────────────────────────────────────────────
// Etapa OBRIGATÓRIA antes de qualquer migração ou escrita no banco de testes.
// Confirma, pelo Docker, que o alvo em localhost:5434 é realmente o container
// `integrasaude-postgres-test` — e não outro PostgreSQL local na mesma porta.
//
// Uso:  node scripts/testes/integracao/conferirContainerTeste.mjs
//
// Verifica:
//   • o Docker daemon está acessível;
//   • o container `integrasaude-postgres-test` existe e está em execução;
//   • a imagem é a do PostgreSQL de testes;
//   • o mapeamento de porta é 127.0.0.1:5434 → 5432;
//   • o healthcheck do container está saudável.
//
// Somente leitura: não sobe, não para e não recria nada.
// Não abre conexão com o PostgreSQL.
// ═══════════════════════════════════════════════════════════════════════════

import { spawnSync } from "node:child_process";

export const CONTAINER_TESTE = "integrasaude-postgres-test";
export const IMAGEM_TESTE = "postgres:18";
export const PORTA_HOST_TESTE = "5434";
export const PORTA_CONTAINER_TESTE = "5432";
export const BIND_HOST_TESTE = "127.0.0.1";

function docker(args) {
  return spawnSync("docker", args, { encoding: "utf8" });
}

/**
 * Confere o container de testes. Retorna `{ ok, problemas, detalhes }`.
 * Nunca lança: quem chama decide abortar.
 */
export function conferirContainer({ container = CONTAINER_TESTE } = {}) {
  const problemas = [];
  const detalhes = {};

  const versao = docker(["info", "--format", "{{.ServerVersion}}"]);
  if (versao.status !== 0) {
    return {
      ok: false,
      problemas: [
        "Docker daemon indisponível. Suba o Docker Desktop antes de preparar o banco de testes.",
      ],
      detalhes,
    };
  }
  detalhes.docker = String(versao.stdout).trim();

  const inspecao = docker(["inspect", container]);
  if (inspecao.status !== 0) {
    return {
      ok: false,
      problemas: [
        `Container "${container}" não encontrado. Suba com: docker compose -f docker-compose.test.yml up -d`,
      ],
      detalhes,
    };
  }

  let info;
  try {
    info = JSON.parse(inspecao.stdout)[0];
  } catch {
    return { ok: false, problemas: [`Não foi possível interpretar o inspect de "${container}".`], detalhes };
  }

  detalhes.imagem = info?.Config?.Image || "";
  detalhes.status = info?.State?.Status || "";
  detalhes.saude = info?.State?.Health?.Status || "sem healthcheck";

  if (info?.State?.Status !== "running") {
    problemas.push(`O container está com status "${info?.State?.Status}", não "running".`);
  }
  if (!String(detalhes.imagem).startsWith(IMAGEM_TESTE)) {
    problemas.push(`Imagem inesperada: "${detalhes.imagem}" (esperado ${IMAGEM_TESTE}).`);
  }

  // Mapeamento de porta: 127.0.0.1:5434 -> 5432/tcp
  const portas = info?.NetworkSettings?.Ports || {};
  const chave = `${PORTA_CONTAINER_TESTE}/tcp`;
  const bindings = portas[chave] || [];
  detalhes.mapeamento = bindings.map((b) => `${b.HostIp || "*"}:${b.HostPort} -> ${chave}`);
  const mapeamentoOk = bindings.some(
    (b) => b.HostPort === PORTA_HOST_TESTE && (b.HostIp === BIND_HOST_TESTE || b.HostIp === "0.0.0.0"),
  );
  if (!mapeamentoOk) {
    problemas.push(
      `A porta ${PORTA_HOST_TESTE} do host não está mapeada para ${chave} em ${BIND_HOST_TESTE}. ` +
        `Encontrado: ${detalhes.mapeamento.join(", ") || "nenhum mapeamento"}.`,
    );
  }
  if (bindings.some((b) => b.HostIp === "0.0.0.0")) {
    problemas.push("O container está publicado em 0.0.0.0 (rede externa). Deve ser apenas loopback.");
  }

  if (detalhes.saude !== "healthy" && detalhes.saude !== "sem healthcheck") {
    problemas.push(`Healthcheck do container: "${detalhes.saude}".`);
  }

  return { ok: problemas.length === 0, problemas, detalhes };
}

/** Aborta o processo se o container de testes não for comprovado. */
export function exigirContainerDeTeste() {
  // Integração contínua: o PostgreSQL é um serviço do próprio job, não um
  // container Docker do projeto. A dispensa é EXPLÍCITA (mesma variável usada
  // pelo procedimento de migração) e não afeta a checagem de identidade SQL
  // que cada suíte faz antes de escrever. Localmente a variável não existe e
  // o container é sempre conferido.
  if (process.env.INTEGRASAUDE_SEM_CONTAINER === "1") {
    return { imagem: "serviço do job de CI", mapeamento: [], dispensado: true };
  }
  const resultado = conferirContainer();
  if (!resultado.ok) {
    throw new Error(
      `\n⛔ CONTAINER DE TESTES NÃO CONFIRMADO — operação abortada.\n   ` +
        resultado.problemas.join("\n   ") +
        `\n\n   Nenhuma conexão foi aberta e nenhum dado foi alterado.\n`,
    );
  }
  return resultado.detalhes;
}

// Execução direta: relatório legível.
if (process.argv[1] && process.argv[1].endsWith("conferirContainerTeste.mjs")) {
  const r = conferirContainer();
  console.log("\n── Container de testes ──\n");
  if (r.ok) {
    console.log(`  ✔ ${CONTAINER_TESTE} em execução`);
    console.log(`  ✔ Imagem ${r.detalhes.imagem}`);
    console.log(`  ✔ Mapeamento ${r.detalhes.mapeamento.join(", ")}`);
    console.log(`  ✔ Healthcheck: ${r.detalhes.saude}\n`);
  } else {
    for (const p of r.problemas) console.log(`  ✖ ${p}`);
    console.log("");
    process.exitCode = 1;
  }
}
