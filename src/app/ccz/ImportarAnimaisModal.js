"use client";

// ═══════════════════════════════════════════════════════════════════════════
// ANIMAIS (CCZ) — Importar Excel (.xlsx / .csv) + fotos
//
// Tudo é lido AQUI, no navegador autorizado: nada é enviado a serviços
// externos. Só as linhas normalizadas vão ao servidor, que valida,
// classifica e grava apenas os animais NOVOS (o ID é a chave).
//
// Colunas reconhecidas (sem diferenciar maiúsculas, acentos ou espaços):
//   ID Animal · Data Cadastro · Espécie · Sexo · Porte · Idade · Castrado ·
//   Apetite · Doença Crônica · Vômito/Diarreia · Responsável · Tratamento ·
//   Observações · Nome
//
// FOTOS: o nome do arquivo da imagem é o ID do animal (ex.: "CCZ-001.jpg",
// "CCZ-001 (1).png"). A pasta é escolhida no mesmo passo e cada foto é
// comprimida antes do envio — o mesmo processamento do cadastro manual.
//
// O modal é renderizado em PORTAL no <body>: fora da árvore do card, onde
// nenhum container/overflow pode limitar o `position: fixed`.
// ═══════════════════════════════════════════════════════════════════════════

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { FileDown, Upload, X } from "lucide-react";
import * as XLSX from "xlsx";
import {
  analisarImportacaoAnimais,
  importarAnimais,
} from "./actions";
import { compressImage } from "@/lib/imageCompression";
import styles from "@/components/importacao/importacaoModal.module.css";

const MAX_FOTO_BYTES = 5 * 1024 * 1024; // ~5MB, igual ao cadastro manual

/** Remove acentos, pontuação e caixa para comparar títulos de coluna. */
const chave = (v) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const CAMPOS = [
  { campo: "id", apelidos: ["idanimal", "id", "codigo", "codigoanimal"] },
  { campo: "dataCadastro", apelidos: ["datacadastro", "data", "datadecadastro"] },
  { campo: "especie", apelidos: ["especie", "especieanimal"] },
  { campo: "sexo", apelidos: ["sexo"] },
  { campo: "porte", apelidos: ["porte"] },
  { campo: "idade", apelidos: ["idade"] },
  { campo: "castrado", apelidos: ["castrado", "castracao"] },
  { campo: "apetite", apelidos: ["apetite", "apetitenormal"] },
  { campo: "doencaCronica", apelidos: ["doencacronica", "doenca"] },
  { campo: "vomitoDiarreia", apelidos: ["vomitodiarreia", "vomitoediadarreia", "vomitodiarreia"] },
  { campo: "responsavel", apelidos: ["responsavel", "tutor", "cpftutor", "cpfresponsavel"] },
  { campo: "tratamento", apelidos: ["tratamento", "emtratamento"] },
  { campo: "observacoes", apelidos: ["observacoes", "observacao"] },
  { campo: "nome", apelidos: ["nome", "nomeanimal"] },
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
 * Chave de associação da foto: o nome do arquivo, sem extensão e sem o
 * sufixo de cópia que o Windows acrescenta (" (1)", " - Cópia").
 */
function chaveFoto(nomeArquivo) {
  return chave(
    String(nomeArquivo)
      .replace(/\.[^.]+$/, "")
      .replace(/\s*\(\d+\)\s*$/, "")
      .replace(/\s*-\s*copia\s*$/i, ""),
  );
}

export default function ImportarAnimaisModal({ onFechar, onImportado }) {
  const [montado] = useState(() => typeof document !== "undefined");
  const [nomeArquivo, setNomeArquivo] = useState("");
  const [previa, setPrevia] = useState(null);
  const [erro, setErro] = useState("");
  const [processando, setProcessando] = useState(false);
  const [etapa, setEtapa] = useState("");
  const [resultado, setResultado] = useState(null);
  // Fotos já comprimidas, por ID do animal: { "CCZ-001": "data:image/..." }
  const [fotos, setFotos] = useState({});
  const [resumoFotos, setResumoFotos] = useState(null);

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

  /** Lê a planilha e manda as linhas para a prévia do servidor. */
  const lerArquivo = async (arquivo) => {
    setErro("");
    setPrevia(null);
    setResultado(null);
    setNomeArquivo(arquivo.name);
    try {
      const buffer = await arquivo.arrayBuffer();
      const livro = XLSX.read(buffer, { type: "array", cellDates: true });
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
      if (mapa.id < 0) {
        setErro(
          "Não foi possível localizar a coluna 'ID Animal' na primeira linha da planilha.",
        );
        return;
      }

      const valor = (linha, campo) =>
        mapa[campo] >= 0 ? linha[mapa[campo]] : "";

      const registros = [];
      for (let i = 1; i < linhas.length; i += 1) {
        const linha = linhas[i] || [];
        const id = String(valor(linha, "id") ?? "").trim();
        if (!id) continue;
        registros.push({
          linha: i + 1,
          id,
          dataCadastro: valor(linha, "dataCadastro") ?? "",
          especie: String(valor(linha, "especie") ?? "").trim(),
          sexo: String(valor(linha, "sexo") ?? "").trim(),
          porte: String(valor(linha, "porte") ?? "").trim(),
          idade: String(valor(linha, "idade") ?? "").trim(),
          castrado: String(valor(linha, "castrado") ?? "").trim(),
          apetite: String(valor(linha, "apetite") ?? "").trim(),
          doencaCronica: String(valor(linha, "doencaCronica") ?? "").trim(),
          vomitoDiarreia: String(valor(linha, "vomitoDiarreia") ?? "").trim(),
          responsavel: String(valor(linha, "responsavel") ?? "").trim(),
          tratamento: String(valor(linha, "tratamento") ?? "").trim(),
          observacoes: String(valor(linha, "observacoes") ?? "").trim(),
          nome: String(valor(linha, "nome") ?? "").trim(),
        });
      }

      if (!registros.length) {
        setErro("Nenhuma linha com ID de animal foi encontrada na planilha.");
        return;
      }

      setProcessando(true);
      setEtapa("Analisando a planilha...");
      const r = await analisarImportacaoAnimais(registros);
      setProcessando(false);
      setEtapa("");
      if (!r?.success) {
        setErro(r?.error || "Não foi possível analisar a planilha.");
        return;
      }
      setPrevia({ registros: r.registros, resumo: r.resumo, enviadas: registros });
    } catch (e) {
      setProcessando(false);
      setEtapa("");
      setErro("Arquivo inválido. Envie uma planilha .xlsx ou .csv.");
      console.error(e);
    }
  };

  /** Comprime cada imagem e guarda o data URL pelo ID (nome do arquivo). */
  const lerFotos = async (lista) => {
    setErro("");
    const arquivos = [...(lista || [])].filter((f) =>
      f.type.startsWith("image/"),
    );
    if (!arquivos.length) {
      setFotos({});
      setResumoFotos(null);
      return;
    }
    setProcessando(true);
    const mapa = {};
    let ignoradas = 0;
    for (let i = 0; i < arquivos.length; i += 1) {
      const arquivo = arquivos[i];
      setEtapa(`Processando fotos ${i + 1} de ${arquivos.length}...`);
      if (arquivo.size > MAX_FOTO_BYTES) {
        ignoradas += 1;
        continue;
      }
      try {
        const { compressed } = await compressImage(arquivo, {
          maxWidth: 800,
          maxHeight: 800,
          quality: 0.85,
        });
        mapa[chaveFoto(arquivo.name)] = compressed;
      } catch {
        ignoradas += 1;
      }
    }
    setFotos(mapa);
    setResumoFotos({ total: arquivos.length, ignoradas });
    setProcessando(false);
    setEtapa("");
  };

  const confirmar = async () => {
    if (!previa) return;
    setProcessando(true);
    setErro("");
    setEtapa("Importando animais...");
    // Foto só entra se o nome do arquivo casar com o ID de uma linha nova.
    const enviadas = previa.enviadas.map((l) => ({
      ...l,
      fotoUrl: fotos[chaveFoto(l.id)] || "",
    }));
    const r = await importarAnimais(enviadas);
    setProcessando(false);
    setEtapa("");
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
        aria-labelledby="titulo-importar-animais"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className={styles.topo}>
          <div>
            <h3 className={styles.titulo} id="titulo-importar-animais">
              Importar Excel, Animais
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
            <li><strong>ID Animal</strong></li>
            <li>Data Cadastro</li>
            <li>Espécie</li>
            <li>Sexo</li>
            <li>Porte</li>
            <li>Idade</li>
            <li>Castrado</li>
            <li>Apetite</li>
            <li>Doença Crônica</li>
            <li>Vômito/Diarreia</li>
            <li>Responsável</li>
            <li>Tratamento</li>
            <li>Observações</li>
            <li>Nome</li>
          </ul>

          {erro && <div className={styles.avisoErro}>{erro}</div>}

          {!resultado && (
            <label className={styles.arquivoLinha}>
              <Upload size={16} />
              <span className={styles.arquivoNome}>
                {nomeArquivo || "Selecionar planilha..."}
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

          {!resultado && (
            <label className={styles.arquivoLinha}>
              <Upload size={16} />
              <span className={styles.arquivoNome}>
                {resumoFotos
                  ? `${Object.keys(fotos).length} foto(s) pronta(s) para associar`
                  : "Selecionar fotos (o nome do arquivo é o ID do animal)"}
              </span>
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={(e) => lerFotos(e.target.files)}
              />
            </label>
          )}

          {processando && (
            <p className={styles.texto}>{etapa || "Processando..."}</p>
          )}

          {resumoFotos?.ignoradas > 0 && (
            <p className={styles.texto}>
              {resumoFotos.ignoradas} imagem(ns) ignorada(s) por tamanho acima de
              5MB ou formato não suportado.
            </p>
          )}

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
                {previa.resumo.comFoto} novo(s) com foto associada pelo nome do
                arquivo.
                {previa.resumo.duplicados > 0
                  ? ` ${previa.resumo.duplicados} ID(s) repetido(s) no próprio arquivo — vale só a primeira linha.`
                  : ""}
              </p>

              <div className={styles.tabelaWrapper}>
                <table className={styles.tabela}>
                  <thead>
                    <tr>
                      <th>Linha</th>
                      <th>ID Animal</th>
                      <th>Nome</th>
                      <th>Espécie</th>
                      <th>Sexo</th>
                      <th>Porte</th>
                      <th>Foto</th>
                      <th>Situação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previa.registros.map((r) => (
                      <tr key={`${r.linha}-${r.id}`}>
                        <td>{r.linha}</td>
                        <td>{r.id || "—"}</td>
                        <td>{r.nome || "—"}</td>
                        <td>{r.especie || "—"}</td>
                        <td>{r.sexo || "—"}</td>
                        <td>{r.porte || "—"}</td>
                        <td>{fotos[chaveFoto(r.id)] ? "Sim" : "—"}</td>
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
                {resultado.inseridos} animal(is) cadastrado(s).{" "}
                {resultado.resumo.existentes} já existia(m),{" "}
                {resultado.resumo.duplicados} duplicidade(s) no arquivo e{" "}
                {resultado.resumo.invalidos} registro(s) inválido(s) não foram
                gravados.
                {resultado.semTutor?.length
                  ? ` ${resultado.semTutor.length} animal(is) entraram sem tutor: o CPF do Responsável não foi encontrado no cadastro de Pessoas.`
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
