"use client";

// ═══════════════════════════════════════════════════════════════════════════
// ENTRADAS DE MEDICAMENTOS DA FARMÁCIA JUDICIAL — Importar Excel
//
// A planilha é lida AQUI, no navegador autorizado: nada é enviado a serviços
// externos. Só as linhas normalizadas vão ao servidor, que valida, classifica
// e grava apenas o que ainda não existe.
//
// Colunas reconhecidas (sem diferenciar maiúsculas, acentos ou espaços):
//   Medicacao · TIPO · QTD_MEDICAMENTO · Valor_Unitario · Data_Entrada ·
//   Fornecedor · Data_Registro · Valor total · Lote · Validade
//
// Cada linha é UMA ENTRADA (um lote) e vai para a tabela de entrada do
// estoque. O nome traz a concentração junto ("ALPRAZOLAM 1 MG"): ela é
// separada e o medicamento é casado com o cadastro pela chave normalizada;
// o que não casar é cadastrado como novo.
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
import { analisarImportacaoEntradas, importarEntradas } from "./actions";
import styles from "@/components/importacao/importacaoModal.module.css";

/** Remove acentos, pontuação e caixa para comparar títulos de coluna. */
const CAMPOS = [
  { campo: "medicacao", apelidos: ["medicacao", "medicamento", "medicamentos", "produto"] },
  { campo: "tipo", apelidos: ["tipo", "formafarmaceutica", "apresentacao"] },
  { campo: "quantidade", apelidos: ["qtdmedicamento", "quantidade", "qtd"] },
  { campo: "valorUnitario", apelidos: ["valorunitario", "valorus", "valorunit"] },
  { campo: "dataEntrada", apelidos: ["dataentrada", "entrada", "data"] },
  { campo: "fornecedor", apelidos: ["fornecedor", "laboratorio", "distribuidor"] },
  { campo: "lote", apelidos: ["lote", "numerolote", "nrolote"] },
  { campo: "dataValidade", apelidos: ["validade", "datavalidade", "vencimento"] },
];

/** Mapa de colunas: apelido exato e, na falta dele, cabeçalho que comece com o apelido. */
function mapearColunasDaFarmacia(cabecalho) {
  return mapearColunas(cabecalho, CAMPOS, { buscaParcial: true, modoParcial: "prefixo" });
}

export default function ImportarEntradasModal({ onFechar, onImportado }) {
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
      if (mapa.medicacao < 0 || mapa.quantidade < 0) {
        setErro(
          "A primeira linha deve ter as colunas 'Medicacao' e 'QTD_MEDICAMENTO'.",
        );
        return;
      }

      const registros = [];
      for (let i = 0; i < linhas.length; i += 1) {
        // Linha inteira: as datas precisam chegar como serial/Date, e o
        // valor como número — a conversão é feita no servidor.
        const ler = leitorDeLinha(linhas[i], mapa, { linhaInteira: true });
        const medicacao = String(ler("medicacao") ?? "").trim();
        if (!medicacao && !String(ler("quantidade") ?? "").trim()) continue;

        registros.push({
          linha: i + 2,
          medicacao,
          tipo: String(ler("tipo") ?? "").trim(),
          quantidade: String(ler("quantidade") ?? "").trim(),
          valorUnitario: String(ler("valorUnitario") ?? "").trim(),
          dataEntrada: ler("dataEntrada"),
          fornecedor: String(ler("fornecedor") ?? "").trim(),
          lote: String(ler("lote") ?? "").trim(),
          dataValidade: ler("dataValidade"),
        });
      }

      if (!registros.length) {
        setErro("Nenhuma linha com dados foi encontrada na planilha.");
        return;
      }

      setProcessando(true);
      const r = await analisarImportacaoEntradas(registros);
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
    const r = await importarEntradas(previa.enviadas);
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
              Importar Excel, Entradas de Medicamentos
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
            <li><strong>Medicacao</strong></li>
            <li><strong>TIPO</strong></li>
            <li><strong>QTD_MEDICAMENTO</strong></li>
            <li><strong>Valor_Unitario</strong></li>
            <li><strong>Data_Entrada</strong></li>
            <li><strong>Fornecedor</strong></li>
            <li><strong>Lote</strong></li>
            <li><strong>Validade</strong></li>
          </ul>
          <p className={styles.texto}>
            Cada linha é uma entrada (um lote): quantidade, valor unitário, data
            de entrada, fornecedor e validade. A concentração vem junto do nome
            (&quot;ALPRAZOLAM 1 MG&quot;) e é separada automaticamente.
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
                {previa.resumo.novos} entrada(s) a lançar,{" "}
                {previa.resumo.unidades} unidade(s), R${" "}
                {previa.resumo.valorTotal.toFixed(2)}.
                {previa.resumo.duplicados > 0
                  ? ` ${previa.resumo.duplicados} linha(s) repetida(s) no arquivo — vale só a primeira.`
                  : ""}
              </p>

              <div className={styles.tabelaWrapper}>
                <table className={styles.tabela}>
                  <thead>
                    <tr>
                      <th>Linha</th>
                      <th>Medicação</th>
                      <th>Lote</th>
                      <th>Qtd</th>
                      <th>Fornecedor</th>
                      <th>Situação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previa.registros.map((r) => (
                      <tr key={`${r.linha}-${r.medicacao}-${r.numeroLote}`}>
                        <td>{r.linha}</td>
                        <td>{r.medicacao || "—"}</td>
                        <td>{r.numeroLote || "—"}</td>
                        <td>{Number.isFinite(r.quantidade) ? r.quantidade : "—"}</td>
                        <td>{r.fornecedor || "—"}</td>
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
                {resultado.medicamentosCriados} medicamento(s) cadastrado(s) e{" "}
                {resultado.lotesCriados} entrada(s) lançada(s), somando{" "}
                {resultado.unidades} unidade(s). {resultado.resumo.existentes} já
                lançado(s), {resultado.resumo.duplicados} duplicidade(s) no arquivo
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
