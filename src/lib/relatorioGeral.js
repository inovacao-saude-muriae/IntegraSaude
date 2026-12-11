// Relatório Geral por pessoa. USO SOMENTE NO SERVIDOR.
//
// Reúne, a partir da Pessoa Central (`pessoa`), os registros dos módulos que
// apontam para ela por identificador (cpf, pessoa_cpf, tutor, animal) e o
// histórico de auditoria relacionado.
//
// Regras:
//  - NUNCA relaciona por nome: só por chave (cpf/pasta/animal).
//  - Cada módulo só é consultado se o usuário tiver `visualizar` na
//    funcionalidade correspondente; sem permissão, a seção não é retornada e o
//    módulo entra em `restritos` (a UI avisa, não inventa dados).
//  - Consultas por módulo, cada uma limitada (take) e ordenada por data.
//  - Nada é gravado aqui: as consultas sensíveis são auditadas pela rota.

import { prisma } from "@/lib/prisma";
import { MODULOS, usuarioTemPermissao } from "@/lib/permissions";
import { dataLocalBrDeInstante, intervaloDePeriodo } from "@/lib/datas/diaLocal";

const MAX_POR_MODULO = 200; // teto por consulta; a UI sinaliza quando truncar
const MAX_TIMELINE = 400;

const iso = (v) => (v ? new Date(v).toISOString() : null);

// Data (instante) no dia de Brasília — mesma convenção de todo o sistema.
const dataBr = (v) => dataLocalBrDeInstante(v);

const textoDataHora = (v) => {
  if (!v) return "";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
};

// ── 1. Identificação da pessoa ──────────────────────────────────────────────

export async function buscarPessoasRelatorio(termoBruto) {
  const termo = String(termoBruto || "").trim();
  if (termo.length < 2) return [];
  const digitos = termo.replace(/\D/g, "");
  const or = [
    { nomeCompleto: { contains: termo, mode: "insensitive" } },
    { nomeMae: { contains: termo, mode: "insensitive" } },
  ];
  if (digitos.length >= 3) {
    or.push({ cpf: { contains: digitos } });
    or.push({ cns: { contains: digitos } });
  }

  const pessoas = await prisma.pessoa.findMany({
    where: { unificadoEmCpf: null, OR: or },
    take: 20,
    orderBy: { nomeCompleto: "asc" },
    select: {
      cpf: true,
      nomeCompleto: true,
      cns: true,
      dataNascimento: true,
      nomeMae: true,
      situacao: true,
      ubsReferencia: { select: { nome: true } },
    },
  });

  // O seletor compartilhado (SeletorPaciente) lê `nomeCompleto` — manter as
  // duas chaves garante a coluna USUÁRIO/NOME em todos os módulos.
  return pessoas.map((p) => ({
    cpf: p.cpf,
    nome: p.nomeCompleto,
    nomeCompleto: p.nomeCompleto,
    cns: p.cns || "",
    dataNascimento: iso(p.dataNascimento),
    nomeMae: p.nomeMae || "",
    situacao: p.situacao,
    ubs: p.ubsReferencia?.nome || "",
  }));
}

export async function carregarIdentificacao(cpf) {
  const p = await prisma.pessoa.findUnique({
    where: { cpf },
    select: {
      cpf: true,
      nomeCompleto: true,
      cns: true,
      dataNascimento: true,
      sexo: true,
      nomeMae: true,
      telefone: true,
      situacao: true,
      ubsReferencia: { select: { nome: true } },
      enderecos: {
        orderBy: [{ enderecoAtual: "desc" }, { createdAt: "desc" }],
        take: 1,
        select: {
          logradouro: true,
          numero: true,
          complemento: true,
          bairro: true,
          cidade: true,
          uf: true,
          cep: true,
        },
      },
      pacienteFarmacia: { select: { numeroPasta: true, status: true } },
      pacienteJunta: { select: { id: true } },
      tutor: { select: { pessoaCpf: true } },
    },
  });
  if (!p) return null;

  const e = p.enderecos[0] || null;
  const endereco = e
    ? [
        [e.logradouro, e.numero].filter(Boolean).join(", "),
        e.complemento,
        e.bairro,
        [e.cidade, e.uf].filter(Boolean).join("/"),
        e.cep ? `CEP ${e.cep}` : "",
      ]
        .filter(Boolean)
        .join(" · ")
    : "";

  return {
    cpf: p.cpf,
    nome: p.nomeCompleto,
    cns: p.cns || "",
    dataNascimento: iso(p.dataNascimento),
    sexo: p.sexo || "",
    nomeMae: p.nomeMae || "",
    telefone: p.telefone || "",
    endereco,
    ubs: p.ubsReferencia?.nome || "",
    situacao: p.situacao,
    // A pasta de cada módulo aparece no próprio módulo (Farmácia, Processos e
    // Rota). `pessoa.numero_pasta` é legado e NÃO é fonte: usá-la aqui
    // apresentava a pasta de outro módulo como se fosse a da Farmácia.
    numeroPasta: p.pacienteFarmacia?.numeroPasta || "",
    ehTutor: Boolean(p.tutor),
    temPacienteJunta: Boolean(p.pacienteJunta),
  };
}

// ── 2. Permissões por módulo ────────────────────────────────────────────────

// Cada módulo declara a funcionalidade que autoriza a LEITURA no relatório.
// Uma funcionalidade de LEITURA já existente por módulo. Sem ela, o módulo é
// omitido do relatório e listado em `restritos` — nunca aparece vazio nem
// parcialmente preenchido.
const PERMISSAO_MODULO = {
  REGULACAO: { modulo: MODULOS.REGULACAO, funcionalidade: "lista_espera" },
  FARMACIA: { modulo: MODULOS.FARMACIA, funcionalidade: "pacientes" },
  PROCESSOS: { modulo: MODULOS.PROCESSOS, funcionalidade: "processo_judicial" },
  ROTA: { modulo: MODULOS.PROCESSOS, funcionalidade: "rota" },
  JUNTA: { modulo: MODULOS.JUNTA, funcionalidade: "prontuario" },
  CCZ: { modulo: MODULOS.CCZ, funcionalidade: "animais" },
};

export async function permissoesDoRelatorio(user) {
  const out = {};
  for (const [chave, alvo] of Object.entries(PERMISSAO_MODULO)) {
    out[chave] = await usuarioTemPermissao(
      user,
      alvo.modulo,
      alvo.funcionalidade,
      "visualizar",
    );
  }
  out.RELATORIO = await usuarioTemPermissao(
    user,
    MODULOS.GESTAO,
    "relatorios",
    "visualizar",
  );
  out.EXPORTAR = await usuarioTemPermissao(
    user,
    MODULOS.GESTAO,
    "relatorios",
    "exportar",
  );
  out.AUDITORIA = await usuarioTemPermissao(
    user,
    MODULOS.GESTAO,
    "auditoria",
    "visualizar",
  );
  out.AUDITORIA_EXPORTAR = await usuarioTemPermissao(
    user,
    MODULOS.GESTAO,
    "auditoria",
    "exportar",
  );
  return out;
}

// ── 3. Consultas por módulo ────────────────────────────────────────────────

async function consultarRegulacao(cpf) {
  const pedidos = await prisma.pedidoExame.findMany({
    where: { pessoaCpf: cpf },
    orderBy: [{ dataSolicitacao: "desc" }, { id: "desc" }],
    take: MAX_POR_MODULO,
    select: {
      id: true,
      classificacaoRisco: true,
      tipoCota: true,
      status: true,
      statusComunicacao: true,
      competenciaCota: true,
      localRealizacao: true,
      dataSolicitacao: true,
      dataComunicacao: true,
      dataLiberacao: true,
      motivoLiberacao: true,
      procedimento: { select: { nome: true, valor: true } },
      ubs: { select: { nome: true } },
      medicoSolicitante: { select: { nome: true } },
    },
  });

  const total = await prisma.pedidoExame.count({ where: { pessoaCpf: cpf } });

  // Histórico das solicitações (regula_pedidos_historico): uma consulta só,
  // limitada aos pedidos desta pessoa.
  const historico = await prisma.pedidoExameHistorico.findMany({
    where: { pedidoId: { in: pedidos.map((p) => p.id) } },
    orderBy: { dataHora: "desc" },
    take: 200,
    select: {
      id: true,
      pedidoId: true,
      acao: true,
      campoAlterado: true,
      valorAnterior: true,
      valorNovo: true,
      usuarioNome: true,
      dataHora: true,
    },
  });
  const porPedido = new Map();
  for (const h of historico) {
    const lista = porPedido.get(h.pedidoId) || [];
    if (lista.length < 20) lista.push(h);
    porPedido.set(h.pedidoId, lista);
  }

  return {
    chave: "REGULACAO",
    nome: "Regulação",
    total,
    truncado: total > pedidos.length,
    itens: pedidos.map((p) => ({
      id: String(p.id),
      data: iso(p.dataSolicitacao),
      dataLiberacao: iso(p.dataLiberacao),
      titulo: p.procedimento?.nome || "Procedimento",
      subtitulo: p.ubs?.nome || "",
      classificacaoRisco: p.classificacaoRisco || "",
      cota: p.tipoCota || "",
      competencia: p.competenciaCota || "",
      situacao: p.status || "",
      comunicacao: p.statusComunicacao || "",
      local: p.localRealizacao || "",
      medico: p.medicoSolicitante?.nome || "",
      valor: p.procedimento?.valor != null ? Number(p.procedimento.valor) : null,
      motivo: p.motivoLiberacao || "",
      historico: (porPedido.get(p.id) || []).map((h) => ({
        id: String(h.id),
        data: iso(h.dataHora),
        acao: h.acao,
        campo: h.campoAlterado || "",
        de: h.valorAnterior || "",
        para: h.valorNovo || "",
        usuario: h.usuarioNome || "",
      })),
    })),
  };
}

async function consultarFarmacia(cpf) {
  const paciente = await prisma.pacienteFarmaciaJudicial.findUnique({
    where: { pessoaCpf: cpf },
    select: {
      numeroPasta: true,
      status: true,
      createdAt: true,
      tratamentos: {
        orderBy: { createdAt: "desc" },
        take: MAX_POR_MODULO,
        select: {
          id: true,
          qtdPrescritaMensal: true,
          ativo: true,
          createdAt: true,
          medicamento: { select: { nome: true, dosagem: true } },
        },
      },
    },
  });
  if (!paciente) return null;

  const dispensacoes = await prisma.dispensacaoMedicamento.findMany({
    where: { pacientePasta: paciente.numeroPasta },
    orderBy: [{ dataDispensacao: "desc" }, { id: "desc" }],
    take: MAX_POR_MODULO,
    select: {
      id: true,
      qtdEntregue: true,
      dataDispensacao: true,
      observacao: true,
      lote: {
        select: {
          numeroLote: true,
          medicamento: { select: { nome: true, dosagem: true } },
        },
      },
    },
  });

  const totalDispensacoes = await prisma.dispensacaoMedicamento.count({
    where: { pacientePasta: paciente.numeroPasta },
  });

  return {
    chave: "FARMACIA",
    nome: "Farmácia Judicial",
    total: totalDispensacoes,
    pasta: paciente.numeroPasta,
    status: paciente.status,
    truncado: totalDispensacoes > dispensacoes.length,
    tratamentos: paciente.tratamentos.map((t) => ({
      id: String(t.id),
      medicamento: [t.medicamento?.nome, t.medicamento?.dosagem].filter(Boolean).join(" "),
      qtdPrevista: t.qtdPrescritaMensal,
      ativo: t.ativo,
      data: iso(t.createdAt),
    })),
    itens: dispensacoes.map((d) => ({
      id: String(d.id),
      data: iso(d.dataDispensacao),
      titulo: [d.lote?.medicamento?.nome, d.lote?.medicamento?.dosagem]
        .filter(Boolean)
        .join(" "),
      subtitulo: d.lote?.numeroLote ? `Lote ${d.lote.numeroLote}` : "",
      quantidade: d.qtdEntregue,
      observacao: d.observacao || "",
    })),
  };
}

async function consultarProcessos(cpf) {
  const processos = await prisma.processoJudicial.findMany({
    where: { pessoaCpf: cpf },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: MAX_POR_MODULO,
    select: {
      id: true,
      numeroProcesso: true,
      numeroPasta: true,
      pasta: { select: { numero: true } },
      especialidadeNome: true,
      procedimentoNome: true,
      status: true,
      justificativaInativacao: true,
      createdAt: true,
      bloqueios: {
        orderBy: [{ dataBloqueio: "desc" }, { id: "desc" }],
        select: {
          id: true,
          dataBloqueio: true,
          valor: true,
          observacao: true,
          createdAt: true,
        },
      },
    },
  });
  if (processos.length === 0) return null;

  const total = await prisma.processoJudicial.count({ where: { pessoaCpf: cpf } });

  return {
    chave: "PROCESSOS",
    nome: "Processos Judiciais",
    total,
    truncado: total > processos.length,
    itens: processos.map((p) => ({
      id: String(p.id),
      data: iso(p.createdAt),
      titulo: `Processo ${p.numeroProcesso}`,
      subtitulo: `Pasta ${p.pasta?.numero || p.numeroPasta || ""}`,
      especialidade: p.especialidadeNome || "",
      procedimento: p.procedimentoNome || "",
      situacao: p.status || "",
      justificativa: p.justificativaInativacao || "",
      bloqueios: p.bloqueios.map((b) => ({
        id: String(b.id),
        data: iso(b.dataBloqueio),
        valor: Number(b.valor),
        observacao: b.observacao || "",
        registradoEm: iso(b.createdAt),
      })),
    })),
  };
}

async function consultarRota(cpf) {
  const rotas = await prisma.rotaProcesso.findMany({
    where: { pessoaCpf: cpf },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: MAX_POR_MODULO,
    select: {
      id: true,
      numeroProcesso: true,
      numeroPasta: true,
      pasta: { select: { numero: true } },
      demanda: true,
      diagnostico: true,
      entregaDias: true,
      rota: true,
      bairro: true,
      createdAt: true,
      insumos: { select: { id: true, nome: true, quantidade: true } },
    },
  });
  if (rotas.length === 0) return null;

  const total = await prisma.rotaProcesso.count({ where: { pessoaCpf: cpf } });

  return {
    chave: "ROTA",
    nome: "Processos Administrativos (Rota)",
    total,
    truncado: total > rotas.length,
    itens: rotas.map((r) => ({
      id: String(r.id),
      data: iso(r.createdAt),
      titulo: `Processo ${r.numeroProcesso}`,
      subtitulo: `Pasta ${r.pasta?.numero || r.numeroPasta || ""}`,
      diagnostico: r.diagnostico || "",
      demanda: r.demanda || "",
      entrega: r.entregaDias != null ? `Dia ${r.entregaDias}` : "",
      rota: r.rota || "",
      bairro: r.bairro || "",
      insumos: r.insumos.map((i) => ({
        id: String(i.id),
        nome: i.nome,
        quantidade: i.quantidade,
      })),
    })),
  };
}

async function consultarJunta(cpf) {
  const paciente = await prisma.pacienteJunta.findUnique({
    where: { pessoaCpf: cpf },
    select: {
      id: true,
      createdAt: true,
      servicos: {
        where: { ativo: { not: false } },
        select: {
          servicoId: true,
          dataVinculo: true,
          servico: { select: { nome: true } },
        },
      },
    },
  });
  if (!paciente) return null;

  const atendimentos = await prisma.juntaAtendimento.findMany({
    where: { pacienteJuntaId: paciente.id },
    orderBy: [{ dataAtendimento: "desc" }, { id: "desc" }],
    take: MAX_POR_MODULO,
    select: {
      id: true,
      dataAtendimento: true,
      especialidade: true,
      status: true,
      observacao: true,
      profissionalResponsavel: true,
      createdAt: true,
      servico: { select: { nome: true } },
    },
  });

  const agendamentos = await prisma.agendamentoJunta.findMany({
    where: { pacienteJuntaId: paciente.id },
    orderBy: [{ data: "desc" }, { id: "desc" }],
    take: MAX_POR_MODULO,
    select: {
      id: true,
      data: true,
      hora: true,
      especialidade: true,
      createdAt: true,
      servico: { select: { nome: true } },
    },
  });

  const total = await prisma.juntaAtendimento.count({ where: { pacienteJuntaId: paciente.id } });

  return {
    chave: "JUNTA",
    nome: "Junta Reguladora",
    total,
    truncado: total > atendimentos.length,
    servicos: paciente.servicos.map((s) => ({
      id: String(s.servicoId),
      nome: s.servico?.nome || "",
      data: iso(s.dataVinculo),
    })),
    itens: atendimentos.map((a) => ({
      id: String(a.id),
      data: iso(a.dataAtendimento),
      registradoEm: iso(a.createdAt),
      titulo: a.servico?.nome || "Serviço",
      subtitulo: a.especialidade || "",
      situacao: a.status || "",
      profissional: a.profissionalResponsavel || "",
      observacao: a.observacao || "",
    })),
    agendamentos: agendamentos.map((a) => ({
      id: String(a.id),
      data: iso(a.data),
      hora: a.hora || "",
      servico: a.servico?.nome || "",
      especialidade: a.especialidade || "",
    })),
  };
}

async function consultarCcz(cpf) {
  const animais = await prisma.animal.findMany({
    where: { pessoaCpf: cpf },
    orderBy: [{ dataCadastro: "desc" }, { id: "asc" }],
    take: MAX_POR_MODULO,
    select: {
      id: true,
      nome: true,
      especie: true,
      sexo: true,
      porte: true,
      raca: true,
      pelagem: true,
      situacao: true,
      dataCadastro: true,
      procedimentos: {
        orderBy: [{ dataProcedimento: "desc" }, { id: "desc" }],
        take: 50,
        select: { id: true, tipo: true, dataProcedimento: true, status: true },
      },
      leishmanioses: {
        orderBy: [{ dataFiscalizacao: "desc" }, { id: "desc" }],
        take: 50,
        select: {
          id: true,
          dataFiscalizacao: true,
          situacaoCaso: true,
          desfecho: true,
          dataEncerramento: true,
        },
      },
      fiscalizacoes: {
        orderBy: [{ dataFiscalizacao: "desc" }, { id: "desc" }],
        take: 50,
        select: {
          id: true,
          zoonose: true,
          dataFiscalizacao: true,
          situacaoCaso: true,
          desfecho: true,
          dataEncerramento: true,
        },
      },
      esporotricose: {
        orderBy: [{ dataVisita: "desc" }, { id: "desc" }],
        take: 50,
        select: {
          id: true,
          dataVisita: true,
          desfecho: true,
          dataEncerramento: true,
          encerrado: true,
        },
      },
      fichasGrs: {
        orderBy: [{ dataInvestigacao: "desc" }, { id: "desc" }],
        take: 50,
        select: { id: true, dataInvestigacao: true, srsGrs: true },
      },
      denuncias: {
        orderBy: [{ dataDenuncia: "desc" }, { id: "desc" }],
        take: 50,
        select: { id: true, dataDenuncia: true, tipo: true, situacao: true },
      },
    },
  });
  if (animais.length === 0) return null;

  const total = await prisma.animal.count({ where: { pessoaCpf: cpf } });

  return {
    chave: "CCZ",
    nome: "CCZ",
    total,
    truncado: total > animais.length,
    itens: animais.map((a) => ({
      id: a.id,
      data: iso(a.dataCadastro),
      titulo: a.nome || a.id,
      subtitulo: [a.especie, a.raca, a.pelagem, a.sexo, a.porte]
        .filter(Boolean)
        .join(" · "),
      situacao: a.situacao || "",
      procedimentos: a.procedimentos.map((p) => ({
        id: String(p.id),
        data: iso(p.dataProcedimento),
        tipo: p.tipo || "",
        situacao: p.status || "",
      })),
      leishmanioses: a.leishmanioses.map((l) => ({
        id: l.id,
        data: iso(l.dataFiscalizacao),
        situacao: l.situacaoCaso || "",
        desfecho: l.desfecho || "",
        encerradoEm: iso(l.dataEncerramento),
      })),
      fiscalizacoes: a.fiscalizacoes.map((f) => ({
        id: f.id,
        zoonose: f.zoonose || "",
        data: iso(f.dataFiscalizacao),
        situacao: f.situacaoCaso || "",
        desfecho: f.desfecho || "",
        encerradoEm: iso(f.dataEncerramento),
      })),
      esporotricose: a.esporotricose.map((e) => ({
        id: e.id,
        data: iso(e.dataVisita),
        situacao: e.encerrado || e.dataEncerramento ? "ENCERRADO" : "EM_ANDAMENTO",
        desfecho: e.desfecho || "",
        encerradoEm: iso(e.dataEncerramento),
      })),
      fichasGrs: a.fichasGrs.map((f) => ({
        id: f.id,
        data: iso(f.dataInvestigacao),
        doenca: f.srsGrs || "",
      })),
      denuncias: a.denuncias.map((d) => ({
        id: String(d.id),
        data: iso(d.dataDenuncia),
        tipo: d.tipo || "",
        situacao: d.situacao || "",
      })),
    })),
  };
}

// ── 4. Linha do tempo (derivada dos mesmos registros, nunca inventada) ─────

function eventosDosModulos(modulos) {
  const eventos = [];

  const reg = modulos.REGULACAO;
  if (reg) {
    for (const p of reg.itens) {
      eventos.push({
        data: p.data,
        tipo: "data",
        modulo: "Regulação",
        tipoRegistro: "Pedido de exame/procedimento",
        descricao: `${p.titulo}${p.classificacaoRisco ? ` · risco ${p.classificacaoRisco}` : ""}`,
        situacao: p.situacao,
        registro: `regulacao:${p.id}`,
      });
      if (p.dataLiberacao) {
        eventos.push({
          data: p.dataLiberacao,
          tipo: "data",
          modulo: "Regulação",
          tipoRegistro: "Pedido liberado",
          descricao: p.titulo,
          situacao: "Liberado",
          registro: `regulacao:${p.id}`,
        });
      }
    }
  }

  const far = modulos.FARMACIA;
  if (far) {
    for (const d of far.itens) {
      eventos.push({
        data: d.data,
        tipo: "data",
        modulo: "Farmácia Judicial",
        tipoRegistro: "Medicamento dispensado",
        descricao: `${d.titulo} · ${d.quantidade} un.`,
        situacao: "",
        registro: `farmacia:${d.id}`,
      });
    }
  }

  const pro = modulos.PROCESSOS;
  if (pro) {
    for (const p of pro.itens) {
      eventos.push({
        data: p.data,
        tipo: "data",
        modulo: "Processos Judiciais",
        tipoRegistro: "Processo cadastrado",
        descricao: `${p.titulo} · ${p.especialidade || "sem especialidade"}`,
        situacao: p.situacao,
        registro: `processos:${p.id}`,
      });
      for (const b of p.bloqueios) {
        eventos.push({
          data: b.data,
          tipo: "data",
          modulo: "Processos Judiciais",
          tipoRegistro: "Bloqueio judicial",
          descricao: `${p.titulo} · ${b.valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}`,
          situacao: "",
          registro: `processos:${p.id}`,
        });
      }
    }
  }

  const rot = modulos.ROTA;
  if (rot) {
    for (const r of rot.itens) {
      eventos.push({
        data: r.data,
        tipo: "data",
        modulo: "Processos Administrativos",
        tipoRegistro: "Registro de rota",
        descricao: `${r.titulo} · entrega ${r.entrega || "—"} · rota ${r.rota || "—"}`,
        situacao: r.demanda,
        registro: `rota:${r.id}`,
      });
    }
  }

  const jun = modulos.JUNTA;
  if (jun) {
    for (const a of jun.itens) {
      eventos.push({
        data: a.data,
        tipo: "data",
        modulo: "Junta Reguladora",
        tipoRegistro: "Atendimento",
        descricao: `${a.titulo} · ${a.subtitulo}`,
        situacao: a.situacao,
        registro: `junta:${a.id}`,
      });
    }
  }

  const ccz = modulos.CCZ;
  if (ccz) {
    for (const a of ccz.itens) {
      for (const f of a.fiscalizacoes) {
        eventos.push({
          data: f.data,
          tipo: "data",
          modulo: "CCZ",
          tipoRegistro: `Fiscalização · ${f.zoonose || "zoonose"}`,
          descricao: `Animal ${a.titulo}`,
          situacao: f.situacao,
          registro: `ccz:fiscalizacao:${f.id}`,
        });
      }
      for (const l of a.leishmanioses) {
        eventos.push({
          data: l.data,
          tipo: "data",
          modulo: "CCZ",
          tipoRegistro: "Leishmaniose",
          descricao: `Animal ${a.titulo}`,
          situacao: l.situacao,
          registro: `ccz:leishmaniose:${l.id}`,
        });
      }
      for (const e of a.esporotricose) {
        eventos.push({
          data: e.data,
          tipo: "data",
          modulo: "CCZ",
          tipoRegistro: "Esporotricose",
          descricao: `Animal ${a.titulo}`,
          situacao: e.situacao,
          registro: `ccz:esporotricose:${e.id}`,
        });
      }
      for (const p of a.procedimentos) {
        eventos.push({
          data: p.data,
          tipo: "data",
          modulo: "CCZ",
          tipoRegistro: "Procedimento no animal",
          descricao: `${a.titulo} · ${p.tipo}`,
          situacao: "",
          registro: `ccz:animal:${a.id}`,
        });
      }
      for (const d of a.denuncias) {
        eventos.push({
          data: d.data,
          tipo: "data",
          modulo: "CCZ",
          tipoRegistro: "Denúncia",
          descricao: `${a.titulo} · ${d.tipo}`,
          situacao: d.situacao,
          registro: `ccz:denuncia:${d.id}`,
        });
      }
      for (const g of a.fichasGrs) {
        eventos.push({
          data: g.data,
          tipo: "data",
          modulo: "CCZ",
          tipoRegistro: "Ficha GRS",
          descricao: `${a.titulo} · ${g.doenca || "investigação"}`,
          situacao: "",
          registro: `ccz:grs:${g.id}`,
        });
      }
    }
  }

  return eventos;
}

// Os módulos gravam o CPF do paciente com nomes diferentes nos detalhes da
// auditoria. O filtro abaixo usa OS MESMOS nomes já gravados — nada é alterado
// nos outros módulos.
const CHAVES_CPF_AUDITORIA = ["pessoaCpf", "pacienteCpf", "cpf"];

const filtroAuditoriaPorPessoa = (cpf) => ({
  OR: CHAVES_CPF_AUDITORIA.map((chave) => ({
    detalhes: { path: [chave], equals: cpf },
  })),
});

// Eventos de auditoria na linha do tempo (usa a DATA TÉCNICA, marcada como tal).
async function eventosAuditoria(cpf, animais = []) {
  const where = { OR: filtroAuditoriaPorPessoa(cpf).OR };
  // O filtro JSON do Prisma não tem `in`: um `equals` por animal vinculado.
  for (const animalId of animais) {
    where.OR.push({ detalhes: { path: ["animalId"], equals: animalId } });
  }
  const logs = await prisma.auditLog.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      id: true,
      createdAt: true,
      modulo: true,
      acao: true,
      entidade: true,
      descricao: true,
      userNome: true,
    },
  });
  return logs.map((l) => ({
    data: iso(l.createdAt),
    tipo: "tecnica",
    modulo: l.modulo,
    tipoRegistro: `Auditoria · ${l.acao}`,
    descricao: l.descricao || l.entidade,
    situacao: "",
    registro: `auditoria:${l.id}`,
    usuario: l.userNome,
  }));
}

// CPFs que identificam a MESMA pessoa neste relatório: o próprio CPF e os
// animais dos quais ela é tutora. Usado apenas para localizar registros em que
// o módulo gravou o CPF do tutor (animais, zoonoses) — nunca para unir pessoas.
async function cpfsRelacionados(cpf) {
  const animais = await prisma.animal.findMany({
    where: { pessoaCpf: cpf },
    select: { id: true },
  });
  return { cpf, animais: animais.map((a) => a.id) };
}

// ── 5. Montagem do relatório ───────────────────────────────────────────────

export async function montarRelatorio(cpf, permissoes) {
  const identificacao = await carregarIdentificacao(cpf);
  if (!identificacao) {
    return Object.assign(new Error("Pessoa não encontrada"), { status: 404 });
  }

  const restritos = [];
  const modulos = {};

  const consultas = [
    ["REGULACAO", consultarRegulacao],
    ["FARMACIA", consultarFarmacia],
    ["PROCESSOS", consultarProcessos],
    ["ROTA", consultarRota],
    ["JUNTA", consultarJunta],
    ["CCZ", consultarCcz],
  ];

  for (const [chave, consultar] of consultas) {
    if (!permissoes[chave]) {
      restritos.push(chave);
      continue;
    }
    const resultado = await consultar(cpf);
    if (resultado) modulos[chave] = resultado;
  }

  const eventos = eventosDosModulos(modulos);
  if (permissoes.AUDITORIA) {
    const vinculos = await cpfsRelacionados(cpf);
    eventos.push(...(await eventosAuditoria(cpf, vinculos.animais)));
  }

  // Mais recente primeiro; sem data vai para o fim (nunca inventada).
  eventos.sort((a, b) => {
    if (!a.data && !b.data) return 0;
    if (!a.data) return 1;
    if (!b.data) return -1;
    return new Date(b.data) - new Date(a.data);
  });

  const resumo = {
    regulacao: modulos.REGULACAO?.total || 0,
    farmaciaDispensacoes: modulos.FARMACIA?.total || 0,
    farmaciaMedicamentos: modulos.FARMACIA?.tratamentos?.length || 0,
    processos: modulos.PROCESSOS?.total || 0,
    bloqueios:
      modulos.PROCESSOS?.itens.reduce((s, p) => s + p.bloqueios.length, 0) || 0,
    rota: modulos.ROTA?.total || 0,
    junta: modulos.JUNTA?.total || 0,
    animais: modulos.CCZ?.total || 0,
    cczRegistros:
      modulos.CCZ?.itens.reduce(
        (s, a) =>
          s +
          a.procedimentos.length +
          a.leishmanioses.length +
          a.fiscalizacoes.length +
          a.esporotricose.length +
          a.fichasGrs.length +
          a.denuncias.length,
        0,
      ) || 0,
  };

  return {
    identificacao,
    permissoes: {
      exportar: permissoes.EXPORTAR,
      auditoria: permissoes.AUDITORIA,
      auditoriaExportar: permissoes.AUDITORIA_EXPORTAR,
    },
    modulos,
    restritos,
    resumo,
    linhaDoTempo: eventos.slice(0, MAX_TIMELINE),
    linhaDoTempoTruncada: eventos.length > MAX_TIMELINE,
  };
}

// ── 6. Auditoria da pessoa (paginada no backend) ───────────────────────────

const REGEX_DATA = /^\d{4}-\d{2}-\d{2}$/;

export async function consultarAuditoriaPessoa({
  cpf,
  animais = [],
  modulo = "",
  funcionalidade = "",
  acao = "",
  usuario = "",
  dataInicio = "",
  dataFim = "",
  page = 1,
  limit = 20,
}) {
  if (!cpf) throw Object.assign(new Error("CPF é obrigatório"), { status: 400 });
  for (const d of [dataInicio, dataFim]) {
    if (d && !REGEX_DATA.test(d)) {
      throw Object.assign(new Error("Data inválida"), { status: 400 });
    }
  }

  const pagina = Math.max(1, Number(page) || 1);
  const tamanho = Math.min(100, Math.max(5, Number(limit) || 20));

  // Período da auditoria: início inclusivo e fim EXCLUSIVO, no dia de Brasília.
  const { de: auditoriaDe, ate: auditoriaAte } = intervaloDePeriodo(dataInicio, dataFim);

  const where = {
    AND: [
      {
        OR: [
          ...filtroAuditoriaPorPessoa(cpf).OR,
          ...animais.map((animalId) => ({
            detalhes: { path: ["animalId"], equals: animalId },
          })),
        ],
      },
      ...(modulo ? [{ modulo }] : []),
      ...(funcionalidade ? [{ entidade: funcionalidade }] : []),
      ...(acao ? [{ acao }] : []),
      ...(usuario
        ? [
            {
              OR: [
                { userNome: { contains: usuario, mode: "insensitive" } },
                { userCpf: { contains: usuario.replace(/\D/g, "") || "-" } },
              ],
            },
          ]
        : []),
      ...(auditoriaDe || auditoriaAte
        ? [
            {
              createdAt: {
                ...(auditoriaDe ? { gte: auditoriaDe } : {}),
                ...(auditoriaAte ? { lt: auditoriaAte } : {}),
              },
            },
          ]
        : []),
    ],
  };

  const [total, registros] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (pagina - 1) * tamanho,
      take: tamanho,
      select: {
        id: true,
        createdAt: true,
        userCpf: true,
        userNome: true,
        acao: true,
        modulo: true,
        entidade: true,
        entidadeId: true,
        descricao: true,
        detalhes: true,
        ip: true,
      },
    }),
  ]);

  return {
    total,
    pagina,
    paginas: Math.max(1, Math.ceil(total / tamanho)),
    itens: registros.map((r) => ({
      id: String(r.id),
      dataHora: textoDataHora(r.createdAt),
      data: iso(r.createdAt),
      usuario: r.userNome,
      usuarioCpf: r.userCpf,
      modulo: r.modulo,
      funcionalidade: r.entidade,
      acao: r.acao,
      registro: r.entidadeId || "",
      descricao: r.descricao || "",
      detalhes: r.detalhes || null,
      ip: r.ip || "",
    })),
  };
}

// Exportação da auditoria: mesmos filtros, sem paginação, com teto de segurança.
export async function exportarAuditoriaPessoa(filtros) {
  const { total, itens } = await consultarAuditoriaPessoa({
    ...filtros,
    page: 1,
    limit: 100,
  });
  const tudo = [...itens];
  const paginas = Math.ceil(total / 100);
  for (let p = 2; p <= Math.min(paginas, 50); p++) {
    const parte = await consultarAuditoriaPessoa({ ...filtros, page: p, limit: 100 });
    tudo.push(...parte.itens);
  }
  return { total, itens: tudo };
}

export { dataBr, textoDataHora };
