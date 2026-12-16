// ═══════════════════════════════════════════════════════════════════════════
// npm run bootstrap:admin — criação INTERATIVA do administrador inicial
// ─────────────────────────────────────────────────────────────────────────
// Primeira instalação do IntegraSaúde (VPS, banco vazio): este comando cria a
// conta administrativa sem senha em arquivo, sem argumento de linha de comando
// e sem credencial fixa.
//
// REGRA ÚNICA: não há regra nova de administrador aqui. A criação continua em
// `prisma/bootstrapAdmin.js` — o mesmo módulo usado por `npm run db:seed` e
// por `npm run db:admin`. Este script só faz a pergunta segura e passa a
// configuração adiante.
//
// O que ele garante:
//   • a senha é digitada OCULTA (nenhum eco no terminal);
//   • a senha não vai para argv, histórico, log, arquivo ou variável versionada;
//   • só o hash é gravado (bcrypt, em bootstrapAdmin.js);
//   • o banco de destino é mostrado ANTES de qualquer gravação;
//   • recusa rodar se o sistema já estiver inicializado;
//   • trava contra execução concorrente (advisory lock do PostgreSQL);
//   • tudo em uma transação: ou o administrador existe inteiro, ou nada muda.
//
// Uso:  npm run bootstrap:admin
// ═══════════════════════════════════════════════════════════════════════════

import readline from "node:readline";
import { config } from "dotenv";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  configuracaoBootstrap,
  provisionarAdministradorInicial,
  requisitosSenha,
  avisoSenhaFraca,
} from "../prisma/bootstrapAdmin.js";

config({ path: ".env.local", quiet: true });
config({ quiet: true });

// Identificador da trava: um valor fixo, exclusivo deste procedimento.
const TRAVA_BOOTSTRAP = 728104;


/** Encerra com mensagem e código 1, sem vazar nada sensível. */
function abortar(mensagem, prisma) {
  console.error(`\n⛔ ${mensagem}\n   Nada foi gravado.\n`);
  if (prisma) prisma.$disconnect().catch(() => {});
  process.exit(1);
}

/**
 * Leitor de linha única, criado uma vez e reaproveitado por todas as perguntas.
 *
 * Um readline novo por pergunta descarta o que já está no buffer do stdin —
 * com entrada por pipe (teste automatizado) as linhas seguintes se perdiam.
 *
 * Em TTY, o eco é controlado: na senha, a saída é indefinida e o terminal não
 * mostra o que é digitado.
 */
function criarLeitor() {
  const ehTTY = Boolean(process.stdin.isTTY);
  const linhas = []; // linhas já lidas e ainda não consumidas
  const esperas = []; // perguntas aguardando a próxima linha
  let rl = null;

  const entregar = () => {
    while (linhas.length && esperas.length) {
      esperas.shift()(linhas.shift());
    }
  };

  const garantir = () => {
    if (rl) return rl;
    rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: ehTTY,
    });
    // Toda linha vai para o buffer — mesmo antes de haver pergunta — e só
    // depois é entregue a quem está esperando. Sem isso, com entrada por
    // pipe (teste automatizado), as primeiras linhas chegariam antes das
    // promessas e se perderiam.
    rl.on("line", (linha) => {
      linhas.push(linha);
      entregar();
    });
    return rl;
  };

  return {
    /**
     * @param {string} pergunta
     * @param {{oculta?: boolean}} opcoes oculta = não mostra o que é digitado
     */
    perguntar(pergunta, { oculta = false } = {}) {
      const leitor = garantir();
      if (oculta && ehTTY) {
        // Sem eco: a resposta não passa pela saída do readline.
        leitor.output = undefined;
      }
      return new Promise((resolve) => {
        process.stdout.write(pergunta);
        esperas.push((linha) => {
          if (oculta && ehTTY) {
            process.stdout.write("\n");
            leitor.output = process.stdout;
          }
          resolve(linha);
        });
        entregar();
      });
    },
    fechar() {
      if (rl) rl.close();
      rl = null;
    },
  };
}

const leitor = criarLeitor();

async function principal() {
  const url = process.env.DATABASE_URL;
  if (!url) abortar("DATABASE_URL não está definida. Configure o .env.local do servidor.");

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

  // ── 1. Identidade do banco de destino, antes de qualquer pergunta ──────
  let bancoDeclarado = "";
  try {
    bancoDeclarado = new URL(url).pathname.replace(/^\//, "");
  } catch {
    abortar("DATABASE_URL não é uma URL válida.", prisma);
  }

  let identidade;
  try {
    identidade = (
      await prisma.$queryRawUnsafe(
        `SELECT current_database() AS banco, current_user AS usuario,
                inet_server_addr()::text AS host, inet_server_port() AS porta`,
      )
    )[0];
  } catch (erro) {
    abortar(`Não foi possível conectar ao banco: ${erro.message}`, prisma);
  }

  if (identidade.banco !== bancoDeclarado) {
    abortar(
      `Conectado em "${identidade.banco}", mas a DATABASE_URL declara "${bancoDeclarado}".`,
      prisma,
    );
  }

  console.log("\n══════════════════════════════════════════════════════════");
  console.log("  IntegraSaúde — criação do administrador inicial");
  console.log("══════════════════════════════════════════════════════════");
  console.log(`  Banco:   ${identidade.banco}`);
  console.log(`  Servidor: ${identidade.host || "local"}:${identidade.porta || "-"}`);
  console.log(`  Usuário: ${identidade.usuario}`);
  console.log("══════════════════════════════════════════════════════════\n");

  // ── 2. Trava contra execução concorrente ──────────────────────────────
  // Advisory lock de sessão: duas execuções simultâneas não criam dois
  // administradores. Liberado no fim (ou pelo fechamento da conexão).
  const [{ pg_try_advisory_lock: travou }] = await prisma.$queryRawUnsafe(
    `SELECT pg_try_advisory_lock(${TRAVA_BOOTSTRAP})`,
  );
  if (!travou) {
    abortar("Outra execução do bootstrap está em andamento neste banco.", prisma);
  }

  try {
    // ── 3. Sistema já inicializado? Recusa antes de perguntar ───────────
    const jaExiste = await prisma.user.findFirst({
      where: { tipoConta: "TECNICA" },
      select: { login: true },
    });
    if (jaExiste) {
      abortar(
        `O sistema já está inicializado (conta técnica "${jaExiste.login}" existe).\n` +
          `   Este comando cria apenas o PRIMEIRO administrador. Para redefinir a senha\n` +
          `   de uma conta existente, use o gerenciamento de usuários.`,
        prisma,
      );
    }

    // ── 4. Perguntas ────────────────────────────────────────────────────
    console.log("Informe a identificação do administrador (formato nome.sobrenome).");
    const login = (await leitor.perguntar("  Login institucional: ")).trim();
    if (!/^[a-z0-9]+\.[a-z0-9]+$/i.test(login)) {
      abortar('Login inválido. Use o formato "nome.sobrenome", apenas letras, números e um ponto.');
    }

    const nome = (await leitor.perguntar("  Nome completo: ")).trim();
    if (nome.length < 3) abortar("Informe o nome completo do administrador.");

    console.log("\nEscolha a senha. Ela não aparece enquanto você digita.");
    const senha = await leitor.perguntar("  Senha: ", { oculta: true });
    const faltas = requisitosSenha(senha);
    if (faltas.length) abortar(`A senha não atende à política: ${faltas.join(", ")}.`);

    const confirmacao = await leitor.perguntar("  Confirme a senha: ", { oculta: true });
    if (senha !== confirmacao) abortar("As senhas não conferem.");

    // ── 5. Criação pela regra única, em transação ───────────────────────
    const cfg = configuracaoBootstrap({
      ...process.env,
      GESTOR_LOGIN: login,
      GESTOR_NOME: nome,
      GESTOR_SENHA: senha,
    });

    const aviso = avisoSenhaFraca(cfg);
    if (aviso) console.warn(`\nAVISO: ${aviso}`);

    const resultado = await provisionarAdministradorInicial({
      prisma,
      cfg,
      simular: false,
    });

    if (resultado.acao === "abortado") {
      abortar(resultado.motivo, prisma);
    }
    if (resultado.acao === "existente") {
      abortar(resultado.motivo, prisma);
    }

    const d = resultado.detalhes;
    console.log("\n✅ Administrador inicial criado.");
    console.log(`   Login:          ${d.login}`);
    console.log(`   Nome:           ${d.nome}`);
    console.log(`   Vínculos:       ${d.vinculos.length} módulos como Administrador`);
    console.log(`   Primeiro acesso: ${d.primeiroAcesso ? "troca de senha obrigatória" : "concluído"}`);
    console.log("\n   A senha não é exibida nem gravada em texto. Guarde-a com segurança.\n");
  } finally {
    await prisma.$queryRawUnsafe(`SELECT pg_advisory_unlock(${TRAVA_BOOTSTRAP})`).catch(() => {});
    await prisma.$disconnect();
  }
}

principal().catch((erro) => {
  console.error(`\n⛔ ${erro.message || erro}\n`);
  process.exitCode = 1;
});
