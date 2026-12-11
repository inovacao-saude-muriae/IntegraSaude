"use client";

import { useState, useEffect, useCallback } from "react";
import { getProcedimentosData } from "./procedimentosActions";
import CatalogoProcedimentos from "./CatalogoProcedimentos";
import "@/components/cadastros/padraoCadastro.css";

export default function ProcedimentosRegulacaoTab({ podeInativar = false, podeImportar = false }) {
  const [data, setData] = useState({ tiposExame: [], linhas: [] });

  // Mantido para o componente filho invocar após criar/editar registros
  const reloadData = useCallback(async () => {
    const res = await getProcedimentosData();
    setData(res || { tiposExame: [], linhas: [] });
  }, []);

  // Busca inicial isolada no efeito
  useEffect(() => {
    let isMounted = true;

    async function loadInitialData() {
      const res = await getProcedimentosData();
      if (isMounted) {
        setData(res || { tiposExame: [], linhas: [] });
      }
    }

    loadInitialData();

    return () => {
      isMounted = false;
    };
  }, []);

  return (
    <div className="cadCadastro">

      <CatalogoProcedimentos
        data={data}
        reloadData={reloadData}
        podeInativar={podeInativar}
        podeImportar={podeImportar}
      />
    </div>
  );
}
