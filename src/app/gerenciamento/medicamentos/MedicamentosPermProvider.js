"use client";

// Permissões da tela de Medicamentos vindas do layout (Server Component).
// O layout decide no servidor; a página (client) só consome. Padrão único do
// sistema para decisão de acesso em telas client.
import { createContext, useContext } from "react";

const MedicamentosPermContext = createContext({ podeImportar: false });

export function MedicamentosPermProvider({ podeImportar = false, children }) {
  return (
    <MedicamentosPermContext.Provider value={{ podeImportar }}>
      {children}
    </MedicamentosPermContext.Provider>
  );
}

export function useMedicamentosPerm() {
  return useContext(MedicamentosPermContext);
}
