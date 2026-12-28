"use client";

// ═══════════════════════════════════════════════════════════════════════════
// REALIZAR BLOQUEIO — Processos Cirúrgicos (Câmara Técnica › Processos Judiciais)
// ─────────────────────────────────────────────────────────────────────────
// 1. Busca por nome, CPF ou número do processo judicial.
// 2. Paciente com UM processo → carrega automaticamente; com vários →
//    apresenta a lista para escolher aquele que receberá o bloqueio.
// 3. Os dados do processo aparecem em campos SOMENTE LEITURA.
// 4. Data (obrigatória) + valor monetário brasileiro (obrigatório, > 0).
// 5. Duas abas, no mesmo padrão de Consultar Processos/Novo Processo:
//    "Consultar Bloqueios" (filtros + tabela + Editar/Excluir) e
//    "Novo Bloqueio" (formulário de cadastro, sem alteração de campos).
//
// O bloqueio é gravado em processos_bloqueios vinculado ao PROCESSO
// (processo_id), nunca apenas ao paciente. As permissões vêm do servidor
// (`podeCriar`); o backend revalida tudo em `criarBloqueio`.
// ═══════════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useMemo, useState } from "react";
import { Filter, Search, SearchX } from "lucide-react";
import { formatarCpfExibicao } from "@/lib/cpf";
import { mascararTelefone } from "@/lib/telefone";
import IdentificacaoPaciente from "@/components/IdentificacaoPaciente";
import { mascararMoeda, formatarMoedaBRL } from "@/lib/moeda";
import { obterCatalogoParaFiltros } from "../especialidades/actions";
import { useConfirm } from "@/components/ConfirmDialog";
import SeletorProcesso from "@/components/SeletorProcesso";
import {
  buscarProcessosJudiciais,
  buscarProcessosParaBloqueio,
  criarBloqueio,
  editarBloqueio,
  excluirBloqueio,
  listarBloqueios,
} from "../actions";
import BotaoEditar from "@/components/BotaoEditar";
import BarraAcoesCadastro from "@/components/cadastros/BarraAcoesCadastro";
import styles from "../page.module.css";
import consultaStyles from "../ConsultarProcessosJudiciais.module.css";

const hoje = () => new Date().toISOString().slice(0, 10);

const dataBR = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "—";
};

// Data e hora do cadastro em fuso local (America/Sao_Paulo, UTC-3).
const formatarDataHora = (v) => {
  if (!v) return "—";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return dataBR(v);
  const local = new Date(d.getTime() - 3 * 60 * 60 * 1000);
  const dd = String(local.getUTCDate()).padStart(2, "0");
  const mm = String(local.getUTCMonth() + 1).padStart(2, "0");
  const hh = String(local.getUTCHours()).padStart(2, "0");
  const mi = String(local.getUTCMinutes()).padStart(2, "0");
  return `${dd}/${mm}/${local.getUTCFullYear()} às ${hh}:${mi}`;
};

const FILTROS_VAZIOS = {
  busca: "",
  especialidadeId: "",
  procedimentoId: "",
  dataInicio: "",
  dataFim: "",
};

export default function BloqueioJudicial({
  podeCriar = false,
  podeEditar = false,
  podeExcluir = false,
}) {
  const confirmar = useConfirm();
  // Mesmas abas de Novo Processo: Novo Bloqueio (padrão) / Consultar Bloqueios.
  const [aba, setAba] = useState("novo");
  // Registro escolhido na busca suspensa (um processo por linha).
  const [processoSelecionado, setProcessoSelecionado] = useState(null);
  // Paciente escolhido no container de identificação (BLOCO 1).
  const [paciente, setPaciente] = useState(null);
  const [buscaPaciente, setBuscaPaciente] = useState("");
  const [resultados, setResultados] = useState([]);
  const [buscou, setBuscou] = useState(false);
  const [processo, setProcesso] = useState(null);
  const [data, setData] = useState(hoje());
  const [valor, setValor] = useState("");
  const [observacao, setObservacao] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [bloqueios, setBloqueios] = useState([]);
  // Filtros da consulta: a tabela só aparece depois de uma consulta.
  const [filtros, setFiltros] = useState(FILTROS_VAZIOS);
  const [consultou, setConsultou] = useState(false);
  const [total, setTotal] = useState(0);
  const [valorTotal, setValorTotal] = useState("0.00");
  const [pagina, setPagina] = useState(1);
  const [totalPaginas, setTotalPaginas] = useState(1);
  // Visualização completa do bloqueio (somente leitura).
  const [detalhe, setDetalhe] = useState(null);
  const [consultando, setConsultando] = useState(false);
  // Catálogo dos FILTROS (inclui itens inativos = registros históricos).
  const [catalogoFiltros, setCatalogoFiltros] = useState({
    especialidades: [],
    procedimentos: [],
    vinculosProcedimentos: {},
  });
  // Edição inline de um bloqueio da tabela.
  const [editando, setEditando] = useState(null);
  const [salvandoEdicao, setSalvandoEdicao] = useState(false);
  const [excluindoId, setExcluindoId] = useState(null);

  // Consulta no backend: os filtros combinam entre si (AND) e a paginação é
  // feita lá (100 por página). Filtrar sem filtro devolve TODOS os bloqueios.
  const consultar = useCallback(async (filtrosConsulta = filtros, pagina = 1) => {
    setConsultando(true);
    setErro("");
    try {
      const res = await listarBloqueios({ ...filtrosConsulta, pagina });
      if (!res.success) {
        setErro(res.error || "Não foi possível consultar os bloqueios.");
        setConsultou(false);
        return res;
      }
      setBloqueios(res.data || []);
      setTotal(res.total ?? (res.data || []).length);
      setValorTotal(res.valorTotal || "0.00");
      setPagina(res.pagina ?? 1);
      setTotalPaginas(res.totalPaginas ?? 1);
      setConsultou(true);
      return res;
    } finally {
      setConsultando(false);
    }
  }, [filtros]);

  useEffect(() => {
    let vivo = true;
    (async () => {
      // Nada é listado na abertura: só o catálogo dos filtros.
      const cats = await obterCatalogoParaFiltros();
      if (vivo && cats.success) {
        setCatalogoFiltros({
          especialidades: cats.especialidades || [],
          procedimentos: cats.procedimentos || [],
          vinculosProcedimentos: cats.vinculosProcedimentos || {},
        });
      }
    })();
    return () => {
      vivo = false;
    };
  }, []);

  // Procedimentos exibidos no filtro: sem especialidade, TODOS; com
  // especialidade, apenas os vinculados a ela. O campo nunca é desabilitado.
  const procedimentosDoFiltro = useMemo(() => {
    const todos = catalogoFiltros.procedimentos || [];
    const espId = filtros.especialidadeId;
    if (!espId) return todos;
    const vinculados = new Set(
      catalogoFiltros.vinculosProcedimentos?.[String(espId)] || [],
    );
    return todos.filter((p) => vinculados.has(p.id));
  }, [catalogoFiltros, filtros.especialidadeId]);

  function alterarFiltro(campo, valor) {
    setFiltros((f) => {
      const proximo = { ...f, [campo]: valor };
      // Trocar a especialidade limpa o procedimento incompatível com ela.
      if (campo === "especialidadeId" && proximo.procedimentoId) {
        const vinculados = new Set(
          catalogoFiltros.vinculosProcedimentos?.[String(valor)] || [],
        );
        if (valor && !vinculados.has(Number(proximo.procedimentoId))) {
          proximo.procedimentoId = "";
        }
      }
      return proximo;
    });
  }

  function limparFiltros() {
    setFiltros(FILTROS_VAZIOS);
    setProcessoSelecionado(null);
    setBloqueios([]);
    setTotal(0);
    setValorTotal("0.00");
    setPagina(1);
    setTotalPaginas(1);
    setConsultou(false);
    setErro("");
  }


  // Busca suspensa da consulta: mesma ação de Consultar Processos.
  const buscarProcessos = (termoBusca) => buscarProcessosJudiciais(termoBusca);

  // Filtrar sem nenhum campo preenchido devolve todos os bloqueios.
  function filtrar(e) {
    e?.preventDefault?.();
    consultar(filtros, 1);
  }

  // Seleciona o paciente no container: carrega os processos elegíveis e, se
  // houver um único processo, já o escolhe (bloqueio vinculado a ele).
  async function selecionarPaciente(p) {
    setErro("");
    setPaciente(p);
    setProcesso(null);
    setResultados([]);
    setBuscou(false);
    if (!p) return;
    const res = await buscarProcessosParaBloqueio(p.cpf);
    if (!res.success) return setErro(res.error);
    const lista = res.data || [];
    setResultados(lista);
    setBuscou(true);
    if (lista.length === 1) setProcesso(lista[0]);
  }

  function limpar() {
    setPaciente(null);
    setBuscaPaciente("");
    setProcesso(null);
    setResultados([]);
    setBuscou(false);
    setValor("");
    setObservacao("");
    setData(hoje());
    setErro("");
  }

  async function salvar(e) {
    e.preventDefault();
    setErro("");
    setAviso("");

    if (!processo) return setErro("Selecione o processo que receberá o bloqueio.");
    if (!data) return setErro("Informe a data do bloqueio.");
    if (!valor || valor === "0,00") return setErro("Informe um valor maior que zero.");

    setSalvando(true);
    const res = await criarBloqueio({
      processoId: processo.id,
      dataBloqueio: data,
      valor,
      observacao,
    });
    setSalvando(false);

    if (!res.success) return setErro(res.error);

    setAviso(
      `Bloqueio de ${formatarMoedaBRL(res.data.valor)} registrado no processo ` +
        `${res.data.processo?.numeroProcesso || processo.numeroProcesso}.`,
    );
    setValor("");
    setObservacao("");
    setData(hoje());
    // Atualiza a tabela sem recarregar a página (refaz a consulta atual).
    if (consultou) await consultar(filtros);
  }

  // ── Edição e exclusão pela tabela ────────────────────────────────────────
  function abrirEdicao(b) {
    setEditando({
      id: b.id,
      numeroProcesso: b.processo?.numeroProcesso || "",
      pacienteNome: b.processo?.pacienteNome || "",
      dataBloqueio: b.dataBloqueio || hoje(),
      valor: formatarMoedaBRL(b.valor),
      observacao: b.observacao || "",
    });
    setErro("");
    setAba("novo");
  }

  async function salvarEdicao(e) {
    e.preventDefault();
    if (!editando) return;
    setErro("");
    setSalvandoEdicao(true);
    const res = await editarBloqueio(editando.id, {
      dataBloqueio: editando.dataBloqueio,
      valor: editando.valor,
      observacao: editando.observacao,
    });
    setSalvandoEdicao(false);
    if (!res.success) return setErro(res.error);
    setAviso(
      `Bloqueio do processo ${editando.numeroProcesso} atualizado ` +
        `(${formatarMoedaBRL(res.data.valor)}).`,
    );
    setEditando(null);
    if (consultou) await consultar(filtros);
  }

  async function remover(b) {
    const ok = await confirmar({
      title: "Excluir bloqueio",
      message:
        `Excluir o bloqueio de ${formatarMoedaBRL(b.valor)} de ` +
        `${dataBR(b.dataBloqueio)} do processo ${b.processo?.numeroProcesso || ""}? ` +
        "A exclusão é registrada na auditoria.",
      confirmText: "Excluir",
    });
    if (!ok) return;
    setErro("");
    setExcluindoId(b.id);
    const res = await excluirBloqueio(b.id, { confirmado: true });
    setExcluindoId(null);
    if (!res.success) return setErro(res.error);
    setDetalhe(null);
    setAviso(`Bloqueio do processo ${b.processo?.numeroProcesso || ""} excluído.`);
    if (consultou) await consultar(filtros);
  }

  return (
    <div className={styles.container}>
      {/* Container principal único, sem cabeçalho externo: o título fica no
          topo do painel (padrão Novo Pedido da Regulação). */}
      <section className={styles.painel}>
        {aviso && (
          <div className={styles.avisoSucesso} role="status">
            {aviso}
            <button type="button" onClick={() => setAviso("")} aria-label="Fechar">
              ×
            </button>
          </div>
        )}
        {erro && (
          <div className={styles.avisoErro} role="alert">
            {erro}
            <button type="button" onClick={() => setErro("")} aria-label="Fechar">
              ×
            </button>
          </div>
        )}

        <div className={styles.abas}>
          <button
            type="button"
            className={aba === "novo" ? styles.abaAtiva : styles.aba}
            onClick={() => {
              setEditando(null);
              setAba("novo");
            }}
          >
            Novo Bloqueio
          </button>
          <button
            type="button"
            className={aba === "consultar" ? styles.abaAtiva : styles.aba}
            onClick={() => setAba("consultar")}
          >
            <Search size={16} aria-hidden="true" />
            Consultar Bloqueios
          </button>
        </div>

        {aba === "novo" && (
          <div className={styles.bloco}>
            <form onSubmit={salvar} className={styles.formulario}>
              {/* BLOCO 1 — IDENTIFICAÇÃO DO PACIENTE: mesmo componente,
                  campos e distribuição do Novo Processo (dados da tabela
                  central `pessoa`, somente leitura; só a busca é editável). */}
              <div className={styles.blocoIdentificacao}>
                <IdentificacaoPaciente
                  titulo="Identificação do Paciente"
                  tituloClassName={styles.tituloSecaoBloqueio}
                  buscaLabel="Nome do Paciente"
                  buscaPlaceholder="Digite o nome ou CPF para buscar..."
                  buscaTexto={buscaPaciente}
                  onBuscaTextoChange={setBuscaPaciente}
                  onSelect={selecionarPaciente}
                  incluirIndisponiveis
                  cpfSelecionado={paciente?.cpf || ""}
                  paciente={
                    paciente
                      ? {
                          nomeMae: paciente.nomeMae,
                          dataNascimento: paciente.dataNascimento,
                          sexo: paciente.sexo,
                          telefone: paciente.telefone,
                          cpf: paciente.cpf,
                          cns: paciente.cns,
                          situacao: paciente.situacao,
                          ubsReferencia: paciente.ubsReferencia,
                          logradouro: paciente.logradouro,
                          numero: paciente.numero,
                          complemento: paciente.complemento,
                          bairro: paciente.bairro,
                          cidade: paciente.cidade,
                          uf: paciente.uf,
                          cep: paciente.cep,
                        }
                      : null
                  }
                />
              </div>

              {/* BLOCO 2 — INFORMAÇÕES DO PROCESSO E BLOQUEIO */}
              <div className={styles.cardSection}>
                <h3 className={styles.sectionHeaderTitle}>
                  INFORMAÇÕES DO PROCESSO E BLOQUEIO
                </h3>
                <div className={styles.gridProcesso}>
                  <div className={styles.fieldGroup}>
                    <label>Número do Processo *</label>
                    {resultados.length > 1 ? (
                      <select
                        value={processo ? String(processo.id) : ""}
                        onChange={(e) => {
                          const alvo = resultados.find(
                            (p) => String(p.id) === e.target.value,
                          );
                          setProcesso(alvo || null);
                        }}
                        required
                      >
                        <option value="">Selecione o processo</option>
                        {resultados.map((p) => (
                          <option key={p.id} value={String(p.id)}>
                            {`${p.numeroProcesso}${
                              p.especialidadeNome ? ` · ${p.especialidadeNome}` : ""
                            }${p.procedimentoNome ? ` / ${p.procedimentoNome}` : ""}`}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={processo?.numeroProcesso || ""}
                        readOnly
                        placeholder="Selecione o paciente"
                      />
                    )}
                    <span className={styles.dica}>
                      {!paciente
                        ? "Selecione o paciente para carregar o processo."
                        : resultados.length === 0
                          ? "Nenhum processo elegível para bloqueio."
                          : resultados.length === 1
                            ? "Este paciente possui um único processo: o bloqueio será vinculado a ele."
                            : "Este paciente possui vários processos: escolha aquele que receberá o bloqueio."}
                    </span>
                  </div>

                  <div className={styles.fieldGroup}>
                    <label>Número da Pasta</label>
                    <input
                      type="text"
                      value={
                        processo
                          ? processo.numeroPastaPaciente || processo.numeroPasta || ""
                          : ""
                      }
                      readOnly
                      placeholder="—"
                    />
                  </div>

                  <div className={styles.fieldGroup}>
                    <label>Especialidade</label>
                    <input
                      type="text"
                      value={processo?.especialidadeNome || ""}
                      readOnly
                      placeholder="—"
                    />
                  </div>

                  <div className={styles.fieldGroup}>
                    <label>Procedimento</label>
                    <input
                      type="text"
                      value={processo?.procedimentoNome || ""}
                      readOnly
                      placeholder="—"
                    />
                  </div>

                  <div className={styles.fieldGroup}>
                    <label>Data do Bloqueio *</label>
                    <input
                      type="date"
                      value={data}
                      onChange={(e) => setData(e.target.value)}
                      required
                    />
                  </div>

                  <div className={styles.fieldGroup}>
                    <label>Valor do Bloqueio (R$) *</label>
                    <input
                      type="text"
                      value={valor}
                      onChange={(e) => setValor(mascararMoeda(e.target.value))}
                      placeholder="0,00"
                      inputMode="numeric"
                      required
                    />
                  </div>

                  <div className={`${styles.fieldGroup} ${styles.colJustificativa}`}>
                    <label>Observação</label>
                    <textarea
                      rows={2}
                      maxLength={255}
                      value={observacao}
                      onChange={(e) => setObservacao(e.target.value)}
                      placeholder="Opcional"
                    />
                  </div>
                </div>

                {paciente && buscou && resultados.length === 0 && (
                  <p className={styles.dica} role="alert">
                    Este paciente não possui processos elegíveis para bloqueio.
                    O registro do bloqueio está impedido.
                  </p>
                )}
              </div>

              <BarraAcoesCadastro>
                <button type="button" className={styles.botaoSecundario} onClick={limpar}>
                  Cancelar
                </button>
                {podeCriar && (
                  <button
                    type="submit"
                    className={styles.botaoPrimario}
                    disabled={
                      salvando ||
                      !processo ||
                      (buscou && resultados.length === 0)
                    }
                  >
                    {salvando ? "Salvando…" : "Registrar bloqueio"}
                  </button>
                )}
              </BarraAcoesCadastro>

              {!podeCriar && (
                <span className={styles.dica}>
                  Seu perfil consulta processos, mas não registra bloqueios.
                </span>
              )}
            </form>
          </div>
        )}

        {aba === "novo" && editando && (
          <div className={styles.blocoEdicao}>
            <h3 className={styles.secaoTitulo}>
              Editar bloqueio · processo {editando.numeroProcesso}
            </h3>
            <span className={styles.dica}>{editando.pacienteNome}</span>
            <form onSubmit={salvarEdicao} className={styles.formulario}>
              <div className={styles.linha}>
                <div className={styles.campo}>
                  <label className={styles.label}>Data do bloqueio *</label>
                  <input
                    type="date"
                    className={styles.input}
                    value={editando.dataBloqueio}
                    onChange={(e) =>
                      setEditando((x) => ({ ...x, dataBloqueio: e.target.value }))
                    }
                    required
                  />
                </div>
                <div className={styles.campo}>
                  <label className={styles.label}>Valor do bloqueio (R$) *</label>
                  <input
                    className={styles.input}
                    value={editando.valor}
                    onChange={(e) =>
                      setEditando((x) => ({ ...x, valor: mascararMoeda(e.target.value) }))
                    }
                    inputMode="numeric"
                    required
                  />
                </div>
              </div>
              <div className={styles.campoGrande}>
                <label className={styles.label}>Observação</label>
                <input
                  className={styles.input}
                  value={editando.observacao}
                  onChange={(e) =>
                    setEditando((x) => ({ ...x, observacao: e.target.value }))
                  }
                  maxLength={255}
                  placeholder="Opcional"
                />
              </div>
              <div className={styles.acoesForm}>
                <button
                  type="button"
                  className={styles.botaoSecundario}
                  onClick={() => setEditando(null)}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className={styles.botaoPrimario}
                  disabled={salvandoEdicao}
                >
                  {salvandoEdicao ? "Salvando…" : "Salvar alterações"}
                </button>
              </div>
            </form>
          </div>
        )}

        {aba === "consultar" && (
          <>
            {/* ── FILTROS (mesmo card de Consultar Processos) ─────────────── */}
              <form className={consultaStyles.cardFiltros} onSubmit={filtrar}>
                <div className={consultaStyles.cardFiltrosHeader}>
                  <h4>Filtros da Consulta</h4>
                </div>

                <div className={consultaStyles.gridFiltros}>
                  <div className={consultaStyles.colBuscaProcessos}>
                    <SeletorProcesso
                      label="Buscar Registro"
                      placeholder="Digite o nome, CPF, número do processo ou pasta..."
                      selecionado={processoSelecionado}
                      onSelect={(p) => {
                        setProcessoSelecionado(p);
                        // Selecionar no dropdown preenche o filtro do backend.
                        setFiltros((f) => ({ ...f, busca: p ? p.numeroProcesso : "" }));
                      }}
                      buscar={buscarProcessos}
                    />
                  </div>

                  <div className={`${consultaStyles.fieldGroup} ${consultaStyles.colEspecialidade}`}>
                    <label>Especialidade</label>
                    <select
                      value={filtros.especialidadeId}
                      onChange={(e) => alterarFiltro("especialidadeId", e.target.value)}
                    >
                      <option value="">Todas</option>
                      {(catalogoFiltros.especialidades || []).map((esp) => (
                        <option key={esp.id} value={String(esp.id)}>
                          {esp.nome}
                          {esp.ativo === false ? " (inativa)" : ""}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className={`${consultaStyles.fieldGroup} ${consultaStyles.colProcedimentoProcessos}`}>
                    <label>Procedimento</label>
                    <select
                      value={filtros.procedimentoId}
                      onChange={(e) => alterarFiltro("procedimentoId", e.target.value)}
                    >
                      <option value="">Todos</option>
                      {procedimentosDoFiltro.map((pr) => (
                        <option key={pr.id} value={String(pr.id)}>
                          {pr.nome}
                          {pr.ativo === false ? " (inativo)" : ""}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className={`${consultaStyles.fieldGroup} ${consultaStyles.colPeriodoProcessos}`}>
                    <label>Período da Data CI</label>
                    <div className={consultaStyles.periodo}>
                      <input
                        type="date"
                        value={filtros.dataInicio}
                        onChange={(e) => alterarFiltro("dataInicio", e.target.value)}
                        aria-label="Data inicial do bloqueio"
                      />
                      <span>até</span>
                      <input
                        type="date"
                        value={filtros.dataFim}
                        onChange={(e) => alterarFiltro("dataFim", e.target.value)}
                        aria-label="Data final do bloqueio"
                      />
                    </div>
                  </div>
                </div>

                {/* Separador entre os campos e a linha de ações (mesmo padrão
                    da Consulta de Processos e da Farmácia Judicial). */}
                <div className={consultaStyles.separadorFiltros} />

                <div className={consultaStyles.filtrosAcoes}>
                  <button type="submit" className={consultaStyles.btnPrimario} disabled={consultando}>
                    <Filter size={16} strokeWidth={2.5} aria-hidden="true" />
                    {consultando ? "Filtrando…" : "Filtrar"}
                  </button>
                  <button
                    type="button"
                    className={consultaStyles.btnGhost}
                    onClick={limparFiltros}
                    disabled={consultando}
                  >
                    Limpar filtros
                  </button>
                </div>
              </form>

              {/* ── ESTADO INICIAL: nada é listado até clicar em Filtrar ─── */}
              {!consultou && (
                <div className={consultaStyles.estadoInicial}>
                  <SearchX size={44} strokeWidth={1.5} aria-hidden="true" />
                  <h3>Nenhuma consulta realizada</h3>
                  <p>
                    Selecione os filtros ou clique em Filtrar para consultar todos
                    os bloqueios.
                  </p>
                </div>
              )}

              {/* ── RESULTADOS (só após consultar) ──────────────────────── */}
              {consultou && (
                <div className={consultaStyles.resultados}>
                  <div className={consultaStyles.resumo}>
                    <span>
                      <strong>{total}</strong>{" "}
                      {total === 1 ? "registro encontrado" : "registros encontrados"}
                      {" · "}
                      Valor total: <strong>{formatarMoedaBRL(valorTotal)}</strong>
                    </span>
                    <span className={consultaStyles.resumoPagina}>
                      Página {pagina} de {totalPaginas} · 100 por página
                    </span>
                  </div>

                  <div className={consultaStyles.tabelaWrapper}>
                    <table className={consultaStyles.tabela}>
                      <thead>
                        <tr>
                          <th>Número da Pasta</th>
                          <th>Nome do Paciente</th>
                          <th>Número do Processo</th>
                          <th>Data do Bloqueio</th>
                          <th className={consultaStyles.colAcoes}>Ações</th>
                        </tr>
                      </thead>
                      <tbody>
                        {bloqueios.length === 0 && (
                          <tr>
                            <td colSpan={5} className={consultaStyles.tabelaVazia}>
                              Nenhum registro encontrado
                            </td>
                          </tr>
                        )}
                        {bloqueios.map((b) => (
                          <tr
                            key={b.id}
                            className={consultaStyles.linhaClicavel}
                            onClick={() => setDetalhe(b)}
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") setDetalhe(b);
                            }}
                            title="Clique para visualizar o bloqueio completo"
                          >
                            <td>{b.processo?.numeroPasta || "—"}</td>
                            <td>{b.processo?.pacienteNome || "—"}</td>
                            <td>{b.processo?.numeroProcesso || "—"}</td>
                            <td>{dataBR(b.dataBloqueio)}</td>
                            <td
                              className={consultaStyles.celulaAcoes}
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className={consultaStyles.acoesLinha}>
                                {podeEditar && (
                                  <BotaoEditar
                                    onClick={() => abrirEdicao(b)}
                                    title="Editar bloqueio"
                                    aria-label={`Editar bloqueio do processo ${b.processo?.numeroProcesso || ""}`}
                                  >
                                    Editar
                                  </BotaoEditar>
                                )}
                                {podeExcluir && (
                                  <button
                                    type="button"
                                    className={consultaStyles.btnPerigo}
                                    onClick={() => remover(b)}
                                    disabled={excluindoId === b.id}
                                    title="Excluir bloqueio"
                                    aria-label={`Excluir bloqueio do processo ${b.processo?.numeroProcesso || ""}`}
                                  >
                                    {excluindoId === b.id ? "Excluindo…" : "Excluir"}
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className={consultaStyles.paginacao}>
                    <button
                      type="button"
                      className={consultaStyles.btnGhost}
                      disabled={pagina <= 1 || consultando}
                      onClick={() => consultar(filtros, pagina - 1)}
                    >
                      ← Anterior
                    </button>
                    <span>
                      Página {pagina} de {totalPaginas}
                    </span>
                    <button
                      type="button"
                      className={consultaStyles.btnGhost}
                      disabled={pagina >= totalPaginas || consultando}
                      onClick={() => consultar(filtros, pagina + 1)}
                    >
                      Próxima →
                    </button>
                  </div>
                </div>
              )}
          </>
        )}

      {/* ── VISUALIZAÇÃO COMPLETA DO BLOQUEIO (somente leitura) ─────────────
          Mesmo componente, layout e comportamento de Consultar Processos da
          Farmácia Judicial: painel modal, seções em cards e campos de leitura.
          Sem botões de edição ou exclusão. */}
      {detalhe && (
        <div
          className={consultaStyles.painelFundo}
          role="presentation"
          onClick={() => setDetalhe(null)}
        >
          <div
            className={consultaStyles.painelDetalhe}
            role="dialog"
            aria-modal="true"
            aria-label="Detalhes do bloqueio"
            onClick={(e) => e.stopPropagation()}
          >
            <div className={consultaStyles.painelTopo}>
              <h3>Detalhes do bloqueio</h3>
              <button
                type="button"
                className={consultaStyles.btnFechar}
                onClick={() => setDetalhe(null)}
                aria-label="Fechar"
              >
                ×
              </button>
            </div>

            <div className={consultaStyles.corpoDetalhe}>
              {/* 1. IDENTIFICAÇÃO DO PACIENTE */}
              <div className={consultaStyles.cardSection}>
                <h4 className={consultaStyles.sectionHeaderTitle}>
                  Identificação do Paciente
                </h4>
                <div className={consultaStyles.grid3}>
                  <div className={consultaStyles.campoLeitura}>
                    <label>Nome do Paciente</label>
                    <input readOnly value={detalhe.processo?.pacienteNome || "—"} />
                  </div>
                  <div className={consultaStyles.campoLeitura}>
                    <label>CPF</label>
                    <input
                      readOnly
                      value={formatarCpfExibicao(detalhe.processo?.pacienteCpf) || "—"}
                    />
                  </div>
                  <div className={consultaStyles.campoLeitura}>
                    <label>CNS (Cartão SUS)</label>
                    <input readOnly value={detalhe.processo?.pacienteCns || "—"} />
                  </div>
                  <div className={consultaStyles.campoLeitura}>
                    <label>Data de Nascimento</label>
                    <input readOnly value={dataBR(detalhe.processo?.pacienteNascimento)} />
                  </div>
                  <div className={consultaStyles.campoLeitura}>
                    <label>Sexo</label>
                    <input readOnly value={detalhe.processo?.pacienteSexo || "—"} />
                  </div>
                  <div className={consultaStyles.campoLeitura}>
                    <label>Telefone</label>
                    <input
                      readOnly
                      value={mascararTelefone(detalhe.processo?.pacienteTelefone) || "—"}
                    />
                  </div>
                  <div className={consultaStyles.campoLeitura}>
                    <label>Nome da Mãe</label>
                    <input readOnly value={detalhe.processo?.pacienteNomeMae || "—"} />
                  </div>
                </div>
              </div>

              {/* 2. INFORMAÇÕES DO PROCESSO */}
              <div className={consultaStyles.cardSection}>
                <h4 className={consultaStyles.sectionHeaderTitle}>
                  2. Informações do Processo
                </h4>
                <div className={consultaStyles.grid3}>
                  <div className={consultaStyles.campoLeitura}>
                    <label>Número do Processo</label>
                    <input readOnly value={detalhe.processo?.numeroProcesso || "—"} />
                  </div>
                  <div className={consultaStyles.campoLeitura}>
                    <label>Número da Pasta</label>
                    <input readOnly value={detalhe.processo?.numeroPasta || "—"} />
                  </div>
                  <div className={consultaStyles.campoLeitura}>
                    <label>Status do Processo</label>
                    <input
                      readOnly
                      value={
                        String(detalhe.processo?.status || "").toUpperCase() === "INATIVO"
                          ? "Inativo"
                          : "Ativo"
                      }
                      className={
                        String(detalhe.processo?.status || "").toUpperCase() === "INATIVO"
                          ? consultaStyles.situacaoInativa
                          : consultaStyles.situacaoAtiva
                      }
                    />
                  </div>
                  <div className={consultaStyles.campoLeitura}>
                    <label>Especialidade</label>
                    <input readOnly value={detalhe.processo?.especialidadeNome || "—"} />
                  </div>
                  <div className={consultaStyles.campoLeitura}>
                    <label>Procedimento</label>
                    <input readOnly value={detalhe.processo?.procedimentoNome || "—"} />
                  </div>
                  <div className={consultaStyles.campoLeitura}>
                    <label>Data do Cadastro</label>
                    <input readOnly value={formatarDataHora(detalhe.processo?.dataCadastro)} />
                  </div>
                </div>
              </div>

              {/* 3. DADOS DO BLOQUEIO */}
              <div className={consultaStyles.cardSection}>
                <h4 className={consultaStyles.sectionHeaderTitle}>
                  3. Dados do Bloqueio
                </h4>
                <div className={consultaStyles.grid3}>
                  <div className={consultaStyles.campoLeitura}>
                    <label>Data do Bloqueio</label>
                    <input readOnly value={dataBR(detalhe.dataBloqueio)} />
                  </div>
                  <div className={consultaStyles.campoLeitura}>
                    <label>Valor do Bloqueio</label>
                    <input readOnly value={formatarMoedaBRL(detalhe.valor)} />
                  </div>
                  <div className={consultaStyles.campoLeitura}>
                    <label>Registrado em</label>
                    <input readOnly value={formatarDataHora(detalhe.criadoEm)} />
                  </div>
                </div>

                {detalhe.observacao && (
                  <div className={consultaStyles.campoLeituraLargo}>
                    <label>Observação</label>
                    <textarea readOnly rows={2} value={detalhe.observacao} />
                  </div>
                )}
              </div>
            </div>

            <div className={consultaStyles.acoesDetalhe}>
              <button
                type="button"
                className={consultaStyles.btnGhost}
                onClick={() => setDetalhe(null)}
              >
                Fechar
              </button>
              {podeEditar && (
                <button
                  type="button"
                  className={consultaStyles.btnEditar}
                  onClick={() => {
                    const b = detalhe;
                    setDetalhe(null);
                    abrirEdicao(b);
                  }}
                >
                  ✎ Editar
                </button>
              )}
              {podeExcluir && (
                <button
                  type="button"
                  className={consultaStyles.btnPerigo}
                  onClick={() => remover(detalhe)}
                  disabled={excluindoId === detalhe.id}
                >
                  {excluindoId === detalhe.id ? "Excluindo…" : "Excluir"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      </section>
    </div>
  );
}