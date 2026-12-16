// ═══════════════════════════════════════════════════════════════════════════
// Teste do núcleo de leitura de planilhas (src/lib/excel/planilha.js).
// Não usa banco nem navegador: roda com `node scripts/testes/lib-excel.mjs`.
// ═══════════════════════════════════════════════════════════════════════════

import * as XLSX from "xlsx";
import {
  chaveCabecalho,
  texto,
  numero,
  lerPlanilha,
  mapearColunas,
  leitorDeLinha,
  primeiraColunaAusente,
} from "../../src/lib/excel/planilha.js";

let ok = 0;
let falhas = 0;
const marcar = (nome, condicao, detalhe = "") => {
  if (condicao) {
    ok += 1;
    console.log(`  OK   ${nome}`);
  } else {
    falhas += 1;
    console.log(`  FALHA ${nome}${detalhe ? ` → ${detalhe}` : ""}`);
  }
};

const igual = (nome, recebido, esperado) =>
  marcar(nome, JSON.stringify(recebido) === JSON.stringify(esperado), `recebido ${JSON.stringify(recebido)}, esperado ${JSON.stringify(esperado)}`);

// ── chaveCabecalho ────────────────────────────────────────────────────────
console.log("\nchaveCabecalho");
igual("remove acento, caixa, espaço e pontuação", chaveCabecalho("Nome do Profissional"), "nomedoprofissional");
igual("aceita underline e acento", chaveCabecalho("DT_NASCIMENTO"), "dtnascimento");
igual("acentos portugueses", chaveCabecalho("Especialidade/Observação Cadastral"), "especialidadeobservacaocadastral");
igual("vazio", chaveCabecalho(null), "");

// ── texto ─────────────────────────────────────────────────────────────────
console.log("\ntexto");
igual("número vira texto", texto(123), "123");
igual("preserva zeros à esquerda", texto("00123456789"), "00123456789");
igual("espaço nas pontas sai", texto("  NOME  "), "NOME");
igual("null/undefined", [texto(null), texto(undefined)], ["", ""]);
igual("Date vira AAAA-MM-DD em UTC", texto(new Date(Date.UTC(1985, 2, 10))), "1985-03-10");
igual("Date inválida", texto(new Date("x")), "");

// ── numero ────────────────────────────────────────────────────────────────
console.log("\nnumero");
igual("ponto é decimal", numero("12.58"), 12.58);
igual("vírgula é decimal", numero("12,58"), 12.58);
igual("inteiro", numero("42"), 42);
igual("vazio é NaN", Number.isNaN(numero("")), true);
igual("texto inválido é NaN", Number.isNaN(numero("abc")), true);

// ── lerPlanilha + mapearColunas + leitorDeLinha ───────────────────────────
console.log("\nlerPlanilha / mapearColunas / leitorDeLinha");

const montar = (linhas) => {
  // Datas viram serial antes de montar: com `cellDates` na leitura elas voltam
  // como data real, que é o caso da importação de Pacientes.
  const ajustadas = linhas.map((linha, i) =>
    i === 0
      ? linha
      : linha.map((v) =>
          v instanceof Date ? (v.getTime() - Date.UTC(1899, 11, 30)) / 86400000 : v,
        ),
  );
  const folha = XLSX.utils.aoa_to_sheet(ajustadas);
  // Formato de data na coluna B, como numa planilha real.
  for (let i = 1; i < linhas.length; i += 1) {
    if (linhas[i][1] instanceof Date && folha[`B${i + 1}`]) folha[`B${i + 1}`].z = "dd/mm/yyyy";
  }
  const livro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(livro, folha, "Planilha1");
  return XLSX.write(livro, { type: "array", bookType: "xlsx" });
};

const arquivo = montar([
  ["CNES", "Nome da Unidade"],
  ["1234567", "UBS CENTRO"],
  ["", ""],
  ["7654321", "UBS JARDIM"],
]);
const { cabecalho, linhas } = await lerPlanilha(arquivo, { validar: false });
igual("cabeçalho é a primeira linha", cabecalho, ["CNES", "Nome da Unidade"]);
igual("linha de dados é preservada (inclusive vazia entre preenchidas)", linhas.length, 3);

const mapa = mapearColunas(cabecalho, [
  { campo: "cnes", apelidos: ["cnes"] },
  { campo: "nome", apelidos: ["nome", "nomeunidade", "nomefantasia"] },
], { buscaParcial: true });
igual("coluna exata", mapa.cnes, 0);
igual("coluna por apelido parcial", mapa.nome, 1);

const ler = leitorDeLinha(linhas[0], mapa);
igual("leitor devolve valor", [ler("cnes"), ler("nome")], ["1234567", "UBS CENTRO"]);
igual("campo ausente devolve vazio", ler("inexistente"), "");

const mapaSemColuna = mapearColunas(["CPF"], [{ campo: "nome", apelidos: ["nome"] }]);
igual("campo ausente fica -1", mapaSemColuna.nome, -1);
igual("primeira coluna ausente", primeiraColunaAusente(mapaSemColuna, ["nome"]), "nome");
igual("nenhuma ausente", primeiraColunaAusente(mapa, ["cnes", "nome"]), null);

// Planilha vazia
const vazia = await lerPlanilha(montar([]), { validar: false });
igual("planilha vazia", [vazia.cabecalho, vazia.linhas], [[], []]);

// cellDates: data real do Excel é convertida pelo próprio SheetJS.
// Com `raw: false` o resultado é o TEXTO formatado (ex.: "10/03/1985"), que é o
// que a importação de Pacientes consome hoje.
const comData = montar([["CPF", "Nascimento"], ["123", new Date(Date.UTC(1985, 2, 10))]]);
const comTexto = await lerPlanilha(comData, { validar: false,  cellDates: true, dateNF: "dd/mm/yyyy" });
const bruto = await lerPlanilha(comData, { validar: false,  raw: true });
marcar(
  "raw: true devolve o serial da data (sem formatar)",
  Number(bruto.linhas[0][1]) === 31116,
  String(bruto.linhas[0][1]),
);
igual(
  "raw: false devolve o texto da data",
  String(comTexto.linhas[0][1]),
  "10/03/1985",
);

// CSV
const csv = new TextEncoder().encode("CNES,Nome\n123,UBS A\n");
const doCsv = await lerPlanilha(csv.buffer, { validar: false });
igual("CSV é lido", [doCsv.cabecalho, doCsv.linhas.length], [["CNES", "Nome"], 1]);

console.log(`\n${ok} OK / ${falhas} FALHA\n`);
process.exit(falhas === 0 ? 0 : 1);
