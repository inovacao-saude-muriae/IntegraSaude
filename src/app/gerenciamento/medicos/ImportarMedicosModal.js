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
// ═══════════════════════════════════════════════════════════════════════════

import { useState } from "react";
import { FileDown, Upload, X } from "lucide-react";
import * as XLSX from "xlsx";
import {
  analisarImportacaoMedicos,
  importarMedicos,
} from "./medicosImportacao";
import styles from "./CadastroMedicos.module.css";

/** Remove acentos, pontuação e caixa para comparar títulos de coluna. */
const chave = (v) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const CAMPOS = [
  { campo: "nome", rotulo: "Nome do Profissional", apelidos: ["nomedoprofissional", "nome", "nomecompleto", "profissional", "medico"] },
  { campo: "crm", rotulo: "CRM-MG", apelidos: ["crmmg", "crm", "crmuf", "numerocrm"] },
  { campo: "especialidade", rotulo: "Especialidade / Observação Cadastral", apelidos: ["especialidadeobservacaocadastral", "especialidade", "observacao", "observacaocadastral", "observacoescadastrais"] },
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
 * "CRM-MG 12345". A UF só é reconhecida quando aparece como palavra isolada
 * (separada por espaço, barra, traço ou parêntese) — nunca dentro do número.
 */
function interpretarCrm(valor) {
  const texto = String(valor ?? "").toUpperCase();
  const uf = (texto.match(/[\s/\-([,;]([A-Z]{2})(?![A-Z0-9])/g) || [])
    .map((parte) => parte.replace(/[^A-Z]/g, ""))
    .filter((u) => u !== "CRM")[0];
  // Remove "CRM" e a UF do número, para que o CRM guardado seja só o número.
  const numero = texto
    .replace(/[\s/\-([,;]?[A-Z]{2}(?![A-Z0-9])/g, (m) =>
      m.replace(/[^A-Z]/g, "") === uf ? " " : m,
    )
    .replace(/[^0-9A-Z]/g, "")
    .replace(/^CRM/, "");
  return { crm: numero, uf: uf || "MG" };
}

export default function ImportarMedicosModal({ onFechar, onImportado }) {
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
      const buffer = await arquivo.arrayBuffer();
      const livro = XLSX.read(buffer, { type: "array" });
      const folha = livro.Sheets[livro.SheetNames[0]];
      const linhas = XLSX.utils.sheet_to_json(folha, { header: 1, blankrows: false });
      if (!linhas.length) {
        setErro("A planilha está vazia.");
        return;
      }
      const mapa = mapearColunas(linhas[0]);
      if (mapa.nome < 0 || mapa.crm < 0) {
        setErro(
          "Não foi possível localizar as colunas 'Nome do Profissional' e 'CRM-MG' na primeira linha da planilha.",
        );
        return;
      }

      const registros = [];
      for (let i = 1; i < linhas.length; i += 1) {
        const linha = linhas[i] || [];
        const nome = String(linha[mapa.nome] ?? "").trim();
        const crmBruto = String(linha[mapa.crm] ?? "").trim();
        const especialidade =
          mapa.especialidade >= 0
            ? String(linha[mapa.especialidade] ?? "").trim()
            : "";
        if (!nome && !crmBruto && !especialidade) continue;
        const { crm, uf } = interpretarCrm(crmBruto);
        registros.push({ linha: i + 1, nome, crm, uf, especialidade });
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

  return (
    <div className={styles.modalFundo} role="dialog" aria-modal="true">
      <div className={styles.modalImportacao}>
        <div className={styles.modalTopo}>
          <h3>Importar Excel — Médicos</h3>
          <button
            type="button"
            className={styles.btnFecharModal}
            onClick={onFechar}
            title="Fechar"
            aria-label="Fechar"
          >
            <X size={18} />
          </button>
        </div>

        <div className={styles.modalCorpo}>
          {erro && <div className={styles.avisoErroModal}>{erro}</div>}

          {!resultado && (
            <p className={styles.textoApoio}>
              Planilha <strong>.xlsx</strong> ou <strong>.csv</strong> com as
              colunas <strong>Nome do Profissional</strong>,{" "}
              <strong>CRM-MG</strong> e{" "}
              <strong>Especialidade / Observação Cadastral</strong>. O arquivo é
              lido aqui, sem enviar os dados a serviços externos.
            </p>
          )}

          {!resultado && (
            <label className={styles.arquivoLinha}>
              <Upload size={16} />
              <span>{nomeArquivo || "Selecionar arquivo..."}</span>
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

          {processando && <p className={styles.textoApoio}>Processando...</p>}

          {previa && !resultado && (
            <>
              <div className={styles.resumoImportacao}>
                <div>
                  <span>Profissionais encontrados</span>
                  <strong>{previa.resumo.total}</strong>
                </div>
                <div>
                  <span>Novos cadastros</span>
                  <strong className={styles.numNovo}>{previa.resumo.novos}</strong>
                </div>
                <div>
                  <span>Já cadastrados</span>
                  <strong className={styles.numExistente}>
                    {previa.resumo.existentes}
                  </strong>
                </div>
                <div>
                  <span>Duplicidades no arquivo</span>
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

              <div className={styles.tabelaImportacaoWrapper}>
                <table className={styles.tabelaImportacao}>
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
                      <tr key={`${r.linha}-${r.crm}`}>
                        <td>{r.linha}</td>
                        <td>{r.nome || "—"}</td>
                        <td>{r.crm ? `${r.crm}/${r.ufCrm}` : "—"}</td>
                        <td>{r.especialidade || "—"}</td>
                        <td>
                          <span className={classeSituacao(r.situacao)}>
                            {r.situacao}
                          </span>
                          {r.detalhe && (
                            <small className={styles.detalheSituacao}>
                              {r.detalhe}
                            </small>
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
            <div className={styles.avisoSucessoModal}>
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

        <div className={styles.modalAcoes}>
          <button type="button" className={styles.btnGhost} onClick={onFechar}>
            {resultado ? "Fechar" : "Cancelar"}
          </button>
          {previa && !resultado && (
            <button
              type="button"
              className={styles.primaryBtn}
              onClick={confirmar}
              disabled={processando || previa.resumo.novos === 0}
            >
              <FileDown size={16} /> Confirmar importação
              {previa.resumo.novos > 0 ? ` (${previa.resumo.novos})` : ""}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
