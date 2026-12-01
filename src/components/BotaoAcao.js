"use client";

// ═══════════════════════════════════════════════════════════════════════════
// BOTÃO DE AÇÃO PADRONIZADO DO INTEGRASAÚDE
//
// Duas variantes, com as cores reais das telas de referência:
//   • import → "Importar Excel": fundo branco, borda azul clara, texto azul
//   • export → "Exportar Excel": mesma família do import, com seta de download
//   • create → "Adicionar novo": fundo verde, texto branco
//
// Só a aparência muda: onClick, type, disabled, title e aria-* são repassados
// ao <button> sem alteração. Não é uma biblioteca nova — é o mesmo elemento
// <button>, com uma classe única e compartilhada.
// ═══════════════════════════════════════════════════════════════════════════

import styles from "./BotaoAcao.module.css";

const VARIANTES = {
  import: styles.import,
  export: styles.export,
  create: styles.create,
};

export default function BotaoAcao({
  variante = "create",
  className = "",
  children,
  ...props
}) {
  const classe = [styles.botao, VARIANTES[variante] || VARIANTES.create, className]
    .filter(Boolean)
    .join(" ");

  return (
    <button type="button" {...props} className={classe}>
      {children}
    </button>
  );
}
