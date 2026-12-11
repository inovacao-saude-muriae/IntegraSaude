import "@/components/cadastros/padraoCadastro.css";
import {
  carregarContextoAcesso,
  usuarioTemPermissao,
  usuarioPodeImportar,
  MODULOS,
} from "@/lib/permissions";
import AcessoNegadoModulo from "@/components/AcessoNegadoModulo";
import ProcedimentosTab from "@/app/regulacao/ProcedimentosTab";

export default async function ExamesProcedimentosGerenciamentoPage() {
  const ctx = await carregarContextoAcesso();
  const podeVer = ctx
    ? await usuarioTemPermissao(
        ctx.user,
        MODULOS.REGULACAO,
        "procedimentos",
        "visualizar",
      )
    : false;

  if (!podeVer) {
    return <AcessoNegadoModulo modulo="Exames e Procedimentos" />;
  }

  const [podeInativar, podeImportar] = await Promise.all([
    usuarioTemPermissao(
      ctx.user,
      MODULOS.REGULACAO,
      "procedimentos",
      "inativar",
    ),
    usuarioPodeImportar(ctx.user, MODULOS.REGULACAO, "procedimentos"),
  ]);

  return (
    <ProcedimentosTab
      podeInativar={podeInativar}
      podeImportar={podeImportar}
    />
  );
}
