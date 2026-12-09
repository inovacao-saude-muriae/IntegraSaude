"use client";

// ═══════════════════════════════════════════════════════════════════════════
// REGULAÇÃO › PEDIDOS — Importar Excel (.xlsx / .xls)
//
// 22 colunas fixas (títulos toleram acento, caixa e espaços extras).
// A planilha é lida NESTE ambiente: nada é enviado a serviços externos.
// Prévia → confirmação → resultado. Renderizado em PORTAL no <body>.
// ═══════════════════════════════════════════════════════════════════════════

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { FileDown, Upload, X } from "lucide-react";
import * as XLSX from "xlsx";
import { analisarImportacaoPedidos, importarPedidos } from "./pedidosImportacao";
import { searchPessoasAutocomplete } from "./actions";
import styles from "@/components/importacao/importacaoModal.module.css";

// Colunas reconhecidas pelo CABEÇALHO (nunca pela posição): a planilha pode
// trazer colunas extras (ID, Protocolo…) sem deslocar os dados. Campos que não
// devem ser importados simplesmente não estão nesta lista.
const COLUNAS = [
  { campo: "dataSolicitacao", titulo: "Data Solicitação", apelidos: ["datasolicitacao", "datadopedido", "datapedido"] },
  { campo: "paciente", titulo: "Paciente", apelidos: ["paciente", "nomedopaciente", "nomepaciente"] },
  { campo: "cns", titulo: "CNS", apelidos: ["cns", "cartaosus", "cnsPaciente"] },
  { campo: "nomeExame", titulo: "Nome do Exame", apelidos: ["nomedoexame", "nomedoexame", "exame", "nomedoexamecategoria"] },
  { campo: "procedimento", titulo: "Procedimento", apelidos: ["procedimento", "procedimentos"] },
  { campo: "classificacaoRisco", titulo: "Classificação Risco", apelidos: ["classificacaorisco", "classificacaoderisco", "risco"] },
  { campo: "tipoCota", titulo: "Tipo Cota", apelidos: ["tipocota", "cotatipo", "cota"] },
  // UBS Responsável é lida apenas para conferência: o vínculo do pedido vem da
  // UBS de referência do paciente na Pessoa Central.
  { campo: "ubs", titulo: "UBS Responsável", apelidos: ["ubsresponsavel", "ubs"] },
  { campo: "medicoSolicitante", titulo: "Médico Solicitante", apelidos: ["medicosolicitante"] },
  { campo: "localEncaminhamento", titulo: "Local Encaminhamento", apelidos: ["localencaminhamento", "localrealizacao", "local"] },
  { campo: "medicoResponsavel", titulo: "Médico Responsável", apelidos: ["medicoresponsavel", "medicoregulador"] },
  { campo: "status", titulo: "Status", apelidos: ["status", "situacao"] },
  { campo: "statusComunicacao", titulo: "Status comunicação", apelidos: ["statuscomunicacao"] },
  { campo: "dataComunicacao", titulo: "Data Comunicação", apelidos: ["datacomunicacao", "datacomunicacaopaciente"] },
  { campo: "observacao", titulo: "Observação", apelidos: ["observacao", "observacoes"] },
  { campo: "motivoLiberacao", titulo: "Motivo liberação", apelidos: ["motivoliberacao", "motivo"] },
  { campo: "dataLiberacao", titulo: "Data Liberacao", apelidos: ["dataliberacao", "datadeliberacao"] },
  { campo: "valor", titulo: "Valor", apelidos: ["valor", "valorrs", "valortotal"] },
  { campo: "municipioOrigem", titulo: "Municipio Origem", apelidos: ["municipioorigem"] },
  { campo: "dataFaturado", titulo: "Data Faturado", apelidos: ["datafaturado", "datafaturamento"] },
  { campo: "mes", titulo: "Mes", apelidos: ["mes", "mesreferencia", "mescompetencia"] },
  { campo: "ano", titulo: "Ano", apelidos: ["ano", "anoexercicio", "anocompetencia"] },
];

const chave = (v) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const brl = (v) =>
  `R$ ${(Number(v) || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function mapearColunas(cabecalho) {
  const chaves = cabecalho.map(chave);
  const mapa = {};
  const faltando = [];
  for (const { campo, titulo, apelidos } of COLUNAS) {
    let indice = chaves.findIndex((c) => apelidos.some((a) => a === c));
    if (indice < 0) indice = chaves.findIndex((c) => apelidos.some((a) => c.includes(a)));
    mapa[campo] = indice;
    if (indice < 0) faltando.push(titulo);
  }
  return { mapa, faltando };
}

const SITUACOES = {
  NOVO: { rotulo: "Válido", classe: "ok" },
  PENDENTE: { rotulo: "Pendente", classe: "warn" },
  DUPLICADO: { rotulo: "Duplicado", classe: "warn" },
  REPETIDO: { rotulo: "Repetido", classe: "warn" },
  INVALIDO: { rotulo: "Inválido", classe: "err" },
};

export default function ImportarPedidosModal({ onFechar, onImportado }) {
  const [montado] = useState(() => typeof document !== "undefined");
  const [nomeArquivo, setNomeArquivo] = useState("");
  const [linhas, setLinhas] = useState(null);
  const [previa, setPrevia] = useState(null);
  const [erro, setErro] = useState("");
  const [processando, setProcessando] = useState(false);
  const [resultado, setResultado] = useState(null);
  // Associação manual de paciente (CNS não localizado): linha → CPF escolhido.
  const [associacoes, setAssociacoes] = useState({});
  const [buscaPessoa, setBuscaPessoa] = useState({});
  const [opcoesPessoa, setOpcoesPessoa] = useState({});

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

  const baixarModelo = () => {
    const exemplo = COLUNAS.map((c) => {
      if (c.campo === "dataSolicitacao") return "15/01/2026";
      if (c.campo === "paciente") return "MARIA DA SILVA SOUZA";
      if (c.campo === "cns") return "898001160123456";
      if (c.campo === "nomeExame") return "Ressonância Magnética";
      if (c.campo === "procedimento") return "RESSONÂNCIA MAGNÉTICA DE CRÂNIO";
      if (c.campo === "classificacaoRisco") return "Amarelo";
      if (c.campo === "tipoCota") return "SUS";
      if (c.campo === "ubs") return "UBS CENTRO";
      if (c.campo === "medicoSolicitante") return "JOÃO PEREIRA LIMA";
      if (c.campo === "localEncaminhamento") return "HSP";
      if (c.campo === "medicoResponsavel") return "ANA REGULADORA COSTA";
      if (c.campo === "status") return "Liberado";
      if (c.campo === "statusComunicacao") return "Avisado";
      if (c.campo === "dataComunicacao") return "12/02/2026";
      if (c.campo === "observacao") return "Paciente orientado";
      if (c.campo === "motivoLiberacao") return "Autorizado";
      if (c.campo === "dataLiberacao") return "10/02/2026";
      if (c.campo === "valor") return "250,00";
      if (c.campo === "municipioOrigem") return "ALÉM PARAÍBA";
      if (c.campo === "dataFaturado") return "05/03/2026";
      if (c.campo === "mes") return "3";
      if (c.campo === "ano") return "2026";
      return "";
    });
    const planilha = XLSX.utils.aoa_to_sheet([COLUNAS.map((c) => c.titulo), exemplo]);
    planilha["!cols"] = COLUNAS.map(() => ({ wch: 22 }));
    const livro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(livro, planilha, "Pedidos");
    XLSX.writeFile(livro, "Modelo_Importacao_Pedidos.xlsx");
  };

  const lerArquivo = async (arquivo) => {
    setErro("");
    setPrevia(null);
    setResultado(null);
    setLinhas(null);
    setNomeArquivo(arquivo.name);
    try {
      const buffer = await arquivo.arrayBuffer();
      const livro = XLSX.read(buffer, { type: "array", cellDates: false });
      const folha = livro.Sheets[livro.SheetNames[0]];
      // raw: true preserva o serial numérico do Excel (45978.5) e o valor
      // numérico da coluna Valor: converter para texto antes perderia a data.
      const matriz = XLSX.utils.sheet_to_json(folha, {
        header: 1,
        blankrows: false,
        raw: true,
        defval: "",
      });
      if (!matriz.length) {
        setErro("A planilha está vazia.");
        return;
      }
      const { mapa, faltando } = mapearColunas(matriz[0]);
      if (faltando.length) {
        setErro(`Colunas não encontradas no cabeçalho: ${faltando.join(", ")}.`);
        return;
      }
      const registros = [];
      for (let i = 1; i < matriz.length; i += 1) {
        const linha = matriz[i] || [];
        const registro = { linha: i + 1 };
        let algum = false;
        for (const { campo } of COLUNAS) {
          const bruto = linha[mapa[campo]];
          const valor = bruto === null || bruto === undefined ? "" : bruto;
          registro[campo] = typeof valor === "string" ? valor.trim() : valor;
          if (String(valor).trim()) algum = true;
        }
        if (algum) registros.push(registro);
      }
      if (!registros.length) {
        setErro("Nenhuma linha com dados foi encontrada na planilha.");
        return;
      }
      setLinhas(registros);
      setProcessando(true);
      const r = await analisarImportacaoPedidos(registros);
      setProcessando(false);
      if (!r?.success) {
        setErro(r?.error || "Não foi possível analisar a planilha.");
        return;
      }
      setPrevia(r);
    } catch (e) {
      setProcessando(false);
      setErro(e?.message || "Falha ao ler o arquivo.");
    }
  };

  const confirmar = async () => {
    if (!linhas) return;
    setProcessando(true);
    setErro("");
    const r = await importarPedidos(linhasComAssociacoes(), { arquivo: nomeArquivo });
    setProcessando(false);
    if (!r?.success) {
      setErro(r?.error || "Não foi possível concluir a importação.");
      return;
    }
    setResultado(r);
    setPrevia(null);
    onImportado?.();
  };

  /** Linhas do arquivo com as associações manuais já aplicadas. */
  const linhasComAssociacoes = () =>
    (linhas || []).map((l) =>
      associacoes[l.linha] ? { ...l, pessoaCpfManual: associacoes[l.linha].cpf } : l,
    );

  /** Reanalisa a prévia depois de uma associação manual. */
  const reanalisar = async (novasAssociacoes) => {
    const base = (linhas || []).map((l) =>
      novasAssociacoes[l.linha] ? { ...l, pessoaCpfManual: novasAssociacoes[l.linha].cpf } : l,
    );
    setProcessando(true);
    const r = await analisarImportacaoPedidos(base);
    setProcessando(false);
    if (r?.success) setPrevia(r);
    else setErro(r?.error || "Não foi possível reanalisar a planilha.");
  };

  const associarPaciente = async (linha, pessoa) => {
    const novas = { ...associacoes, [linha]: pessoa };
    setAssociacoes(novas);
    setBuscaPessoa((b) => ({ ...b, [linha]: "" }));
    setOpcoesPessoa((o) => ({ ...o, [linha]: [] }));
    await reanalisar(novas);
  };

  const buscarPessoa = async (linha, termo) => {
    setBuscaPessoa((b) => ({ ...b, [linha]: termo }));
    if (String(termo).trim().length < 3) {
      setOpcoesPessoa((o) => ({ ...o, [linha]: [] }));
      return;
    }
    const achados = await searchPessoasAutocomplete(termo);
    setOpcoesPessoa((o) => ({ ...o, [linha]: Array.isArray(achados) ? achados : [] }));
  };

  const baixarInconsistencias = () => {
    const problemas = (previa?.registros || []).filter(
      (r) => r.situacao !== "NOVO" || (r.advertencias || []).length > 0,
    );
    const dados = problemas.map((r) => ({
      Linha: r.linha,
      Situação: SITUACOES[r.situacao]?.rotulo || r.situacao,
      Paciente: r.paciente || "—",
      CNS: r.cns || "—",
      Procedimento: r.procedimento || "—",
      Competência: r.competencia || "—",
      Erros: (r.erros || []).join(" | ") || "—",
      Pendências: (r.pendencias || []).join(" | ") || "—",
      Advertências: (r.advertencias || []).join(" | ") || "—",
    }));
    const planilha = XLSX.utils.json_to_sheet(dados);
    planilha["!cols"] = [
      { wch: 8 }, { wch: 12 }, { wch: 30 }, { wch: 18 }, { wch: 32 },
      { wch: 12 }, { wch: 45 }, { wch: 45 }, { wch: 45 },
    ];
    const livro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(livro, planilha, "Inconsistencias");
    XLSX.writeFile(livro, `Inconsistencias_Pedidos_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  if (!montado) return null;

  const resumo = previa?.resumo;
  const podeConfirmar = !!resumo && resumo.validos > 0 && !processando;

  return createPortal(
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-label="Importar pedidos por Excel">
      <div className={styles.modal}>
        <div className={styles.header}>
          <div>
            <h2>Importar Pedidos por Excel</h2>
            <p>22 colunas · competência da cota pelas colunas Mes e Ano</p>
          </div>
          <button type="button" className={styles.closeBtn} onClick={onFechar} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <div className={styles.body}>
          <div className={styles.actionsRow}>
            <label className={styles.fileLabel}>
              <Upload size={16} />
              <span>{nomeArquivo || "Selecionar arquivo .xlsx ou .xls"}</span>
              <input
                type="file"
                accept=".xlsx,.xls"
                onChange={(e) => {
                  const arquivo = e.target.files?.[0];
                  if (arquivo) lerArquivo(arquivo);
                  e.target.value = "";
                }}
              />
            </label>
            <button type="button" className={styles.modeloBtn} onClick={baixarModelo}>
              <FileDown size={16} /> Baixar modelo
            </button>
          </div>

          {erro && <div className={styles.erro} role="alert">{erro}</div>}
          {processando && <div className={styles.loading}>Processando…</div>}

          {resumo && (
            <>
              <div className={`${styles.resumoGrid} ${styles.resumoGridLargo}`}>
                <div><span>Total de linhas</span><strong>{resumo.totalLinhas}</strong></div>
                <div className={styles.ok}><span>Válidos</span><strong>{resumo.validos}</strong></div>
                <div className={styles.warn}><span>Válidos com advertência</span><strong>{resumo.comAdvertencia}</strong></div>
                <div className={styles.err}><span>Inválidos</span><strong>{resumo.invalidos}</strong></div>
                <div className={styles.warn}><span>Pendentes</span><strong>{resumo.pendentes}</strong></div>
                <div className={styles.warn}><span>Duplicados</span><strong>{resumo.duplicados}</strong></div>
                <div className={styles.warn}><span>Repetidos no arquivo</span><strong>{resumo.repetidos}</strong></div>
                <div><span>Pacientes não identificados</span><strong>{resumo.pacientesNaoIdentificados}</strong></div>
                <div><span>Procedimentos não localizados</span><strong>{resumo.procedimentosNaoLocalizados}</strong></div>
                <div><span>UBS da planilha não localizada</span><strong>{resumo.ubsNaoLocalizadas}</strong></div>
                <div><span>Médicos não localizados</span><strong>{resumo.medicosNaoLocalizados}</strong></div>
                <div><span>Competência inconsistente</span><strong>{resumo.competenciaInconsistente}</strong></div>
                <div><span>Divergência de exame</span><strong>{resumo.divergenciaExame}</strong></div>
                <div className={styles.warn}><span>Valor divergente do cadastro</span><strong>{resumo.valorDivergente}</strong></div>
                <div><span>Consomem cota</span><strong>{resumo.pedidosQueConsomemCota}</strong></div>
              </div>

              {resumo.consumoPorCompetencia.length > 0 && (
                <div className={styles.consumo}>
                  <h3>Consumo por competência e tipo de cota</h3>
                  <table>
                    <thead>
                      <tr><th>Competência</th><th>Tipo de cota</th><th>Pedidos</th><th>Valor</th></tr>
                    </thead>
                    <tbody>
                      {resumo.consumoPorCompetencia.map((c) => (
                        <tr key={`${c.competencia}-${c.tipoCota}`}>
                          <td>{c.competencia.slice(5)}/{c.competencia.slice(0, 4)}</td>
                          <td>{c.tipoCota}</td>
                          <td>{c.quantidade}</td>
                          <td>{brl(c.valor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className={styles.previewWrap}>
                <table className={styles.preview}>
                  <thead>
                    <tr>
                      <th>Linha</th><th>Situação</th><th>Paciente</th><th>Nome do Exame</th>
                      <th>Procedimento</th><th>Tipo Cota</th><th>Cota vinculada</th>
                      <th>Competência</th><th>Valor planilha</th><th>Valor cadastro</th>
                      <th>Diferença</th><th>Status</th><th>UBS vinculada</th><th>Motivo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previa.registros.slice(0, 300).map((r) => (
                      <tr key={r.linha} className={styles[SITUACOES[r.situacao]?.classe] || ""}>
                        <td>{r.linha}</td>
                        <td>{SITUACOES[r.situacao]?.rotulo || r.situacao}</td>
                        <td>{r.paciente || "—"}</td>
                        <td>{r.nomeExame || "—"}</td>
                        <td>{r.procedimento || "—"}</td>
                        <td>{r.tipoCota || "—"}</td>
                        <td>{r.tipoCotaEfetivo || "—"}</td>
                        <td>{r.competencia ? `${r.competencia.slice(5)}/${r.competencia.slice(0, 4)}` : "—"}</td>
                        <td>{r.valorPlanilha === null ? "—" : brl(r.valorPlanilha)}</td>
                        <td>{r.valorCadastro === null ? "—" : brl(r.valorCadastro)}</td>
                        <td>{r.valorDiferenca === null ? "—" : brl(r.valorDiferenca)}</td>
                        <td>{r.status || "—"}</td>
                        <td>{r.ubs || "—"}</td>
                        <td className={styles.motivo}>
                          {[...(r.erros || []), ...(r.pendencias || [])].join(" · ") || "—"}
                          {(r.advertencias || []).length > 0 && (
                            <div className={styles.advertencia}>
                              Aviso: {(r.advertencias || []).join(" · ")}
                            </div>
                          )}
                          {r.situacao === "PENDENTE" && !r.pessoaCpf && (
                            <div className={styles.associacao}>
                              <input
                                type="text"
                                value={buscaPessoa[r.linha] || ""}
                                placeholder="Associar paciente: nome ou CPF"
                                onChange={(e) => buscarPessoa(r.linha, e.target.value)}
                              />
                              {(opcoesPessoa[r.linha] || []).map((p) => (
                                <button
                                  key={p.cpf}
                                  type="button"
                                  className={styles.opcaoPessoa}
                                  onClick={() => associarPaciente(r.linha, p)}
                                >
                                  {p.nomeCompleto || p.cpf} · CPF {p.cpf}
                                  {p.cns ? ` · CNS ${p.cns}` : ""}
                                </button>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {previa.registros.length > 300 && (
                  <p className={styles.mais}>
                    Exibindo as 300 primeiras linhas de {previa.registros.length}. O relatório de inconsistências traz todas.
                  </p>
                )}
              </div>
            </>
          )}

          {resultado && (
            <div className={styles.sucesso}>
              <strong>Importação concluída.</strong>{" "}
              {resultado.inseridos} pedido(s) criado(s).{" "}
              {resultado.resumo.duplicados + resultado.resumo.repetidos} já existiam e não foram duplicados.{" "}
              {resultado.resumo.pendentes} pendente(s) e {resultado.resumo.invalidos} inválido(s) ficaram fora.
            </div>
          )}
        </div>

        <div className={styles.footer}>
          {previa && (
            <button type="button" className={styles.secundario} onClick={baixarInconsistencias}>
              <FileDown size={16} /> Relatório de inconsistências
            </button>
          )}
          <div className={styles.footerRight}>
            <button type="button" className={styles.secundario} onClick={onFechar}>Fechar</button>
            <button
              type="button"
              className={styles.primario}
              onClick={confirmar}
              disabled={!podeConfirmar}
            >
              {processando ? "Importando…" : `Confirmar importação${resumo ? ` (${resumo.validos})` : ""}`}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
