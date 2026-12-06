import {
  usuarioEhAdminModulo,
  usuarioPodeImportar,
  MODULOS,
} from "@/lib/permissions";
import AcessoNegadoModulo from "@/components/AcessoNegadoModulo";
import { contextoDeLayoutOuLogin } from "@/lib/guardaLayout";
import { UbsPermProvider } from "./UbsPermProvider";

// UBS: GESTOR ∨ REGULACAO/ADMIN (design §4.4).
export default async function UbsLayout({ children }) {
  const ctx = await contextoDeLayoutOuLogin();
  const permitido =
    ctx &&
    (await usuarioEhAdminModulo(ctx.user, MODULOS.REGULACAO));

  if (!permitido) {
    return <AcessoNegadoModulo modulo="UBS" />;
  }

  // Importar planilha: exclusivo do ADMINISTRADOR (a página é client e
  // recebe a decisão por prop — sem isso o botão apareceria para todos).
  const podeImportar = await usuarioPodeImportar(
    ctx.user,
    MODULOS.REGULACAO,
    "ubs",
  );

  return (
    <UbsPermProvider podeImportar={podeImportar}>{children}</UbsPermProvider>
  );
}
