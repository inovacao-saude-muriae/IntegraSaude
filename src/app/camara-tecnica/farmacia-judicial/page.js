"use client";

import { useState, useEffect, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import {
  getPacientesJudiciais,
  createPacienteJudicial,
  editarProcessoFarmacia,
  getMedicamentosEEstoque,
  getEstoqueAgrupado,
  getCatalogoMedicamentos,
  getCatalogoCompleto,
  createMedicamento,
  updateMedicamento,
  deleteMedicamento,
  createLoteMedicamento,
  updateLoteMedicamento,
  ajustarEstoque,
  getAjustesEstoque,
  darBaixaEstoque,
  getAlertasEstoque,
  configurarEstoqueMinimo,
  getMedicamentosDoPaciente,
  registrarDispensacao,
  getDashboardMetrics,
} from "./actions";

import DashboardFarmacia from "./dashboard/DashboardFarmacia";
import CadastroProcessoFarmacia from "./CadastroProcessoFarmacia";
import PessoasTab from "./PessoasTab";
import CatalogoMedicamentos from "./CatalogoMedicamentos";
import Dispensacao from "./Dispensacao";
import Relatorios from "./Relatorios";

// 🎯 COMPONENTES DE ESTOQUE SEPARADOS E INDEPENDENTES
import SaldoEstoque from "./SaldoEstoque";
import RegistrarEntrada from "./RegistrarEntrada";
import CadastroMedicamento from "./CadastroMedicamento";

import { usePermissoesFarmaciaJudicial } from "./PermissoesFarmaciaJudicialContext";
import styles from "./page.module.css";

function FarmaciaJudicialPageContent() {
  const { podeImportarEstoque, podeDarBaixa, podeConfigurarMinimo } =
    usePermissoesFarmaciaJudicial();
  const searchParams = useSearchParams();
  const router = useRouter();

  // 1. A sidebar usa FARMACIA_JUDICIAL como grupo e envia a tela em subTab.
  const requestedTab = searchParams.get("tab") || "DASHBOARD";
  const requestedSubTab = searchParams.get("subTab");
  const isSidebarModuleLink = requestedTab === "FARMACIA_JUDICIAL";
  const activeTab = isSidebarModuleLink
    ? requestedSubTab || "DASHBOARD"
    : requestedTab;
  const activeSubTab = isSidebarModuleLink
    ? "SALDO"
    : requestedSubTab || "SALDO";

  const [loading, setLoading] = useState(true);
  const [pacientes, setPacientes] = useState([]);
  const [estoqueLotes, setEstoqueLotes] = useState([]);
  const [estoqueAgrupado, setEstoqueAgrupado] = useState([]);
  const [catalogo, setCatalogo] = useState([]);
  // Alertas de estoque (vencimento, estoque baixo/zerado) — recalculados a
  // cada movimentação (entrada, dispensação, ajuste, baixa).
  const [alertasEstoque, setAlertasEstoque] = useState(null);
  // Prazo de alerta de vencimento em dias (centralizado na página; padrão 30).
  const [diasAvisoVencimento, setDiasAvisoVencimento] = useState(30);
  const [catalogoCompleto, setCatalogoCompleto] = useState([]);

  // Função para recarregar dados manualmente após ações (cadastros, dispensações, etc.)
  const reloadData = async () => {
    setLoading(true);
    try {
      const [pacData, estData, agrData, catData, catFull, metData, alertas] =
        await Promise.all([
          getPacientesJudiciais(),
          getMedicamentosEEstoque(),
          getEstoqueAgrupado(),
          getCatalogoMedicamentos(),
          getCatalogoCompleto(),
          getDashboardMetrics(),
          getAlertasEstoque(diasAvisoVencimento),
        ]);
      setPacientes(pacData || []);
      setEstoqueLotes(estData || []);
      setEstoqueAgrupado(agrData || []);
      setCatalogo(catData || []);
      setCatalogoCompleto(catFull || []);
      setAlertasEstoque(alertas || null);
    } catch (error) {
      console.error("Erro ao carregar dados:", error);
    } finally {
      setLoading(false);
    }
  };

  // Carregamento inicial limpo no useEffect que previne re-renderizações em cascata
  useEffect(() => {
    let isMounted = true;

    const loadInitialData = async () => {
      setLoading(true);
      try {
        const [pacData, estData, agrData, catData, catFull, metData, alertas] =
          await Promise.all([
            getPacientesJudiciais(),
            getMedicamentosEEstoque(),
            getEstoqueAgrupado(),
            getCatalogoMedicamentos(),
            getCatalogoCompleto(),
            getDashboardMetrics(),
            getAlertasEstoque(diasAvisoVencimento),
          ]);

        if (isMounted) {
          setPacientes(pacData || []);
          setEstoqueLotes(estData || []);
          setEstoqueAgrupado(agrData || []);
          setCatalogo(catData || []);
          setCatalogoCompleto(catFull || []);
          setAlertasEstoque(alertas || null);
        }
      } catch (error) {
        console.error("Erro ao carregar dados:", error);
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    };

    loadInitialData();

    return () => {
      isMounted = false;
    };
    // `diasAvisoVencimento` fica fora das dependências de propósito: o prazo
    // de alerta é recarregado pelo próprio handler (reloadData), e incluí-lo
    // aqui refaria todas as consultas da página a cada ajuste do campo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2. Navegação garantindo o caminho completo da subpasta do módulo
  const handleNavigate = (tab, subTab) => {
    const baseUrl = "/camara-tecnica/farmacia-judicial";
    if (subTab) {
      router.push(`${baseUrl}?tab=${tab}&subTab=${subTab}`);
    } else {
      router.push(`${baseUrl}?tab=${tab}`);
    }
  };

  const handleCreatePaciente = async (formData) => {
    const res = await createPacienteJudicial(formData);
    if (res.success) await reloadData();
    else alert("Erro: " + res.error);
    return res;
  };

  // Edição do processo (aba Consultar Processos → Editar): dados, medicamentos
  // e situação. Recarrega os dados após salvar para refletir em todas as abas.
  const handleEditarProcesso = async (formData) => {
    const res = await editarProcessoFarmacia(formData);
    if (res.success) await reloadData();
    return res;
  };

  const handleCreateMedicamento = async (formData) => {
    const res = await createMedicamento(formData);
    if (res.success) {
      if (formData.darEntradaEstoque) {
        await createLoteMedicamento({
          medicamentoId: res.id || res.medicamentoId,
          numeroLote: formData.numeroLote,
          fornecedor: formData.fornecedor,
          qtdInicial: formData.qtdInicial,
          valorUnitario: formData.valorUnitario,
          dataEntrada: formData.dataEntrada,
          dataValidade: formData.dataValidade,
        });
      }
      await reloadData();
      handleNavigate("ESTOQUE", "SALDO");
    } else alert("Erro: " + res.error);
  };

  const handleCreateLote = async (formData) => {
    const res = await createLoteMedicamento(formData);
    if (res.success) {
      await reloadData();
      handleNavigate("ESTOQUE", "SALDO");
    } else alert("Erro: " + res.error);
  };

  const handleUpdateLote = async (loteId, formData) => {
    const res = await updateLoteMedicamento(loteId, formData);
    if (res.success) await reloadData();
    else alert("Erro: " + res.error);
    return res;
  };

  // Nova entrada de estoque a partir da própria aba de Estoque (sem trocar de tela).
  const handleCreateLoteEstoque = async (formData) => {
    const res = await createLoteMedicamento(formData);
    if (res.success) await reloadData();
    else alert("Erro: " + res.error);
    return res;
  };

  // Ajuste de saldo (com justificativa) e leitura do histórico de ajustes.
  const handleAjustarEstoque = async (medicamentoId, formData) => {
    const res = await ajustarEstoque(medicamentoId, formData);
    if (res.success) await reloadData();
    else alert("Erro: " + res.error);
    return res;
  };

  const handleGetAjustes = async (medicamentoId) => {
    return await getAjustesEstoque(medicamentoId);
  };

  const handleDarBaixa = async (formData) => {
    const res = await darBaixaEstoque(formData);
    if (res.success) await reloadData();
    return res;
  };

  const handleConfigurarEstoqueMinimo = async (medicamentoId, formData) => {
    const res = await configurarEstoqueMinimo(medicamentoId, formData);
    if (res.success) await reloadData();
    return res;
  };

  // Troca o prazo de alerta de vencimento e recalcula os indicadores.
  const handleAlterarDiasAviso = async (dias) => {
    setDiasAvisoVencimento(dias);
    const alertas = await getAlertasEstoque(dias);
    setAlertasEstoque(alertas || null);
    return alertas;
  };

  const handleGetMedicamentosPaciente = async (numeroPasta) => {
    return await getMedicamentosDoPaciente(numeroPasta);
  };

  // Catálogo (aba Medicamentos): cria/atualiza sem sair da aba.
  const handleCreateMedicamentoCatalogo = async (formData) => {
    const res = await createMedicamento(formData);
    if (res.success) await reloadData();
    else alert("Erro: " + res.error);
    return res;
  };

  const handleUpdateMedicamento = async (id, formData) => {
    const res = await updateMedicamento(id, formData);
    if (res.success) await reloadData();
    else alert("Erro: " + res.error);
    return res;
  };

  const handleDeleteMedicamento = async (id) => {
    const res = await deleteMedicamento(id);
    if (res.success) await reloadData();
    else alert("Erro: " + res.error);
    return res;
  };

  const handleConfirmarDispensacao = async (dispensacaoData) => {
    const res = await registrarDispensacao(dispensacaoData);
    if (res.success) await reloadData();
    else alert("Erro: " + res.error);
    return res;
  };

  return (
    <div className={styles.container}>
      {/* ROTEAMENTO DIRETO POR COMPONENTE */}
      {activeTab === "DASHBOARD" && <DashboardFarmacia />}

      {activeTab === "PACIENTES" && (
        <CadastroProcessoFarmacia
          pacientes={pacientes}
          catalogo={catalogo}
          onCreatePaciente={handleCreatePaciente}
          onEditarProcesso={handleEditarProcesso}
          loading={loading}
        />
      )}

      {/* Aba "Pacientes" (tela geral de pessoas, model Pessoa) — reaproveita
          CadastroPessoas, igual ao Gerenciamento/Regulação. Distinto de
          "PACIENTES" acima (PacientesJudiciais / Novo Processo). */}
      {activeTab === "PESSOAS" && <PessoasTab />}

      {activeTab === "MEDICAMENTOS" && (
        <CatalogoMedicamentos
          catalogo={catalogoCompleto}
          onCreateMedicamento={handleCreateMedicamentoCatalogo}
          onUpdateMedicamento={handleUpdateMedicamento}
          onDeleteMedicamento={handleDeleteMedicamento}
          loading={loading}
        />
      )}

      {activeTab === "DISPENSACAO" && (
        <Dispensacao
          pacientes={pacientes}
          estoqueLotes={estoqueLotes}
          onConfirmarDispensacao={handleConfirmarDispensacao}
          onGetMedicamentosPaciente={handleGetMedicamentosPaciente}
        />
      )}

      {/* ROTEAMENTO DE ESTOQUE DEDICADO */}
      {activeTab === "ESTOQUE" && activeSubTab === "SALDO" && (
        <SaldoEstoque
          estoqueAgrupado={estoqueAgrupado}
          estoqueLotes={estoqueLotes}
          catalogo={catalogoCompleto}
          onUpdateLote={handleUpdateLote}
          onCreateLote={handleCreateLoteEstoque}
          onAjustarEstoque={handleAjustarEstoque}
          onGetAjustes={handleGetAjustes}
          onDarBaixa={handleDarBaixa}
          onConfigurarEstoqueMinimo={handleConfigurarEstoqueMinimo}
          alertasEstoque={alertasEstoque}
          diasAvisoVencimento={diasAvisoVencimento}
          onAlterarDiasAviso={handleAlterarDiasAviso}
          loading={loading}
          podeImportar={podeImportarEstoque}
          podeDarBaixa={podeDarBaixa}
          podeConfigurarMinimo={podeConfigurarMinimo}
        />
      )}

      {activeTab === "ESTOQUE" && activeSubTab === "ENTRADA" && (
        <RegistrarEntrada
          catalogo={catalogo}
          onCreateLote={handleCreateLote}
          podeImportar={podeImportarEstoque}
        />
      )}

      {activeTab === "ESTOQUE" && activeSubTab === "CADASTRAR" && (
        <CadastroMedicamento onCreateMedicamento={handleCreateMedicamento} />
      )}

      {activeTab === "RELATORIOS" && (
        <Relatorios />
      )}
    </div>
  );
}

export default function FarmaciaJudicialPage() {
  return (
    <Suspense
      fallback={
        <div
          style={{
            textAlign: "center",
            padding: "3rem",
            color: "#64748b",
            fontWeight: 500,
          }}
        >
          Carregando página...
        </div>
      }
    >
      <FarmaciaJudicialPageContent />
    </Suspense>
  );
}
