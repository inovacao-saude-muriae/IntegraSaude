// Constantes de domínio da ROTA (usadas no cliente e no servidor).
// Arquivo separado porque um módulo "use server" só pode exportar funções async.

export const DEMANDAS_ROTA = Object.freeze([
  { valor: "ADMINISTRATIVO", rotulo: "Administrativo" },
  { valor: "JUDICIAL", rotulo: "Judicial" },
]);

export const ENTREGAS_ROTA = Object.freeze(
  Array.from({ length: 20 }, (_, i) => ({
    valor: i + 1,
    rotulo: `${i + 1} ${i === 0 ? "dia útil" : "dias úteis"}`,
  })),
);

export const LETRAS_ROTA = Object.freeze(
  Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i)),
);
