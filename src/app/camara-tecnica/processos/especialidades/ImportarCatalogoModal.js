"use client";

// ═══════════════════════════════════════════════════════════════════════════
// ESPECIALIDADES E PROCEDIMENTOS — Importar Excel (.xlsx / .csv)
//
// A planilha é lida AQUI, no navegador autorizado: nada é enviado a serviços
// externos. Só as linhas normalizadas vão ao servidor, que valida, classifica
// e grava apenas o que ainda não existe no catálogo de Processos.
//
// Colunas reconhecidas (sem diferenciar maiúsculas, acentos ou espaços):
//   Especialidade · Procedimento
//
// Uma linha = um par. O que já está cadastrado é aproveitado (nunca duplicado
// nem renomeado) e o vínculo entre especialidade e procedimento é criado
// quando falta.
//
// O modal é renderizado em PORTAL no <body>: fora da árvore do card, onde
// nenhum container/overflow pode limitar o `position: fixed`.
// ═══════════════════════════════════════════════════════════════════════════

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { FileDown, Upload, X } from "lucide-react";
import * as XLSX from "xlsx";
import {
  analisarImportacaoCatalogoProcessos,
  importarCatalogoProcessos,
} from "./actions";
import styles from "@/components/importacao/importacaoModal.module.css";

/** Remove acentos, pontuação e caixa para comparar títulos de coluna. */
const chave = (v) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const CAMPOS = [
  {
    campo: "especialidade",
    apelidos: ["especialidade", "especialidades", "nomedespecialidade"],
  },
  {
    campo: "procedimento",
    apelidos: ["procedimento", "procedimentos", "nomedoprocedimento"],
  },
];

/** Descobre a coluna de cada campo, aceitando variações de escrita. */
function mapearColunas(cabecalho) {
  const chaves = cabecalho.map(chave);
  const mapa = {};
  for (const { campo, apelidos } of CAMPOS) {
    const indice = chaves.findIndex((c) => apelidos.includes(c));
    mapa[campo] =
      indice >= 0
        ? indice
        : chaves.findIndex((c) => apelidos.some((a) => c.includes(a)));
  }
  return mapa;
}

export default function ImportarCatalogoModal({ onFechar, onImportado }) {
  const [montado] = useState(() => typeof document !== "undefined");
  const [nomeArquivo, setNomeArquivo] = useState("");
  const [previa, setPrevia] = useState(null);
  const [erro, setErro] = useState("");
  const [processando, setProcessando] = useState(false);
  const [resultado, setResultado] = useState(null);

  useEffect(() => {
    // Trava a rolagem do fundo e devolve o valor original ao fechar.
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
      const livro = XLSX.read(buffer, { type: "array" });
      const folha = livro.Sheets[livro.SheetNames[0]];
      const linhas = XLSX.utils.sheet_to_json(folha, {
        header: 1,
        blankrows: false,
      });
      if (!linhas.length) {
        setErro("A planilha está vazia.");
        return;
      }
      const mapa = mapearColunas(linhas[0]);
      if (mapa.especialidade < 0 || mapa.procedimento < 0) {
        setErro(
          "A primeira linha deve ter as colunas 'Especialidade' e 'Procedimento'.",
        );
        return;
      }

      const registros = [];
      for (let i = 1; i < linhas.length; i += 1) {
        const linha = linhas[i] || [];
        const especialidade = String(linha[mapa.especialidade] ?? "").trim();
        const procedimento = String(linha[mapa.procedimento] ?? "").trim();
        if (!especialidade && !procedimento) continue;
        registros.push({ linha: i + 1, especialidade, procedimento });
      }

      if (!registros.length) {
        setErro("Nenhuma linha com dados foi encontrada na planilha.");
        return;
      }

      setProcessando(true);
      const r = await analisarImportacaoCatalogoProcessos(registros);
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
    const r = await importarCatalogoProcessos(previa.enviadas);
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
        aria-labelledby="titulo-importar-catalogo-processos"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className={styles.topo}>
          <div>
            <h3 className={styles.titulo} id="titulo-importar-catalogo-processos">
              Importar Excel, Especialidades e Procedimentos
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
            <li><strong>Especialidade</strong></li>
            <li><strong>Procedimento</strong></li>
          </ul>
          <p className={styles.texto}>
            Cada linha é um par: o procedimento é vinculado à especialidade. O que
            já existe no catálogo é aproveitado, sem duplicar.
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
                  <span>Já cadastrados</span>
                  <strong className={styles.numExistente}>
                    {previa.resumo.existentes}
                  </strong>
                </div>
                <div>
                  <span>Inválidos</span>
                  <strong className={styles.numInvalido}>
                    {previa.resumo.invalidos}
                  </strong>
                </div>
              </div>

              <p className={styles.texto}>
                {previa.resumo.especialidades} especialidade(s) e{" "}
                {previa.resumo.procedimentos} procedimento(s) novos.
                {previa.resumo.duplicados > 0
                  ? ` ${previa.resumo.duplicados} par(es) repetido(s) no próprio arquivo — vale só a primeira linha.`
                  : ""}
              </p>

              <div className={styles.tabelaWrapper}>
                <table className={styles.tabela}>
                  <thead>
                    <tr>
                      <th>Linha</th>
                      <th>Especialidade</th>
                      <th>Procedimento</th>
                      <th>Situação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previa.registros.map((r) => (
                      <tr key={`${r.linha}-${r.especialidade}-${r.procedimento}`}>
                        <td>{r.linha}</td>
                        <td>{r.especialidade || "—"}</td>
                        <td>{r.procedimento || "—"}</td>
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
            </>
          )}

          {resultado && (
            <div className={styles.avisoSucesso}>
              <strong>Importação concluída.</strong>
              <span>
                {resultado.especialidadesCriadas} especialidade(s) e{" "}
                {resultado.procedimentosCriados} procedimento(s) cadastrado(s),{" "}
                {resultado.inseridos} vínculo(s) novo(s).{" "}
                {resultado.resumo.existentes} já existia(m),{" "}
                {resultado.resumo.duplicados} duplicidade(s) no arquivo e{" "}
                {resultado.resumo.invalidos} registro(s) inválido(s) não foram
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
