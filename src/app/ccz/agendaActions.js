"use server";

import { prisma } from "@/lib/prisma";
import { requirePermissao } from "@/lib/auth";
import { MODULOS } from "@/lib/permissions";
import { dataDeCalendario } from "@/lib/datas/diaLocal";
import {
  dateParaYMD,
  ehRetornoAgendado,
  ehRetornoFiscalizacao,
} from "./helpersCcz";

// ── AGENDA DO CCZ (derivada dos procedimentos) ──────────────────────────────
// Monta os eventos do mês a partir dos procedimentos:
//  • status "Agendado"  → evento na data do procedimento;
//  • dataRetorno != null → evento de retorno nessa data.
// Não há tabela de agenda separada: a agenda reflete sempre os procedimentos.
export async function getAgendaProcedimentos(ano, mes) {
  try {
    await requirePermissao(MODULOS.CCZ, "agenda", "visualizar");

    const y = Number(ano);
    const m = Number(mes); // 1-12
    if (!y || !m) return { success: true, data: [] };

    // Janela do mês em UTC (coluna @db.Date). Inclui procedimentos cuja data
    // OU data de retorno caia dentro do mês.
    const inicio = dataDeCalendario(`${y}-${String(m).padStart(2, "0")}-01`);
    // 1º dia do mês seguinte (mês 13 vira janeiro do ano seguinte).
    const proximo = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
    const fim = dataDeCalendario(proximo);

    const procedimentos = await prisma.cadastroProcedimento.findMany({
      where: {
        OR: [
          { dataProcedimento: { gte: inicio, lt: fim } },
          { dataRetorno: { gte: inicio, lt: fim } },
        ],
      },
      include: {
        animal: { include: { tutor: { include: { pessoa: true } } } },
      },
      orderBy: { dataProcedimento: "asc" },
    });

    const dentroDoMes = (data) => {
      if (!data) return false;
      const t = new Date(data).getTime();
      return t >= inicio.getTime() && t < fim.getTime();
    };

    const eventos = [];
    for (const p of procedimentos) {
      const animalNome = p.animal?.nome || "";
      const tutorNome = p.animal?.tutor?.pessoa?.nomeCompleto || "";

      // Evento do procedimento (só quando AGENDADO) na data do procedimento.
      if (p.status === "Agendado" && dentroDoMes(p.dataProcedimento)) {
        eventos.push({
          procedimentoId: p.id,
          tipoEvento: "PROCEDIMENTO",
          data: dateParaYMD(p.dataProcedimento),
          tipo: p.tipo,
          status: p.status,
          animalId: p.animalId,
          animalNome,
          tutorNome,
          veterinario: p.veterinario || "",
        });
      }

      // Evento de RETORNO na data de retorno. Um procedimento de retorno tem
      // data_procedimento == data_retorno, então ele NÃO gera um segundo
      // evento: a ocorrência aparece uma única vez na Agenda.
      const mesmoDia =
        p.dataRetorno &&
        p.dataProcedimento &&
        dateParaYMD(p.dataRetorno) === dateParaYMD(p.dataProcedimento);
      // Procedimento criado pela própria agenda de retorno (inclusive os da
      // Ficha de Fiscalização, cujo tipo é "Retorno de Fiscalização: X") tem
      // data_procedimento == data_retorno e continua precisando do evento de
      // RETORNO, que é o único que oferece "Abrir retorno".
      const retornoProgramado =
        mesmoDia &&
        (ehRetornoAgendado(p.tipo) || ehRetornoFiscalizacao(p.tipo));
      if (dentroDoMes(p.dataRetorno) && (!mesmoDia || retornoProgramado)) {
        eventos.push({
          procedimentoId: p.id,
          tipoEvento: "RETORNO",
          data: dateParaYMD(p.dataRetorno),
          tipo: p.tipo,
          status: p.status,
          animalId: p.animalId,
          animalNome,
          tutorNome,
          veterinario: p.veterinario || "",
        });
      }
    }

    // Visitas de acompanhamento da esporotricose caindo dentro do mês. Esses
    // eventos não têm procedimento (procedimentoId null) e, por isso, não
    // abrem nada na agenda (o botão "Abrir" é guardado por procedimentoId).
    // Incluímos o relatório para verificar se já foi preenchido.
    const visitasEsporo = await prisma.esporotricoseVisita.findMany({
      where: { data: { gte: inicio, lt: fim } },
      include: {
        esporotricose: {
          include: {
            animal: { include: { tutor: { include: { pessoa: true } } } },
          },
        },
        relatorio: { select: { id: true } }, // Apenas ID para verificar existência
      },
      orderBy: { data: "asc" },
    });

    for (const v of visitasEsporo) {
      const animal = v.esporotricose?.animal || null;
      const animalNome = animal?.nome || "";
      const tutorNome = animal?.tutor?.pessoa?.nomeCompleto || "";
      const temRelatorio = Boolean(v.relatorio); // Verifica se já tem relatório

      eventos.push({
        procedimentoId: null,
        visitaId: v.id, // ID da visita para abrir o relatório
        tipoEvento: "ESPORO_VISITA",
        data: dateParaYMD(v.data),
        animalId: animal?.id || "",
        animalNome,
        tutorNome,
        observacao: v.observacao || "",
        label: `Esporotricose — acompanhamento (${animalNome || "Sem nome"})`,
        temRelatorio, // Nova propriedade
      });
    }

    return { success: true, data: eventos };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao carregar a agenda (CCZ):", error);
    return { success: false, error: "Erro ao carregar a agenda." };
  }
}
