"use client";

// ═══════════════════════════════════════════════════════════════════════════
// EXAMES E PROCEDIMENTOS — Importar Excel (.xlsx / .csv)
//
// Colunas aceitas: Nome do Procedimento · Valor · Exame
//   • Nome  → `regula_procedimentos.nome`, em CAIXA ALTA;
//   • Valor → `regula_procedimentos.valor` (Decimal(10,2)), lido em formato BR;
//   • Exame → `regula_tipo_exame` (categoria do procedimento), reaproveitando
//             os tipos existentes e criando os que faltam.
//
// A planilha é lida neste ambiente: nada é enviado a serviços externos.
// Renderizado em PORTAL no <body>, acima do sidebar e do cabeçalho.
// ═══════════════════════════════════════════════════════════════════════════

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { FileDown, Upload, X } from "lucide-react";
import * as XLSX from "xlsx";
import {
  analisarImportacaoProcedimentos,
  importarProcedimentos,
} from "./procedimentosImportacao";
import styles from "@/components/importacao/importacaoModal.module.css";

const chave = (v) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const CAMPOS = [
  { campo: "nome", apelidos: ["nomedoprocedimento", "procedimento", "nome", "descricao"] },
  { campo: "valor", apelidos: ["valor", "valorr", "valorrs", "preco", "valorprocedimento"] },
  { campo: "exame", apelidos: ["exame", "tipodeexame", "tipodoexame", "categoria"] },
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

export default function ImportarProcedimentosModal({ onFechar, onImportado }) {
  const [montado] = useState(() => typeof document !== "undefined");
  const [nomeArquivo, setNomeArquivo] = useState("");
  const [previa, setPrevia] = useState(null);
  const [erro, setErro] = useState("");
  const [processando, setProcessando] = useState(false);
  const [resultado, setResultado] = useState(null);
  const [atualizarDivergentes, setAtualizarDivergentes] = useState(false);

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
    setAtualizarDivergentes(false);
    setNomeArquivo(arquivo.name);
    try {
      const buffer = await arquivo.arrayBuffer();
      const livro = XLSX.read(buffer, { type: "array" });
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
      if (mapa.nome < 0 || mapa.valor < 0 || mapa.exame < 0) {
        setErro(
          "Não foi possível localizar as três colunas na primeira linha: " +
            "'Nome do Procedimento', 'Valor' e 'Exame'.",
        );
        return;
      }

      const registros = [];
      for (let i = 1; i < linhas.length; i += 1) {
        const linha = linhas[i] || [];
        const nome = String(linha[mapa.nome] ?? "").trim();
        const valor = String(linha[mapa.valor] ?? "").trim();
        const exame = String(linha[mapa.exame] ?? "").trim();
        if (!nome && !valor && !exame) continue;
        registros.push({ linha: i + 1, nome, valor, exame });
      }

      if (!registros.length) {
        setErro("Nenhuma linha com dados foi encontrada na planilha.");
        return;
      }

      setProcessando(true);
      const r = await analisarImportacaoProcedimentos(registros);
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
    const r = await importarProcedimentos(previa.enviadas, { atualizarDivergentes });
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
      ["Linha", "Nome do Procedimento", "Valor", "Exame", "Situação", "Motivo"],
      ...previa.registros
        .filter((r) => r.situacao !== "NOVO")
        .map((r) => [r.linha, r.nome, r.valor, r.exame, r.situacao, r.detalhe || ""]),
    ];
    const csv = linhas
      .map((l) => l.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(";"))
      .join("\r\n");
    const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Exames_Procedimentos_inconsistencias.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const classeSituacao = (situacao) =>
    situacao === "NOVO"
      ? styles.sitNovo
      : situacao === "EXISTENTE"
        ? styles.sitExistente
        : situacao === "DIVERGENTE"
          ? styles.sitDivergente
          : situacao === "DUPLICADO"
            ? styles.sitDuplicado
            : styles.sitInvalido;

  if (!montado) return null;

  const temDivergencias = (previa?.resumo.divergentes || 0) > 0;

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
        aria-labelledby="titulo-importar-procedimentos"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className={styles.topo}>
          <div>
            <h3 className={styles.titulo} id="titulo-importar-procedimentos">
              Importar Excel, Exames e Procedimentos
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
            <li><strong>Nome do Procedimento</strong> — ex.: Ultrassonografia abdominal</li>
            <li><strong>Valor</strong> — ex.: 150,00 · R$ 150,00 · 1.250,50</li>
            <li><strong>Exame</strong> — tipo de exame (categoria), ex.: Imagem</li>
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
                  <span>Linhas</span>
                  <strong>{previa.resumo.total}</strong>
                </div>
                <div>
                  <span>Novos</span>
                  <strong className={styles.numNovo}>{previa.resumo.novos}</strong>
                </div>
                <div>
                  <span>Já cadastrados</span>
                  <strong className={styles.numExistente}>
                    {previa.resumo.existentes}
                  </strong>
                </div>
                <div>
                  <span>Divergência de valor</span>
                  <strong className={styles.numDivergente}>
                    {previa.resumo.divergentes}
                  </strong>
                </div>
                <div>
                  <span>Duplicados</span>
                  <strong className={styles.numDuplicado}>
                    {previa.resumo.duplicados}
                  </strong>
                </div>
                <div>
                  <span>Inválidos</span>
                  <strong className={styles.numInvalido}>
                    {previa.resumo.invalidos}
                  </strong>
                </div>
              </div>

              <div className={styles.tabelaWrapper}>
                <table className={styles.tabela}>
                  <thead>
                    <tr>
                      <th>Linha</th>
                      <th>Nome do Procedimento</th>
                      <th>Valor</th>
                      <th>Exame</th>
                      <th>Situação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previa.registros.map((r) => (
                      <tr key={`${r.linha}-${r.nome}`}>
                        <td>{r.linha}</td>
                        <td>{r.nome || "—"}</td>
                        <td>{r.valor ? `R$ ${r.valor}` : "—"}</td>
                        <td>{r.exame || "—"}</td>
                        <td>
                          <span className={classeSituacao(r.situacao)}>
                            {r.situacao}
                          </span>
                          {r.detalhe && (
                            <small className={styles.detalhe}>{r.detalhe}</small>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {temDivergencias && (
                <label className={styles.opcaoAtualizacao}>
                  <input
                    type="checkbox"
                    checked={atualizarDivergentes}
                    onChange={(e) => setAtualizarDivergentes(e.target.checked)}
                  />
                  <span>
                    Atualizar o valor dos {previa.resumo.divergentes} procedimento(s)
                    já cadastrado(s) com valor divergente. Os pedidos já registrados
                    mantêm o valor histórico.
                  </span>
                </label>
              )}

              {previa.resumo.total > previa.resumo.novos && (
                <button
                  type="button"
                  className={styles.btnGhost}
                  onClick={baixarRelatorio}
                >
                  <FileDown size={16} /> Baixar relatório de inconsistências
                </button>
              )}
            </>
          )}

          {resultado && (
            <div className={styles.avisoSucesso}>
              <strong>Importação concluída.</strong>
              <span>
                {resultado.inseridos} procedimento(s) cadastrado(s)
                {resultado.atualizados > 0
                  ? `, ${resultado.atualizados} valor(es) atualizado(s)`
                  : ""}
                . {resultado.resumo.existentes} já existia(m),{" "}
                {resultado.resumo.divergentes} com divergência de valor,{" "}
                {resultado.resumo.duplicados} duplicado(s) no arquivo e{" "}
                {resultado.resumo.invalidos} registro(s) inválido(s) não foram
                gravados.
                {resultado.tiposCriados?.length
                  ? ` Tipos de exame criados: ${resultado.tiposCriados.join(", ")}.`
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
