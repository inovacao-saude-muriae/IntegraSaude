// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — PROCEDIMENTO ÚNICO de migração
// ─────────────────────────────────────────────────────────────────────────
// Toda migração passa por aqui. `npx prisma migrate deploy` direto NÃO é
// caminho válido: sem o ambiente declarado, o `prisma.migracao.config.js`
// recusa e o CLI falha antes de abrir conexão.
//
// Uso:
//   npm run migracao:teste                 # aplica as pendentes no 5434
//   npm run migracao:teste -- --seco       # só diagnostica, não migra
//   npm run migracao:desenvolvimento       # exige autorização extra
//
// Sequência:
//   1. resolve o ambiente declarado (INTEGRASAUDE_MIGRACAO);
//   2. carrega o arquivo .env do ambiente (sem fallback para outro);
//   3. valida DATABASE_URL e DIRECT_URL (mesmo alvo, alvo do ambiente);
//   4. conecta e confirma a identidade SQL real (banco, porta, usuário, fuso);
//   5. confere o container pelo Docker;
//   6. lista as pendências e exige confirmação para bancos permanentes;
//   7. executa `prisma migrate deploy --config prisma.migracao.config.js`.
//
// O que este script NUNCA faz:
//   • `migrate reset`, `db push`, DROP de banco ou de schema;
//   • apagar linhas de `_prisma_migrations`;
//   • cair em `.env.local` por omissão.
// ═══════════════════════════════════════════════════════════════════════════

import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import {
  AMBIENTES,
  MARCADOR_MIGRACAO,
  ErroGuardaMigracao,
  descreverAlvo,
  exigirMigracaoAutorizada,
  lerArquivoEnv,
} from "./guardaMigracao.mjs";
import {
  descreverDiagnostico,
  diagnosticar,
  lerMigracoesLocais,
  podeAplicar,
} from "./diagnosticoMigracoes.mjs";

const seco = process.argv.includes("--seco") || process.argv.includes("--dry-run");

/**
 * O ambiente vem da linha de comando (`--ambiente=teste`). O script declara a
 * variável que o `prisma.migracao.config.js` exige — é o único lugar do
 * projeto que a declara, e só depois de a guarda aprovar.
 */
function ambienteDaLineDeComando() {
  const arg = process.argv.find((a) => a.startsWith("--ambiente="));
  return arg ? arg.slice("--ambiente=".length).trim() : "";
}

function falhar(mensagem) {
  console.error(mensagem);
  process.exitCode = 1;
}

async function principal() {
  // Arquivo de ambiente ANTES de qualquer decisão: as URLs vêm dele, não do
  // processo (que pode ter herdado outra coisa).
  const ambiente = ambienteDaLineDeComando();
  if (!ambiente || !AMBIENTES[ambiente]) {
    falhar(
      `\n⛔ Ambiente de migração não declarado.\n` +
        `   Use o procedimento: npm run migracao:teste\n` +
        `   (ou migracao:desenvolvimento, com autorização).\n`,
    );
    return;
  }
  const definicao = AMBIENTES[ambiente];
  // Declarado só agora: o config de migração exige esta variável.
  process.env[MARCADOR_MIGRACAO] = ambiente;

  // 2. Arquivo de ambiente do próprio ambiente — nunca outro. As URLs são
  //    sobrescritas pelas do arquivo: o processo pode ter herdado outra coisa
  //    (era exatamente assim que o `.env.local` vencia antes).
  const carregado = lerArquivoEnv(definicao.arquivoEnv);
  if (!carregado) {
    falhar(
      `\n⛔ Arquivo ${definicao.arquivoEnv} ausente.\n` +
        `   Copie o modelo correspondente e preencha. Nada foi migrado.\n`,
    );
    return;
  }
  for (const chave of ["DATABASE_URL", "DIRECT_URL"]) {
    // Sem valor no arquivo, a variável herdada é REMOVIDA, não preservada.
    if (carregado[chave]) process.env[chave] = carregado[chave];
    else delete process.env[chave];
  }
  if (carregado.INTEGRASAUDE_ARQUIVO_ENV) {
    process.env.INTEGRASAUDE_ARQUIVO_ENV = carregado.INTEGRASAUDE_ARQUIVO_ENV;
  }
  // Host declarado pelo servidor (homologação/produção): nunca vem do repo.
  if (carregado.INTEGRASAUDE_HOST_AMBIENTE) {
    process.env.INTEGRASAUDE_HOST_AMBIENTE = carregado.INTEGRASAUDE_HOST_AMBIENTE;
  }
  // Confirmação do banco de produção: aceita só da linha de comando
  // (`--confirmar-banco=integrasaude_prod`), nunca do arquivo de ambiente.
  const argConfirmar = process.argv.find((x) => x.startsWith("--confirmar-banco="));
  if (argConfirmar) {
    process.env.INTEGRASAUDE_CONFIRMAR_BANCO = argConfirmar.slice("--confirmar-banco=".length).trim();
  }

  // 3-5. Guarda completa (URLs + identidade SQL + container).
  let guardado;
  try {
    guardado = await exigirMigracaoAutorizada(process.env);
  } catch (erro) {
    if (erro instanceof ErroGuardaMigracao) {
      falhar(erro.message);
      return;
    }
    falhar(`\n⛔ Não foi possível confirmar o alvo ${descreverAlvo(process.env)}.\n   ${erro.message}\n`);
    return;
  }

  console.log(`\n── Migração IntegraSaúde · ambiente "${ambiente}" ──\n`);
  console.log(`  ✔ Ambiente declarado: ${MARCADOR_MIGRACAO}=${ambiente}`);
  console.log(`  ✔ Alvo das URLs: ${descreverAlvo(process.env)}`);
  console.log(
    `  ✔ Identidade SQL: banco ${guardado.identidade.banco} · porta interna ${guardado.identidade.porta} · usuário ${guardado.identidade.usuario} · fuso ${guardado.identidade.fuso}`,
  );
  if (guardado.container) {
    console.log(`  ✔ Container: ${guardado.container.container} · ${guardado.container.mapeamento.join(", ")}`);
  } else {
    console.log("  • Sem container declarado para este ambiente");
  }

  // 6. Diagnóstico: compara os arquivos locais com o histórico registrado.
  //    A versão anterior só lia `finished_at IS NULL` (migrações com FALHA) e
  //    por isso reportava "nada a aplicar" mesmo com arquivos por aplicar.
  //
  //    Banco SEM histórico (a tabela `_prisma_migrations` ainda não existe) é
  //    o caso legítimo do banco vazio — o de integração contínua, por exemplo.
  //    Ele não é erro: significa que TODAS as migrações locais estão pendentes.
  //    Só um banco que tem a tabela e responde com outro erro é bloqueado.
  const { Client } = await import("pg");
  const cliente = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
  let diagnostico;
  try {
    await cliente.connect();
    const existe = await cliente.query("select to_regclass('public._prisma_migrations') as tabela");
    const historico = existe.rows[0]?.tabela
      ? (
          await cliente.query(
            "select migration_name, checksum, started_at, finished_at, rolled_back_at, logs from _prisma_migrations",
          )
        ).rows
      : [];
    if (!existe.rows[0]?.tabela) {
      console.log("  • Banco sem histórico de migrações: todas as migrações locais serão aplicadas");
    }
    const { locais, semArquivo } = lerMigracoesLocais();
    diagnostico = diagnosticar({ locais, semArquivo, historico });
  } catch (erro) {
    falhar(`\n⛔ Não foi possível diagnosticar as migrações: ${erro.message}\n`);
    return;
  } finally {
    await cliente.end().catch(() => {});
  }

  console.log(descreverDiagnostico(diagnostico));

  // Histórico de desenvolvimento com checksum divergente (conteúdo do arquivo
  // alterado depois de aplicado). O diagnóstico bloqueia; a continuação exige
  // decisão explícita e NÃO altera o histórico: só libera a aplicação das
  // pendentes. O histórico divergente continua registrado como pendência.
  let divergenciasAceitas = false;
  if (!podeAplicar(diagnostico) && diagnostico.divergentes.length) {
    const aceitar = process.argv.includes("--aceitar-divergencias");
    if (aceitar && diagnostico.falhas.length === 0 && diagnostico.ausentes.length === 0 && diagnostico.semArquivo.length === 0) {
      divergenciasAceitas = true;
      console.log(
        `\n  ⚠ ${diagnostico.divergentes.length} migração(ões) já aplicada(s) com checksum divergente no histórico.\n` +
          "     Continuando por decisão explícita (--aceitar-divergencias); o histórico NÃO é alterado.\n",
      );
    }
  }

  if (!podeAplicar(diagnostico) && !divergenciasAceitas) {
    falhar(
      "\n⛔ Diagnóstico bloqueado: há falha, checksum divergente ou arquivo ausente.\n" +
        "   Nenhuma migração foi aplicada. Resolva a divergência antes de continuar.\n",
    );
    return;
  }

  const aAplicar = [...diagnostico.revertidas, ...diagnostico.pendentes];
  if (!aAplicar.length) {
    console.log("\n  ✔ Nenhuma migração pendente. Nada a aplicar.\n");
    return;
  }

  if (seco) {
    console.log("\n  • Modo de diagnóstico (--seco): nenhuma migração foi aplicada.\n");
    return;
  }

  // Bancos permanentes exigem confirmação explícita.
  if (definicao.permanente) {
    const rl = createInterface({ input: stdin, output: stdout });
    const resposta = await rl.question(
      `\n  ⚠ Banco PERMANENTE (${definicao.nome}). Digite o nome do banco (${definicao.banco}) para continuar: `,
    );
    rl.close();
    if (resposta.trim() !== definicao.banco) {
      console.log("\n  • Confirmação não corresponde. Nenhuma migração foi aplicada.\n");
      return;
    }
  }

  // 7. Migração pelo config de migração.
  console.log("\n  → Aplicando migrações...\n");
  const resultado = spawnSync(
    "npx",
    ["prisma", "migrate", "deploy", "--config", "prisma.migracao.config.js"],
    {
      stdio: "inherit",
      shell: true,
      env: { ...process.env },
    },
  );
  if (resultado.status !== 0) {
    falhar("\n✖ `prisma migrate deploy` falhou. Nenhum dado foi apagado.\n");
    return;
  }
  console.log(`\n  ✔ Migrações aplicadas em ${descreverAlvo(process.env)}.\n`);
}

principal().catch((erro) => {
  falhar(erro.message || erro);
});
