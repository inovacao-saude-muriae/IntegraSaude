"use client";

import { createContext, useContext } from "react";

// Flag de permissão da Farmácia Judicial calculada no servidor (layout.js) e
// injetada aqui como prop serializável. Client Components NÃO importam a DAL
// (permissions.js) — recebem só o boolean.
// Fail-closed: sem provider, a flag é false (espelha PermissoesRegulacaoContext).
const PermissoesFarmaciaJudicialContext = createContext({
  podeGerenciarPessoas: false,
  // Exclusão de processo judicial da Farmácia: ação administrativa do módulo
  // (mesma regra de requireAdminModulo). Backend revalida sempre.
  podeExcluirProcesso: false,
  // Edição do processo (situação + medicamentos): mesma regra administrativa.
  podeEditarProcesso: false,
  // Importação de estoque por planilha: ação administrativa do módulo
  // (mesma regra de requireAdminModulo). Backend revalida sempre.
  podeImportarEstoque: false,
  // Baixa de estoque por lote (permissão nominal baixa_estoque:gerenciar).
  podeDarBaixa: false,
  // Configuração do estoque mínimo (permissão nominal estoque_minimo:gerenciar).
  podeConfigurarMinimo: false,
});

export function FarmaciaJudicialPermProvider({
  podeGerenciarPessoas = false,
  podeExcluirProcesso = false,
  podeEditarProcesso = false,
  podeImportarEstoque = false,
  podeDarBaixa = false,
  podeConfigurarMinimo = false,
  children,
}) {
  return (
    <PermissoesFarmaciaJudicialContext.Provider
      value={{
        podeGerenciarPessoas,
        podeExcluirProcesso,
        podeEditarProcesso,
        podeImportarEstoque,
        podeDarBaixa,
        podeConfigurarMinimo,
      }}
    >
      {children}
    </PermissoesFarmaciaJudicialContext.Provider>
  );
}

export function usePermissoesFarmaciaJudicial() {
  return useContext(PermissoesFarmaciaJudicialContext);
}
