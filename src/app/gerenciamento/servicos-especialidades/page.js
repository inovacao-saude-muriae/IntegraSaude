import ServicosEspecialidadesTab from "@/app/junta-reguladora/ServicosEspecialidadesTab";
import { contextoDeLayoutOuLogin } from "@/lib/guardaLayout";
import {
  usuarioTemPermissao,
  usuarioPodeImportar,
  MODULOS,
} from "@/lib/permissions";

// Tela "Serviços e Especialidades" do Gerenciamento: reaproveita a aba da Junta.
// O gate de entrada fica no layout; aqui só calculamos a permissão nominal de
// inativar, para o botão não aparecer para quem não pode.
export default async function ServicosEspecialidadesPage() {
  const ctx = await contextoDeLayoutOuLogin();
  const podeInativar = ctx
    ? await usuarioTemPermissao(ctx.user, MODULOS.JUNTA, "servicos", "inativar")
    : false;
  // Importação por planilha (Serviços + Especialidades): exclusiva do
  // ADMINISTRADOR do módulo. O backend revalida em requireImportacao.
  const podeImportar = ctx
    ? await usuarioPodeImportar(ctx.user, MODULOS.JUNTA)
    : false;

  return (
    <ServicosEspecialidadesTab
      podeInativar={podeInativar}
      podeImportar={podeImportar}
    />
  );
}
