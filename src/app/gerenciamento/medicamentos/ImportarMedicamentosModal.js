"use client";

// ═══════════════════════════════════════════════════════════════════════════
// MEDICAMENTOS — Importar Excel (.xlsx / .csv)
//
// Colunas: Medicamento · Concentração · Tipo
//          (+ Volume do Frasco (mL), OPCIONAL quando a planilha já trouxer)
// A data do cadastro NÃO vem da planilha: o registro recebe a data da
// importação (padrão do banco).
//
// A planilha é lida neste ambiente: nada é enviado a serviços externos.
// Renderizado em PORTAL no <body>, acima do sidebar e do cabeçalho.
// ═══════════════════════════════════════════════════════════════════════════

import { useState } from "react";
import { FileDown, Upload } from "lucide-react";
import {
  lerPlanilha,
  mapearColunas,
  leitorDeLinha,
  primeiraColunaAusente,
} from "@/lib/excel/planilha";
import {
  analisarImportacaoMedicamentos,
  importarMedicamentos,
} from "./medicamentosImportacao";
import ModalImportacao from "@/components/importacao/ModalImportacao";
import styles from "@/components/importacao/importacaoModal.module.css";

const CAMPOS = [
  { campo: "nome", apelidos: ["medicamento", "nomemedicamento", "nomedomedicamento", "nome", "produto"] },
  { campo: "concentracao", apelidos: ["concentracao", "dosagem", "concentracaodosagem"] },
  { campo: "tipo", apelidos: ["tipo", "tipomedicamento", "formafarmaceutica", "apresentacao"] },
  // Coluna opcional: se existir, o volume do frasco já entra preenchido.
  { campo: "volumeFrascoMl", apelidos: ["volumedofrascoml", "volumedofrasco", "volumefrasco", "volumeml", "volume"] },
];

export default function ImportarMedicamentosModal({ onFechar, onImportado }) {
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
      if (primeiraColunaAusente(mapa, ["nome", "concentracao", "tipo"])) {
        setErro(
          "Não foi possível localizar as três colunas na primeira linha: " +
            "'Medicamento', 'Concentração' e 'Tipo'.",
        );
        return;
      }

      const registros = [];
      for (let i = 0; i < linhas.length; i += 1) {
        const ler = leitorDeLinha(linhas[i], mapa);
        const nome = ler("nome");
        const concentracao = ler("concentracao");
        const tipo = ler("tipo");
        const volumeFrascoMl = ler("volumeFrascoMl");
        if (!nome && !concentracao && !tipo) continue;
        registros.push({
          linha: i + 2,
          nome,
          concentracao,
          tipo,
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
      ["Linha", "Medicamento", "Concentração", "Tipo", "Situação", "Motivo"],
      ...previa.registros
        .filter((r) => r.situacao !== "NOVO" || r.pendenteVolume)
        .map((r) => [
          r.linha,
          r.nome,
          r.concentracao,
          r.tipo,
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

  return (
    <ModalImportacao
      idTitulo="titulo-importar-medicamentos"
      titulo="Importar Excel, Medicamentos"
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
          <li><strong>Medicamento</strong> — ex.: Dipirona Sódica</li>
          <li><strong>Concentração</strong> — ex.: 500 mg</li>
          <li><strong>Tipo</strong> — Comprimido, Bisnaga, Frasco, Ampola, Sachê ou Unidade</li>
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
            <div className={`${styles.resumo} ${styles.resumoLargo}`}>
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

    </ModalImportacao>
  );
}
