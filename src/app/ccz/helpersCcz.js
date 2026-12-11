// Auxiliares compartilhados entre as funcionalidades do CCZ.
// Sem "use server": aqui só vivem constantes e funções síncronas.

import { dataDeCalendario, dataLocalDeInstante } from "@/lib/datas/diaLocal";
import { RETORNO_ESPOROTRICOSE, RETORNO_LEISHMANIOSE } from "./retornosCcz";

// Tipos de procedimento que representam RETORNO de acompanhamento: ficam
// vinculados à zoonose de origem, não à lista de procedimentos.
export const TIPOS_RETORNO = {
  [RETORNO_ESPOROTRICOSE]: "ESPOROTRICOSE",
  [RETORNO_LEISHMANIOSE]: "LEISHMANIOSE",
};

// Ficha de Fiscalização (qualquer zoonose): o tipo do procedimento é o rótulo
// "Retorno de Fiscalização: <Zoonose>" gravado ao agendar. Identificado pelo
// prefixo — nunca confundido com Esporotricose nem com Leishmaniose.
export const PREFIXO_RETORNO_FISCALIZACAO = "Retorno de Fiscalização:";
export const ehRetornoAgendado = (tipo) => Boolean(TIPOS_RETORNO[tipo]);
export const ehRetornoFiscalizacao = (tipo) =>
  String(tipo || "").trim().startsWith(PREFIXO_RETORNO_FISCALIZACAO);
export const zoonoseDoTipo = (tipo) =>
  String(tipo || "").replace(PREFIXO_RETORNO_FISCALIZACAO, "").trim();

// Colunas @db.Date: o dia informado é o dia gravado (dataDeCalendario) e a
// leitura devolve o mesmo dia no fuso de Brasília (dataLocalDeInstante).
export const ymdParaDateUTC = (ymd) => dataDeCalendario(ymd);
export const dateParaYMD = (data) => dataLocalDeInstante(data) || "";
