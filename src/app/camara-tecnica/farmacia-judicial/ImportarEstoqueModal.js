"use client";

// ═══════════════════════════════════════════════════════════════════════════
// ESTOQUE DA FARMÁCIA JUDICIAL — Importar Excel (.xlsx / .csv)
//
// A planilha é lida AQUI, no navegador autorizado: nada é enviado a serviços
// externos. Só as linhas normalizadas vão ao servidor, que valida, classifica
// e grava apenas o que ainda não existe.
//
// Colunas reconhecidas (sem diferenciar maiúsculas, acentos ou espaços):
//   Medicamento · MG · TIPO · QTD_MEDICAMENTO · Valor Unitário
//   Ajuste N - Data · Ajuste N - Justificativa · Ajuste N - Qtd inserida
//
// O estoque é derivado (lotes − dispensações + ajustes), então a importação
// grava o lote de entrada com a quantidade da planilha e os ajustes já
// lançados, na ordem do arquivo. O saldo final é o QTD_MEDICAMENTO.
//
// O modal é renderizado em PORTAL no <body>: fora da árvore do card, onde
// nenhum container/overflow pode limitar o `position: fixed`.
// ═══════════════════════════════════════════════════════════════════════════

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { FileDown, Upload, X } from "lucide-react";
import {
  chaveCabecalho,
  lerPlanilha,
  leitorDeLinha,
  mapearColunas,
} from "@/lib/excel/planilha";
import { analisarImportacaoEstoque, importarEstoque } from "./actions";
import styles from "@/components/importacao/importacaoModal.module.css";

/** Remove acentos, pontuação e caixa para comparar títulos de coluna. */
const CAMPOS = [
  { campo: "medicamento", apelidos: ["medicamento", "medicamentos", "nomedomedicamento", "produto"] },
  { campo: "mg", apelidos: ["mg", "dosagem", "concentracao", "concentracaomg"] },
  { campo: "tipo", apelidos: ["tipo", "formafarmaceutica", "apresentacao"] },
  { campo: "quantidade", apelidos: ["qtdmedicamento", "quantidade", "qtd", "estoque", "saldo"] },
  { campo: "valorUnitario", apelidos: ["valorunitario", "valorus", "valor", "preco", "precounitario"] },
];

/** Ajuste N — reconhece "Ajuste 1 - Data", "Ajuste 1 Data", "Ajuste 1 - Justificativa"... */
function mapearAjustes(cabecalho) {
  const mapa = new Map();
  cabecalho.forEach((titulo, indice) => {
    const c = chaveCabecalho(titulo);
    const m = c.match(/^ajuste(\d+)(data|justificativa|qtdinserida|quantidade|qtd)$/);
    if (!m) return;
    const numero = Number(m[1]);
    const tipo = m[2];
    const atual = mapa.get(numero) || { data: -1, justificativa: -1, qtd: -1 };
    if (tipo === "data") atual.data = indice;
    else if (tipo === "justificativa") atual.justificativa = indice;
    else atual.qtd = indice;
    mapa.set(numero, atual);
  });
  return mapa;
}

/** Mapa de colunas: apelido exato e, na falta dele, cabeçalho que comece com o apelido. */
function mapearColunasDaFarmacia(cabecalho) {
  return mapearColunas(cabecalho, CAMPOS, { buscaParcial: true, modoParcial: "prefixo" });
}

export default function ImportarEstoqueModal({ onFechar, onImportado }) {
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
      // raw: true — datas de entrada/validade precisam chegar como serial ou
      // Date, e valor/quantidade como número; o texto formatado da célula
      // ("R$ 12.58", "8/24/26") não serve para o servidor.
      const { cabecalho, linhas } = await lerPlanilha(arquivo, {
        cellDates: true,
        raw: true,
        defval: "",
      });
      if (!linhas.length) {
        setErro("A planilha está vazia.");
        return;
      }
      const mapa = mapearColunasDaFarmacia(cabecalho);
      const ajustesCols = mapearAjustes(cabecalho);
      if (mapa.medicamento < 0 || mapa.quantidade < 0) {
        setErro(
          "A primeira linha deve ter as colunas 'Medicamento' e 'QTD_MEDICAMENTO'.",
        );
        return;
      }

      const registros = [];
      for (let i = 0; i < linhas.length; i += 1) {
        // Linha inteira: datas de ajuste e valores precisam chegar como vêm
        // da planilha (serial/Date e número), não como texto formatado.
        const linha = linhas[i] || [];
        const ler = leitorDeLinha(linha, mapa, { linhaInteira: true });
        const medicamento = String(ler("medicamento") ?? "").trim();
        if (!medicamento && !String(ler("quantidade") ?? "").trim()) continue;

        const ajustes = [];
        for (const numero of [...ajustesCols.keys()].sort((a, b) => a - b)) {
          const cols = ajustesCols.get(numero);
          const qtd = Number(String(linha[cols.qtd] ?? "").replace(",", "."));
          if (!cols || cols.qtd < 0 || !Number.isFinite(qtd) || qtd === 0) continue;
          ajustes.push({
            data: linha[cols.data] ?? "",
            justificativa: String(linha[cols.justificativa] ?? "").trim(),
            qtd,
          });
        }

        registros.push({
          linha: i + 2,
          medicamento,
          mg: String(ler("mg") ?? "").trim(),
          tipo: String(ler("tipo") ?? "").trim(),
          quantidade: Number(String(ler("quantidade") ?? "").replace(",", ".")),
          valorUnitario: Number(String(ler("valorUnitario") ?? "").replace(",", ".")) || null,
          ajustes,
        });
      }

      if (!registros.length) {
        setErro("Nenhuma linha com dados foi encontrada na planilha.");
        return;
      }

      setProcessando(true);
      const r = await analisarImportacaoEstoque(registros);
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
    const r = await importarEstoque(previa.enviadas);
    setProcessando(false);
    if (!r?.success) {
      setErro(r?.error || "Não foi possível concluir a importação.");
      return;
    }
    setResultado(r);
    setPrevia(null);
    if (onImportado) onImportado();
  };

  const classeSituacao = (situacao) =>
    situacao === "NOVO"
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
        aria-labelledby="titulo-importar-estoque"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className={styles.topo}>
          <div>
            <h3 className={styles.titulo} id="titulo-importar-estoque">
              Importar Excel, Estoque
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
            <li><strong>Medicamento</strong></li>
            <li><strong>MG</strong></li>
            <li><strong>TIPO</strong></li>
            <li><strong>QTD_MEDICAMENTO</strong></li>
            <li><strong>Valor Unitário</strong></li>
            <li><strong>Ajuste N - Data / Justificativa / Qtd inserida</strong></li>
          </ul>
          <p className={styles.texto}>
            A entrada de cada medicamento é a QTD_MEDICAMENTO, e os ajustes são
            lançados na ordem do arquivo, com a data e a justificativa originais.
            O saldo final fica igual ao da planilha.
          </p>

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
                  <span>Já importados</span>
                  <strong className={styles.numExistente}>{previa.resumo.existentes}</strong>
                </div>
                <div>
                  <span>Inválidos</span>
                  <strong className={styles.numInvalido}>{previa.resumo.invalidos}</strong>
                </div>
              </div>

              <p className={styles.texto}>
                {previa.resumo.medicamentosNovos} medicamento(s) novo(s) e{" "}
                {previa.resumo.medicamentosCadastrados} já cadastrado(s);{" "}
                {previa.resumo.ajustes} ajuste(s) a lançar,{" "}
                {previa.resumo.unidades} unidade(s) de entrada.
                {previa.resumo.duplicados > 0
                  ? ` ${previa.resumo.duplicados} linha(s) repetida(s) no arquivo — vale só a primeira.`
                  : ""}
              </p>

              <div className={styles.tabelaWrapper}>
                <table className={styles.tabela}>
                  <thead>
                    <tr>
                      <th>Linha</th>
                      <th>Medicamento</th>
                      <th>MG</th>
                      <th>Tipo</th>
                      <th>Qtd</th>
                      <th>Situação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previa.registros.map((r) => (
                      <tr key={`${r.linha}-${r.medicamento}-${r.mg}`}>
                        <td>{r.linha}</td>
                        <td>{r.medicamento || "—"}</td>
                        <td>{r.mg || "—"}</td>
                        <td>{r.tipo || "—"}</td>
                        <td>{Number.isFinite(r.quantidade) ? r.quantidade : "—"}</td>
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
                {resultado.medicamentosCriados} medicamento(s) cadastrado(s),{" "}
                {resultado.lotesCriados} entrada(s) de estoque e{" "}
                {resultado.ajustesCriados} ajuste(s) lançado(s), somando{" "}
                {resultado.unidades} unidade(s). {resultado.resumo.existentes} já
                importado(s), {resultado.resumo.duplicados} duplicidade(s) no arquivo
                e {resultado.resumo.invalidos} registro(s) inválido(s) não foram
                gravados.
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
              <FileDown size={16} /> Confirmar Importação
              {previa && previa.resumo.novos > 0 ? ` (${previa.resumo.novos})` : ""}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
