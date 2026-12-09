// Agendamento de retorno do CCZ — ponto ÚNICO usado por Esporotricose e
// Leishmaniose. O retorno é registrado como um procedimento com status
// "Agendado" na data do retorno e vinculado (data_retorno) ao atendimento que
// o solicitou, de modo que o Histórico do Animal consiga identificar a origem
// do acompanhamento sem duplicar dados.

import { dataDeCalendario, dataLocalDeInstante } from "@/lib/datas/diaLocal";

export const RETORNO_ESPOROTRICOSE = "Retorno de Esporotricose";
export const RETORNO_LEISHMANIOSE = "Retorno de Leishmaniose";

// Colunas @db.Date: o dia informado é o dia gravado (dataDeCalendario) e a
// leitura devolve o mesmo dia no fuso de Brasília (dataLocalDeInstante).
export function ymdParaDataUtc(ymd) {
  return dataDeCalendario(ymd);
}

export function dataParaYmd(data) {
  return dataLocalDeInstante(data) || "";
}

export function gerarIdProcedimento(prefixo = "PRO") {
  return `${prefixo}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    .toUpperCase()
    .slice(0, 50);
}

/**
 * Cria (ou reaproveita) o agendamento de retorno de um atendimento.
 *
 * - `client` aceita o `tx` da transação em curso (ou `prisma`).
 * - `origemId` é o id da fiscalização que solicitou o retorno.
 * - `veterinario` recebe o nome do usuário autenticado (responsável).
 * - Nunca duplica: se já existir procedimento de retorno do mesmo animal na
 *   mesma data, ele é reaproveitado e apenas re-vinculado à origem.
 * - Data no passado (visita já realizada) não gera agendamento.
 */
export async function agendarRetorno(
  client,
  { animalId, tipo, data, origemId, veterinario, descricao },
) {
  if (!client || !animalId || !tipo) return null;
  const dataRetorno = ymdParaDataUtc(data);
  if (!dataRetorno) return null;

  // Compara com o dia local de hoje (nunca com a data do servidor em UTC).
  const hojeUtc = dataDeCalendario(dataLocalDeInstante(new Date()));
  if (dataRetorno.getTime() < hojeUtc.getTime()) return null;

  const existente = await client.cadastroProcedimento.findFirst({
    where: { animalId, tipo, dataProcedimento: dataRetorno },
    select: { id: true },
  });

  const dados = {
    animalId,
    tipo,
    dataProcedimento: dataRetorno,
    dataRetorno,
    status: "Agendado",
    veterinario: veterinario || null,
    descricao: descricao || null,
  };

  if (existente) {
    await client.cadastroProcedimento.update({
      where: { id: existente.id },
      data: dados,
    });
    return existente.id;
  }

  const id = gerarIdProcedimento("PRO");
  await client.cadastroProcedimento.create({ data: { id, ...dados } });
  return id;
}

/**
 * Converte o agendamento em visita REALIZADA, quando o atendimento de origem
 * foi registrado. Mantém a origem (data_retorno = data da visita) e o
 * responsável já gravado no procedimento.
 */
export async function concluirRetorno(
  client,
  { animalId, tipo, data, origemId, veterinario, descricao },
) {
  if (!client || !animalId || !tipo) return null;
  const dia = ymdParaDataUtc(data);
  if (!dia) return null;

  const existente = await client.cadastroProcedimento.findFirst({
    where: { animalId, tipo, dataProcedimento: dia },
    select: { id: true, veterinario: true },
  });

  const dados = {
    animalId,
    tipo,
    dataProcedimento: dia,
    dataRetorno: dia,
    status: "Realizado",
    veterinario: existente?.veterinario || veterinario || null,
    descricao: descricao || null,
  };

  if (existente) {
    await client.cadastroProcedimento.update({
      where: { id: existente.id },
      data: dados,
    });
    return existente.id;
  }

  const id = gerarIdProcedimento("PRO");
  await client.cadastroProcedimento.create({ data: { id, ...dados } });
  return id;
}

/**
 * Marca o agendamento como REALIZADO sem alterar a data original.
 *
 * A data do procedimento de retorno é o vínculo usado pelo Histórico do Animal
 * para ligar o acompanhamento à fiscalização de origem (data_retorno). Por
 * isso, quando a visita é registrada em outro dia, o agendamento pendente é
 * localizado pelo vínculo de origem e mantém a sua data; só o status muda.
 * Idempotente: repetir a chamada não cria nem duplica agendamentos.
 */
export async function concluirAgendamentoPorOrigem(
  client,
  { animalId, tipo, origemId, veterinario, data },
) {
  if (!client || !animalId || !tipo) return null;

  // Agendamentos pendentes deste animal e tipo. Quando a data da visita é
  // informada, dá preferência ao agendamento daquele dia; caso contrário, ao
  // mais antigo pendente (o retorno que estava esperando ser realizado).
  const dia = ymdParaDataUtc(data);
  const pendentes = await client.cadastroProcedimento.findMany({
    where: { animalId, tipo, status: "Agendado" },
    orderBy: { dataProcedimento: "asc" },
    select: { id: true, dataProcedimento: true },
  });
  const pendente =
    (dia &&
      pendentes.find(
        (p) => dataParaYmd(p.dataProcedimento) === dataParaYmd(dia),
      )) ||
    pendentes[0] ||
    null;
  if (!pendente) return null;

  await client.cadastroProcedimento.update({
    where: { id: pendente.id },
    data: {
      status: "Realizado",
      ...(veterinario ? { veterinario } : {}),
    },
  });
  return pendente.id;
}
