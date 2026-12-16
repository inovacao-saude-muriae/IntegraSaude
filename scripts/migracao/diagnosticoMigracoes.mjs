// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — DIAGNÓSTICO DE MIGRAÇÕES
// ─────────────────────────────────────────────────────────────────────────
// Compara os diretórios locais de `prisma/migrations` com o histórico
// registrado em `_prisma_migrations` e classifica cada migração.
//
// O defeito que este módulo corrige: a versão anterior considerava
// "pendente" apenas as linhas com `finished_at IS NULL` — isto é, apenas as
// migrações que FALHARAM. Uma migração nunca tentada não tem linha nenhuma e
// ficava invisível, então o procedimento reportava "nada a aplicar" mesmo com
// arquivos por aplicar.
//
// A classificação distingue cinco situações diferentes:
//
//   pendente      existe o diretório, nenhuma linha concluída  → a aplicar
//   falha         linha sem `finished_at` e sem rollback       → bloqueia
//   revertida     última tentativa tem `rolled_back_at`       → a reaplicar
//   aplicada      linha concluída e checksum igual ao arquivo → nada a fazer
//   divergente    linha concluída e checksum diferente        → bloqueia
//   ausente       linha no histórico, sem diretório local     → bloqueia
//
// Nada aqui abre conexão nem escreve: recebe as linhas lidas do banco e os
// arquivos lidos do disco. Quem lê é o chamador.
// ═══════════════════════════════════════════════════════════════════════════

import { createHash } from "node:crypto";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

export const DIRETORIO_MIGRACOES = "prisma/migrations";

/**
 * Checksum do Prisma: sha256 do conteúdo do `migration.sql`.
 * O Prisma grava o hash do arquivo como ele estava no momento da aplicação.
 */
export function checksumDoArquivo(caminho) {
  return createHash("sha256").update(readFileSync(caminho)).digest("hex");
}

/**
 * Lista os diretórios de migração com o checksum atual do arquivo.
 * Diretório sem `migration.sql` é um defeito do repositório: é reportado e
 * tratado como ausente, nunca ignorado.
 */
export function lerMigracoesLocais(base = DIRETORIO_MIGRACOES) {
  const nomes = readdirSync(base, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  const locais = new Map();
  const semArquivo = [];
  for (const nome of nomes) {
    const arquivo = join(base, nome, "migration.sql");
    if (!existsSync(arquivo)) {
      semArquivo.push(nome);
      continue;
    }
    locais.set(nome, checksumDoArquivo(arquivo));
  }
  return { locais, semArquivo };
}

/**
 * Reduz as linhas de `_prisma_migrations` a uma entrada por migração,
 * guardando a ÚLTIMA tentativa de cada uma (a que decide o estado atual).
 *
 * O histórico pode ter várias linhas para o mesmo nome: tentativas que
 * falharam, rollbacks e a aplicação definitiva. Ordenar por `started_at` e
 * ficar com a última é o que corresponde ao estado real.
 */
export function consolidarHistorico(linhas) {
  const porNome = new Map();
  const ordenadas = [...linhas].sort((a, b) => {
    const ta = new Date(a.started_at ?? 0).getTime();
    const tb = new Date(b.started_at ?? 0).getTime();
    return ta - tb;
  });

  for (const linha of ordenadas) {
    const nome = linha.migration_name;
    const anterior = porNome.get(nome) ?? { tentativas: 0, falhas: 0 };
    anterior.tentativas += 1;
    anterior.ultima = linha;
    if (!linha.finished_at) anterior.falhas += 1;
    porNome.set(nome, anterior);
  }
  return porNome;
}

/**
 * Classifica cada migração. Não usa contagem: compara nome por nome e
 * checksum por checksum.
 */
export function diagnosticar({ locais, semArquivo = [], historico }) {
  const consolidado = consolidarHistorico(historico);
  const resultado = {
    pendentes: [],
    falhas: [],
    revertidas: [],
    aplicadas: [],
    divergentes: [],
    ausentes: [],
    semArquivo,
  };

  for (const [nome, checksumAtual] of locais) {
    const entrada = consolidado.get(nome);

    if (!entrada) {
      // Diretório existe, histórico não tem nenhuma linha: nunca foi tentada.
      resultado.pendentes.push({ nome, checksum: checksumAtual });
      continue;
    }

    const ultima = entrada.ultima;

    if (!ultima.finished_at) {
      if (ultima.rolled_back_at) {
        resultado.revertidas.push({ nome, tentativas: entrada.tentativas });
      } else {
        resultado.falhas.push({
          nome,
          erro: ultima.logs ?? "",
          tentativas: entrada.tentativas,
        });
      }
      continue;
    }

    if (ultima.checksum !== checksumAtual) {
      resultado.divergentes.push({
        nome,
        banco: ultima.checksum,
        arquivo: checksumAtual,
        // Migração aplicada e depois editada no repositório: o banco tem o
        // SQL antigo, o arquivo tem o novo. Não é equivalente.
        aplicadaEm: ultima.finished_at,
      });
      continue;
    }

    resultado.aplicadas.push({ nome, checksum: checksumAtual });
  }

  for (const [nome] of consolidado) {
    if (!locais.has(nome) && !semArquivo.includes(nome)) {
      resultado.ausentes.push({ nome });
    }
  }

  return resultado;
}

/** O diagnóstico permite aplicar? Pendência sozinha sim; o resto não. */
export function podeAplicar(diagnostico) {
  return (
    diagnostico.falhas.length === 0 &&
    diagnostico.divergentes.length === 0 &&
    diagnostico.ausentes.length === 0 &&
    diagnostico.semArquivo.length === 0
  );
}

/** Uma linha por situação, no formato que o procedimento imprime. */
export function descreverDiagnostico(d) {
  const linhas = [];
  const total =
    d.pendentes.length +
    d.falhas.length +
    d.revertidas.length +
    d.aplicadas.length +
    d.divergentes.length +
    d.ausentes.length;

  linhas.push(`  • Migrações locais: ${total}`);
  linhas.push(`      aplicadas: ${d.aplicadas.length}`);
  linhas.push(`      pendentes: ${d.pendentes.length}`);
  if (d.revertidas.length) linhas.push(`      revertidas (a reaplicar): ${d.revertidas.length}`);
  if (d.falhas.length) linhas.push(`      com falha: ${d.falhas.length}`);
  if (d.divergentes.length) linhas.push(`      com checksum divergente: ${d.divergentes.length}`);
  if (d.ausentes.length) linhas.push(`      no histórico sem arquivo: ${d.ausentes.length}`);
  if (d.semArquivo.length) linhas.push(`      com diretório sem migration.sql: ${d.semArquivo.length}`);

  const listar = (titulo, itens, extra) => {
    if (!itens.length) return;
    linhas.push(`  • ${titulo}:`);
    for (const item of itens) linhas.push(`      - ${item.nome}${extra ? extra(item) : ""}`);
  };

  listar("Pendentes", d.pendentes);
  listar("Revertidas", d.revertidas, (i) => ` (${i.tentativas} tentativa(s))`);
  listar("Com falha", d.falhas, (i) => ` (${i.tentativas} tentativa(s))`);
  listar("Checksum divergente", d.divergentes, (i) => ` (banco ${i.banco.slice(0, 8)}… × arquivo ${i.arquivo.slice(0, 8)}…)`);
  listar("No histórico sem arquivo local", d.ausentes);
  listar("Diretório sem migration.sql", d.semArquivo.map((nome) => ({ nome })));

  return linhas.join("\n");
}
