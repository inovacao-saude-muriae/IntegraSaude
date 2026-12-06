"use client";

// Permissões da tela de Médicos vindas do layout (Server Component).
// O layout decide no servidor; a página (client) só consome. Padrão único do
// sistema para decisão de acesso em telas client.
import { createContext, useContext } from "react";

const MedicosPermContext = createContext({ podeImportar: false });

export function MedicosPermProvider({ podeImportar = false, children }) {
  return (
    <MedicosPermContext.Provider value={{ podeImportar }}>
      {children}
    </MedicosPermContext.Provider>
  );
}

export function useMedicosPerm() {
  return useContext(MedicosPermContext);
}
