"use client";

// Relatórios Gerais (Gerenciamento).
//
// A ferramenta principal é o RELATÓRIO GERAL DA PESSOA: consulta centralizada na
// Pessoa Central, com identificação, visão geral, detalhamento por módulo,
// linha do tempo, auditoria e exportações. A aba "Auditoria de usuário" é o
// painel que já existia e continua aparecendo apenas para quem tem
// `auditoria:visualizar` (a rota repete a checagem no servidor).

import { useEffect, useState } from "react";
import AuditoriaUsuario from "@/components/admin/AuditoriaUsuario";
import "@/components/cadastros/padraoCadastro.css";
import RelatorioGeral from "./RelatorioGeral";
import styles from "./RelatoriosGerais.module.css";

export default function RelatoriosGeraisPage() {
  const [podeAuditoria, setPodeAuditoria] = useState(false);
  const [aba, setAba] = useState("relatorio");

  useEffect(() => {
    let cancelado = false;
    fetch("/api/me", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((dados) => {
        const permissoes = dados?.user?.permissoes || [];
        if (!cancelado && permissoes.includes("auditoria:visualizar")) {
          setPodeAuditoria(true);
        }
      })
      .catch(() => {});
    return () => {
      cancelado = true;
    };
  }, []);

  if (!podeAuditoria) return <RelatorioGeral />;

  return (
    <div className={styles.painel}>
      {/* Abas dentro do container, com o separador logo abaixo (padrão
          paginaAbas do sistema). */}
      <div className="paginaAbas" role="tablist" aria-label="Relatórios gerais">
        <button
          type="button"
          role="tab"
          aria-selected={aba === "relatorio"}
          className={`paginaAba ${aba === "relatorio" ? "paginaAbaAtiva" : ""}`}
          onClick={() => setAba("relatorio")}
        >
          Relatório Geral
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={aba === "auditoria"}
          className={`paginaAba ${aba === "auditoria" ? "paginaAbaAtiva" : ""}`}
          onClick={() => setAba("auditoria")}
        >
          Auditoria de usuário
        </button>
      </div>
      {aba === "relatorio" ? (
        <RelatorioGeral />
      ) : (
        <div className={styles.painelAuditoria}>
          <AuditoriaUsuario />
        </div>
      )}
    </div>
  );
}
