// ═══════════════════════════════════════════════════════════════════════════
// BOOTSTRAP DO ADMINISTRADOR INICIAL — regra ÚNICA do sistema
// ─────────────────────────────────────────────────────────────────────────
// Consumido por `prisma/seed.js` (npm run db:seed) e por
// `scripts/provisionar-admin-inicial.mjs`. Não existe segunda regra.
//
// Fontes de configuração (as que JÁ existem no .env.local — nenhuma nova):
//   GESTOR_LOGIN   login institucional do administrador (formato nome.sobrenome)
//   GESTOR_NOME    nome exibido
//   GESTOR_SENHA   senha individual, usada SOMENTE na criação da conta
//
// Garantias:
//   • cria a conta apenas quando ela ainda não existe;
//   • NUNCA sobrescreve senha, perfil, vínculos ou permissões de conta
//     existente — senha alterada pelo próprio administrador continua valendo
//     depois de reiniciar, atualizar ou reexecutar o provisionamento;
//   • não duplica a conta (chave = CPF);
//   • cria o vínculo RBAC GESTAO/ADMIN/ADMINISTRADOR/TODOS com o pacote de
//     permissões do catálogo (`permissoesPadrao`);
//   • primeiro_acesso = true SEMPRE: a senha do provisionamento é temporária,
//     independentemente da força. A conta não usa nada antes de trocá-la.
//
// Este módulo é PURO quanto a configuração: não lê process.env. Quem chama
// passa as credenciais.
// ═══════════════════════════════════════════════════════════════════════════

import bcrypt from "bcryptjs";
import { permissoesPadrao } from "../src/lib/permissoesCatalogo.js";

/** Login institucional padrão da conta técnica (sem CPF pessoal). */
export const LOGIN_PADRAO = "admin.sistema";
/** Username histórico do gestor inicial (users.username é único). */
export const USERNAME_PADRAO = "admin_integra";
export const NOME_PADRAO = "Administrador do Sistema";
export const CARGO_PADRAO = "Administrador do Sistema";

export const MODULO_ADMIN = "GESTAO";
export const NIVEL_ADMIN = "ADMIN";
export const PERFIL_ADMIN = "ADMINISTRADOR";
export const ESCOPO_ADMIN = "TODOS";

/**
 * Módulos que o administrador INICIAL recebe, cada um com vínculo próprio e
 * explícito (perfil ADMINISTRADOR + pacote do catálogo).
 *
 * Não é elevação implícita: cada vínculo é uma linha em `user_acessos`, com
 * escopo TODOS e o pacote do próprio módulo, e pode ser revogado
 * individualmente na tela Gerenciamento > Usuários > Acessos. A Gestão Geral
 * continua sendo um módulo como qualquer outro — quem não tem o vínculo do
 * módulo operacional não entra nele. A ordem importa apenas para leitura.
 */
export const MODULOS_DO_ADMIN_INICIAL = Object.freeze([
  "GESTAO",
  "REGULACAO",
  "FARMACIA",
  "PROCESSOS",
  "JUNTA",
  "CCZ",
]);

/** Valores públicos que JAMAIS podem ser usados como senha de bootstrap. */
const SENHAS_PUBLICAS = new Set(["admin@123", "integr@123", "admin123", "12345678", "senha123"]);

/**
 * Política de senha do sistema — a MESMA de
 * `src/app/api/auth/trocar-senha/route.js` (mínimo 8, maiúscula, minúscula,
 * número e caractere especial).
 * @returns {string[]} lista de requisitos não atendidos (vazia = senha válida)
 */
export function requisitosSenha(senha) {
  const s = typeof senha === "string" ? senha : "";
  const faltas = [];
  if (s.length < 8) faltas.push("mínimo de 8 caracteres");
  if (!/[A-Z]/.test(s)) faltas.push("letra maiúscula");
  if (!/[a-z]/.test(s)) faltas.push("letra minúscula");
  if (!/[0-9]/.test(s)) faltas.push("número");
  if (!/[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(s)) faltas.push("caractere especial");
  return faltas;
}

/**
 * Senha configurada é individual e segura?
 * Só nesse caso o administrador inicial dispensa a troca obrigatória.
 */
export function senhaIndividualSegura(senha) {
  if (typeof senha !== "string" || senha.length === 0) return false;
  if (SENHAS_PUBLICAS.has(senha.trim().toLowerCase())) return false;
  return requisitosSenha(senha).length === 0;
}

/**
 * Normaliza o login institucional ().
 * Ausente ou fora do formato → login padrão. Nunca aceita CPF: a conta técnica
 * não possui CPF pessoal.
 */
export function normalizarLogin(valor) {
  const v = String(valor ?? "").trim().toLowerCase();
  return /^[a-z][a-z0-9]*(\.[a-z0-9]+)+$/.test(v) && v.length <= 50 ? v : LOGIN_PADRAO;
}

/** Normaliza o username; ausente → username histórico. */
export function normalizarUsername(valor) {
  const v = String(valor ?? "").trim();
  return v.length > 0 && v.length <= 50 ? v : USERNAME_PADRAO;
}

/**
 * Lê a configuração do bootstrap a partir de um objeto de ambiente.
 * @param {Record<string,string|undefined>} env
 */
export function configuracaoBootstrap(env = {}) {
  const login = normalizarLogin(env.GESTOR_LOGIN ?? env.GESTOR_CPF);
  const username = normalizarUsername(env.GESTOR_USERNAME);
  const nome = String(env.GESTOR_NOME ?? "").trim() || NOME_PADRAO;
  const senha = typeof env.GESTOR_SENHA === "string" ? env.GESTOR_SENHA : "";
  return {
    login,
    username,
    nome,
    senha,
    senhaSegura: senhaIndividualSegura(senha),
    // Login institucional dedicado foi configurado (diferente do padrão)?
    loginDedicado: normalizarLogin(env.GESTOR_LOGIN ?? env.GESTOR_CPF) !== LOGIN_PADRAO,
  };
}

/** Mensagem de erro que IMPEDE o provisionamento (só a senha ausente). */
export function problemaDeConfiguracao(cfg) {
  if (!cfg.senha) {
    return "GESTOR_SENHA não está definida. O administrador inicial não pode ser criado sem senha.";
  }
  return null;
}

/**
 * Aviso (não bloqueia) quando a senha configurada é fraca ou pública.
 * Nesse caso a conta É criada, mas com a troca de senha obrigatória —
 * a dispensa do primeiro acesso nunca é concedida a credencial pública.
 */
export function avisoSenhaFraca(cfg) {
  if (!cfg.senha || cfg.senhaSegura) return null;
  const faltas = requisitosSenha(cfg.senha);
  return faltas.length > 0
    ? `GESTOR_SENHA não atende à política (${faltas.join(", ")}). A troca de senha no primeiro acesso será exigida.`
    : "GESTOR_SENHA é um valor público conhecido. A troca de senha no primeiro acesso será exigida — defina uma senha individual no .env.local.";
}

/**
 * Provisiona o administrador inicial.
 *
 * @param {object} p
 * @param {object} p.prisma            PrismaClient já conectado
 * @param {object} p.cfg               resultado de configuracaoBootstrap()
 * @param {boolean} [p.simular]        true = não grava nada
 * @returns {Promise<{acao:"criado"|"existente"|"simulado"|"abortado", motivo?:string, detalhes?:object}>}
 */
export async function provisionarAdministradorInicial({ prisma, cfg, simular = false }) {
  const problema = problemaDeConfiguracao(cfg);
  if (problema) return { acao: "abortado", motivo: problema };

  // 1. A conta já existe? (chave = login institucional) — existindo, nada é criado nem alterado.
  const existente = await prisma.user.findUnique({
    where: { login: cfg.login },
    select: { id: true, login: true, cpf: true, tipoConta: true, nome: true, username: true, ativo: true, primeiroAcesso: true },
  });
  if (existente) {
    return {
      acao: "existente",
      motivo: "Administrador inicial já existe. Senha, perfil, vínculos e permissões foram preservados.",
      detalhes: existente,
    };
  }

  // 2. Username livre? Colisão com OUTRA conta aborta sem alterar dados.
  const mesmoUsername = await prisma.user.findUnique({
    where: { username: cfg.username },
    select: { id: true, login: true },
  });
  if (mesmoUsername && mesmoUsername.login !== cfg.login) {
    return {
      acao: "abortado",
      motivo: `Já existe outra conta (${mesmoUsername.login}) com o username configurado. Nada foi alterado.`,
    };
  }

  // Um vínculo por módulo, com o pacote de permissões do próprio módulo.
  const vinculos = MODULOS_DO_ADMIN_INICIAL.map((modulo) => ({
    modulo,
    nivel: NIVEL_ADMIN,
    perfil: PERFIL_ADMIN,
    escopo: ESCOPO_ADMIN,
    permissoes: permissoesPadrao(modulo, PERFIL_ADMIN),
  }));

  const plano = {
    id: cfg.login,
    login: cfg.login,
    username: cfg.username,
    tipoConta: "TECNICA",
    nome: cfg.nome,
    cargo: CARGO_PADRAO,
    // TROCA SEMPRE OBRIGATÓRIA. A senha do provisionamento é TEMPORÁRIA por
    // definição: quem a conhece é quem executou o comando (ou o arquivo de
    // ambiente). Dispensar a troca por "senha forte" deixaria uma credencial
    // conhecida-fora-da-pessoa valendo indefinidamente.
    primeiroAcesso: true,
    vinculos: vinculos.map((v) => ({
      modulo: v.modulo,
      nivel: v.nivel,
      perfil: v.perfil,
      escopo: v.escopo,
      permissoes: v.permissoes.length,
    })),
  };

  if (simular) return { acao: "simulado", detalhes: plano };

  // 3. Mesmo algoritmo da autenticação (bcrypt, custo 10 — igual ao cadastro
  //    e à troca de senha).
  const senhaHash = await bcrypt.hash(cfg.senha, 10);

  await prisma.$transaction(async (tx) => {
    await tx.user.create({
      data: {
        // Conta TÉCNICA: identificador interno = login institucional, sem CPF
        // pessoal e sem vínculo com a Pessoa Central.
        id: cfg.login,
        login: cfg.login,
        cpf: null,
        tipoConta: "TECNICA",
        username: cfg.username,
        nome: cfg.nome,
        senhaHash,
        cargo: CARGO_PADRAO,
        ativo: true,
        primeiroAcesso: plano.primeiroAcesso,
      },
    });
    for (const v of vinculos) {
      await tx.userAcesso.create({
        data: {
          userCpf: cfg.login,
          modulo: v.modulo,
          nivel: v.nivel,
          perfil: v.perfil,
          escopo: v.escopo,
          servicos: [],
          permissoes: v.permissoes,
          removidas: [],
          ativo: true,
        },
      });
    }

    // Auditoria PERSISTENTE, na MESMA transação: ou a conta e o registro
    // existem juntos, ou nada é gravado. Origem = terminal (sem sessão), sem
    // inventar executor e sem senha, hash ou token nos detalhes.
    await tx.auditLog.create({
      data: {
        userCpf: "sistema:bootstrap-admin",
        userLogin: null,
        userNome: "Operação de terminal (bootstrap-admin)",
        acao: "BOOTSTRAP",
        modulo: "GESTAO",
        entidade: "Usuario",
        entidadeId: cfg.login,
        descricao: "Administrador inicial criado pelo provisionamento de terminal.",
        detalhes: {
          origem: "terminal",
          script: "bootstrap-admin",
          modulos: MODULOS_DO_ADMIN_INICIAL.slice(),
          primeiroAcesso: true,
        },
        ip: null,
      },
    });
  }, { timeout: 60000 });

  return { acao: "criado", detalhes: plano };
}
