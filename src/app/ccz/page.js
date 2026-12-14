"use client";

import { Suspense, useState, useEffect } from "react";
import { useSearchParams, useRouter } from "next/navigation";

import DashboardCCZ from "./dashboard/DashboardCcz";
import CadastroPessoas from "@/components/CadastroPessoas/CadastroPessoas";
import TutoresTab from "./TutoresTab";
import AnimaisZoonosesTab from "./AnimaisZoonosesTab";
import ProcedimentosTab from "./ProcedimentosTab";
import EsporotricoseTab from "./EsporotricoseTab";
import DenunciasTab from "./DenunciasTab";
import AgendaCCZ from "./AgendaCCZ";
import TermosEmBrancoTab from "./TermosEmBrancoTab";
import LeishmanioseTab from "./LeishmanioseTab";
import FichaFiscalizacaoTab from "./FichaFiscalizacaoTab";
import FichaGrsAnimalTab from "./FichaGrsAnimalTab";
import { obterProcedimento } from "./procedimentosActions";
import { obterRetornoAgendado } from "./esporotricoseActions";
import { salvarTutor } from "./tutoresActions";

import "@/components/cadastros/padraoCadastro.css";
import styles from "./CadastroTutor.module.css";

function CczPageContent() {
  const searchParams = useSearchParams();

  // Permissões efetivas de Animais (CCZ › Animais) vêm de /api/me, que decide
  // no servidor. A tela só mostra "Novo" e o botão Editar para quem pode; o
  // backend (salvarAnimal) revalida com requirePermissao.
  const [permAnimais, setPermAnimais] = useState({
    criar: false,
    editar: false,
    excluir: false,
  });
  // Importação de animais por planilha: exclusiva do ADMINISTRADOR do CCZ
  // (mesma regra de requireImportacao no backend).
  const [podeImportarAnimais, setPodeImportarAnimais] = useState(false);
  // Situação cadastral da pessoa central: mesmas permissões da Gestão Geral,
  // calculadas no servidor (/api/me) — a tela só exibe; o backend revalida.
  const [permSituacao, setPermSituacao] = useState({
    inativar: false,
    reativar: false,
    editar: false,
  });
  useEffect(() => {
    let ativo = true;
    (async () => {
      try {
        const res = await fetch("/api/me", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        // Lista plana: ["animais:criar", "animais:editar", ...] do módulo CCZ.
        const lista = data?.user?.permissoes || [];
        const pode = (p) => lista.includes(`animais:${p}`);
        if (ativo) {
          setPodeImportarAnimais(
            (data?.user?.modulos || []).some(
              (m) =>
                m.modulo === "CCZ" &&
                (m.perfis || []).includes("ADMINISTRADOR"),
            ),
          );
          setPermAnimais({
            criar: pode("criar"),
            editar: pode("editar"),
            excluir: pode("excluir"),
          });
        }
        const podePessoa = (p) => lista.includes(`pessoas:${p}`);
        if (ativo) {
          setPermSituacao({
            inativar: podePessoa("inativar"),
            reativar: podePessoa("reativar"),
            editar: podePessoa("editar"),
          });
        }
      } catch {
        // Sem contexto: a tela fica em modo consulta (fail-closed).
      }
    })();
    return () => {
      ativo = false;
    };
  }, []);

  const router = useRouter();

  const activeTab = (searchParams.get("tab") || "DASHBOARD").toUpperCase();
  const rawSubTab = searchParams.get("subTab") || "";

  // Define LISTA como padrão para abas que têm Lista/Cadastrar
  const tabsComLista = ["ESPOROTRICOSE", "TUTORES", "ANIMAIS"];
  const activeSubTab =
    rawSubTab.toUpperCase() ||
    (tabsComLista.includes(activeTab) ? "LISTA" : "");

  // Estado de edição vindo das listas.
  const [cpfTutorEdicao, setCpfTutorEdicao] = useState("");
  const [procedimentoEdicao, setProcedimentoEdicao] = useState(null);
  const [carregandoProcedimento, setCarregandoProcedimento] = useState(false);

  // Navega para uma aba/sub-aba preservando o módulo.
  const irPara = (tab, subTab) => {
    // Ao trocar para Lista, limpar os registros em edição
    if (subTab === "LISTA") {
      setCpfTutorEdicao("");
      setProcedimentoEdicao(null);
    }
    router.push(`/ccz?tab=${tab}&subTab=${subTab}`);
  };

  // Ao sair do modo cadastro (troca de aba), limpa os registros em edição.
  useEffect(() => {
    if (activeSubTab !== "CADASTRAR") {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- sincronização inicial/carregamento de dados; comportamento intencional
      setCpfTutorEdicao("");
      setProcedimentoEdicao(null);
    }
  }, [activeTab, activeSubTab]);

  // ── Editar tutor: vai para Tutor > Cadastrar com o CPF pré-carregado ──
  const editarTutor = (cpf) => {
    setCpfTutorEdicao(cpf);
    irPara("TUTORES", "CADASTRAR");
  };

  // ── Editar procedimento: carrega o registro e vai para Procedimentos > Cadastrar ──
  const editarProcedimento = async (id) => {
    setCarregandoProcedimento(true);
    const res = await obterProcedimento(id);
    setCarregandoProcedimento(false);
    if (res.success) {
      setProcedimentoEdicao(res.data);
      irPara("PROCEDIMENTOS", "CADASTRAR");
    }
  };

  // ── Abrir retorno pela Agenda: vai para o formulário da zoonose de origem ──
  // Reaproveita o MESMO formulário (Novo Registro) da Esporotricose e da
  // Leishmaniose: só o animal e a data da visita são pré-selecionados.
  const [retornoInicial, setRetornoInicial] = useState(null);
  // Ficha GRS: id da ficha aberta para edição (vinda da consulta).
  const [edicaoGrsId, setEdicaoGrsId] = useState(null);
  const abrirRetorno = async (procedimentoId) => {
    const res = await obterRetornoAgendado(procedimentoId);
    if (!res.success) {
      window.alert(res.error || "Não foi possível abrir o retorno agendado.");
      return;
    }
    setRetornoInicial(res.data);
    irPara(res.data.zoonose, "CADASTRAR");
  };
  const fecharRetorno = () => setRetornoInicial(null);

  // Volta ao estado neutro após salvar/cancelar a edição aberta pela Agenda.
  // A aba Procedimentos tem abas próprias (Novo Registro / Consultar Registros).
  const voltarListaProcedimentos = () => {
    setProcedimentoEdicao(null);
  };
  let conteudo;
  if (activeTab === "DASHBOARD") {
    conteudo = <DashboardCCZ />;
  } else if (activeTab === "AGENDA") {
    conteudo = (
      <AgendaCCZ
        onAbrirProcedimento={editarProcedimento}
        onAbrirRetorno={abrirRetorno}
      />
    );
  } else if (activeTab === "TERMOS") {
    conteudo = <TermosEmBrancoTab />;
  } else if (activeTab === "DENUNCIA_AGRESSIVO") {
    // CCZ > Denúncias: abas próprias (Novo Registro / Consultar Registros),
    // no mesmo padrão de Procedimentos, Animais, Esporotricose e Leishmaniose.
    conteudo = <DenunciasTab tipo="AGRESSIVO" />;
  } else if (activeTab === "DENUNCIA_DOENTE") {
    conteudo = <DenunciasTab tipo="DOENTE" />;
  } else if (activeTab === "PROCEDIMENTOS") {
    // CCZ > Procedimentos: abas próprias (Novo Registro / Consultar Registros),
    // no mesmo padrão da Leishmaniose e da Esporotricose. O formulário de
    // cadastro é o mesmo (registroInicial mantém a edição vinda da Agenda).
    conteudo = carregandoProcedimento ? (
      <p className={styles.subtitle}>Carregando procedimento...</p>
    ) : (
      <ProcedimentosTab
        key={procedimentoEdicao?.id || "novo-procedimento"}
        registroInicial={procedimentoEdicao}
        onSalvo={voltarListaProcedimentos}
      />
    );
  } else if (activeTab === "ESPOROTRICOSE") {
    // CCZ > Zoonoses > Esporotricose: abas próprias (Novo Registro /
    // Consultar Registros) no mesmo padrão da Leishmaniose. Um retorno aberto
    // pela Agenda entra no MESMO formulário, já com animal e data.
    conteudo = (
      <EsporotricoseTab
        key={retornoInicial?.procedimentoId || "esporotricose"}
        retornoInicial={
          retornoInicial?.zoonose === "ESPOROTRICOSE" ? retornoInicial : null
        }
        onRetornoConcluido={fecharRetorno}
      />
    );
  } else if (activeTab === "LEISHMANIOSE") {
    // CCZ > Zoonoses > Leishmaniose: abas próprias (Novo Registro /
    // Consultar Registros) dentro do container principal do módulo.
    conteudo = (
      <LeishmanioseTab
        key={retornoInicial?.procedimentoId || "leishmaniose"}
        retornoInicial={
          retornoInicial?.zoonose === "LEISHMANIOSE" ? retornoInicial : null
        }
        onRetornoConcluido={fecharRetorno}
      />
    );
  } else if (activeTab === "FICHA_FISCALIZACAO") {
    // CCZ > Zoonoses > Ficha de Fiscalização: abas próprias (Novo Registro /
    // Consultar Registros). Reaproveita o formulário da Leishmaniose, mas os
    // registros são próprios (ccz_fiscalizacoes) e a zoonose é informada
    // livremente. Um retorno aberto pela Agenda entra já identificado.
    conteudo = (
      <FichaFiscalizacaoTab
        key={retornoInicial?.procedimentoId || "ficha-fiscalizacao"}
        retornoInicial={
          retornoInicial?.zoonose === "FICHA_FISCALIZACAO" ? retornoInicial : null
        }
        onRetornoConcluido={fecharRetorno}
      />
    );
  } else if (activeTab === "FICHA_GRS") {
    // CCZ > Zoonoses > Ficha GRS: abas próprias (Novo Registro / Consultar
    // Registros). Questionário/Roteiro Investigativo de Leishmaniose, com
    // tabela própria (ccz_fichas_grs) e snapshot histórico do animal e tutor.
    conteudo = (
      <FichaGrsAnimalTab
        key={edicaoGrsId || "ficha-grs"}
        fichaId={edicaoGrsId}
        onEditar={(id) => setEdicaoGrsId(id)}
      />
    );
  } else if (activeTab === "ANIMAIS") {
    // CCZ > Zoonoses > Animais: abas próprias (Novo Registro / Consultar
    // Registros) no mesmo padrão da Leishmaniose e da Esporotricose.
    // A ficha individual oferece "Editar" apenas com a permissão do módulo;
    // o formulário é o mesmo cadastro de animal (key remonta com o registro).
    conteudo = (
      <AnimaisZoonosesTab
        podeCriar={permAnimais.criar}
        podeEditar={permAnimais.editar}
        podeExcluir={permAnimais.excluir}
        podeImportar={podeImportarAnimais}
      />
    );
  } else {
    // TUTORES (padrão)
    if (activeSubTab === "LISTA") {
      conteudo = <TutoresTab onEditar={editarTutor} />;
    } else {
      conteudo = (
        <CadastroPessoas
          key={cpfTutorEdicao || "novo"}
          variante="tutor"
          salvarTutor={salvarTutor}
          podeInativar={permSituacao.inativar}
          podeReativar={permSituacao.reativar}
          podeEditarSituacao={permSituacao.editar}
        />
      );
    }
  }

  // Container principal único (padrão da Lista de Espera da Regulação): engloba
  // as abas (Lista/Novo) e o conteúdo delas. O cabeçalho externo do módulo foi
  // removido — cada tela mantém o próprio título interno.
  // Leishmaniose tem as próprias abas (Novo Registro / Consultar Registros)
  // dentro do mesmo container — não recebe as abas Lista/Novo.
  const mostrarAbas =
    activeTab !== "DASHBOARD" &&
    activeTab !== "AGENDA" &&
    activeTab !== "TERMOS" &&
    activeTab !== "LEISHMANIOSE" &&
    activeTab !== "FICHA_FISCALIZACAO" &&
    activeTab !== "FICHA_GRS" &&
    activeTab !== "ESPOROTRICOSE" &&
    activeTab !== "PROCEDIMENTOS" &&
    activeTab !== "ANIMAIS" &&
    activeTab !== "DENUNCIA_AGRESSIVO" &&
    activeTab !== "DENUNCIA_DOENTE";

  return (
    <div className="paginaContainer">
      <div className="paginaPainel">
        {mostrarAbas && (
          <div>
            {/* Abas de navegação (Lista / Cadastrar) */}
            <div className="paginaAbas">
              <button
                className={`paginaAba ${activeSubTab === "LISTA" ? "paginaAbaAtiva" : ""}`}
                onClick={() => irPara(activeTab, "LISTA")}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <line x1="8" y1="6" x2="21" y2="6" />
                  <line x1="8" y1="12" x2="21" y2="12" />
                  <line x1="8" y1="18" x2="21" y2="18" />
                  <line x1="3" y1="6" x2="3.01" y2="6" />
                  <line x1="3" y1="12" x2="3.01" y2="12" />
                  <line x1="3" y1="18" x2="3.01" y2="18" />
                </svg>
                Lista
              </button>
              {(activeTab !== "ANIMAIS" || permAnimais.criar) && (
                <button
                  className={`paginaAba ${activeSubTab === "CADASTRAR" ? "paginaAbaAtiva" : ""}`}
                  onClick={() => irPara(activeTab, "CADASTRAR")}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <line x1="12" y1="5" x2="12" y2="19" />
                    <line x1="5" y1="12" x2="19" y2="12" />
                  </svg>
                  Novo
                </button>
              )}
            </div>
          </div>
        )}

        {conteudo}
      </div>
    </div>
  );
}

export default function CczPage() {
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
      <CczPageContent />
    </Suspense>
  );
}
