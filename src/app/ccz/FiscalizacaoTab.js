"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import CadastroLeishmaniose from "./CadastroLeishmaniose";
import ConsultarLeishmaniose from "./ConsultarLeishmaniose";
import {
  buscarAnimaisFiscalizacao,
  encerrarCasoFiscalizacao,
  listarFiscalizacoes,
  obterDadosFormularioFiscalizacao,
  obterFiltrosFiscalizacao,
  obterFiscalizacao,
  salvarFiscalizacao,
} from "./fiscalizacaoActions";
import { gerarPdfFiscalizacao } from "./leishmaniosePdf";

// CCZ > Zoonoses > Ficha de Fiscalização
// Mesmo formulário e mesma consulta da Leishmaniose (componentes
// compartilhados), mas com registros PRÓPRIOS em ccz_fiscalizacoes: a zoonose
// fiscalizada é informada livremente e nunca vem preenchida.
const ACOES_FORMULARIO = {
  obterDadosFormulario: obterDadosFormularioFiscalizacao,
  buscarAnimais: buscarAnimaisFiscalizacao,
  salvar: salvarFiscalizacao,
};

// Mesma tela de consulta da Leishmaniose, ligada às ações desta funcionalidade
// (tabela própria). O termo de responsabilidade da Leishmaniose NÃO é usado
// aqui: outras zoonoses dependem de modelo próprio em Gerenciamento > Termos.
const ACOES_CONSULTA = {
  listar: listarFiscalizacoes,
  obter: obterFiscalizacao,
  obterFiltros: obterFiltrosFiscalizacao,
  encerrar: encerrarCasoFiscalizacao,
  pdf: gerarPdfFiscalizacao,
  termo: null,
  titulo: "Ficha de Fiscalização",
  filtrosExtras: false,
};

export default function FiscalizacaoTab({
  retornoInicial = null,
  onRetornoConcluido,
}) {
  const [aba, setAba] = useState("NOVO");
  const [chaveNova, setChaveNova] = useState(0);

  // Após salvar o formulário é remontado (chave nova). O aviso ao pai vem
  // ANTES da remontagem: assim o registro inicial do retorno não é aplicado
  // de novo e o formulário limpo não é sobrescrito pelo que já foi salvo.
  const aposSalvar = () => {
    onRetornoConcluido?.();
    setAba("NOVO");
    setChaveNova((k) => k + 1);
  };

  return (
    <div className="leishWrapper">
      <div className="paginaAbas">
        <button
          type="button"
          className={`paginaAba ${aba === "NOVO" ? "paginaAbaAtiva" : ""}`}
          onClick={() => setAba("NOVO")}
        >
          Novo Registro
        </button>
        <button
          type="button"
          className={`paginaAba ${aba === "CONSULTAR" ? "paginaAbaAtiva" : ""}`}
          onClick={() => setAba("CONSULTAR")}
        >
          <Search
            size={16}
            style={{ marginRight: "0.5rem" }}
            aria-hidden="true"
          />
          Consultar Registros
        </button>
      </div>

      {aba === "NOVO" ? (
        // Retorno aberto pela Agenda: animal e data do agendamento já vêm
        // preenchidos; a zoonose vem identificada pelo próprio agendamento.
        <CadastroLeishmaniose
          key={chaveNova}
          acoes={ACOES_FORMULARIO}
          exigirZoonose
          registroInicial={
            retornoInicial
              ? {
                  ...retornoInicial.registroInicial,
                  zoonose: retornoInicial.zoonoseNome || "",
                  dataFiscalizacao: retornoInicial.dataAgendada,
                }
              : null
          }
          onSalvo={aposSalvar}
        />
      ) : (
        <ConsultarLeishmaniose acoes={ACOES_CONSULTA} />
      )}
    </div>
  );
}
