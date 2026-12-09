"use client";

// Exportações em Excel do Relatório Geral: uma aba por módulo com registros,
// além das abas de linha do tempo e auditoria (esta última só quando o
// servidor devolveu os dados, isto é, com permissão de exportar auditoria).

import * as XLSX from "xlsx";
import { dataLocalBrDeInstante } from "@/lib/datas/diaLocal";

// Data no dia de Brasília (mesma convenção do sistema).
const dataBr = (v) => dataLocalBrDeInstante(v);

const dataHoraBr = (v) =>
  v ? new Date(v).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "";

const valor = (v) => (v === null || v === undefined ? "" : v);

function aba(linhas, larguras) {
  const ws = XLSX.utils.json_to_sheet(linhas);
  if (larguras) ws["!cols"] = larguras.map((wch) => ({ wch }));
  if (linhas.length > 0) {
    ws["!autofilter"] = {
      ref: XLSX.utils.encode_range({
        s: { r: 0, c: 0 },
        e: { r: linhas.length, c: Object.keys(linhas[0]).length - 1 },
      }),
    };
  }
  return ws;
}

// Cabeçalhos em negrito: o SheetJS não escreve estilo, então o realce fica por
// conta do nome da coluna em CAIXA ALTA e da largura — padrão já usado no sistema.
export function exportarRelatorioExcel(relatorio, auditoria) {
  const { identificacao: p, modulos, linhaDoTempo, resumo } = relatorio;
  const wb = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(
    wb,
    aba(
      [
        { Campo: "Nome completo", Valor: valor(p.nome) },
        { Campo: "CPF", Valor: valor(p.cpf) },
        { Campo: "CNS", Valor: valor(p.cns) },
        { Campo: "Data de nascimento", Valor: dataBr(p.dataNascimento) },
        { Campo: "Sexo", Valor: valor(p.sexo) },
        { Campo: "Nome da mãe", Valor: valor(p.nomeMae) },
        { Campo: "Telefone", Valor: valor(p.telefone) },
        { Campo: "Endereço", Valor: valor(p.endereco) },
        { Campo: "UBS de referência", Valor: valor(p.ubs) },
        { Campo: "Situação cadastral", Valor: valor(p.situacao) },
        { Campo: "Nº da pasta", Valor: valor(p.numeroPasta) },
      ],
      [28, 70],
    ),
    "Identificação",
  );

  XLSX.utils.book_append_sheet(
    wb,
    aba(
      [
        { Módulo: "Regulação — pedidos", Registros: resumo.regulacao },
        { Módulo: "Farmácia Judicial — dispensações", Registros: resumo.farmaciaDispensacoes },
        { Módulo: "Farmácia Judicial — medicamentos", Registros: resumo.farmaciaMedicamentos },
        { Módulo: "Processos Judiciais", Registros: resumo.processos },
        { Módulo: "Bloqueios judiciais", Registros: resumo.bloqueios },
        { Módulo: "Processos Administrativos (Rota)", Registros: resumo.rota },
        { Módulo: "Junta Reguladora — atendimentos", Registros: resumo.junta },
        { Módulo: "CCZ — animais", Registros: resumo.animais },
        { Módulo: "CCZ — acompanhamentos", Registros: resumo.cczRegistros },
      ],
      [40, 12],
    ),
    "Visão Geral",
  );

  if (modulos.REGULACAO) {
    XLSX.utils.book_append_sheet(
      wb,
      aba(
        modulos.REGULACAO.itens.map((i) => ({
          DATA: dataBr(i.data),
          PROCEDIMENTO: valor(i.titulo),
          RISCO: valor(i.classificacaoRisco),
          COTA: valor(i.cota),
          COMPETÊNCIA: valor(i.competencia),
          SITUAÇÃO: valor(i.situacao),
          COMUNICAÇÃO: valor(i.comunicacao),
          LOCAL: valor(i.local),
          MÉDICO: valor(i.medico),
          VALOR: i.valor ?? "",
          LIBERAÇÃO: dataBr(i.dataLiberacao),
        })),
        [12, 40, 12, 12, 12, 18, 14, 18, 30, 12, 12],
      ),
      "Regulação",
    );
  }

  if (modulos.FARMACIA) {
    XLSX.utils.book_append_sheet(
      wb,
      aba(
        modulos.FARMACIA.itens.map((i) => ({
          DATA: dataBr(i.data),
          MEDICAMENTO: valor(i.titulo),
          LOTE: valor(i.subtitulo),
          QUANTIDADE: i.quantidade,
          OBSERVAÇÃO: valor(i.observacao),
        })),
        [12, 40, 18, 12, 40],
      ),
      "Farmácia Dispensações",
    );
    XLSX.utils.book_append_sheet(
      wb,
      aba(
        modulos.FARMACIA.tratamentos.map((t) => ({
          MEDICAMENTO: valor(t.medicamento),
          QTD_PREVISTA_MES: t.qtdPrevista,
          SITUAÇÃO: t.ativo ? "Ativo" : "Inativo",
          DATA: dataBr(t.data),
        })),
        [40, 18, 12, 12],
      ),
      "Farmácia Medicamentos",
    );
  }

  if (modulos.PROCESSOS) {
    XLSX.utils.book_append_sheet(
      wb,
      aba(
        modulos.PROCESSOS.itens.map((i) => ({
          CADASTRO: dataBr(i.data),
          PROCESSO: valor(i.titulo),
          PASTA: valor(i.subtitulo),
          ESPECIALIDADE: valor(i.especialidade),
          PROCEDIMENTO: valor(i.procedimento),
          SITUAÇÃO: valor(i.situacao),
        })),
        [12, 26, 18, 30, 30, 12],
      ),
      "Processos Judiciais",
    );
    const bloqueios = modulos.PROCESSOS.itens.flatMap((i) =>
      i.bloqueios.map((b) => ({
        DATA: dataBr(b.data),
        PROCESSO: valor(i.titulo),
        VALOR: b.valor,
        OBSERVAÇÃO: valor(b.observacao),
      })),
    );
    if (bloqueios.length) {
      XLSX.utils.book_append_sheet(wb, aba(bloqueios, [12, 26, 14, 40]), "Bloqueios");
    }
  }

  if (modulos.ROTA) {
    XLSX.utils.book_append_sheet(
      wb,
      aba(
        modulos.ROTA.itens.map((i) => ({
          CADASTRO: dataBr(i.data),
          PROCESSO: valor(i.titulo),
          PASTA: valor(i.subtitulo),
          DEMANDA: valor(i.demanda),
          DIAGNÓSTICO: valor(i.diagnostico),
          ENTREGA: valor(i.entrega),
          ROTA: valor(i.rota),
          BAIRRO: valor(i.bairro),
        })),
        [12, 26, 18, 16, 40, 12, 8, 24],
      ),
      "Processos Administrativos",
    );
    const insumos = modulos.ROTA.itens.flatMap((i) =>
      i.insumos.map((x) => ({
        PROCESSO: valor(i.titulo),
        INSUMO: valor(x.nome),
        QUANTIDADE: x.quantidade,
      })),
    );
    if (insumos.length) {
      XLSX.utils.book_append_sheet(wb, aba(insumos, [26, 40, 12]), "Insumos da Rota");
    }
  }

  if (modulos.JUNTA) {
    XLSX.utils.book_append_sheet(
      wb,
      aba(
        modulos.JUNTA.itens.map((i) => ({
          DATA: dataBr(i.data),
          SERVIÇO: valor(i.titulo),
          ESPECIALIDADE: valor(i.subtitulo),
          SITUAÇÃO: valor(i.situacao),
          RESPONSÁVEL: valor(i.profissional),
        })),
        [12, 30, 30, 16, 30],
      ),
      "Junta Reguladora",
    );
  }

  if (modulos.CCZ) {
    XLSX.utils.book_append_sheet(
      wb,
      aba(
        modulos.CCZ.itens.map((i) => ({
          ID_CCZ: i.id,
          ANIMAL: valor(i.titulo),
          ESPÉCIE_RAÇA: valor(i.subtitulo),
          SITUAÇÃO: valor(i.situacao),
          CADASTRO: dataBr(i.data),
        })),
        [14, 24, 34, 16, 12],
      ),
      "CCZ Animais",
    );
    const acompanhamentos = modulos.CCZ.itens.flatMap((a) => [
      ...a.procedimentos.map((x) => ({ ANIMAL: valor(a.titulo), TIPO: "Procedimento", REGISTRO: valor(x.tipo), DATA: dataBr(x.data), SITUAÇÃO: valor(x.situacao), DESFECHO: "" })),
      ...a.fiscalizacoes.map((x) => ({ ANIMAL: valor(a.titulo), TIPO: `Fiscalização · ${valor(x.zoonose)}`, REGISTRO: valor(x.zoonose), DATA: dataBr(x.data), SITUAÇÃO: valor(x.situacao), DESFECHO: valor(x.desfecho) })),
      ...a.leishmanioses.map((x) => ({ ANIMAL: valor(a.titulo), TIPO: "Leishmaniose", REGISTRO: "", DATA: dataBr(x.data), SITUAÇÃO: valor(x.situacao), DESFECHO: valor(x.desfecho) })),
      ...a.esporotricose.map((x) => ({ ANIMAL: valor(a.titulo), TIPO: "Esporotricose", REGISTRO: "", DATA: dataBr(x.data), SITUAÇÃO: valor(x.situacao), DESFECHO: valor(x.desfecho) })),
      ...a.fichasGrs.map((x) => ({ ANIMAL: valor(a.titulo), TIPO: "Ficha GRS", REGISTRO: valor(x.doenca), DATA: dataBr(x.data), SITUAÇÃO: "", DESFECHO: "" })),
      ...a.denuncias.map((x) => ({ ANIMAL: valor(a.titulo), TIPO: "Denúncia", REGISTRO: valor(x.tipo), DATA: dataBr(x.data), SITUAÇÃO: valor(x.situacao), DESFECHO: "" })),
    ]);
    if (acompanhamentos.length) {
      XLSX.utils.book_append_sheet(
        wb,
        aba(acompanhamentos, [24, 30, 26, 12, 18, 18]),
        "CCZ Acompanhamentos",
      );
    }
  }

  if (linhaDoTempo?.length) {
    XLSX.utils.book_append_sheet(
      wb,
      aba(
        linhaDoTempo.map((e) => ({
          DATA: dataBr(e.data),
          ORIGEM: valor(e.modulo),
          TIPO_REGISTRO: valor(e.tipoRegistro),
          DESCRIÇÃO: valor(e.descricao),
          SITUAÇÃO: valor(e.situacao),
          DATA_TÉCNICA: e.tipo === "tecnica" ? "sim" : "",
        })),
        [12, 22, 30, 60, 18, 14],
      ),
      "Linha do Tempo",
    );
  }

  if (auditoria?.length) {
    XLSX.utils.book_append_sheet(
      wb,
      aba(
        auditoria.map((a) => ({
          DATA_HORA: dataHoraBr(a.data),
          USUÁRIO: valor(a.usuario),
          MÓDULO: valor(a.modulo),
          FUNCIONALIDADE: valor(a.funcionalidade),
          OPERAÇÃO: valor(a.acao),
          REGISTRO: valor(a.registro),
          DESCRIÇÃO: valor(a.descricao),
          RESULTADO: a.detalhes?.resultado || a.detalhes?.result || "",
          JUSTIFICATIVA: a.detalhes?.justificativa || "",
        })),
        [18, 30, 18, 24, 14, 18, 50, 14, 40],
      ),
      "Auditoria",
    );
  }

  const nome = `Relatorio_Geral_${String(p.nome || "pessoa")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "_")}.xlsx`;
  XLSX.writeFile(wb, nome);
  return nome;
}

// Exportação exclusiva da auditoria (mesmas colunas do item 8 do pedido).
export function exportarAuditoriaExcel(auditoria, pessoa) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    aba(
      auditoria.map((a) => ({
        DATA_HORA: dataHoraBr(a.data),
        USUÁRIO: valor(a.usuario),
        MÓDULO: valor(a.modulo),
        FUNCIONALIDADE: valor(a.funcionalidade),
        OPERAÇÃO: valor(a.acao),
        REGISTRO_AFETADO: valor(a.descricao),
        IDENTIFICADOR: valor(a.registro),
        VALORES_ANTERIORES: a.detalhes?.antes || a.detalhes?.valorAnterior || "",
        VALORES_POSTERIORES: a.detalhes?.depois || a.detalhes?.valorNovo || "",
        RESULTADO: a.detalhes?.resultado || a.detalhes?.result || "",
        JUSTIFICATIVA: a.detalhes?.justificativa || "",
      })),
      [18, 30, 18, 24, 14, 50, 18, 40, 40, 14, 40],
    ),
    "Auditoria",
  );
  const nome = `Auditoria_${String(pessoa || "pessoa")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "_")}.xlsx`;
  XLSX.writeFile(wb, nome);
  return nome;
}
