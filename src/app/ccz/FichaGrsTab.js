"use client";

import { useEffect, useState } from "react";
import { ClipboardPlus, Search } from "lucide-react";
import CadastroFichaGrs from "./CadastroFichaGrs";
import ConsultarFichaGrs from "./ConsultarFichaGrs";
import { obterFichaGrs } from "./fichaGrsActions";

// CCZ > Zoonoses > Ficha GRS
// Duas abas internas no mesmo padrão das demais telas do módulo:
// 1. Novo Registro (padrão) / 2. Consultar Registros.
export default function FichaGrsTab({ fichaId = null, onEditar, onSalvo }) {
  const [aba, setAba] = useState("NOVO");
  const [chaveNova, setChaveNova] = useState(0);
  const [registro, setRegistro] = useState(null);
  const [carregando, setCarregando] = useState(Boolean(fichaId));

  // Edição: carrega a ficha e abre a aba Novo Registro já preenchida.
  useEffect(() => {
    if (!fichaId) return;
    let ativo = true;
    obterFichaGrs(fichaId).then((res) => {
      if (!ativo) return;
      setCarregando(false);
      if (res?.success) {
        setRegistro({
          ...res.data,
          animalRotulo: `${res.data.animalNome || "Sem nome"} — ${res.data.animalId}`,
        });
        setAba("NOVO");
      }
    });
    return () => {
      ativo = false;
    };
  }, [fichaId]);

  // A aba permanece em Novo Registro com a ficha salva à vista: o PDF é
  // gerado a partir do registro gravado (snapshot) e o formulário fica
  // disponível para correção. Só "Limpar"/nova ficha reinicia o formulário.
  const aposSalvar = () => {
    onSalvo?.();
  };

  return (
    <div className="leishWrapper">
      <div className="paginaAbas">
        <button
          type="button"
          className={`paginaAba ${aba === "NOVO" ? "paginaAbaAtiva" : ""}`}
          onClick={() => setAba("NOVO")}
        >
          <ClipboardPlus
            size={16}
            style={{ marginRight: "0.5rem" }}
            aria-hidden="true"
          />
          Novo Registro
        </button>
        <button
          type="button"
          className={`paginaAba ${aba === "CONSULTAR" ? "paginaAbaAtiva" : ""}`}
          onClick={() => setAba("CONSULTAR")}
        >
          <Search
            size={16}
            style={{ marginRight: "0.5rem" }}
            aria-hidden="true"
          />
          Consultar Registros
        </button>
      </div>

      {aba === "NOVO" ? (
        carregando ? (
          <p style={{ color: "#64748b" }}>Carregando ficha...</p>
        ) : (
          <CadastroFichaGrs
            key={registro?.id || chaveNova}
            registroInicial={registro}
            onSalvo={aposSalvar}
          />
        )
      ) : (
        <ConsultarFichaGrs onEditar={onEditar} />
      )}
    </div>
  );
}
