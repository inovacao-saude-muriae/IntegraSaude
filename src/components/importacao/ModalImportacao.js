"use client";

// ═══════════════════════════════════════════════════════════════════════════
// MODAL DE IMPORTAÇÃO POR PLANILHA — casca visual compartilhada
//
// Só a ESTRUTURA vive aqui: portal no <body>, overlay, cabeçalho com título e
// botão fechar, área de conteúdo, rodapé com Cancelar/Fechar e Confirmar.
// O que cada importação faz (ler a planilha, validar, classificar, chamar o
// servidor, montar o resumo e as colunas da prévia) continua no modal do
// módulo, que passa esses pedaços como children e props.
//
// Assim um módulo não perde autonomia: texto, colunas, obrigatoriedade e
// mensagem de erro seguem sendo de quem importa.
//
// O modal é renderizado em PORTAL no <body>: fora da árvore do card, onde
// nenhum container/overflow pode limitar o `position: fixed`.
// ═══════════════════════════════════════════════════════════════════════════

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import styles from "./importacaoModal.module.css";

export default function ModalImportacao({
  idTitulo,
  titulo,
  subtitulo,
  onFechar,
  children,
  acoes,
  confirmar,
}) {
  const [montado] = useState(() => typeof document !== "undefined");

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
        aria-labelledby={idTitulo}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className={styles.topo}>
          <div>
            <h3 className={styles.titulo} id={idTitulo}>
              {titulo}
            </h3>
            {subtitulo && <p className={styles.subtitulo}>{subtitulo}</p>}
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

        <div className={styles.corpo}>{children}</div>

        <div className={styles.rodape}>
          {acoes}
          {confirmar}
        </div>
      </div>
    </div>,
    document.body,
  );
}
