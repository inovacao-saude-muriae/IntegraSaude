"use client";

// ═══════════════════════════════════════════════════════════════════════════
// PACIENTES — Importar Excel (.xlsx / .csv)
//
// A planilha é lida AQUI, no navegador autorizado: nada é enviado a serviços
// externos de IA e nenhum arquivo é gravado em diretório público. Só as linhas
// já normalizadas vão ao servidor, que classifica e grava apenas os novos na
// Pessoa Central (`pessoa` + `pessoa_endereco`).
//
// Colunas reconhecidas (sem diferenciar maiúsculas, acentos ou espaços):
//   Nome Completo · CNS · Telefone · Rua · Número · Bairro · Nascimento ·
//   Nome da Mãe · CPF · Complemento
//
// O modal é renderizado em PORTAL no <body>: fora da árvore do card, onde
// nenhum container/overflow pode limitar o `position: fixed`.
// ═══════════════════════════════════════════════════════════════════════════

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { FileDown, Upload, X } from "lucide-react";
import * as XLSX from "xlsx";
import {
  analisarImportacaoPessoas,
  importarPessoas,
} from "./pessoasImportacao";
import styles from "@/components/importacao/importacaoModal.module.css";

/** Remove acentos, pontuação e caixa para comparar títulos de coluna. */
const chave = (v) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const CAMPOS = [
  { campo: "nomeCompleto", apelidos: ["nomecompleto", "nome", "nomepaciente", "paciente"] },
  { campo: "cns", apelidos: ["cns", "cartaosns", "cartaonacionaldesaude", "cartaoSUS".toLowerCase()] },
  { campo: "telefone", apelidos: ["telefone", "celular", "fone", "contato"] },
  { campo: "logradouro", apelidos: ["rua", "logradouro", "endereco"] },
  { campo: "numero", apelidos: ["numero", "num", "n"] },
  { campo: "bairro", apelidos: ["bairro"] },
  {
    campo: "dataNascimento",
    apelidos: [
      "nascimento",
      "datadenascimento",
      "datanascimento",
      "dtnascimento",
      "dtnasc",
      "datanasc",
      "birthdate",
    ],
  },
  { campo: "nomeMae", apelidos: ["nomedamae", "mae", "nomemae"] },
  { campo: "cpf", apelidos: ["cpf"] },
  { campo: "complemento", apelidos: ["complemento"] },
  // UBS de referência: vai para o vínculo com `regula_ubs` pelo nome.
  {
    campo: "ubs",
    apelidos: ["ubs", "ubsreferencia", "ubsdereferencia", "unidadedesaude", "unidadebasica", "unidadesaude"],
  },
];

/** Descobre a coluna de cada campo, aceitando variações de escrita. */
function mapearColunas(cabecalho) {
  const chaves = cabecalho.map(chave);
  const mapa = {};
  for (const { campo, apelidos } of CAMPOS) {
    const indice = chaves.findIndex((c) => apelidos.includes(c));
    mapa[campo] = indice;
  }
  return mapa;
}

/** Célula → texto, preservando zeros à esquerda de CPF/CNS/número. */
function texto(valor) {
  if (valor === null || valor === undefined) return "";
  if (valor instanceof Date) return valor.toISOString().slice(0, 10);
  return String(valor).trim();
}

export default function ImportarPacientesModal({ onFechar, onImportado }) {
  const [montado] = useState(() => typeof document !== "undefined");
  const [nomeArquivo, setNomeArquivo] = useState("");
  const [previa, setPrevia] = useState(null);
  const [erro, setErro] = useState("");
  const [processando, setProcessando] = useState(false);
  const [resultado, setResultado] = useState(null);

  useEffect(() => {
    const overflowAnterior = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const aoTeclar = (e) => {
      if (e.key === "Escape") onFechar?.();
    };
    document.addEventListener("keydown", aoTeclar);
    return () => {
      document.body.style.overflow = overflowAnterior;
      document.removeEventListener("keydown", aoTeclar);
    };
  }, [onFechar]);

  const lerArquivo = async (arquivo) => {
    setErro("");
    setPrevia(null);
    setResultado(null);
    setNomeArquivo(arquivo.name);
    try {
      const buffer = await arquivo.arrayBuffer();
      // raw: false preserva o texto da célula (zeros à esquerda de CPF/CNS).
      const livro = XLSX.read(buffer, { type: "array", cellDates: true });
      const folha = livro.Sheets[livro.SheetNames[0]];
      const linhas = XLSX.utils.sheet_to_json(folha, {
        header: 1,
        blankrows: false,
        raw: false,
        dateNF: "dd/mm/yyyy",
      });
      if (!linhas.length) {
        setErro("A planilha está vazia.");
        return;
      }
      const mapa = mapearColunas(linhas[0]);
      // Somente o CPF é obrigatório: sem essa coluna não há como identificar.
      if (mapa.cpf < 0) {
        setErro("Não foi possível localizar a coluna 'CPF' na primeira linha da planilha.");
        return;
      }

      const registros = [];
      for (let i = 1; i < linhas.length; i += 1) {
        const linha = linhas[i] || [];
        const ler = (campo) => (mapa[campo] >= 0 ? texto(linha[mapa[campo]]) : "");
        const registro = {
          linha: i + 1,
          nomeCompleto: ler("nomeCompleto"),
          cns: ler("cns"),
          telefone: ler("telefone"),
          logradouro: ler("logradouro"),
          numero: ler("numero"),
          bairro: ler("bairro"),
          dataNascimento: ler("dataNascimento"),
          nomeMae: ler("nomeMae"),
          cpf: ler("cpf"),
          complemento: ler("complemento"),
          ubs: ler("ubs"),
        };
        const vazio = Object.entries(registro).every(([k, v]) => k === "linha" || !v);
        if (vazio) continue;
        registros.push(registro);
      }

      if (!registros.length) {
        setErro("Nenhuma linha com dados foi encontrada na planilha.");
        return;
      }

      setProcessando(true);
      const r = await analisarImportacaoPessoas(registros);
      setProcessando(false);
      if (!r?.success) {
        setErro(r?.error || "Não foi possível analisar a planilha.");
        return;
      }
      setPrevia({ registros: r.registros, resumo: r.resumo, enviadas: registros });
    } catch (e) {
      setProcessando(false);
      setErro("Arquivo inválido. Envie uma planilha .xlsx ou .csv.");
      console.error(e);
    }
  };

  const aptos = previa ? previa.resumo.novos + previa.resumo.repetidos : 0;

  const confirmar = async () => {
    if (!previa) return;
    setProcessando(true);
    setErro("");
    const r = await importarPessoas(previa.enviadas);
    setProcessando(false);
    if (!r?.success) {
      setErro(r?.error || "Não foi possível concluir a importação.");
      return;
    }
    setResultado(r);
    setPrevia(null);
    if (onImportado) onImportado();
  };

  const baixarInconsistencias = () => {
    if (!previa) return;
    const pendentes = previa.registros.filter((r) => r.situacao !== "NOVO");
    if (!pendentes.length) return;
    const dados = pendentes.map((r) => ({
      Linha: r.linha,
      Nome: r.nomeCompleto || "—",
      CPF: r.cpfMascarado,
      CNS: r.cnsMascarado,
      Situação: r.situacao,
      Motivo: r.detalhe || "—",
    }));
    const planilha = XLSX.utils.json_to_sheet(dados);
    const livro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(livro, planilha, "Inconsistencias");
    XLSX.writeFile(livro, "Inconsistencias_Importacao_Pacientes.xlsx");
  };

  const classeSituacao = (situacao) =>
    situacao === "NOVO" || situacao === "REVISAO_REPETIDO"
      ? styles.sitNovo
      : situacao === "EXISTENTE"
        ? styles.sitExistente
        : situacao === "DUPLICADO"
          ? styles.sitDuplicado
          : styles.sitInvalido;

  if (!montado) return null;

  return createPortal(
    <div
      className={styles.overlay}
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onFechar?.();
      }}
    >
      <div
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="titulo-importar-pacientes"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className={styles.topo}>
          <div>
            <h3 className={styles.titulo} id="titulo-importar-pacientes">
              Importar Excel, Pacientes
            </h3>
            <p className={styles.subtitulo}>
              O arquivo é lido neste ambiente; nada é enviado a serviços externos.
            </p>
          </div>
          <button
            type="button"
            className={styles.btnFechar}
            onClick={onFechar}
            title="Fechar"
            aria-label="Fechar"
          >
            <X size={18} />
          </button>
        </div>

        <div className={styles.corpo}>
          <p className={styles.texto}>
            Selecione uma planilha <strong>.xlsx</strong> ou <strong>.csv</strong>.
            A primeira linha deve conter os títulos das colunas. Somente o{" "}
            <strong>CPF</strong> é obrigatório; os demais campos podem ficar vazios:
          </p>
          <ul className={styles.colunas}>
            <li><strong>Nome Completo</strong></li>
            <li><strong>CNS</strong></li>
            <li><strong>Telefone</strong></li>
            <li><strong>Rua</strong></li>
            <li><strong>Número</strong></li>
            <li><strong>Bairro</strong></li>
            <li><strong>Nascimento</strong></li>
            <li><strong>Nome da Mãe</strong></li>
            <li><strong>CPF</strong></li>
            <li><strong>Complemento</strong></li>
            <li><strong>UBS</strong> (UBS de referência, pelo nome)</li>
          </ul>

          {erro && <div className={styles.avisoErro}>{erro}</div>}

          {!resultado && (
            <label className={styles.arquivoLinha}>
              <Upload size={16} />
              <span className={styles.arquivoNome}>
                {nomeArquivo || "Selecionar arquivo..."}
              </span>
              <input
                type="file"
                accept=".xlsx,.csv"
                onChange={(e) => {
                  const arquivo = e.target.files?.[0];
                  if (arquivo) lerArquivo(arquivo);
                }}
              />
            </label>
          )}

          {processando && <p className={styles.texto}>Processando...</p>}

          {previa && !resultado && (
            <>
              <div className={styles.resumo}>
                <div>
                  <span>Encontrados</span>
                  <strong>{previa.resumo.total}</strong>
                </div>
                <div>
                  <span>Novos</span>
                  <strong className={styles.numNovo}>{previa.resumo.novos}</strong>
                </div>
                <div>
                  <span>Já cadastrados</span>
                  <strong className={styles.numExistente}>{previa.resumo.existentes}</strong>
                </div>
                <div>
                  <span>Revisão</span>
                  <strong className={styles.numInvalido}>
                    {previa.resumo.revisao + previa.resumo.conflitos}
                  </strong>
                </div>
                <div>
                  <span>CPF inválido</span>
                  <strong className={styles.numInvalido}>{previa.resumo.cpfInvalido}</strong>
                </div>
                <div>
                  <span>CPF duplicado</span>
                  <strong className={styles.numDuplicado}>{previa.resumo.repetidos}</strong>
                </div>
                <div>
                  <span>Inválidos</span>
                  <strong className={styles.numInvalido}>{previa.resumo.invalidos}</strong>
                </div>
              </div>

              <p className={styles.texto}>
                CPF inválido: <strong>{previa.resumo.cpfInvalido}</strong> · CNS inválido:{" "}
                <strong>{previa.resumo.cnsInvalido}</strong> · Repetidos no arquivo:{" "}
                <strong>{previa.resumo.repetidos}</strong> · Aptos:{" "}
                <strong>{previa.resumo.aptos}</strong>
              </p>

              <div className={styles.tabelaWrapper}>
                <table className={styles.tabela}>
                  <thead>
                    <tr>
                      <th>Linha</th>
                      <th>Nome</th>
                      <th>CPF</th>
                      <th>CNS</th>
                      <th>Nascimento</th>
                      <th>UBS</th>
                      <th>Situação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previa.registros.map((r) => (
                      <tr key={r.linha}>
                        <td>{r.linha}</td>
                        <td>{r.nomeCompleto || "—"}</td>
                        <td>{r.cpfMascarado}</td>
                        <td>{r.cnsMascarado}</td>
                        <td>{r.dataNascimento ? r.dataNascimento.split("-").reverse().join("/") : "—"}</td>
                        <td>{r.ubs ? `${r.ubs}${r.ubsReferenciaId ? "" : " (não localizada)"}` : "—"}</td>
                        <td>
                          <span className={classeSituacao(r.situacao)}>{r.situacao}</span>
                          {r.detalhe && <small className={styles.detalhe}>{r.detalhe}</small>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {resultado && (
            <div className={styles.avisoSucesso}>
              <strong>Importação concluída.</strong>
              <span>
                {resultado.inseridos} paciente(s) cadastrado(s).{" "}
                {resultado.resumo.existentes} já existia(m),{" "}
                {resultado.resumo.repetidos} repetido(s) no arquivo,{" "}
                {resultado.resumo.revisao} para revisão e{" "}
                {resultado.resumo.invalidos} inválido(s) não foram gravados.
              </span>
            </div>
          )}
        </div>

        <div className={styles.rodape}>
          {previa && previa.registros.some((r) => r.situacao !== "NOVO") && (
            <button type="button" className={styles.btnGhost} onClick={baixarInconsistencias}>
              <FileDown size={16} /> Relatório de inconsistências
            </button>
          )}
          <button type="button" className={styles.btnGhost} onClick={onFechar}>
            {resultado ? "Fechar" : "Cancelar"}
          </button>
          {!resultado && (
            <button
              type="button"
              className={styles.btnPrimario}
              onClick={confirmar}
              disabled={processando || !previa || aptos === 0}
            >
              <FileDown size={16} /> Confirmar Importação
              {aptos > 0 ? ` (${aptos})` : ""}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
