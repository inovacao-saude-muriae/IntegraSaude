// ═══════════════════════════════════════════════════════════════════════════
// EXPORTAÇÃO EXCEL — ROTA (Processos Administrativos)
//
// Duas abas: "Registros de Rota" (uma linha por registro) e "Insumos
// Vinculados" (uma linha por insumo). A correspondência entre as abas usa o
// identificador interno do registro, exibido como "ID do Registro".
// ═══════════════════════════════════════════════════════════════════════════

import * as XLSX from "xlsx";

const ROTULO_DEMANDA = { ADMINISTRATIVO: "Administrativo", JUDICIAL: "Judicial" };

// Texto para CPF, processo e pasta: preserva zeros à esquerda.
const texto = (v) => (v === null || v === undefined ? "" : String(v));

const larguras = (linhas) =>
  linhas.map((l) => ({ wch: Math.min(60, Math.max(12, l)) }));

export function gerarExcelRota({ registros = [], insumos = [] }) {
  const abaRegistros = registros.map((r) => ({
    "ID do Registro": r.id,
    "Nome do Paciente": texto(r.pacienteNome),
    CPF: texto(r.cpf),
    "Número do Processo": texto(r.numeroProcesso),
    "Número da Pasta": texto(r.numeroPasta),
    Demanda: ROTULO_DEMANDA[r.demanda] || texto(r.demanda),
    Diagnóstico: texto(r.diagnostico),
    "Entrega (dias úteis)": Number(r.entregaDias) || "",
    Rota: texto(r.rota),
    Bairro: texto(r.bairro),
    "Quantidade de Insumos": Number(r.totalInsumos) || 0,
    "Data de Cadastro": texto(r.dataCadastro),
    "Data da Última Atualização": texto(r.dataAtualizacao),
  }));

  const abaInsumos = insumos.map((i) => ({
    "ID do Registro": i.rotaId,
    "Nome do Paciente": texto(i.pacienteNome),
    CPF: texto(i.cpf),
    "Número do Processo": texto(i.numeroProcesso),
    "Número da Pasta": texto(i.numeroPasta),
    Demanda: ROTULO_DEMANDA[i.demanda] || texto(i.demanda),
    Rota: texto(i.rota),
    Bairro: texto(i.bairro),
    "Nome do Insumo": texto(i.insumoNome),
    Quantidade: Number(i.quantidade) || 0,
  }));

  const wsRegistros = XLSX.utils.json_to_sheet(abaRegistros);
  const wsInsumos = XLSX.utils.json_to_sheet(abaInsumos);

  wsRegistros["!cols"] = larguras([10, 34, 14, 24, 18, 14, 44, 18, 8, 26, 18, 18, 22]);
  wsInsumos["!cols"] = larguras([10, 34, 14, 24, 18, 14, 8, 26, 30, 12]);

  // Filtros automáticos nos cabeçalhos das duas abas.
  if (abaRegistros.length) {
    wsRegistros["!autofilter"] = {
      ref: XLSX.utils.encode_range({
        s: { r: 0, c: 0 },
        e: { r: abaRegistros.length, c: 12 },
      }),
    };
  }
  if (abaInsumos.length) {
    wsInsumos["!autofilter"] = {
      ref: XLSX.utils.encode_range({
        s: { r: 0, c: 0 },
        e: { r: abaInsumos.length, c: 9 },
      }),
    };
  }

  const livro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(livro, wsRegistros, "Registros de Rota");
  XLSX.utils.book_append_sheet(livro, wsInsumos, "Insumos Vinculados");

  XLSX.writeFile(livro, "Rotas_Processos_Administrativos.xlsx", {
    bookType: "xlsx",
    compression: true,
  });
}
