import {
  usuarioEhAdminModulo,
  usuarioPodeImportar,
  MODULOS,
} from "@/lib/permissions";
import AcessoNegadoModulo from "@/components/AcessoNegadoModulo";
import { contextoDeLayoutOuLogin } from "@/lib/guardaLayout";
import { MedicosPermProvider } from "./MedicosPermProvider";

// Médicos: GESTOR ∨ REGULACAO/ADMIN (design §4.4).
export default async function MedicosLayout({ children }) {
  const ctx = await contextoDeLayoutOuLogin();
  const permitido =
    ctx &&
    (await usuarioEhAdminModulo(ctx.user, MODULOS.REGULACAO));

  if (!permitido) {
    return <AcessoNegadoModulo modulo="Médicos" />;
  }

  // Importar planilha: exclusivo do ADMINISTRADOR (a página é client e
  // recebe a decisão por prop — sem isso o botão apareceria para todos).
  const podeImportar = await usuarioPodeImportar(
    ctx.user,
    MODULOS.REGULACAO,
    "medicos",
  );

  return (
    <MedicosPermProvider podeImportar={podeImportar}>{children}</MedicosPermProvider>
  );
}
