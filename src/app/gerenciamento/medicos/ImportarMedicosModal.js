"use client";

// ═══════════════════════════════════════════════════════════════════════════
// MÉDICOS — Importar Excel (.xlsx / .csv)
//
// A planilha é lida AQUI, no navegador autorizado: nada é enviado a serviços
// externos. Só as linhas normalizadas vão ao servidor, que valida, classifica
// e grava apenas os novos em `regula_medicos` (mesma tabela do cadastro
// manual, único por CRM + UF).
//
// Colunas reconhecidas (sem diferenciar maiúsculas, acentos ou espaços):
//   Nome do Profissional · CRM-MG · Especialidade / Observação Cadastral
//
// O modal é renderizado em PORTAL no <body>: fora da árvore do card, onde
// nenhum container/overflow pode limitar o `position: fixed`.
// ═══════════════════════════════════════════════════════════════════════════

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { FileDown, Upload, X } from "lucide-react";
import * as XLSX from "xlsx";
import {
  analisarImportacaoMedicos,
  importarMedicos,
} from "./medicosImportacao";
import styles from "@/components/importacao/importacaoModal.module.css";

/** Remove acentos, pontuação e caixa para comparar títulos de coluna. */
const chave = (v) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const CAMPOS = [
  { campo: "nome", apelidos: ["nomedoprofissional", "nome", "nomecompleto", "profissional", "medico"] },
  { campo: "crm", apelidos: ["crmmg", "crm", "crmuf", "numerocrm"] },
  { campo: "especialidade", apelidos: ["especialidadeobservacaocadastral", "especialidade", "observacao", "observacaocadastral", "observacoescadastrais"] },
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

/**
 * CRM + UF a partir do texto da célula: "12345", "12345/MG", "CRM 12345",
 * "CRM-MG 12345". A UF só é reconhecida como palavra isolada.
 */
function interpretarCrm(valor) {
  const texto = String(valor ?? "").toUpperCase();
  const uf = (texto.match(/[\s/\-([,;]([A-Z]{2})(?![A-Z0-9])/g) || [])
    .map((parte) => parte.replace(/[^A-Z]/g, ""))
    .filter((u) => u !== "CRM")[0];
  const numero = texto
    .replace(/[\s/\-([,;]?[A-Z]{2}(?![A-Z0-9])/g, (m) =>
      m.replace(/[^A-Z]/g, "") === uf ? " " : m,
    )
    .replace(/[^0-9A-Z]/g, "")
    .replace(/^CRM/, "");
  // Sem UF no texto a UF fica vazia: quem decide o padrão é a importação.
  return { crm: numero, uf: uf || "" };
}

export default function ImportarMedicosModal({ onFechar, onImportado }) {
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
      const linhas = XLSX.utils.sheet_to_json(folha, { header: 1, blankrows: false });
      if (!linhas.length) {
        setErro("A planilha está vazia.");
        return;
      }
      const mapa = mapearColunas(linhas[0]);
      if (mapa.nome < 0) {
        setErro(
          "Não foi possível localizar a coluna 'Nome do Profissional' na primeira linha da planilha.",
        );
        return;
      }

      const registros = [];
      for (let i = 1; i < linhas.length; i += 1) {
        const linha = linhas[i] || [];
        const nome = String(linha[mapa.nome] ?? "").trim();
        // Coluna de CRM ausente na planilha: o campo entra em branco.
        const crmBruto =
          mapa.crm >= 0 ? String(linha[mapa.crm] ?? "").trim() : "";
        const especialidade =
          mapa.especialidade >= 0
            ? String(linha[mapa.especialidade] ?? "").trim()
            : "";
        if (!nome && !crmBruto && !especialidade) continue;
        const { crm, uf } = interpretarCrm(crmBruto);
        // Sem CRM não há UF (ela acompanha o número do conselho).
        registros.push({
          linha: i + 1,
          nome,
          crm,
          uf: crm ? uf || "MG" : "",
          especialidade,
        });
      }

      if (!registros.length) {
        setErro("Nenhuma linha com dados foi encontrada na planilha.");
        return;
      }

      setProcessando(true);
      const r = await analisarImportacaoMedicos(registros);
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
    const r = await importarMedicos(previa.enviadas);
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
        aria-labelledby="titulo-importar-medicos"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className={styles.topo}>
          <div>
            <h3 className={styles.titulo} id="titulo-importar-medicos">
              Importar Excel, Médicos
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
            <li><strong>Nome do Profissional</strong></li>
            <li><strong>CRM-MG</strong></li>
            <li><strong>Especialidade / Observação Cadastral</strong></li>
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

              {previa.resumo.duplicados > 0 && (
                <p className={styles.texto}>
                  {previa.resumo.duplicados} registro(s) com CRM repetido no
                  próprio arquivo — apenas o primeiro será considerado.
                </p>
              )}

              <div className={styles.tabelaWrapper}>
                <table className={styles.tabela}>
                  <thead>
                    <tr>
                      <th>Linha</th>
                      <th>Nome do Profissional</th>
                      <th>CRM-MG</th>
                      <th>Especialidade / Observação</th>
                      <th>Situação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previa.registros.map((r) => (
                      <tr key={`${r.linha}-${r.nome}`}>
                        <td>{r.linha}</td>
                        <td>{r.nome || "—"}</td>
                        <td>{r.crm ? `${r.crm}/${r.ufCrm}` : ""}</td>
                        <td>{r.especialidade || ""}</td>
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
                {resultado.inseridos} médico(s) cadastrado(s).{" "}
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
