'use server';

import { prisma } from '@/lib/prisma';
import { validarPessoaParaVinculo } from '@/lib/situacaoPessoaGuard';
import { registrarAuditoria } from '@/lib/audit';
import { revalidatePath } from 'next/cache';
import { normalizarCpfChave } from '@/lib/cpf';
import {
  requireAcessoModulo,
  requireAdminModulo,
  requirePermissao,
  requireLeituraServicoJuntaPorNome,
  requireEscritaServicoJuntaPorNome,
} from '@/lib/auth';
import {
  MODULOS,
  NIVEIS,
  usuarioEhAdminModulo,
  usuarioTemPermissao,
} from '@/lib/permissions';
import { dataDeCalendario, dataLocalDeInstante, intervaloDePeriodo } from '@/lib/datas/diaLocal';

// Helper para converter BigInt e Objetos Date sem erro de serialização no Next.js
function serializeData(data) {
  return JSON.parse(JSON.stringify(data));
}

/* ── 1. BUSCA DE PESSOAS NO BANCO (SEM DUPLICAÇÃO DE DADOS) ── */
export async function buscarPessoaExistente(termo) {
  try {
    await requireAcessoModulo(MODULOS.JUNTA);
    const termoClean = String(termo || '').trim();
    const apenasNumeros = termoClean.replace(/\D/g, '');

    // Termo vazio/curto: lista os primeiros registros (para o dropdown já
    // aparecer ao focar o campo, como na Farmácia Judicial).
    // Cadastros absorvidos por unificação ficam fora da busca. Pessoas
    // FALECIDAS aparecem (pesquisa e consulta permitidas): a nova solicitação
    // é bloqueada ao selecionar e no backend, com a mensagem única.
    const where =
      termoClean.length === 0
        ? { unificadoEmCpf: null }
        : {
            unificadoEmCpf: null,
            OR: [
              { nomeCompleto: { contains: termoClean, mode: 'insensitive' } },
              ...(apenasNumeros.length > 0 ? [{ cpf: { contains: apenasNumeros } }] : []),
            ],
          };

    const pessoas = await prisma.pessoa.findMany({
      where,
      orderBy: { nomeCompleto: 'asc' },
      include: {
        enderecos: {
          where: { enderecoAtual: true },
          take: 1,
        },
        ubsReferencia: true,
        pacienteJunta: {
          include: {
            servicos: { include: { servico: true } },
          },
        },
      },
      take: 10,
    });

    // Formata a data de nascimento como YYYY-MM-DD (string), para a UI exibir dd/mm/aaaa.
    const toYMD = (d) => {
      if (!d) return '';
      const dt = new Date(d);
      if (Number.isNaN(dt.getTime())) return '';
      return dt.toISOString().split('T')[0];
    };

    return pessoas.map((p) => {
      const enderecoAtual = p.enderecos?.[0] || {};
      const servicosAtivos = (p.pacienteJunta?.servicos || [])
        .filter((v) => v.ativo !== false && v.servico)
        .map((v) => v.servico.nome);
      return {
        cpf: p.cpf,
        cns: p.cns || '',
        nomeCompleto: p.nomeCompleto,
        nome: p.nomeCompleto,
        // Situação cadastral (fonte única em `pessoa`): apenas exibição.
        situacao: p.situacao,
        sexo: p.sexo || 'Masculino',
        dataNascimento: toYMD(p.dataNascimento),
        nomeMae: p.nomeMae,
        telefone: p.telefone,
        ubsReferencia: p.ubsReferencia?.nome || '',
        logradouro: enderecoAtual.logradouro || '',
        numero: enderecoAtual.numero || '',
        complemento: enderecoAtual.complemento || '',
        bairro: enderecoAtual.bairro || '',
        cidade: enderecoAtual.cidade || 'Muriaé',
        uf: enderecoAtual.uf || 'MG',
        cep: enderecoAtual.cep || '',
        tipoDeficiencia: p.pacienteJunta?.tipoDeficiencia || '',
        servicosAtivos,
      };
    });
  } catch (error) {
    console.error('Erro ao buscar pessoas no banco:', error);
    return [];
  }
}

export async function buscarPessoaPorCpfOuNome(termo) {
  return buscarPessoaExistente(termo);
}

export async function buscarPessoaPorNomeOuCpf(termo) {
  return buscarPessoaExistente(termo);
}

/* ── 2. CADASTRAR OU ATUALIZAR PACIENTE NA JUNTA REGULADORA ── */
export async function cadastrarPacienteJunta(data) {
  try {
    // Cadastro de paciente é ato administrativo da Junta e cria Servico
    // on-the-fly: nunca liberar a OPERADOR (design §2.6).
    const user = await requireAdminModulo(MODULOS.JUNTA);
    const { cpf, tipoDeficiencia, locaisEncaminhados = [] } = data;

    // CPF provisório (T + 10 dígitos) também é uma chave válida de pessoa.
    const cpfClean = normalizarCpfChave(cpf).slice(0, 11);

    if (!cpfClean || cpfClean.length !== 11) {
      return { success: false, error: 'CPF inválido. Deve conter 11 dígitos.' };
    }
    // A pessoa deve estar previamente cadastrada em Gerenciamento > Cadastro de Pessoas.
    // Situação cadastral (fonte única): validação central, refeita no backend
    // no momento de salvar — falecido não abre novo atendimento na Junta.
    const apto = await validarPessoaParaVinculo(cpfClean, {
      mensagemPessoa:
        'Pessoa não encontrada. Cadastre-a primeiro em Gerenciamento > Pacientes.',
    });
    if (!apto.ok) return { success: false, error: apto.error };

    if (!tipoDeficiencia?.trim()) {
      return { success: false, error: 'Informe o tipo de deficiência.' };
    }

    // Transação: apenas dados específicos da Junta (PacienteJunta + vínculos).
    const pacienteJunta = await prisma.$transaction(async (tx) => {
      // 1. Cadastrar ou atualizar o paciente na Junta
      const paciente = await tx.pacienteJunta.upsert({
        where: { pessoaCpf: cpfClean },
        update: { tipoDeficiencia },
        create: { pessoaCpf: cpfClean, tipoDeficiencia },
      });

      // 2. Revincula serviços: limpa e recria
      await tx.pacienteJuntaServico.deleteMany({
        where: { pacienteJuntaId: paciente.id },
      });

      if (locaisEncaminhados.length > 0) {
        const servicoIds = [];
        for (const localNome of locaisEncaminhados) {
          let servico = await tx.servico.findFirst({
            where: { nome: { equals: localNome.trim(), mode: 'insensitive' } },
          });
          if (!servico) {
            servico = await tx.servico.create({
              data: { nome: localNome.trim(), ativo: true },
            });
          }
          servicoIds.push(servico.id);
        }

        await tx.pacienteJuntaServico.createMany({
          data: servicoIds.map((sId) => ({
            pacienteJuntaId: paciente.id,
            servicoId: sId,
            ativo: true,
          })),
        });
      }

      return paciente;
    });

    await registrarAuditoria({
      user,
      acao: 'SALVAR',
      modulo: 'JUNTA',
      entidade: 'PacienteJunta',
      entidadeId: String(pacienteJunta.id),
      descricao: `Paciente #${pacienteJunta.id} da Junta salvo`,
    });

    return { success: true, id: pacienteJunta.id };
  } catch (error) {
    console.error('Erro ao cadastrar paciente na Junta:', error);
    return { success: false, error: error.message };
  }
}

/* ── LISTAR PACIENTES CADASTRADOS NA JUNTA (para o dropdown do prontuário) ── */
export async function listarPacientesJunta(termo) {
  try {
    await requireAcessoModulo(MODULOS.JUNTA);
    const termoClean = String(termo || '').trim();
    const apenasNumeros = termoClean.replace(/\D/g, '');

    const pacientes = await prisma.pacienteJunta.findMany({
      include: {
        pessoa: true,
      },
    });

    // Filtra por nome ou CPF (quando houver termo) e monta a lista do dropdown.
    const lista = pacientes
      .filter((pj) => !!pj.pessoa)
      .filter((pj) => {
        if (!termoClean) return true;
        const nome = (pj.pessoa.nomeCompleto || '').toLowerCase();
        const cpf = (pj.pessoa.cpf || '').replace(/\D/g, '');
        return (
          nome.includes(termoClean.toLowerCase()) ||
          (apenasNumeros && cpf.includes(apenasNumeros))
        );
      })
      .map((pj) => ({
        cpf: pj.pessoa.cpf,
        cns: pj.pessoa.cns || '',
        nomeCompleto: pj.pessoa.nomeCompleto,
        nome: pj.pessoa.nomeCompleto,
        nomeMae: pj.pessoa.nomeMae || '',
        dataNascimento: pj.pessoa.dataNascimento
          ? new Date(pj.pessoa.dataNascimento).toISOString().split('T')[0]
          : '',
      }))
      .sort((a, b) => (a.nomeCompleto || '').localeCompare(b.nomeCompleto || '', 'pt-BR'));

    return serializeData(lista);
  } catch (error) {
    console.error('Erro ao listar pacientes da Junta:', error);
    return [];
  }
}

/* ── 3. LISTAR PACIENTES VINCULADOS A UM SERVIÇO ── */
export async function getPacientesPorServico(servicoNome) {
  try {
    if (!servicoNome) return { success: true, data: [] };

    // Autoriza pelo NOME CANÔNICO recebido ANTES de qualquer OR/contains
    // (refinamento #4): operador só-CAEE é barrado (403) em APAE/Ambulatório/etc.
    await requireLeituraServicoJuntaPorNome(servicoNome);

    const termo = String(servicoNome).trim();

    const servico = await prisma.servico.findFirst({
      where: {
        OR: [
          { nome: { equals: termo, mode: 'insensitive' } },
          { nome: { contains: termo, mode: 'insensitive' } },
        ],
      },
    });

    if (!servico) {
      return { success: true, data: [] };
    }

    const vinculos = await prisma.pacienteJuntaServico.findMany({
      where: {
        servicoId: servico.id,
        ativo: true,
      },
    });

    if (vinculos.length === 0) {
      return { success: true, data: [] };
    }

    const pacienteJuntaIds = vinculos.map((v) => v.pacienteJuntaId).filter(Boolean);

    const pacientesJunta = await prisma.pacienteJunta.findMany({
      where: { id: { in: pacienteJuntaIds } },
    });

    const pessoaCpfs = pacientesJunta.map((pj) => pj.pessoaCpf).filter(Boolean);

    const pessoas = await prisma.pessoa.findMany({
      where: { cpf: { in: pessoaCpfs }, unificadoEmCpf: null },
      include: {
        enderecos: {
          where: { enderecoAtual: true },
          take: 1,
        },
      },
    });

    const pessoaDict = pessoas.reduce((acc, p) => {
      acc[p.cpf] = p;
      return acc;
    }, {});

    const pacienteJuntaDict = pacientesJunta.reduce((acc, pj) => {
      acc[pj.id] = pj;
      return acc;
    }, {});

    const data = vinculos
      .map((v) => {
        const pj = pacienteJuntaDict[v.pacienteJuntaId];
        const pessoa = pj ? pessoaDict[pj.pessoaCpf] : null;

        if (!pessoa || !pj) return null;

        const end = pessoa.enderecos?.[0] || {};

        return {
          id: pj.id,
          paciente_junta_id: pj.id,
          cpf: pessoa.cpf || '',
          nome: pessoa.nomeCompleto || '',
          nomeCompleto: pessoa.nomeCompleto || '',
          sexo: pessoa.sexo || 'Masculino',
          nomeMae: pessoa.nomeMae || '',
          telefone: pessoa.telefone || '',
          tipo_deficiencia: pj.tipoDeficiencia || '',
          tipoDeficiencia: pj.tipoDeficiencia || '',
          logradouro: end.logradouro || '',
          numero: end.numero || '',
          bairro: end.bairro || '',
          cidade: end.cidade || '',
          uf: end.uf || '',
          cep: end.cep || '',
        };
      })
      .filter(Boolean);

    data.sort((a, b) => (a.nomeCompleto || "").localeCompare(b.nomeCompleto || "", "pt-BR"));

    return { success: true, data };
  } catch (error) {
    console.error('Erro ao listar pacientes do serviço:', error);
    return { success: false, error: error.message, data: [] };
  }
}

/* ── 4. REGISTRAR PRESENÇA / ATENDIMENTO NO SERVIÇO ── */
export async function registrarAtendimentoServico(data) {
  try {
    const { 
      pacienteJuntaId, 
      pacienteId,
      servico, 
      servicoNome, 
      especialidade, 
      dataAtendimento, 
      data: dataForm, 
      status, 
      observacao, 
      profissional 
    } = data;

    const nomeDoServico = (servicoNome || servico || '').trim();
    const idDoPaciente = pacienteJuntaId || pacienteId;

    if (!nomeDoServico) return { success: false, error: 'Nome do serviço não informado.' };
    if (!idDoPaciente) return { success: false, error: 'Paciente não selecionado.' };

    // Escrita por serviço: nome mapeado exige o sub-serviço; não mapeado exige
    // ADMIN da Junta (operador nunca cria serviço on-the-fly) — design §2.6.
    const user = await requireEscritaServicoJuntaPorNome(nomeDoServico);

    // JUN-2: além do escopo do serviço, exige a PERMISSÃO da funcionalidade
    // (`agendas:criar/editar`). Sem isso um perfil somente de consulta
    // (AUDITOR) gravava atendimento. A guarda de serviço é preservada.
    await requirePermissao(MODULOS.JUNTA, 'agendas', 'criar');

    let juntaServico = await prisma.servico.findFirst({
      where: { nome: { equals: nomeDoServico, mode: 'insensitive' } },
    });

    if (!juntaServico) {
      juntaServico = await prisma.servico.create({
        data: { nome: nomeDoServico, ativo: true },
      });
    }

    // Data do atendimento (coluna @db.Date): o dia informado é o dia gravado.
    // Sem data válida, cai no dia local de hoje.
    const dataStr = String(dataAtendimento || dataForm || '').split('T')[0];
    const dataFinal = dataDeCalendario(dataStr) || dataDeCalendario(dataLocalDeInstante(new Date()));

    const diaInicio = new Date(dataFinal);
    const diaFim = new Date(dataFinal);
    diaFim.setUTCDate(diaFim.getUTCDate() + 1);

    const espec = especialidade || 'Geral';

    // Já existe um atendimento deste paciente, neste serviço, especialidade e dia?
    const existente = await prisma.juntaAtendimento.findFirst({
      where: {
        pacienteJuntaId: Number(idDoPaciente),
        servicoId: juntaServico.id,
        especialidade: espec,
        dataAtendimento: { gte: diaInicio, lt: diaFim },
      },
    });

    let atendimentoId;
    if (existente) {
      atendimentoId = existente.id;
      // Edição: atualiza o registro existente (não cria outro no relatório).
      await prisma.juntaAtendimento.update({
        where: { id: existente.id },
        data: {
          status: status || 'PRESENCA',
          observacao: observacao || null,
          profissionalResponsavel: profissional || null,
        },
      });
    } else {
      const criado = await prisma.juntaAtendimento.create({
        data: {
          pacienteJuntaId: Number(idDoPaciente),
          servicoId: juntaServico.id,
          especialidade: espec,
          dataAtendimento: dataFinal,
          status: status || 'PRESENCA',
          observacao: observacao || null,
          profissionalResponsavel: profissional || null,
        },
      });
      atendimentoId = criado.id;
    }

    await registrarAuditoria({
      user,
      acao: existente ? 'EDITAR' : 'CRIAR',
      modulo: 'JUNTA',
      entidade: 'Atendimento',
      entidadeId: String(atendimentoId),
      descricao: `Atendimento ${existente ? 'atualizado' : 'registrado'} (${juntaServico.nome})`,
      detalhes: { status: status || 'PRESENCA' },
    });

    revalidatePath('/junta-reguladora');
    return { success: true };
  } catch (error) {
    console.error('Erro ao registrar atendimento:', error);
    return { success: false, error: error.message };
  }
}

/* ── ESPECIALIDADES CADASTRADAS (Gerenciamento > Serviços e Especialidades) ── */
// Retorna as especialidades do serviço cujo nome bate (case-insensitive).
// Se não encontrar um serviço com esse nome, retorna todas as especialidades.
export async function getEspecialidadesPorServico(servicoNome) {
  try {
    const nome = String(servicoNome || '').trim();

    // Nome definido → valida o sub-serviço (refinamento #1).
    if (nome) {
      await requireLeituraServicoJuntaPorNome(nome);

      const servico = await prisma.servico.findFirst({
        where: { nome: { equals: nome, mode: 'insensitive' } },
      });

      // Só especialidade operacionalmente disponível: ela E o serviço (categoria
      // superior) ativos. Inativar o serviço não altera o ativo da especialidade.
      const especialidades = await prisma.especialidade.findMany({
        where: {
          ativo: true,
          servico: { ativo: true },
          ...(servico ? { servicoId: servico.id } : {}),
        },
        include: { servico: true },
        orderBy: { nome: 'asc' },
      });

      return serializeData(
        especialidades.map((e) => ({
          id: e.id,
          nome: e.nome,
          servicoNome: e.servico?.nome || '',
        })),
      );
    }

    // Nome vazio → entra no módulo e decide o escopo pelo nível (Finding 3).
    const user = await requireAcessoModulo(MODULOS.JUNTA);

    // "Admin ou gestor" passou a ser: é ADMINISTRADOR do módulo JUNTA. A Gestão
    // Geral não entra mais por ser gestão — se precisar ver tudo da Junta, o
    // vínculo dela com JUNTA recebe o perfil correspondente.
    const ehAdminOuGestor = await usuarioEhAdminModulo(user, MODULOS.JUNTA);

    let where = {};

    if (!ehAdminOuGestor) {
      // OPERADOR: restringe aos serviços efetivamente vinculados, para não
      // vazar especialidades de serviços fora do vínculo (Finding 3).
      // O vínculo guarda o ID do serviço (user_acessos.servicos) — comparação
      // direta, sem depender do nome cadastrado.
      const idsPermitidos = [];
      for (const a of user.acessos || []) {
        if (a.modulo !== MODULOS.JUNTA) continue;
        if (a.ativo === false) continue;
        if (a.escopo === "TODOS") {
          // Escopo amplo: todos os serviços cadastrados.
          const todos = await prisma.servico.findMany({ select: { id: true } });
          idsPermitidos.push(...todos.map((s) => s.id));
          break;
        }
        for (const id of a.servicos || []) {
          const numero = Number(id);
          if (Number.isInteger(numero)) idsPermitidos.push(numero);
        }
      }

      // Sem nenhum serviço vinculado → retorna vazio.
      if (idsPermitidos.length === 0) return [];

      where = { servicoId: { in: [...new Set(idsPermitidos)] } };
    }

    // Disponibilidade operacional no servidor: especialidade E serviço ativos.
    const especialidades = await prisma.especialidade.findMany({
      where: { ...where, ativo: true, servico: { ativo: true } },
      include: { servico: true },
      orderBy: { nome: 'asc' },
    });

    return serializeData(
      especialidades.map((e) => ({
        id: e.id,
        nome: e.nome,
        servicoNome: e.servico?.nome || '',
      })),
    );
  } catch (error) {
    console.error('Erro ao buscar especialidades por serviço:', error);
    return [];
  }
}

/* ── 5.1 CONSULTAR PEDIDOS (atendimentos da Junta) ─────────────────────────
 * Mesma estrutura da Consulta de Processos da Farmácia Judicial: filtros no
 * backend, 100 registros por página, ordenação do mais recente para o mais
 * antigo e visualização completa somente leitura.
 *
 * O PEDIDO da Junta é o atendimento registrado por serviço (junta_atendimentos):
 * paciente (junta_pacientes → pessoa), serviço (junta_servicos), especialidade,
 * data do atendimento, situação e profissional responsável.
 *
 * Escopo de serviços: quem não é ADMINISTRADOR do módulo JUNTA só consulta os
 * serviços efetivamente vinculados (mesma regra de `getEspecialidadesPorServico`).
 * A tabela central `pessoa` não é alterada por estas ações.
 * ───────────────────────────────────────────────────────────────────────── */
const PEDIDOS_PAGINA_TAMANHO = 100;

// Situações do pedido — as MESMAS usadas no registro do atendimento.
const SITUACOES_PEDIDO = {
  PRESENCA: 'Presença',
  FALTA: 'Falta',
  FALTA_JUSTIFICADA: 'Falta justificada',
};

const rotuloSituacaoPedido = (v) => {
  const chave = String(v || '').trim().toUpperCase();
  return SITUACOES_PEDIDO[chave] || chave || '—';
};

// dd/mm/aaaa a partir de ISO, sem passar por Date (evita efeito de fuso).
const dataIsoParaBr = (v) => {
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ''));
  return iso ? `${iso[3]}/${iso[2]}/${iso[1]}` : '';
};

// Ids dos serviços que o vínculo da Junta alcança (null = todos).
async function idsServicosDoEscopo(user) {
  if (await usuarioEhAdminModulo(user, MODULOS.JUNTA)) return null;
  const ids = [];
  for (const a of user.acessos || []) {
    if (a.modulo !== MODULOS.JUNTA) continue;
    if (a.ativo === false) continue;
    if (a.escopo === 'TODOS') {
      const todos = await prisma.servico.findMany({ select: { id: true } });
      return todos.map((s) => s.id);
    }
    for (const id of a.servicos || []) {
      const numero = Number(id);
      if (Number.isInteger(numero)) ids.push(numero);
    }
  }
  return [...new Set(ids)];
}

// Catálogo de filtros (serviços e especialidades), respeitando o escopo.
export async function listarFiltrosPedidosJunta() {
  try {
    const user = await requireAcessoModulo(MODULOS.JUNTA);
    const permitidos = await idsServicosDoEscopo(user);
    const whereServico = permitidos === null ? {} : { id: { in: permitidos } };

    const [servicos, especialidades] = await Promise.all([
      prisma.servico.findMany({
        where: { ...whereServico, ativo: true },
        orderBy: { nome: 'asc' },
        select: { id: true, nome: true },
      }),
      prisma.especialidade.findMany({
        where: {
          ativo: true,
          servico: { ativo: true, ...(permitidos === null ? {} : { id: { in: permitidos } }) },
        },
        orderBy: { nome: 'asc' },
        select: { id: true, nome: true, servicoId: true },
      }),
    ]);

    return serializeData({
      success: true,
      servicos,
      especialidades,
      situacoes: Object.entries(SITUACOES_PEDIDO).map(([valor, rotulo]) => ({ valor, rotulo })),
    });
  } catch (error) {
    console.error('Erro ao carregar os filtros de pedidos:', error);
    return { success: false, error: 'Não foi possível carregar os filtros.', servicos: [], especialidades: [], situacoes: [] };
  }
}

// Busca suspensa "Buscar Registro": nome ou CPF do paciente.
export async function buscarPedidosJunta(termo = '') {
  try {
    const user = await requireAcessoModulo(MODULOS.JUNTA);
    const t = String(termo || '').trim().slice(0, 100);
    if (t.length < 1) return [];

    const permitidos = await idsServicosDoEscopo(user);
    if (permitidos !== null && permitidos.length === 0) return [];

    const digitos = t.replace(/\D/g, '');
    const atendimentos = await prisma.juntaAtendimento.findMany({
      where: {
        ...(permitidos === null ? {} : { servicoId: { in: permitidos } }),
        pacienteJunta: {
          pessoa: {
            unificadoEmCpf: null,
            OR: [
              { nomeCompleto: { contains: t, mode: 'insensitive' } },
              ...(digitos.length >= 3 ? [{ cpf: { contains: digitos } }] : []),
            ],
          },
        },
      },
      include: {
        servico: { select: { nome: true } },
        pacienteJunta: { include: { pessoa: { select: { nomeCompleto: true } } } },
      },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });

    return serializeData(
      atendimentos.map((a) => ({
        id: a.id,
        patientName: a.pacienteJunta?.pessoa?.nomeCompleto || '',
        servicoNome: a.servico?.nome || '',
        dataCadastro: a.createdAt ? a.createdAt.toISOString().slice(0, 10) : '',
      })),
    );
  } catch (error) {
    console.error('Erro na busca suspensa de pedidos:', error);
    return [];
  }
}

// Consulta paginada (100 por página) — sem filtros devolve todos do escopo.
export async function listarPedidosJunta({
  busca = '',
  buscaId = null,
  servicoId = '',
  especialidadeId = '',
  situacao = 'todos',
  dataInicio = '',
  dataFim = '',
  pagina = 1,
} = {}) {
  try {
    const user = await requireAcessoModulo(MODULOS.JUNTA);
    const permitidos = await idsServicosDoEscopo(user);
    if (permitidos !== null && permitidos.length === 0) {
      return { success: true, registros: [], total: 0, pagina: 1, totalPaginas: 1, porPagina: PEDIDOS_PAGINA_TAMANHO };
    }

    const and = [];
    if (permitidos !== null) and.push({ servicoId: { in: permitidos } });

    // Busca suspensa: o pedido escolhido é o filtro principal; o texto livre
    // procura no nome e no CPF do paciente.
    const idSelecionado = Number(buscaId);
    if (Number.isInteger(idSelecionado) && idSelecionado > 0) {
      and.push({ id: idSelecionado });
    } else {
      const t = String(busca || '').trim().slice(0, 100);
      if (t) {
        const digitos = t.replace(/\D/g, '');
        and.push({
          pacienteJunta: {
            pessoa: {
              OR: [
                { nomeCompleto: { contains: t, mode: 'insensitive' } },
                ...(digitos.length >= 3 ? [{ cpf: { contains: digitos } }] : []),
              ],
            },
          },
        });
      }
    }

    const sId = Number(servicoId);
    if (Number.isInteger(sId) && sId > 0) and.push({ servicoId: sId });

    // Especialidade é independente do serviço: permite buscar por
    // especialidade sem escolher serviço.
    const eId = Number(especialidadeId);
    if (Number.isInteger(eId) && eId > 0) {
      const esp = await prisma.especialidade.findUnique({
        where: { id: eId },
        select: { nome: true, servicoId: true },
      });
      if (esp) and.push({ especialidade: esp.nome });
    }

    const sit = String(situacao || 'todos').toUpperCase();
    if (SITUACOES_PEDIDO[sit]) and.push({ status: sit });

    // Período de cadastro: início inclusivo e fim EXCLUSIVO, no dia de Brasília.
    const { de, ate } = intervaloDePeriodo(dataInicio, dataFim);
    if (de || ate) {
      and.push({ createdAt: { ...(de ? { gte: de } : {}), ...(ate ? { lt: ate } : {}) } });
    }

    const where = and.length ? { AND: and } : {};
    const pag = Math.max(1, Number(pagina) || 1);

    const [total, atendimentos] = await Promise.all([
      prisma.juntaAtendimento.count({ where }),
      prisma.juntaAtendimento.findMany({
        where,
        include: {
          servico: { select: { nome: true } },
          pacienteJunta: { include: { pessoa: { select: { nomeCompleto: true, cpf: true } } } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (pag - 1) * PEDIDOS_PAGINA_TAMANHO,
        take: PEDIDOS_PAGINA_TAMANHO,
      }),
    ]);

    return serializeData({
      success: true,
      registros: atendimentos.map((a) => ({
        id: a.id,
        dataCadastro: a.createdAt ? a.createdAt.toISOString().slice(0, 10) : '',
        patientName: a.pacienteJunta?.pessoa?.nomeCompleto || '',
        cpf: a.pacienteJunta?.pessoa?.cpf || '',
        servicoNome: a.servico?.nome || '',
        especialidade: a.especialidade || '',
        situacao: rotuloSituacaoPedido(a.status),
      })),
      total,
      pagina: pag,
      totalPaginas: Math.max(1, Math.ceil(total / PEDIDOS_PAGINA_TAMANHO)),
      porPagina: PEDIDOS_PAGINA_TAMANHO,
    });
  } catch (error) {
    console.error('Erro ao consultar pedidos:', error);
    return { success: false, error: 'Não foi possível consultar os pedidos.' };
  }
}

// Visualização completa (somente leitura): paciente + pedido.
export async function obterPedidoJunta(id) {
  try {
    const user = await requireAcessoModulo(MODULOS.JUNTA);
    const pedidoId = Number(id);
    if (!Number.isInteger(pedidoId) || pedidoId <= 0) {
      return { success: false, error: 'Pedido inválido.' };
    }

    const atendimento = await prisma.juntaAtendimento.findUnique({
      where: { id: pedidoId },
      include: {
        servico: { select: { nome: true } },
        pacienteJunta: {
          include: {
            pessoa: {
              include: {
                enderecos: { where: { enderecoAtual: true }, take: 1 },
                ubsReferencia: { select: { nome: true } },
              },
            },
          },
        },
      },
    });
    if (!atendimento) return { success: false, error: 'Pedido não encontrado.' };

    const permitidos = await idsServicosDoEscopo(user);
    if (permitidos !== null && !permitidos.includes(atendimento.servicoId)) {
      return { success: false, error: 'Acesso negado ao serviço deste pedido.' };
    }

    const pessoa = atendimento.pacienteJunta?.pessoa || {};
    const endereco = pessoa.enderecos?.[0] || {};

    return serializeData({
      success: true,
      data: {
        id: atendimento.id,
        // Paciente (tabela central `pessoa`)
        patientName: pessoa.nomeCompleto || '',
        cpf: pessoa.cpf || '',
        cns: pessoa.cns || '',
        dataNascimento: pessoa.dataNascimento
          ? new Date(pessoa.dataNascimento).toISOString().slice(0, 10)
          : '',
        sexo: pessoa.sexo || '',
        telefone: pessoa.telefone || '',
        nomeMae: pessoa.nomeMae || '',
        situacaoCadastral: pessoa.situacao || '',
        ubsReferencia: pessoa.ubsReferencia?.nome || '',
        logradouro: endereco.logradouro || '',
        numero: endereco.numero || '',
        complemento: endereco.complemento || '',
        bairro: endereco.bairro || '',
        cidade: endereco.cidade || '',
        uf: endereco.uf || '',
        cep: endereco.cep || '',
        tipoDeficiencia: atendimento.pacienteJunta?.tipoDeficiencia || '',
        // Pedido
        servicoNome: atendimento.servico?.nome || '',
        especialidade: atendimento.especialidade || '',
        dataAtendimento: atendimento.dataAtendimento
          ? new Date(atendimento.dataAtendimento).toISOString().slice(0, 10)
          : '',
        situacao: rotuloSituacaoPedido(atendimento.status),
        profissionalResponsavel: atendimento.profissionalResponsavel || '',
        observacao: atendimento.observacao || '',
        dataCadastro: atendimento.createdAt
          ? new Date(atendimento.createdAt).toISOString().slice(0, 10)
          : '',
      },
    });
  } catch (error) {
    console.error('Erro ao abrir o pedido:', error);
    return { success: false, error: 'Não foi possível abrir o pedido.' };
  }
}

/* ── 5. CONSULTA DO PRONTUÁRIO UNIFICADO (100% PRISMA ORM DEFINITIVO) ── */
export async function getProntuarioUnificado(termoBusca) {
  try {
    await requireAcessoModulo(MODULOS.JUNTA);
    const termoClean = String(termoBusca).trim();
    const apenasNumeros = termoClean.replace(/\D/g, '');

    // 1. Busca os dados primários da pessoa diretamente pelo Prisma ORM
    // Consulta de HISTÓRICO: pessoas FALECIDAS também têm prontuário (o
    // bloqueio de novos vínculos é outra regra, validada ao salvar). Pessoas
    // unificadas no cadastro único (EMPI) ficam de fora — a ficha é a atual.
    const pessoa = await prisma.pessoa.findFirst({
      where: {
        unificadoEmCpf: null,
        OR: [
          { nomeCompleto: { contains: termoClean, mode: 'insensitive' } },
          ...(apenasNumeros.length > 0 ? [{ cpf: { contains: apenasNumeros } }] : []),
        ],
      },
      include: {
        enderecos: {
          where: { enderecoAtual: true },
          take: 1,
        },
      },
    });

    if (!pessoa) {
      return { success: true, data: null };
    }

    // 2. Busca cadastro da pessoa na Junta
    const pacienteJunta = await prisma.pacienteJunta.findFirst({
      where: { pessoaCpf: pessoa.cpf },
    });

    let servicosAtivos = [];
    let servicosAgrupados = [];

    if (pacienteJunta) {
      // Busca vínculos, atendimentos e agendamentos (todos com serviço) em paralelo.
      const [vinculos, atendimentos, agendamentos] = await Promise.all([
        prisma.pacienteJuntaServico.findMany({
          where: { pacienteJuntaId: pacienteJunta.id, ativo: true },
          include: { servico: true },
        }),
        prisma.juntaAtendimento.findMany({
          where: { pacienteJuntaId: pacienteJunta.id },
          orderBy: { dataAtendimento: 'desc' },
          include: { servico: true },
        }),
        prisma.agendamentoJunta.findMany({
          where: { pacienteJuntaId: pacienteJunta.id },
          orderBy: [{ data: 'desc' }, { hora: 'asc' }],
          include: { servico: true },
        }),
      ]);

      servicosAtivos = vinculos
        .map((v) => v.servico?.nome)
        .filter(Boolean);

      // Chave por serviço+especialidade+dia para cruzar agendamento x atendimento.
      const ymd = (d) => new Date(d).toISOString().split('T')[0];
      const chaveAtend = (servNome, espec, dia) =>
        `${servNome}___${(espec || '').trim().toLowerCase()}___${dia}`;

      // Mapa de atendimentos registrados (status/observação) por serviço+espec+dia.
      const atendPorChave = new Map();
      for (const a of atendimentos) {
        const nomeServico = a.servico?.nome || 'Outros';
        atendPorChave.set(
          chaveAtend(nomeServico, a.especialidade, ymd(a.dataAtendimento)),
          a,
        );
      }

      const gruposMap = {};
      const garantirGrupo = (nomeServico, espec) => {
        const chave = `${nomeServico}___${espec}`;
        if (!gruposMap[chave]) {
          gruposMap[chave] = {
            servico: nomeServico,
            especialidade: espec,
            presencas: 0,
            faltas: 0,
            faltasJustificadas: 0,
            datas: [],
          };
        }
        return gruposMap[chave];
      };

      const chavesUsadas = new Set();

      // 1) Linhas vindas dos AGENDAMENTOS (trazem data + hora da agenda).
      for (const ag of agendamentos) {
        const nomeServico = ag.servico?.nome || 'Outros';
        const espec = ag.especialidade || 'Geral';
        const dia = ymd(ag.data);
        const grupo = garantirGrupo(nomeServico, espec);

        const atend = atendPorChave.get(chaveAtend(nomeServico, espec, dia));
        const status = atend?.status || null; // null = agendado, sem registro ainda

        const st = (status || '').toUpperCase();
        if (st === 'PRESENCA') grupo.presencas++;
        else if (st === 'FALTA') grupo.faltas++;
        else if (st === 'FALTA_JUSTIFICADA') grupo.faltasJustificadas++;

        grupo.datas.push({
          id: `ag-${ag.id}`,
          data: ag.data,
          hora: ag.hora,
          status, // pode ser null (apenas agendado)
          observacao: atend?.observacao || ag.observacao || '',
        });

        chavesUsadas.add(chaveAtend(nomeServico, espec, dia));
      }

      // 2) Atendimentos registrados SEM agendamento correspondente (avulsos).
      for (const a of atendimentos) {
        const nomeServico = a.servico?.nome || 'Outros';
        const espec = a.especialidade || 'Geral';
        const dia = ymd(a.dataAtendimento);
        if (chavesUsadas.has(chaveAtend(nomeServico, espec, dia))) continue;

        const grupo = garantirGrupo(nomeServico, espec);
        const st = (a.status || '').toUpperCase();
        if (st === 'PRESENCA') grupo.presencas++;
        else if (st === 'FALTA') grupo.faltas++;
        else if (st === 'FALTA_JUSTIFICADA') grupo.faltasJustificadas++;

        grupo.datas.push({
          id: `at-${a.id}`,
          data: a.dataAtendimento,
          hora: '',
          status: a.status,
          observacao: a.observacao || '',
        });
      }

      servicosAgrupados = Object.values(gruposMap);
    }

    const end = pessoa.enderecos?.[0] || {};

    const pacienteFormatted = {
      paciente_junta_id: pacienteJunta?.id || null,
      cpf: pessoa.cpf,
      nome: pessoa.nomeCompleto,
      sexo: pessoa.sexo || 'Masculino',
      nomeMae: pessoa.nomeMae,
      data_nascimento: pessoa.dataNascimento,
      telefone: pessoa.telefone,
      tipo_deficiencia: pacienteJunta?.tipoDeficiencia || 'Não cadastrado na Junta',
      logradouro: end.logradouro || '',
      numero: end.numero || '',
      complemento: end.complemento || '',
      bairro: end.bairro || '',
      cidade: end.cidade || '',
      uf: end.uf || '',
      cep: end.cep || '',
      servicos_ativos: servicosAtivos,
      // Situação cadastral (fonte única em `pessoa`) — somente exibição.
      situacao: pessoa.situacao || '',
      cns: pessoa.cns || '',
    };

    return {
      success: true,
      data: serializeData({
        paciente: pacienteFormatted,
        servicosAgrupados,
      }),
    };
  } catch (error) {
    console.error('Erro ao buscar prontuário:', error);
    return { success: false, error: error.message };
  }
}


/* ── AGENDA POR SERVIÇO (calendário mensal) ── */

// Resolve o id do serviço pelo nome (cria se não existir).
async function resolverServicoIdPorNome(servicoNome) {
  const nome = String(servicoNome || '').trim();
  if (!nome) throw new Error('Serviço não informado.');
  let servico = await prisma.servico.findFirst({
    where: { nome: { equals: nome, mode: 'insensitive' } },
  });
  if (!servico) {
    servico = await prisma.servico.create({ data: { nome, ativo: true } });
  }
  return servico.id;
}

// Lista os agendamentos de um serviço num mês/ano (1-12).
export async function getAgendamentosDoMes(servicoNome, ano, mes) {
  try {
    await requireLeituraServicoJuntaPorNome(servicoNome);
    const nome = String(servicoNome || '').trim();
    const servico = nome
      ? await prisma.servico.findFirst({
          where: { nome: { equals: nome, mode: 'insensitive' } },
        })
      : null;
    if (!servico) return [];

    const y = Number(ano);
    const m = Number(mes); // 1-12
    const inicio = new Date(y, m - 1, 1);
    const fim = new Date(y, m, 1); // primeiro dia do mês seguinte

    const rows = await prisma.agendamentoJunta.findMany({
      where: {
        servicoId: servico.id,
        data: { gte: inicio, lt: fim },
      },
      include: {
        pacienteJunta: { include: { pessoa: true } },
      },
      orderBy: [{ data: 'asc' }, { hora: 'asc' }],
    });

    return serializeData(
      rows.map((a) => ({
        id: a.id,
        pacienteJuntaId: a.pacienteJuntaId,
        pacienteNome: a.pacienteJunta?.pessoa?.nomeCompleto || '—',
        especialidade: a.especialidade,
        hora: a.hora,
        observacao: a.observacao || '',
        // 'YYYY-MM-DD' para casar com os dias do calendário no cliente
        data: a.data.toISOString().split('T')[0],
      })),
    );
  } catch (error) {
    console.error('Erro ao buscar agendamentos do mês:', error);
    return [];
  }
}

// Agendamentos de um serviço numa data específica ('YYYY-MM-DD').
export async function getAgendamentosDoDia(servicoNome, dataYMD) {
  try {
    await requireLeituraServicoJuntaPorNome(servicoNome);
    const nome = String(servicoNome || '').trim();
    const servico = nome
      ? await prisma.servico.findFirst({
          where: { nome: { equals: nome, mode: 'insensitive' } },
        })
      : null;
    if (!servico || !dataYMD) return [];

    // junta_agendamentos.data é @db.Date: o dia é o de calendário, sem fuso.
    const inicio = dataDeCalendario(dataYMD);
    const fim = inicio && new Date(inicio.getTime() + 24 * 60 * 60 * 1000);
    if (!inicio) return [];

    const rows = await prisma.agendamentoJunta.findMany({
      where: {
        servicoId: servico.id,
        data: { gte: inicio, lt: fim },
      },
      include: { pacienteJunta: { include: { pessoa: true } } },
      orderBy: [{ hora: 'asc' }],
    });

    // Atendimentos já registrados nesse serviço/dia (para marcar o que já foi feito).
    const atendimentos = await prisma.juntaAtendimento.findMany({
      where: {
        servicoId: servico.id,
        dataAtendimento: { gte: inicio, lt: fim },
      },
    });

    const chaveAtend = (pacId, espec) => `${pacId}___${(espec || '').trim().toLowerCase()}`;
    const mapaAtend = new Map();
    for (const at of atendimentos) {
      mapaAtend.set(chaveAtend(at.pacienteJuntaId, at.especialidade), at);
    }

    return serializeData(
      rows.map((a) => {
        const jaRegistrado = mapaAtend.get(chaveAtend(a.pacienteJuntaId, a.especialidade));
        return {
          id: a.id,
          pacienteJuntaId: a.pacienteJuntaId,
          pacienteNome: a.pacienteJunta?.pessoa?.nomeCompleto || '—',
          pacienteCpf: a.pacienteJunta?.pessoa?.cpf || '',
          especialidade: a.especialidade,
          hora: a.hora,
          observacao: a.observacao || '',
          // Dados do atendimento já registrado (se houver).
          registrado: !!jaRegistrado,
          statusRegistrado: jaRegistrado?.status || null,
          observacaoRegistrada: jaRegistrado?.observacao || '',
        };
      }),
    );
  } catch (error) {
    console.error('Erro ao buscar agendamentos do dia:', error);
    return [];
  }
}

// Cria um agendamento (paciente + especialidade + data + hora).
export async function criarAgendamentoJunta(dados) {
  try {
    // Escrita por serviço: valida o sub-serviço antes de resolver/criar o Servico.
    const user = await requireEscritaServicoJuntaPorNome(dados.servicoNome);

    // JUN-2: a escrita também exige a permissão da funcionalidade
    // (`agendas:criar`), não só o escopo do serviço.
    await requirePermissao(MODULOS.JUNTA, 'agendas', 'criar');
    const servicoId = await resolverServicoIdPorNome(dados.servicoNome);

    const pacienteJuntaId = Number(dados.pacienteJuntaId);
    if (!pacienteJuntaId) return { success: false, error: 'Selecione o paciente.' };
    if (!dados.especialidade) return { success: false, error: 'Selecione a especialidade.' };
    if (!dados.data) return { success: false, error: 'Informe a data.' };
    if (!dados.hora) return { success: false, error: 'Informe o horário.' };

    const agendamentoCriado = await prisma.agendamentoJunta.create({
      data: {
        servicoId,
        pacienteJuntaId,
        especialidade: dados.especialidade,
        data: new Date(`${dados.data}T00:00:00`),
        hora: dados.hora,
        observacao: dados.observacao || null,
      },
    });

    await registrarAuditoria({
      user,
      acao: 'CRIAR',
      modulo: 'JUNTA',
      entidade: 'Agendamento',
      entidadeId: String(agendamentoCriado.id),
      descricao: `Agendamento criado (${dados.servicoNome}, ${dados.especialidade})`,
    });

    return { success: true };
  } catch (error) {
    console.error('Erro ao criar agendamento:', error);
    return { success: false, error: error.message };
  }
}

// Exclui um agendamento.
export async function excluirAgendamentoJunta(id) {
  try {
    const agId = Number(id);
    if (!agId) return { success: false, error: 'Agendamento inválido.' };

    // Refinamento #2: resolve o serviço pelo id ANTES de excluir e aplica a
    // guarda de escrita por sub-serviço. Impede operador só-CAEE de excluir
    // agendamento de APAE/Ambulatório/Especialidades. Nome não-mapeado cai em
    // requireAdminModulo(JUNTA) dentro de requireEscritaServicoJuntaPorNome.
    const agendamento = await prisma.agendamentoJunta.findUnique({
      where: { id: agId },
      include: { servico: true },
    });
    if (!agendamento) return { success: false, error: 'Agendamento inválido.' };

    const user = await requireEscritaServicoJuntaPorNome(agendamento.servico?.nome || '');

    // JUN-2: excluir agendamento exige a permissão da funcionalidade
    // (`agendas:excluir`), além do escopo do serviço.
    await requirePermissao(MODULOS.JUNTA, 'agendas', 'excluir');

    await prisma.agendamentoJunta.delete({ where: { id: agId } });

    await registrarAuditoria({
      user,
      acao: 'EXCLUIR',
      modulo: 'JUNTA',
      entidade: 'Agendamento',
      entidadeId: String(agId),
      descricao: `Agendamento #${agId} excluído`,
    });

    return { success: true };
  } catch (error) {
    console.error('Erro ao excluir agendamento:', error);
    return { success: false, error: error.message };
  }
}
