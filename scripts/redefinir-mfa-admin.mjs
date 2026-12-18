// ═══════════════════════════════════════════════════════════════════════════
// IntegraSaúde — REDEFINIÇÃO ADMINISTRATIVA DO SEGUNDO FATOR (terminal)
// ─────────────────────────────────────────────────────────────────────────
// Caminho de recuperação quando o usuário perdeu o celular E os códigos de
// recuperação. Roda no servidor, por quem tem acesso ao terminal, e NUNCA
// revela o segredo anterior.
//
// Uso:
//   node --env-file=.env.local scripts/redefinir-mfa-admin.mjs --login=<login> --confirmar-banco=<nome>
//
// O que faz (tudo em UMA transação):
//   1. confere que o alvo existe e está ativo;
//   2. apaga a credencial TOTP e os códigos de recuperação;
//   3. revoga TODAS as sessões do usuário;
//   4. audita `RECUPERACAO_MFA` com origem "terminal:<script>";
//   5. grava o evento e só então confirma.
//
// O que NUNCA faz:
//   • exibir, decifrar ou registrar o segredo;
//   • criar sessão, senha ou código de recuperação;
//   • tocar em outro usuário;
//   • rodar sem `--confirmar-banco` igual ao banco da conexão.
// ═══════════════════════════════════════════════════════════════════════════

import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";

const NOME_SCRIPT = "redefinir-mfa-admin";

function argumento(nome) {
  const prefixo = `--${nome}=`;
  const achado = process.argv.find((a) => a.startsWith(prefixo));
  return achado ? achado.slice(prefixo.length) : null;
}

function abortar(mensagem) {
  console.error(`\n⛔ ${mensagem}\n`);
  process.exit(1);
}

async function principal() {
  const login = argumento("login")?.trim();
  const confirmarBanco = argumento("confirmar-banco")?.trim();

  if (!login) {
    abortar(
      "Informe o usuário.\n" +
        `   node --env-file=.env.local scripts/${NOME_SCRIPT}.mjs --login=<login> --confirmar-banco=<nome>`,
    );
  }

  const url = process.env.DATABASE_URL;
  if (!url) abortar("DATABASE_URL ausente. Use --env-file apontando para o ambiente certo.");

  let banco;
  try {
    banco = decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
  } catch {
    abortar("DATABASE_URL inválida.");
  }

  // Confirmação explícita do alvo: um terminal não pode redefinir o MFA de
  // produção por engano.
  if (!confirmarBanco || confirmarBanco !== banco) {
    abortar(
      `Confirme o banco da conexão com --confirmar-banco=<nome>.\n` +
        `   Banco da DATABASE_URL: ${banco}\n` +
        `   Nada foi alterado.`,
    );
  }

  const pool = new Pool({ connectionString: url });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

  try {
    const usuario = await prisma.user.findUnique({
      where: { login },
      select: { id: true, nome: true, ativo: true },
    });
    if (!usuario) abortar(`Usuário "${login}" não encontrado em ${banco}.`);
    if (usuario.ativo !== true) {
      abortar(`O usuário "${login}" está inativo. Ative a conta antes de redefinir o MFA.`);
    }

    const resultado = await prisma.$transaction(async (tx) => {
      const credencial = await tx.mfaCredencial.deleteMany({ where: { userId: usuario.id } });
      const codigos = await tx.mfaCodigoRecuperacao.deleteMany({ where: { userId: usuario.id } });
      const sessoes = await tx.session.deleteMany({ where: { userId: usuario.id } });

      // Auditoria de sistema: não há executor humano identificado no banco.
      // O registro diz QUAL script agiu, sem inventar usuário.
      await tx.auditLog.create({
        data: {
          userCpf: `sistema:${NOME_SCRIPT}`,
          userNome: `Sistema (${NOME_SCRIPT})`,
          userLogin: null,
          acao: "RECUPERACAO_MFA",
          modulo: "AUTH",
          entidade: "MfaCredencial",
          entidadeId: usuario.id,
          descricao: "Segundo fator redefinido pelo terminal",
          detalhes: {
            origem: `terminal:${NOME_SCRIPT}`,
            banco,
            login,
            sessoesRevogadas: sessoes.count,
            codigosRemovidos: codigos.count,
          },
        },
      });

      return {
        credencial: credencial.count,
        codigos: codigos.count,
        sessoes: sessoes.count,
      };
    });

    console.log(`\n✔ Segundo fator redefinido para "${login}" (${banco}).`);
    console.log(`   Credencial removida: ${resultado.credencial}`);
    console.log(`   Códigos de recuperação removidos: ${resultado.codigos}`);
    console.log(`   Sessões revogadas: ${resultado.sessoes}`);
    console.log(
      "\n   No próximo acesso o usuário entra só com a senha e é obrigado a\n" +
        "   cadastrar o segundo fator de novo (se for administrativo) ou pode\n" +
        "   configurá-lo em Segurança da conta.\n",
    );
  } finally {
    await prisma.$disconnect();
    await pool.end().catch(() => {});
  }
}

principal().catch((erro) => {
  console.error("\n⛔ Falha ao redefinir o segundo fator:", erro?.message || erro);
  process.exit(1);
});
