"use client";

// Permissões da tela de UBS vindas do layout (Server Component).
// O layout decide no servidor; a página (client) só consome. Padrão único do
// sistema para decisão de acesso em telas client.
import { createContext, useContext } from "react";

const UbsPermContext = createContext({ podeImportar: false });

export function UbsPermProvider({ podeImportar = false, children }) {
  return (
    <UbsPermContext.Provider value={{ podeImportar }}>
      {children}
    </UbsPermContext.Provider>
  );
}

export function useUbsPerm() {
  return useContext(UbsPermContext);
}
