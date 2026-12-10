"use client";

// ═══════════════════════════════════════════════════════════════════════════
// UBS — Importar Excel (.xlsx / .csv)
//
// A planilha é lida aqui, no navegador autorizado: nada é enviado a serviços
// externos. Só as linhas normalizadas vão ao servidor, que valida, classifica
// e grava apenas as novas em `regula_ubs` (CNES único).
//
// Colunas reconhecidas (sem diferenciar maiúsculas, acentos ou espaços):
//   CNES · Nome
//
// Renderizado em PORTAL no <body>: nenhum container/overflow limita o overlay.
// ═══════════════════════════════════════════════════════════════════════════

import { useState } from "react";
import { FileDown, Upload } from "lucide-react";
import {
  lerPlanilha,
  mapearColunas,
  leitorDeLinha,
  primeiraColunaAusente,
} from "@/lib/excel/planilha";
import { analisarImportacaoUbs, importarUbs } from "./ubsImportacao";
import ModalImportacao from "@/components/importacao/ModalImportacao";
import styles from "@/components/importacao/importacaoModal.module.css";

const CAMPOS = [
  { campo: "cnes", apelidos: ["cnes"] },
  {
    campo: "nome",
    apelidos: ["nome", "nomeunidade", "nomefantasia", "nomedounidade", "unidade"],
  },
];

export default function ImportarUbsModal({ onFechar, onImportado }) {
  const [nomeArquivo, setNomeArquivo] = useState("");
  const [previa, setPrevia] = useState(null);
  const [erro, setErro] = useState("");
  const [processando, setProcessando] = useState(false);
  const [resultado, setResultado] = useState(null);

  const lerArquivo = async (arquivo) => {
    setErro("");
    setPrevia(null);
    setResultado(null);
    setNomeArquivo(arquivo.name);
    try {
      const { cabecalho, linhas } = await lerPlanilha(arquivo);
      if (!linhas.length) {
        setErro("A planilha está vazia.");
        return;
      }
      const mapa = mapearColunas(cabecalho, CAMPOS, { buscaParcial: true });
      if (primeiraColunaAusente(mapa, ["cnes", "nome"])) {
        setErro(
          "Não foi possível localizar as colunas 'CNES' e 'Nome' na primeira linha da planilha.",
        );
        return;
      }

      const registros = [];
      for (let i = 0; i < linhas.length; i += 1) {
        const ler = leitorDeLinha(linhas[i], mapa);
        const cnes = ler("cnes");
        const nome = ler("nome");
        if (!cnes && !nome) continue;
        registros.push({ linha: i + 2, cnes, nome });
      }

      if (!registros.length) {
        setErro("Nenhuma linha com dados foi encontrada na planilha.");
        return;
      }

      setProcessando(true);
      const r = await analisarImportacaoUbs(registros);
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
    const r = await importarUbs(previa.enviadas);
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
      ["Linha", "CNES", "Nome", "Situação", "Motivo"],
      ...previa.registros
        .filter((r) => r.situacao !== "NOVO")
        .map((r) => [r.linha, r.cnes, r.nome, r.situacao, r.detalhe || ""]),
    ];
    const csv = linhas
      .map((l) => l.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(";"))
      .join("\r\n");
    const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "UBS_inconsistencias.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const classeSituacao = (situacao) =>
    situacao === "NOVO"
      ? styles.sitNovo
      : situacao === "EXISTENTE"
        ? styles.sitExistente
        : situacao === "DUPLICADO"
          ? styles.sitDuplicado
          : styles.sitInvalido;

  return (
    <ModalImportacao
      idTitulo="titulo-importar-ubs"
      titulo="Importar Excel, Unidades Básicas de Saúde"
      subtitulo="O arquivo é lido neste ambiente; nada é enviado a serviços externos."
      onFechar={onFechar}
      acoes={
        <button type="button" className={styles.btnGhost} onClick={onFechar}>
          {resultado ? "Fechar" : "Cancelar"}
        </button>
      }
      confirmar={
        !resultado && (
          <button
            type="button"
            className={styles.btnPrimario}
            onClick={confirmar}
            disabled={processando || !previa || previa.resumo.novos === 0}
          >
            Confirmar Importação
            {previa && previa.resumo.novos > 0 ? ` (${previa.resumo.novos})` : ""}
          </button>
        )
      }
    >
          <p className={styles.texto}>
            Selecione uma planilha <strong>.xlsx</strong> ou <strong>.csv</strong>.
            A primeira linha deve conter os títulos das colunas:
          </p>
          <ul className={styles.colunas}>
            <li><strong>CNES</strong> — 7 dígitos, com zeros à esquerda</li>
            <li><strong>Nome</strong> — nome da unidade</li>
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
                  <span>Encontradas</span>
                  <strong>{previa.resumo.total}</strong>
                </div>
                <div>
                  <span>Novas</span>
                  <strong className={styles.numNovo}>{previa.resumo.novos}</strong>
                </div>
                <div>
                  <span>Já cadastradas</span>
                  <strong className={styles.numExistente}>
                    {previa.resumo.existentes}
                  </strong>
                </div>
                <div>
                  <span>Duplicadas</span>
                  <strong className={styles.numDuplicado}>
                    {previa.resumo.duplicados}
                  </strong>
                </div>
                <div>
                  <span>Inválidas</span>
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
                      <th>CNES</th>
                      <th>Nome</th>
                      <th>Situação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previa.registros.map((r) => (
                      <tr key={`${r.linha}-${r.cnes}`}>
                        <td>{r.linha}</td>
                        <td>{r.cnes || "—"}</td>
                        <td>{r.nome || "—"}</td>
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
                {resultado.inseridos} unidade(s) cadastrada(s).{" "}
                {resultado.resumo.existentes} já existia(m),{" "}
                {resultado.resumo.duplicados} duplicada(s) no arquivo e{" "}
                {resultado.resumo.invalidos} registro(s) inválido(s) não foram
                gravados.
              </span>
            </div>
          )}
    </ModalImportacao>
  );
}
