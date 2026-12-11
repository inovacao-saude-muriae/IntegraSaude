"use client";

import { useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { Search } from "lucide-react";

import {
  cadastrarPacienteJunta,
  getPacientesPorServico,
  registrarAtendimentoServico,
  getProntuarioUnificado,
} from "./actions";

import CadastroPacienteJunta from "./CadastroPacienteJunta";
import ConsultarPedidosJunta from "./ConsultarPedidosJunta";
import AtendimentoServicoJunta from "./AtendimentoServicoJunta";
import AgendaServicoJunta from "./AgendaServicoJunta";
import ProntuarioRelatorioJunta from "./ProntuarioRelatorioJunta";
import AcessoNegadoModulo from "@/components/AcessoNegadoModulo";
import ServicosEspecialidadesTab from "./ServicosEspecialidadesTab";
import PessoasTab from "./PessoasTab";
import DashboardJunta from "./dashboard/DashboardJunta";
import { usePermissoesJunta } from "./PermissoesJuntaContext";
import { useNotify } from "@/components/ConfirmDialog";

import "@/components/cadastros/padraoCadastro.css";
import styles from "./page.module.css";

// Mapeia os códigos de subTab da URL para os nomes exatos gravados no banco
const MAPA_SERVICOS = {
  CAEE: "CAEE",
  APAE: "APAE",
  AMBULATORIO: "Ambulatório",
  ESPECIALIDADES: "Centro de Especialidades",
};

function JuntaReguladoraPageContent() {
  const searchParams = useSearchParams();
  const notify = useNotify();

  const { subServicosPermitidos, servicosPermitidos, ehAdminJunta, podeInativarServicos } =
    usePermissoesJunta();

  const activeTab = searchParams.get("tab") || "CADASTRO";
  const activeSubTab = searchParams.get("subTab") || "CAEE";

  // Nome canônico do serviço atual: quando o link traz `servicoId` (vínculo por
  // id em junta_servicos), o nome vem do CADASTRO; o `subTab` (nome) é o
  // fallback para links antigos e para o item padrão.
  const servicoPorId = (servicosPermitidos || []).find(
    (s) => String(s.id) === String(searchParams.get("servicoId") || ""),
  );
  const servicoNomeFormatado =
    servicoPorId?.nome || MAPA_SERVICOS[activeSubTab.toUpperCase()] || activeSubTab;

  const subTabAtivo = activeSubTab.toUpperCase();
  // O serviço liberado vem do SERVIDOR por NOME (o layout resolve cada serviço
  // cadastrado pelo id do vínculo). Antes comparava com códigos fixos de subTab
  // ("CAEE", "APAE"...), o que quebrava para serviço cadastrado novo ou
  // renomeado.
  const servicoLiberado =
    ehAdminJunta ||
    subServicosPermitidos.includes(servicoNomeFormatado) ||
    // Compatibilidade: código de subTab legado que corresponda a um serviço.
    subServicosPermitidos.some(
      (n) => n.toUpperCase() === subTabAtivo,
    );

  const [pacientesServico, setPacientesServico] = useState([]);
  const [prontuarioData, setProntuarioData] = useState(null);
  const [loadingServico, setLoadingServico] = useState(false);
  const [abaServico, setAbaServico] = useState("ATENDIMENTO");
  // Aba interna do Cadastro: Novo Pedido (padrão) ou Consultar Pedidos.
  const [abaPedido, setAbaPedido] = useState("NOVO");

  // Reset direto de estado derivado do serviço/aba sem precisar de useEffect
  const [prevServico, setPrevServico] = useState(servicoNomeFormatado);
  const [prevTab, setPrevTab] = useState(activeTab);

  if (prevServico !== servicoNomeFormatado || prevTab !== activeTab) {
    setPrevServico(servicoNomeFormatado);
    setPrevTab(activeTab);
    setAbaServico("ATENDIMENTO");
  }

  // Busca de pacientes no banco ao selecionar/mudar de serviço
  useEffect(() => {
    let isMounted = true;

    if (activeTab === "SERVICOS" && servicoLiberado) {
      async function loadPacientes() {
        setLoadingServico(true);
        try {
          const res = await getPacientesPorServico(servicoNomeFormatado);
          if (isMounted) {
            if (res && res.success && Array.isArray(res.data)) {
              setPacientesServico(res.data);
            } else {
              setPacientesServico([]);
            }
          }
        } catch (err) {
          console.error("Erro ao carregar pacientes:", err);
          if (isMounted) setPacientesServico([]);
        } finally {
          if (isMounted) setLoadingServico(false);
        }
      }

      loadPacientes();
    }

    return () => {
      isMounted = false;
    };
  }, [activeTab, servicoNomeFormatado, servicoLiberado]);

  // Função para recarregar lista após um cadastro ou atendimento
  const recarregarPacientes = async () => {
    if (activeTab === "SERVICOS" && servicoLiberado) {
      setLoadingServico(true);
      try {
        const res = await getPacientesPorServico(servicoNomeFormatado);
        if (res && res.success && Array.isArray(res.data)) {
          setPacientesServico(res.data);
        } else {
          setPacientesServico([]);
        }
      } catch (err) {
        console.error("Erro ao recarregar pacientes:", err);
        setPacientesServico([]);
      } finally {
        setLoadingServico(false);
      }
    }
  };

  const handleCadastrarPaciente = async (formData) => {
    const res = await cadastrarPacienteJunta(formData);
    if (res.success) {
      await notify({ tipo: "sucesso", title: "Pronto", message: "Dados da Junta salvos com sucesso!" });
      recarregarPacientes();
    } else {
      await notify({ tipo: "erro", title: "Erro", message: "Erro ao salvar paciente: " + (res.error || "Erro desconhecido") });
    }
    return res;
  };

  const handleRegistrarAtendimento = async (atendimentoData) => {
    const res = await registrarAtendimentoServico(atendimentoData);
    if (res.success) {
      await notify({ tipo: "sucesso", title: "Pronto", message: "Registro gravado com sucesso!" });
    } else {
      await notify({ tipo: "erro", title: "Erro", message: "Erro ao registrar atendimento: " + (res.error || "Erro desconhecido") });
    }
    return res;
  };

  const handleBuscarProntuario = async (termo) => {
    const res = await getProntuarioUnificado(termo);
    if (res && res.success) {
      if (!res.data) {
        await notify({ tipo: "info", message: "Nenhum paciente encontrado com este Nome ou CPF." });
      }
      setProntuarioData(res.data);
    } else {
      await notify({ tipo: "erro", title: "Erro", message: "Erro na busca do prontuário: " + (res.error || "Erro no banco") });
      setProntuarioData(null);
    }
  };

  // Container principal único (padrão da Lista de Espera da Regulação):
  // a raiz da página não tem respiro próprio e a aba "Serviços" ganha um painel
  // branco que engloba as abas internas (Recepção/Agenda) e o conteúdo delas.
  return (
    <div className="paginaContainer">
      {/* Sem cabeçalho de módulo: cada aba já traz o próprio título (padrão da
          Farmácia Judicial). Na aba "Novo Pedido" o título é "Cadastrar Novo
          Pedido", como "Novo Processo" na Farmácia. */}
      {activeTab === "DASHBOARD" && <DashboardJunta />}

      {/* Aba "Pacientes": tela GERAL de pessoas (model Pessoa), reaproveitada do
          Gerenciamento. subTab "PESSOAS" é distinto de "CADASTRO" (paciente da
          Junta / PacienteJunta) para não colidir com as abas existentes. */}
      {activeTab === "PESSOAS" && <PessoasTab />}


      {activeTab === "SERVICOS" && !servicoLiberado && (
        <AcessoNegadoModulo
          modulo={servicoNomeFormatado}
          mensagem="Você não tem acesso a este serviço da Junta Reguladora."
        />
      )}

      {/* Aba "Cadastro" (Novo Pedido): duas abas internas no MESMO padrão de
          Consultar Processos da Farmácia Judicial — "Novo Pedido" (padrão) e
          "Consultar Pedidos". O formulário existente fica integralmente na
          primeira aba; a consulta é somente leitura. */}
      {activeTab === "CADASTRO" && (
        <div className="paginaPainel">
          <div className="paginaAbas">
            <button
              type="button"
              className={`paginaAba ${abaPedido === "NOVO" ? "paginaAbaAtiva" : ""}`}
              onClick={() => setAbaPedido("NOVO")}
            >
              Adicionar novo
            </button>
            <button
              type="button"
              className={`paginaAba ${abaPedido === "CONSULTAR" ? "paginaAbaAtiva" : ""}`}
              onClick={() => setAbaPedido("CONSULTAR")}
            >
              <Search size={16} aria-hidden="true" />
              Consultar Pedidos
            </button>
          </div>

          {abaPedido === "NOVO" ? (
            <CadastroPacienteJunta
              onCadastrar={handleCadastrarPaciente}
            />
          ) : (
            <ConsultarPedidosJunta />
          )}
        </div>
      )}

      {activeTab === "SERVICOS" && servicoLiberado && (
        <div className="paginaPainel">
          {/* Alternância: Recepção/Atendimento ou Agenda */}
          <div className="paginaAbas">
            <button
              type="button"
              className={`paginaAba ${abaServico === "ATENDIMENTO" ? "paginaAbaAtiva" : ""}`}
              onClick={() => setAbaServico("ATENDIMENTO")}
            >
              Recepção / Atendimento
            </button>
            <button
              type="button"
              className={`paginaAba ${abaServico === "AGENDA" ? "paginaAbaAtiva" : ""}`}
              onClick={() => setAbaServico("AGENDA")}
            >
              Agenda
            </button>
          </div>

          {abaServico === "AGENDA" ? (
            <AgendaServicoJunta servicoNome={servicoNomeFormatado} />
          ) : (
            <AtendimentoServicoJunta
              servicoNome={servicoNomeFormatado}
              onRegistrar={handleRegistrarAtendimento}
            />
          )}
        </div>
      )}

      {activeTab === "SERVICOS_ESPECIALIDADES" && (
        <ServicosEspecialidadesTab podeInativar={podeInativarServicos} />
      )}

      {activeTab === "RELATORIO" && (
        <ProntuarioRelatorioJunta
          prontuarioData={prontuarioData}
          onBuscar={handleBuscarProntuario}
        />
      )}
    </div>
  );
}

export default function JuntaReguladoraPage() {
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
      <JuntaReguladoraPageContent />
    </Suspense>
  );
}