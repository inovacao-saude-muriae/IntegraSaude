"use client";

// Barra de ações dos cadastros: botões alinhados à ESQUERDA e separador logo
// abaixo. Substitui o cabeçalho "título + botões à direita" das telas de
// cadastro (Estoque, Bloqueio, Pacientes, Médicos, UBS, Exames e Procedimentos
// e Medicamentos), mantendo os mesmos botões e handlers.
import styles from "./BarraAcoesCadastro.module.css";

export default function BarraAcoesCadastro({ children, className = "" }) {
  return (
    <div className={`${styles.barra} ${className}`.trim()}>{children}</div>
  );
}
