import {
  usuarioTemAcessoModulo,
  usuarioPodeImportar,
  MODULOS,
} from "@/lib/permissions";
import AcessoNegadoModulo from "@/components/AcessoNegadoModulo";
import { contextoDeLayoutOuLogin } from "@/lib/guardaLayout";
import { MedicamentosPermProvider } from "./MedicamentosPermProvider";

// Medicamentos (catálogo da Farmácia Judicial), agora exibido no Gerenciamento:
// GESTOR ∨ FARMACIA. As escritas continuam exigindo admin da Farmácia.
export default async function MedicamentosLayout({ children }) {
  const ctx = await contextoDeLayoutOuLogin();
  const permitido =
    ctx &&
    (await usuarioTemAcessoModulo(ctx.user, MODULOS.FARMACIA));

  if (!permitido) {
    return <AcessoNegadoModulo modulo="Medicamentos" />;
  }

  // Importar planilha: exclusivo do ADMINISTRADOR da Farmácia Judicial.
  // A página é client e recebe a decisão por prop; o backend revalida.
  const podeImportar = await usuarioPodeImportar(
    ctx.user,
    MODULOS.FARMACIA,
    "medicamentos",
  );

  return (
    <MedicamentosPermProvider podeImportar={podeImportar}>
      {children}
    </MedicamentosPermProvider>
  );
}
