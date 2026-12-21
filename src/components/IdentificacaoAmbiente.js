"use client";

import styles from "./IdentificacaoAmbiente.module.css";

/**
 * Selo do ambiente no cabeçalho. Recebe a identificação já resolvida pelo
 * SERVIDOR (`identificacaoAmbiente(process.env)` no RootLayout) — nada aqui
 * lê URL, cookie ou armazenamento do navegador.
 * Em PROD `identificacao` é null e nada é renderizado.
 */
export default function IdentificacaoAmbiente({ identificacao }) {
  if (!identificacao) return null;
  const { rotulo, tom } = identificacao;
  return (
    <span
      className={`${styles.selo} ${styles[tom]}`}
      role="status"
      aria-label={`Ambiente: ${rotulo}`}
      title={`Ambiente ${rotulo}`}
    >
      {rotulo}
    </span>
  );
}
