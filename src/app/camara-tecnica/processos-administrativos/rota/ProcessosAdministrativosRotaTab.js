"use client";

// Aba Rota — Processos Administrativos. Duas abas internas no mesmo padrão
// das demais telas: "Novo Registro" (padrão) e "Consultar Registros".

import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import CadastroProcessoRota from "./CadastroProcessoRota";
import ConsultarProcessosRota from "./ConsultarProcessosRota";
import { obterRota } from "./actions";
import styles from "./ProcessosAdministrativosRota.module.css";

export default function ProcessosAdministrativosRotaTab({
  podeCriar = false,
  podeEditar = false,
  podeExportar = false,
}) {
  const [aba, setAba] = useState("NOVO");
  const [registroInicial, setRegistroInicial] = useState(null);
  const [alvoId, setAlvoId] = useState(null);

  // Editar pela consulta: recarrega o registro e volta para a aba de cadastro.
  useEffect(() => {
    let cancelado = false;
    if (!alvoId) return () => {};
    (async () => {
      const r = await obterRota(alvoId);
      if (cancelado || !r?.success) return;
      setRegistroInicial(r.registro);
      setAba("NOVO");
    })();
    return () => {
      cancelado = true;
    };
  }, [alvoId]);

  const editar = (id) => {
    if (!podeEditar) return;
    setAlvoId(null);
    setAlvoId(id);
  };

  const aposSalvar = () => {
    setAlvoId(null);
    setRegistroInicial(null);
  };

  return (
    /* Container branco ÚNICO da funcionalidade: abas na parte superior e,
       logo abaixo, o conteúdo da aba selecionada. */
    <div className={styles.rotaContainer}>
      <div className="paginaAbas">
        <button
          type="button"
          className={`paginaAba ${aba === "NOVO" ? "paginaAbaAtiva" : ""}`}
          onClick={() => setAba("NOVO")}
        >
          Novo Registro
        </button>
        <button
          type="button"
          className={`paginaAba ${aba === "CONSULTAR" ? "paginaAbaAtiva" : ""}`}
          onClick={() => setAba("CONSULTAR")}
        >
          <Search size={16} aria-hidden="true" />
          Consultar Registros
        </button>
      </div>

      {aba === "NOVO" ? (
        <CadastroProcessoRota
          key={registroInicial?.id || "novo"}
          registroInicial={registroInicial}
          onSalvo={aposSalvar}
        />
      ) : (
        <ConsultarProcessosRota
          podeEditar={podeEditar}
          podeExportar={podeExportar}
          onEditar={editar}
        />
      )}
    </div>
  );
}
