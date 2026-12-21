import "server-only";
import { prisma } from "@/lib/prisma";
import {
  MODULOS_CATALOGO,
  PERFIS,
  ESCOPOS,
  moduloTemEscopoPorServico,
  permissoesPadrao,
  validarConfiguracao,
} from "@/lib/permissoesCatalogo";
import { _puras, obterContextoEfetivo } from "@/lib/permissions";
import { emTransacaoGestao, validarRestouAdministrador } from "@/lib/gestorGuard";

// ═══════════════════════════════════════════════════════════════════════════
// SERVIÇO DE ACESSO — grava e lê a configuração de um usuário por módulo
// ─────────────────────────────────────────────────────────────────────────
// Fonte única da escrita. A tela de gerenciamento manda o que quer, e este
// serviço: valida contra o catálogo, aplica as regras de poder (ninguém concede
// o que não tem), grava em transação, audita e devolve o que FICOU NO BANCO.
//
// Modelo do vínculo (user_acessos):
//   perfil     → pacote de permissões do módulo
//   escopo     → TODOS | ESPECIFICOS | NENHUM (+ `servicos` quando ESPECIFICOS)
//   permissoes → concessões ADICIONAIS fora do pacote
//   removidas  → permissões RETIRADAS do pacote
//   ativo      → vínculo ligado/desligado
// ═══════════════════════════════════════════════════════════════════════════

export class AcessoErro extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = "AcessoErro";
    this.status = status;
  }
}

// Perfil legado equivalente a cada perfil novo (o enum `NivelAcesso` é
// obrigatório no banco). Só mapeamento de compatibilidade — nada decide
// acesso por ele.
const NIVEL_DO_PERFIL = {
  [PERFIS.ADMINISTRADOR]: "ADMIN",
};

// Linha pronta para gravar, a partir da entrada validada.
function montarVinculo(entrada) {
  return {
    modulo: entrada.modulo,
    perfil: entrada.perfil,
    nivel: NIVEL_DO_PERFIL[entrada.perfil] || "OPERADOR",
    escopo: entrada.escopo,
    servicos: entrada.escopo === ESCOPOS.ESPECIFICOS ? entrada.servicos : [],
    permissoes: entrada.permissoes,
    removidas: entrada.removidas,
    ativo: entrada.ativo !== false,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// SERVIÇOS DO MÓDULO — vêm do catálogo do banco, não do código
// ─────────────────────────────────────────────────────────────────────────
// Hoje só a Junta Reguladora tem escopo por serviço, e a fonte oficial é
// `junta_servicos` (Gerenciamento → Serviços e Especialidades). Cadastrar um
// serviço lá o torna disponível na configuração de acessos sem mexer em código.
// O vínculo guarda o `id` do serviço: renomear não rompe o acesso.
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Serviços existentes no catálogo do módulo.
 * @returns {Promise<{todos: string[], ativos: string[], porId: Map<string,{id:number,nome:string,ativo:boolean}>}>}
 */
export async function servicosDoCatalogo(modulo) {
  const cat = MODULOS_CATALOGO[modulo];
  if (!cat?.escopoServico) return { todos: [], ativos: [], porId: new Map() };

  if (modulo === "JUNTA") {
    const linhas = await prisma.servico.findMany({
      select: { id: true, nome: true, ativo: true },
      orderBy: { nome: "asc" },
    });
    const porId = new Map(linhas.map((s) => [String(s.id), s]));
    return {
      todos: linhas.map((s) => String(s.id)),
      ativos: linhas.filter((s) => s.ativo).map((s) => String(s.id)),
      porId,
    };
  }

  // Módulo com escopo por serviço que ainda não tem tabela própria.
  return { todos: [], ativos: [], porId: new Map() };
}

/** Nomes dos serviços vinculados, para a auditoria e para a tela. */
export function nomearServicos(servicos, porId) {
  return (servicos || [])
    .map((id) => porId?.get?.(String(id))?.nome || `serviço ${id}`)
    .join(", ");
}

/**
 * Valida e normaliza UMA configuração de módulo.
 * Devolve a entrada pronta para gravar ou lança AcessoErro.
 *
 * `opcoes.servicosJaVinculados` permite manter vínculo com serviço que ficou
 * INATIVO: a inativação não quebra o acesso existente, mas impede atribuição
 * nova. Sem ele (cadastro novo), só serviço ativo é aceito.
 */
export function validarVinculo(entrada, opcoes = {}) {
  if (!entrada || typeof entrada !== "object") {
    throw new AcessoErro("Configuração de módulo ausente.");
  }
  const modulo = String(entrada.modulo || "");
  const cat = MODULOS_CATALOGO[modulo];
  if (!cat) throw new AcessoErro(`Módulo desconhecido: ${modulo || "(vazio)"}`);

  const perfil = String(entrada.perfil || "");
  const escopo = String(entrada.escopo || "");
  // Ids de serviço normalizados como texto (a coluna é text[]).
  const servicos = Array.isArray(entrada.servicos)
    ? [...new Set(entrada.servicos.map((s) => String(s)))]
    : [];
  const permissoes = Array.isArray(entrada.permissoes) ? [...new Set(entrada.permissoes)] : [];
  const removidas = Array.isArray(entrada.removidas) ? [...new Set(entrada.removidas)] : [];

  // Módulo sem escopo por serviço: a escolha de escopo não é exibida e não tem
  // efeito. Normaliza para TODOS ANTES de validar, para a interface não ser
  // obrigada a mandar um campo que o usuário nem vê.
  const escopoNormalizado = moduloTemEscopoPorServico(modulo) ? escopo : ESCOPOS.TODOS;
  if (!moduloTemEscopoPorServico(modulo)) servicos.length = 0;

  const { ok, erros } = validarConfiguracao({
    modulo,
    perfil,
    escopo: escopoNormalizado,
    servicos,
    permissoes,
    removidas,
    servicosValidos: opcoes.servicosValidos,
    servicosAtivosValidos: opcoes.servicosAtivosValidos,
    servicosJaVinculados: opcoes.servicosJaVinculados,
  });
  if (!ok) {
    throw new AcessoErro(`Configuração inválida em ${cat.nome}: ${erros.join(" ")}`);
  }

  return {
    modulo,
    perfil,
    escopo: escopoNormalizado,
    servicos: escopoNormalizado === ESCOPOS.ESPECIFICOS ? servicos : [],
    permissoes,
    removidas,
    ativo: entrada.ativo !== false,
  };
}

/**
 * Poder de concessão: o administrador só pode atribuir o que ele mesmo possui.
 * Compara as permissões EFETIVAS pretendidas com as do executor, no mesmo
 * módulo. Gestão Geral não é exceção: ela também só concede o que tem.
 */
export function exigirPoderDeConcessao(efetivoDoExecutor, entrada) {
  const moduloDoExecutor = (efetivoDoExecutor?.modulos || {})[entrada.modulo];
  if (!moduloDoExecutor) {
    throw new AcessoErro(
      `Você não tem acesso ao módulo ${MODULOS_CATALOGO[entrada.modulo]?.nome || entrada.modulo} e não pode concedê-lo.`,
      403,
    );
  }
  const possui = new Set(moduloDoExecutor.permissoes);

  // O que a configuração pretende conceder, sem contar o que foi retirado.
  const pretendidas = new Set([
    ...permissoesPadrao(entrada.modulo, entrada.perfil),
    ...entrada.permissoes,
  ]);
  for (const item of entrada.removidas) pretendidas.delete(item);

  const faltando = [...pretendidas].filter((p) => !possui.has(p));
  if (faltando.length > 0) {
    throw new AcessoErro(
      `Você não pode conceder permissões que não possui: ${faltando.join(", ")}.`,
      403,
    );
  }
  return true;
}

/**
 * Grava a configuração completa de acesso de um usuário.
 *
 * @param {object} p
 * @param {string} p.cpf            usuário alvo
 * @param {Array}  p.vinculos       lista de {modulo, perfil, escopo, servicos, permissoes, removidas, ativo}
 * @param {object} p.executor       usuário que está gravando (com perfil GESTAO)
 * @param {string} [p.motivo]       motivo opcional registrado na auditoria
 *
 * Regras:
 *  • módulo que NÃO vem na lista = sem vínculo (é removido) — a tela sempre
 *    envia o estado final desejado;
 *  • autoelevação: o executor não pode aumentar o próprio poder;
 *  • tudo em transação + auditoria por vínculo alterado.
 *
 * Devolve { vinculos: [...] } com o estado persistido (relido do banco).
 */
export async function salvarAcessosUsuario({
  cpf,
  vinculos,
  executor,
  motivo,
  removerModulo,
}) {
  const cpfLimpo = String(cpf || "").trim();
  if (!cpfLimpo || cpfLimpo.length > 50) {
    throw new AcessoErro("Identificador de usuário inválido.", 400);
  }

  const usuario = await prisma.user.findUnique({
    where: { id: cpfLimpo },
    select: { id: true, cpf: true, login: true, tipoConta: true, nome: true, ativo: true },
  });
  if (!usuario) throw new AcessoErro("Usuário não encontrado.", 404);

  // 1. Valida cada módulo enviado.
  //    Os serviços válidos vêm do catálogo do BANCO (junta_servicos): id
  //    inexistente é recusado e serviço inativo não recebe atribuição nova —
  //    exceto se o vínculo já existia com ele (inativação não quebra acesso).
  const anterioresParaValidar = await prisma.userAcesso.findMany({
    where: { userCpf: cpfLimpo },
    select: { modulo: true, servicos: true },
  });
  const jaVinculadosPorModulo = new Map();
  for (const a of anterioresParaValidar) {
    const atual = jaVinculadosPorModulo.get(a.modulo) || new Set();
    for (const id of a.servicos || []) atual.add(String(id));
    jaVinculadosPorModulo.set(a.modulo, atual);
  }
  let desejados = [];
  for (const bruto of vinculos || []) {
    const moduloDoBruto = String(bruto?.modulo || "");
    const catalogo = await servicosDoCatalogo(moduloDoBruto);
    desejados.push(
      validarVinculo(bruto, {
        servicosValidos: catalogo.todos,
        servicosAtivosValidos: catalogo.ativos,
        servicosJaVinculados: [...(jaVinculadosPorModulo.get(moduloDoBruto) || [])],
      }),
    );
  }
  const modulosVistos = new Set();
  for (const v of desejados) {
    if (modulosVistos.has(v.modulo)) {
      throw new AcessoErro(`Módulo repetido na configuração: ${v.modulo}.`);
    }
    modulosVistos.add(v.modulo);
  }

  // 2. Poder de concessão do executor.
  const efetivoExecutor = await obterContextoEfetivo({ id: executor.id });
  for (const v of desejados) exigirPoderDeConcessao(efetivoExecutor, v);

  // 3. Autoelevação: quem grava não pode ficar com mais poder do que já tem.
  const ehProprioUsuario = cpfLimpo === String(executor.id);
  const efetivasAntes = ehProprioUsuario ? efetivoExecutor : null;
  if (ehProprioUsuario) {
    for (const v of desejados) {
      const antes = (efetivasAntes.modulos || {})[v.modulo];
      const depois = new Set([
        ...permissoesPadrao(v.modulo, v.perfil),
        ...v.permissoes,
      ]);
      for (const item of v.removidas) depois.delete(item);
      const novas = [...depois].filter((p) => !(antes?.permissoes || []).includes(p));
      if (novas.length > 0) {
        throw new AcessoErro(
          `Você não pode aumentar o seu próprio acesso (${novas.join(", ")}). Peça a outro administrador.`,
          403,
        );
      }
    }
  }

  // 4. Estado anterior, para a auditoria dizer o que mudou.
  //    (Mesma leitura já usada na validação dos serviços — não repete a query
  //    só para os campos extras que a auditoria precisa.)
  const anteriores = await prisma.userAcesso.findMany({
    where: { userCpf: cpfLimpo },
    select: {
      id: true,
      modulo: true,
      nivel: true,
      perfil: true,
      escopo: true,
      servicos: true,
      permissoes: true,
      removidas: true,
      ativo: true,
    },
  });
  const mapaAnterior = new Map(anteriores.map((a) => [a.modulo, a]));

  // A auditoria registra o NOME do serviço (legível), não o id cru; o id
  // continua sendo a referência de autorização gravada em user_acessos.
  const nomesServicos = new Map();
  for (const modulo of new Set(desejados.map((v) => v.modulo))) {
    const { porId } = await servicosDoCatalogo(modulo);
    nomesServicos.set(modulo, porId);
  }
  const resumo = (v) =>
    v
      ? `${v.perfil} · ${v.escopo}${
          v.servicos?.length
            ? ` (${nomearServicos(v.servicos, nomesServicos.get(v.modulo))})`
            : ""
        }${v.ativo === false ? " · INATIVO" : ""}${
          v.permissoes?.length ? ` · +${v.permissoes.length}` : ""
        }${v.removidas?.length ? ` · −${v.removidas.length}` : ""}`
      : "(sem vínculo)";

  // Módulos que continuam existindo depois da gravação (para a auditoria de
  // vínculos removidos — declarado fora da transação, que só grava).
  let manter = new Set(desejados.map((v) => v.modulo));

  // 5. Gravação. A transação inteira é serializada com toda operação que
  // possa tirar privilégio administrativo (`emTransacaoGestao`) e é refeita
  // uma vez se a escrita colidir com uma transação concorrente — assim a
  // segunda operação decide sobre o estado já gravado.
  await emTransacaoGestao(prisma, async (tx) => {
    // Atalho da tela ("sem acesso"): a lista de vínculos é derivada DENTRO da
    // transação, sob a trava. Lida fora dela, uma segunda requisição
    // simultânea via o vínculo do outro administrador ainda ativo e as duas
    // remoções passavam.
    // O executor é revalidado SOB A TRAVA: a autorização lida antes (fora da
    // transação) pode ter sido revogada por uma operação concorrente — dois
    // administradores removendo o acesso um do outro precisam decidir com o
    // estado do banco, não com o que estava na sessão ao abrir a requisição.
    const efetivoAgora = await obterContextoEfetivo({ id: executor.id }, { client: tx });
    if (!_puras.temPermissaoPura(efetivoAgora, "GESTAO", "usuarios", "editar")) {
      throw new AcessoErro("Você não tem mais permissão para administrar acessos.", 403);
    }

    if (removerModulo) {
      const vigentes = await tx.userAcesso.findMany({
        where: { userCpf: cpfLimpo, modulo: { not: removerModulo } },
        select: {
          modulo: true,
          perfil: true,
          escopo: true,
          servicos: true,
          permissoes: true,
          removidas: true,
          ativo: true,
        },
      });
      desejados = vigentes.map((v) => ({ ...v, nivel: v.perfil }));
    }
    // `manter` foi calculado fora da transação, com a lista ANTERIOR à
    // derivação acima: no caminho `removerModulo` isso apagava vínculo que
    // deveria permanecer e tentava atualizar o que tinha acabado de sair.
    manter = new Set(desejados.map((v) => v.modulo));

    // ANTES de gravar: a operação deixaria o sistema sem ninguém capaz de
    // administrar acessos? Vale para alterar perfil, remover permissão e
    // apagar o vínculo GESTAO — não só para desativar a conta. A guarda trava
    // as linhas do módulo GESTAO, então dois administradores agindo ao mesmo
    // tempo são serializados e o segundo reavalia o estado já gravado.
    const resultantesGestao = desejados
      .filter((v) => v.modulo === "GESTAO")
      .map((v) => ({
        ativo: v.ativo !== false,
        perfil: v.perfil,
        permissoes: v.permissoes || [],
        removidas: v.removidas || [],
      }));
    await validarRestouAdministrador(tx, {
      alvoCpf: cpfLimpo,
      estadoResultante: resultantesGestao,
    });
    // O estado é relido DENTRO da transação e sob a trava: a lista usada para
    // decidir o que apagar e o que atualizar não pode vir de fora, senão uma
    // requisição simultânea decide sobre vínculos que a outra já removeu
    // (P2025 / recriação indevida).
    const anterioresAgora = await tx.userAcesso.findMany({
      where: { userCpf: cpfLimpo },
      select: { id: true, modulo: true, ativo: true },
    });
    const mapaAgora = new Map(anterioresAgora.map((a) => [a.modulo, a]));

    // Remove vínculos de módulos que saíram da configuração. A chave única é
    // (user_cpf, modulo) — por isso apaga pela chave primária, que não depende
    // dos outros campos.
    for (const antigo of anterioresAgora) {
      if (!manter.has(antigo.modulo)) {
        await tx.userAcesso.delete({ where: { id: antigo.id } });
      }
    }

    for (const v of desejados) {
      const dado = montarVinculo(v);
      const existente = mapaAgora.get(v.modulo);
      if (existente) {
        await tx.userAcesso.update({
          where: { id: existente.id },
          data: {
            perfil: dado.perfil,
            nivel: dado.nivel,
            escopo: dado.escopo,
            servicos: dado.servicos,
            permissoes: dado.permissoes,
            removidas: dado.removidas,
            ativo: dado.ativo,
            atualizadoPor: executor.id,
            atualizadoEm: new Date(),
          },
        });
      } else {
        await tx.userAcesso.create({
          data: {
            userCpf: cpfLimpo,
            ...dado,
            atualizadoPor: executor.id,
            atualizadoEm: new Date(),
          },
        });
      }
    }
  });

  // 6. Auditoria (uma entrada por módulo que mudou).
  const { registrarAuditoria } = await import("@/lib/audit");
  for (const v of desejados) {
    const antes = mapaAnterior.get(v.modulo);
    const mudou =
      !antes ||
      antes.perfil !== v.perfil ||
      antes.escopo !== v.escopo ||
      antes.ativo !== (v.ativo !== false) ||
      [...(antes.servicos || [])].sort().join(",") !== [...v.servicos].sort().join(",") ||
      [...(antes.permissoes || [])].sort().join(",") !== [...v.permissoes].sort().join(",") ||
      [...(antes.removidas || [])].sort().join(",") !== [...v.removidas].sort().join(",");
    if (!mudou) continue;
    await registrarAuditoria({
      user: executor,
      acao: antes ? "EDITAR" : "CRIAR",
      modulo: "GESTAO",
      entidade: "UserAcesso",
      entidadeId: `${cpfLimpo}:${v.modulo}`,
      descricao: `Acesso de '${usuario.nome}' em ${v.modulo}: ${resumo(antes)} → ${resumo(v)}`,
      detalhes: {
        alvo: cpfLimpo,
        modulo: v.modulo,
        antes: resumo(antes),
        depois: resumo(v),
        motivo: motivo || null,
      },
    });
  }
  for (const antigo of anteriores) {
    if (manter.has(antigo.modulo)) continue;
    await registrarAuditoria({
      user: executor,
      acao: "DESATIVAR",
      modulo: "GESTAO",
      entidade: "UserAcesso",
      entidadeId: `${cpfLimpo}:${antigo.modulo}`,
      descricao: `Vínculo de '${usuario.nome}' com ${antigo.modulo} removido (${resumo(antigo)})`,
      detalhes: { alvo: cpfLimpo, modulo: antigo.modulo, antes: resumo(antigo) },
    });
  }

  // 7. Devolve o que FICOU no banco — a tela não mostra estado local.
  return listarAcessosUsuario(cpfLimpo);
}

/**
 * Lê do banco a configuração de acesso de um usuário, pronta para a tela:
 * cada vínculo com perfil, escopo, serviços, concessões, retiradas e as
 * permissões EFETIVAS já calculadas.
 */
export async function listarAcessosUsuario(cpf) {
  // Identificador interno (`users.id`) — ver salvarAcessosUsuario.
  const cpfLimpo = String(cpf || "").trim();
  const [usuario, vinculos] = await Promise.all([
    prisma.user.findUnique({
      where: { id: cpfLimpo },
      select: {
        id: true,
        cpf: true,
        login: true,
        tipoConta: true,
        nome: true,
        cargo: true,
        ativo: true,
        primeiroAcesso: true,
        ultimoAcesso: true,
        createdAt: true,
      },
    }),
    prisma.userAcesso.findMany({
      where: { userCpf: cpfLimpo },
      orderBy: { modulo: "asc" },
      select: {
        id: true,
        modulo: true,
        perfil: true,
        escopo: true,
        servicos: true,
        permissoes: true,
        removidas: true,
        ativo: true,
        atualizadoPor: true,
        atualizadoEm: true,
      },
    }),
  ]);
  if (!usuario) throw new AcessoErro("Usuário não encontrado.", 404);

  const { detalharPermissoes } = await import("@/lib/permissoesCatalogo");
  const efetivo = await obterContextoEfetivo({ id: cpfLimpo });

  return {
    usuario,
    vinculos: vinculos.map((v) => {
      const detalhe = detalharPermissoes(v.modulo, v.perfil, v.permissoes, v.removidas);
      return {
        ...v,
        efetivas: detalhe.efetivas,
        herdadas: detalhe.herdadas,
        totalPacote: detalhe.pacote.length,
      };
    }),
    modulosEfetivos: efetivo.modulos,
  };
}
