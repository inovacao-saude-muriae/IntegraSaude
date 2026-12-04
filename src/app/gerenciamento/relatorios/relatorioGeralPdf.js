"use client";

// PDF do Relatório Geral da pessoa: reaproveita o template institucional do CCZ
// (cabeçalho, logomarca e rodapé) e desenha a identificação, o resumo, a linha
// do tempo e o detalhamento de cada módulo que veio do servidor.
// Só recebe dados já autorizados pelo backend.

import autoTable from "jspdf-autotable";
import {
  criarDocumentoCcz,
  formatarData,
  formatarDataHora,
  nomeArquivo,
  salvarPdf,
} from "@/app/ccz/documentoCcz";

const NOME_MODULO = {
  REGULACAO: "Regulação",
  FARMACIA: "Farmácia Judicial",
  PROCESSOS: "Processos Judiciais",
  ROTA: "Processos Administrativos (Rota)",
  JUNTA: "Junta Reguladora",
  CCZ: "CCZ",
};

const valor = (v) => (v === null || v === undefined || v === "" ? "—" : String(v));

const moeda = (v) =>
  v === null || v === undefined
    ? "—"
    : Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const estiloTabela = {
  styles: { fontSize: 7.5, cellPadding: 1.6, textColor: [31, 42, 55], lineColor: [226, 232, 240] },
  headStyles: { fillColor: [10, 38, 57], textColor: [255, 255, 255], fontSize: 7.5, fontStyle: "bold" },
  alternateRowStyles: { fillColor: [248, 250, 252] },
  margin: { left: 15, right: 15 },
};

function secao(api, titulo) {
  const { doc } = api;
  api.novaPagina(14);
  api.y += 2;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(10, 38, 57);
  doc.text(titulo.toUpperCase(), api.margemX, api.y);
  api.y += 1.6;
  doc.setDrawColor(10, 38, 57);
  doc.setLineWidth(0.25);
  doc.line(api.margemX, api.y, api.margemX + api.largura, api.y);
  api.y += 4;
}

function tabela(api, colunas, linhas) {
  if (!linhas.length) return;
  autoTable(api.doc, {
    ...estiloTabela,
    startY: api.y,
    head: [colunas],
    body: linhas,
  });
  api.y = api.doc.lastAutoTable.finalY + 6;
}

export async function gerarPdfRelatorioGeral(relatorio) {
  const { identificacao: p, resumo, modulos, linhaDoTempo } = relatorio;

  const api = criarDocumentoCcz({
    titulo: "RELATÓRIO GERAL DA PESSOA",
    subtitulo: p.nome,
    identificacao: `CPF ${p.cpf}${p.cns ? ` · CNS ${p.cns}` : ""}`,
    nota:
      "Documento de uso interno. Reúne informações dos módulos do IntegraSaúde " +
      "aos quais o usuário emissor tem autorização. Dados pessoais protegidos pela LGPD.",
    rodape:
      "IntegraSaúde · Secretaria Municipal de Saúde · Prefeitura Municipal de Muriaé/MG",
  });
  const { doc } = api;

  // ── Identificação ──────────────────────────────────────────────────────
  secao(api, "1. Identificação");
  const linhasIdent = [
    ["Nome completo", valor(p.nome), "CPF", valor(p.cpf)],
    ["CNS", valor(p.cns), "Nascimento", formatarData(p.dataNascimento)],
    ["Sexo", valor(p.sexo), "Situação cadastral", valor(p.situacao)],
    ["Nome da mãe", valor(p.nomeMae), "Telefone", valor(p.telefone)],
    ["UBS de referência", valor(p.ubs), "Nº da pasta", valor(p.numeroPasta)],
    ["Endereço", valor(p.endereco), "", ""],
  ];
  autoTable(doc, {
    ...estiloTabela,
    startY: api.y,
    body: linhasIdent,
    columnStyles: {
      0: { fontStyle: "bold", cellWidth: 34, textColor: [102, 112, 133] },
      1: { cellWidth: 55 },
      2: { fontStyle: "bold", cellWidth: 34, textColor: [102, 112, 133] },
      3: { cellWidth: 57 },
    },
  });
  api.y = doc.lastAutoTable.finalY + 6;

  // ── Visão geral ────────────────────────────────────────────────────────
  secao(api, "2. Visão geral");
  autoTable(doc, {
    ...estiloTabela,
    startY: api.y,
    head: [["Módulo", "Registros"]],
    body: [
      ["Regulação — pedidos", String(resumo.regulacao)],
      ["Farmácia Judicial — dispensações", String(resumo.farmaciaDispensacoes)],
      ["Farmácia Judicial — medicamentos vinculados", String(resumo.farmaciaMedicamentos)],
      ["Processos Judiciais", String(resumo.processos)],
      ["Bloqueios judiciais", String(resumo.bloqueios)],
      ["Processos Administrativos (Rota)", String(resumo.rota)],
      ["Junta Reguladora — atendimentos", String(resumo.junta)],
      ["CCZ — animais vinculados", String(resumo.animais)],
      ["CCZ — registros de acompanhamento", String(resumo.cczRegistros)],
    ],
    columnStyles: { 0: { cellWidth: 120 }, 1: { halign: "right", cellWidth: 60 } },
  });
  api.y = doc.lastAutoTable.finalY + 6;

  if (relatorio.restritos?.length) {
    api.novaPagina(10);
    doc.setFont("helvetica", "italic");
    doc.setFontSize(7.5);
    doc.setTextColor(180, 83, 9);
    doc.text(
      `Módulos não incluídos por falta de permissão: ${relatorio.restritos
        .map((m) => NOME_MODULO[m] || m)
        .join(", ")}.`,
      api.margemX,
      api.y,
    );
    api.y += 6;
  }

  // ── Detalhamento por módulo ────────────────────────────────────────────
  let numero = 3;
  const reg = modulos.REGULACAO;
  if (reg) {
    secao(api, `${numero++}. Regulação`);
    tabela(
      api,
      ["Data", "Procedimento", "Risco", "Cota", "Situação", "Valor"],
      reg.itens.map((i) => [
        formatarData(i.data),
        valor(i.titulo),
        valor(i.classificacaoRisco),
        valor(i.cota),
        valor(i.situacao),
        moeda(i.valor),
      ]),
    );
  }

  const far = modulos.FARMACIA;
  if (far) {
    secao(api, `${numero++}. Farmácia Judicial`);
    tabela(
      api,
      ["Data", "Medicamento", "Lote", "Quantidade"],
      far.itens.map((i) => [
        formatarData(i.data),
        valor(i.titulo),
        valor(i.subtitulo),
        String(i.quantidade),
      ]),
    );
    if (far.tratamentos.length) {
      tabela(
        api,
        ["Medicamento vinculado", "Quantidade prevista/mês", "Situação"],
        far.tratamentos.map((t) => [valor(t.medicamento), String(t.qtdPrevista), t.ativo ? "Ativo" : "Inativo"]),
      );
    }
  }

  const pro = modulos.PROCESSOS;
  if (pro) {
    secao(api, `${numero++}. Processos Judiciais`);
    tabela(
      api,
      ["Cadastro", "Processo", "Pasta", "Especialidade", "Situação"],
      pro.itens.map((i) => [
        formatarData(i.data),
        valor(i.titulo),
        valor(i.subtitulo),
        valor(i.especialidade),
        valor(i.situacao),
      ]),
    );
    const bloqueios = pro.itens.flatMap((i) =>
      i.bloqueios.map((b) => [formatarData(b.data), i.titulo, moeda(b.valor), valor(b.observacao)]),
    );
    if (bloqueios.length) {
      tabela(api, ["Data do bloqueio", "Processo", "Valor", "Observação"], bloqueios);
    }
  }

  const rot = modulos.ROTA;
  if (rot) {
    secao(api, `${numero++}. Processos Administrativos (Rota)`);
    tabela(
      api,
      ["Cadastro", "Processo", "Pasta", "Demanda", "Entrega", "Rota", "Bairro"],
      rot.itens.map((i) => [
        formatarData(i.data),
        valor(i.titulo),
        valor(i.subtitulo),
        valor(i.demanda),
        valor(i.entrega),
        valor(i.rota),
        valor(i.bairro),
      ]),
    );
  }

  const jun = modulos.JUNTA;
  if (jun) {
    secao(api, `${numero++}. Junta Reguladora`);
    tabela(
      api,
      ["Data", "Serviço", "Especialidade", "Situação", "Responsável"],
      jun.itens.map((i) => [
        formatarData(i.data),
        valor(i.titulo),
        valor(i.subtitulo),
        valor(i.situacao),
        valor(i.profissional),
      ]),
    );
  }

  const ccz = modulos.CCZ;
  if (ccz) {
    secao(api, `${numero++}. CCZ — animais vinculados`);
    tabela(
      api,
      ["ID", "Animal", "Espécie / raça", "Situação", "Cadastro"],
      ccz.itens.map((i) => [
        i.id,
        valor(i.titulo),
        valor(i.subtitulo),
        valor(i.situacao),
        formatarData(i.data),
      ]),
    );
    const acompanhamentos = ccz.itens.flatMap((a) => [
      ...a.procedimentos.map((x) => [formatarData(x.data), a.titulo, "Procedimento", valor(x.tipo), valor(x.situacao)]),
      ...a.fiscalizacoes.map((x) => [formatarData(x.data), a.titulo, `Fiscalização · ${valor(x.zoonose)}`, valor(x.situacao), valor(x.desfecho)]),
      ...a.leishmanioses.map((x) => [formatarData(x.data), a.titulo, "Leishmaniose", valor(x.situacao), valor(x.desfecho)]),
      ...a.esporotricose.map((x) => [formatarData(x.data), a.titulo, "Esporotricose", valor(x.situacao), valor(x.desfecho)]),
      ...a.fichasGrs.map((x) => [formatarData(x.data), a.titulo, "Ficha GRS", valor(x.doenca), ""]),
      ...a.denuncias.map((x) => [formatarData(x.data), a.titulo, "Denúncia", valor(x.situacao), valor(x.tipo)]),
    ]);
    if (acompanhamentos.length) {
      tabela(api, ["Data", "Animal", "Tipo", "Situação", "Desfecho / detalhe"], acompanhamentos);
    }
  }

  // ── Linha do tempo ─────────────────────────────────────────────────────
  if (linhaDoTempo?.length) {
    secao(api, `${numero++}. Linha do tempo`);
    tabela(
      api,
      ["Data", "Origem", "Tipo de registro", "Descrição", "Situação"],
      linhaDoTempo
        .slice(0, 120)
        .map((e) => [
          `${formatarData(e.data)}${e.tipo === "tecnica" ? " (gravação)" : ""}`,
          valor(e.modulo),
          valor(e.tipoRegistro),
          valor(e.descricao),
          valor(e.situacao),
        ]),
    );
  }

  // Rodapé com data de emissão.
  const paginas = doc.internal.getNumberOfPages();
  for (let i = 1; i <= paginas; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(102, 112, 133);
    doc.text(
      `Emitido em ${formatarDataHora(new Date())} · página ${i} de ${paginas}`,
      api.margemX,
      doc.internal.pageSize.getHeight() - 12,
    );
  }

  return salvarPdf(doc, nomeArquivo("relatorio-geral", p.nome, p.cpf));
}
