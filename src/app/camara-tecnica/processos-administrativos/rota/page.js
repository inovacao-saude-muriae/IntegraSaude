import {
  carregarContextoAcesso,
  usuarioTemPermissao,
  MODULOS,
} from "@/lib/permissions";
import AcessoNegadoModulo from "@/components/AcessoNegadoModulo";
import ProcessosAdministrativosRotaTab from "./ProcessosAdministrativosRotaTab";

// Rota — Processos Administrativos (Câmara Técnica).
// Permissões calculadas no SERVIDOR e repassadas como flags (o cliente nunca
// decide acesso). A checagem final acontece em cada server action.
export default async function RotaPage() {
  const ctx = await carregarContextoAcesso();
  if (!ctx) return <AcessoNegadoModulo modulo="Processos" />;

  // Cada flag é decidida no servidor pela mesma regra usada nas server actions.
  const [podeVisualizar, podeCriar, podeEditar, podeExportar] = await Promise.all([
    usuarioTemPermissao(ctx.user, MODULOS.PROCESSOS, "rota", "visualizar"),
    usuarioTemPermissao(ctx.user, MODULOS.PROCESSOS, "rota", "criar"),
    usuarioTemPermissao(ctx.user, MODULOS.PROCESSOS, "rota", "editar"),
    usuarioTemPermissao(ctx.user, MODULOS.PROCESSOS, "rota", "exportar"),
  ]);

  if (!podeVisualizar && !podeCriar) {
    return <AcessoNegadoModulo modulo="Processos" />;
  }

  return (
    <ProcessosAdministrativosRotaTab
      podeCriar={podeCriar}
      podeEditar={podeEditar}
      podeExportar={podeExportar}
    />
  );
}
