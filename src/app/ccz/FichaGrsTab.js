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
  // `fichaId` vindo da consulta: força recarregar mesmo se o id for o mesmo
  // (editar → salvar → editar de novo não pode exibir o formulário antigo).
  const [alvoId, setAlvoId] = useState(fichaId);

  // Edição: carrega a ficha e abre a aba Novo Registro já preenchida.
  useEffect(() => {
    if (!alvoId) return;
    let ativo = true;
    obterFichaGrs(alvoId).then((res) => {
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
  }, [alvoId]);

  // A aba permanece em Novo Registro com a ficha salva à vista: o PDF é
  // gerado a partir do registro gravado (snapshot) e o formulário fica
  // disponível para correção. Só "Limpar"/nova ficha reinicia o formulário.
  const aposSalvar = () => {
    onSalvo?.();
  };

  // Edição aberta pela aba Consultar: carrega a ficha e volta para o
  // formulário preenchido (mesmo padrão de ida e volta da tela).
  const editar = (id) => {
    setRegistro(null);
    setCarregando(true);
    setAba("NOVO");
    setAlvoId(null);
    setTimeout(() => setAlvoId(id), 0);
    onEditar?.(id);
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
        <ConsultarFichaGrs onEditar={editar} />
      )}
    </div>
  );
}
