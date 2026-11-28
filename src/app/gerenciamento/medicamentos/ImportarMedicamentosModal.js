"use client";

// ═══════════════════════════════════════════════════════════════════════════
// MEDICAMENTOS — Importar Excel (.xlsx / .csv)
//
// Colunas: Medicamento · Concentração · Tipo · Data do cadastro
//          (+ Volume do Frasco (mL), OPCIONAL quando a planilha já trouxer)
//
// A planilha é lida neste ambiente: nada é enviado a serviços externos.
// Renderizado em PORTAL no <body>, acima do sidebar e do cabeçalho.
// ═══════════════════════════════════════════════════════════════════════════

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { FileDown, Upload, X } from "lucide-react";
import * as XLSX from "xlsx";
import {
  analisarImportacaoMedicamentos,
  importarMedicamentos,
} from "./medicamentosImportacao";
import styles from "./ImportarMedicamentosModal.module.css";

const chave = (v) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const CAMPOS = [
  { campo: "nome", apelidos: ["medicamento", "nomemedicamento", "nomedomedicamento", "nome", "produto"] },
  { campo: "concentracao", apelidos: ["concentracao", "dosagem", "concentracaodosagem"] },
  { campo: "tipo", apelidos: ["tipo", "tipomedicamento", "formafarmaceutica", "apresentacao"] },
  { campo: "dataCadastro", apelidos: ["datadocadastro", "datacadastro", "datadecadastro", "data"] },
  // Coluna opcional: se existir, o volume do frasco já entra preenchido.
  { campo: "volumeFrascoMl", apelidos: ["volumedofrascoml", "volumedofrasco", "volumefrasco", "volumeml", "volume"], opcional: true },
];

function mapearColunas(cabecalho) {
  const chaves = cabecalho.map(chave);
  const mapa = {};
  for (const { campo, apelidos } of CAMPOS) {
    const indice = chaves.findIndex((c) => apelidos.includes(c));
    mapa[campo] =
      indice >= 0 ? indice : chaves.findIndex((c) => apelidos.some((a) => c.includes(a)));
  }
  return mapa;
}

export default function ImportarMedicamentosModal({ onFechar, onImportado }) {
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
      const livro = XLSX.read(buffer, { type: "array", cellDates: false });
      const folha = livro.Sheets[livro.SheetNames[0]];
      const linhas = XLSX.utils.sheet_to_json(folha, {
        header: 1,
        blankrows: false,
        raw: false,
      });
      if (!linhas.length) {
        setErro("A planilha está vazia.");
        return;
      }
      const mapa = mapearColunas(linhas[0]);
      if (mapa.nome < 0 || mapa.concentracao < 0 || mapa.tipo < 0 || mapa.dataCadastro < 0) {
        setErro(
          "Não foi possível localizar as quatro colunas na primeira linha: " +
            "'Medicamento', 'Concentração', 'Tipo' e 'Data do cadastro'.",
        );
        return;
      }

      const registros = [];
      for (let i = 1; i < linhas.length; i += 1) {
        const linha = linhas[i] || [];
        const ler = (indice) => (indice >= 0 ? String(linha[indice] ?? "").trim() : "");
        const nome = ler(mapa.nome);
        const concentracao = ler(mapa.concentracao);
        const tipo = ler(mapa.tipo);
        const dataCadastro = ler(mapa.dataCadastro);
        const volumeFrascoMl = ler(mapa.volumeFrascoMl);
        if (!nome && !concentracao && !tipo && !dataCadastro) continue;
        registros.push({
          linha: i + 1,
          nome,
          concentracao,
          tipo,
          dataCadastro,
          volumeFrascoMl,
        });
      }

      if (!registros.length) {
        setErro("Nenhuma linha com dados foi encontrada na planilha.");
        return;
      }

      setProcessando(true);
      const r = await analisarImportacaoMedicamentos(registros);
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

  const confirmar = async () => {
    if (!previa) return;
    setProcessando(true);
    setErro("");
    const r = await importarMedicamentos(previa.enviadas);
    setProcessando(false);
    if (!r?.success) {
      setErro(r?.error || "Não foi possível concluir a importação.");
      return;
    }
    setResultado(r);
    setPrevia(null);
    if (onImportado) onImportado();
  };

  /** Relatório de inconsistências em CSV (gerado no próprio navegador). */
  const baixarRelatorio = () => {
    const linhas = [
      ["Linha", "Medicamento", "Concentração", "Tipo", "Data do cadastro", "Situação", "Motivo"],
      ...previa.registros
        .filter((r) => r.situacao !== "NOVO" || r.pendenteVolume)
        .map((r) => [
          r.linha,
          r.nome,
          r.concentracao,
          r.tipo,
          r.dataCadastro,
          r.pendenteVolume && r.situacao === "NOVO" ? "PENDENTE_VOLUME" : r.situacao,
          r.detalhe || "",
        ]),
    ];
    const csv = linhas
      .map((l) => l.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(";"))
      .join("\r\n");
    const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Medicamentos_inconsistencias.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const classeSituacao = (r) =>
    r.pendenteVolume && r.situacao === "NOVO"
      ? styles.sitPendente
      : r.situacao === "NOVO"
        ? styles.sitNovo
        : r.situacao === "EXISTENTE"
          ? styles.sitExistente
          : r.situacao === "DUPLICADO"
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
        aria-labelledby="titulo-importar-medicamentos"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className={styles.topo}>
          <div>
            <h3 className={styles.titulo} id="titulo-importar-medicamentos">
              Importar Excel, Medicamentos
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
            A primeira linha deve conter os títulos das colunas:
          </p>
          <ul className={styles.colunas}>
            <li><strong>Medicamento</strong> — ex.: Dipirona Sódica</li>
            <li><strong>Concentração</strong> — ex.: 500 mg</li>
            <li><strong>Tipo</strong> — Comprimido, Bisnaga, Frasco, Ampola, Sachê ou Unidade</li>
            <li><strong>Data do cadastro</strong> — ex.: 31/12/2026</li>
            <li><strong>Volume do Frasco (mL)</strong> — opcional; sem ele o Frasco fica pendente</li>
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
                  <span>Medicamentos</span>
                  <strong>{previa.resumo.total}</strong>
                </div>
                <div>
                  <span>Novos</span>
                  <strong className={styles.numNovo}>{previa.resumo.novos}</strong>
                </div>
                <div>
                  <span>Já existentes</span>
                  <strong className={styles.numExistente}>{previa.resumo.existentes}</strong>
                </div>
                <div>
                  <span>Duplicados</span>
                  <strong className={styles.numDuplicado}>{previa.resumo.duplicados}</strong>
                </div>
                <div>
                  <span>Inválidos</span>
                  <strong className={styles.numInvalido}>{previa.resumo.invalidos}</strong>
                </div>
                <div>
                  <span>Frascos sem volume</span>
                  <strong className={styles.numPendente}>{previa.resumo.frascosSemVolume}</strong>
                </div>
              </div>

              <div className={styles.tabelaWrapper}>
                <table className={styles.tabela}>
                  <thead>
                    <tr>
                      <th>Linha</th>
                      <th>Medicamento</th>
                      <th>Concentração</th>
                      <th>Tipo</th>
                      <th>Data</th>
                      <th>Situação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previa.registros.map((r) => (
                      <tr key={`${r.linha}-${r.nome}`}>
                        <td>{r.linha}</td>
                        <td>{r.nome || "—"}</td>
                        <td>{r.concentracao || "—"}</td>
                        <td>{r.tipo || "—"}</td>
                        <td>{r.dataCadastro || "—"}</td>
                        <td>
                          <span className={classeSituacao(r)}>
                            {r.pendenteVolume && r.situacao === "NOVO"
                              ? "PENDENTE VOLUME"
                              : r.situacao}
                          </span>
                          {r.detalhe && <small className={styles.detalhe}>{r.detalhe}</small>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {previa.resumo.total > previa.resumo.novos && (
                <button type="button" className={styles.btnGhost} onClick={baixarRelatorio}>
                  <FileDown size={16} /> Baixar relatório de inconsistências
                </button>
              )}
            </>
          )}

          {resultado && (
            <div className={styles.avisoSucesso}>
              <strong>Importação concluída.</strong>
              <span>
                {resultado.inseridos} medicamento(s) cadastrado(s).{" "}
                {resultado.resumo.existentes} já existia(m),{" "}
                {resultado.resumo.duplicados} duplicado(s) no arquivo e{" "}
                {resultado.resumo.invalidos} inválido(s) não foram gravados.
                {resultado.resumo.frascosSemVolume > 0
                  ? ` ${resultado.resumo.frascosSemVolume} frasco(s) ficaram sem volume — complete na edição do medicamento.`
                  : ""}
              </span>
            </div>
          )}
        </div>

        <div className={styles.rodape}>
          <button type="button" className={styles.btnGhost} onClick={onFechar}>
            {resultado ? "Fechar" : "Cancelar"}
          </button>
          {!resultado && (
            <button
              type="button"
              className={styles.btnPrimario}
              onClick={confirmar}
              disabled={processando || !previa || previa.resumo.novos === 0}
            >
              Confirmar Importação
              {previa && previa.resumo.novos > 0 ? ` (${previa.resumo.novos})` : ""}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
