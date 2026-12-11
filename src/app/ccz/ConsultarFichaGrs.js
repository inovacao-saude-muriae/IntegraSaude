"use client";

// ═══════════════════════════════════════════════════════════════════════════
// FICHA GRS — aba Consultar Registros
// Mesmo padrão visual e funcional das consultas do sistema (card de filtros,
// tabela com paginação, visualização somente leitura). A tabela NÃO carrega
// automaticamente: só após a ação de consulta.
// ═══════════════════════════════════════════════════════════════════════════

import { useState, useEffect, useCallback, useRef } from "react";
import { Filter, SearchX, FileDown, Eye, Pencil } from "lucide-react";
import styles from "../camara-tecnica/processos/ConsultarProcessosJudiciais.module.css";
import {
  listarFichasGrs,
  obterFichaGrs,
  buscarFichasGrsConsulta,
} from "./fichaGrsActions";
// Estilo da tabela suspensa: o mesmo da busca de animal do cadastro do CCZ.
import buscaStyles from "./CadastroAnimal.module.css";
import { gerarPdfFichaGrs } from "./fichaGrsPdf";
import { numeroQuestaoGrs } from "./fichaGrsNumeracao";

const FILTROS_VAZIOS = {
  busca: "",
  tutor: "",
  numero: "",
  periodoInicio: "",
  periodoFim: "",
};

const formatarData = (ymd) => (ymd ? ymd.split("-").reverse().join("/") : "—");

const rotulo = (v) => (String(v || "").trim() ? v : "—");

export default function ConsultarFichaGrs({ onEditar } = {}) {
  const [filtros, setFiltros] = useState(FILTROS_VAZIOS);
  const [resultado, setResultado] = useState(null);
  const [consultando, setConsultando] = useState(false);
  const [erro, setErro] = useState("");
  const [detalhe, setDetalhe] = useState(null);

  // ── Busca suspensa do campo do animal ──────────────────────────────────
  const [dropAberto, setDropAberto] = useState(false);
  const [registrosBusca, setRegistrosBusca] = useState([]);
  const [buscandoOpcoes, setBuscandoOpcoes] = useState(false);
  const buscaRef = useRef(null);
  const timerBusca = useRef(null);

  // ── Opcoes do campo "Numero da ficha" (fichas ja criadas) ───────────────
  const [numerosFicha, setNumerosFicha] = useState([]);

  useEffect(() => {
    let ativo = true;
    listarFichasGrs({}).then((res) => {
      if (!ativo || !res?.success) return;
      const numeros = [...new Set(res.data.map((l) => l.numero))]
        .filter((n) => n !== null && n !== undefined)
        .sort((x, y) => Number(x) - Number(y));
      setNumerosFicha(numeros);
    });
    return () => {
      ativo = false;
    };
  }, []);

  const carregarOpcoes = useCallback(async (termo) => {
    setBuscandoOpcoes(true);
    const res = await buscarFichasGrsConsulta(termo);
    setRegistrosBusca(res?.success ? res.data : []);
    setBuscandoOpcoes(false);
  }, []);

  useEffect(() => {
    const fora = (e) => {
      if (buscaRef.current && !buscaRef.current.contains(e.target)) {
        setDropAberto(false);
      }
    };
    document.addEventListener("mousedown", fora);
    return () => document.removeEventListener("mousedown", fora);
  }, []);

  const abrirBusca = () => {
    setDropAberto(true);
    carregarOpcoes(filtros.busca);
  };

  const digitarBusca = (valor) => {
    alterar("busca", valor);
    setDropAberto(true);
    if (timerBusca.current) clearTimeout(timerBusca.current);
    timerBusca.current = setTimeout(() => carregarOpcoes(valor), 250);
  };

  const escolherRegistro = (registro) => {
    setDropAberto(false);
    alterar("busca", registro.id);
  };

  const consultar = async (pagina = 1, usados = filtros) => {
    setConsultando(true);
    setErro("");
    const res = await listarFichasGrs({ ...usados, pagina });
    setConsultando(false);
    if (res?.success) setResultado(res);
    else {
      setResultado(null);
      setErro(res?.error || "Não foi possível consultar as fichas GRS.");
    }
  };

  const alterar = (campo, valor) =>
    setFiltros((f) => ({ ...f, [campo]: valor }));

  const abrir = async (id) => {
    const res = await obterFichaGrs(id);
    if (res?.success) setDetalhe(res.data);
    else setErro(res?.error || "Não foi possível abrir a ficha GRS.");
  };

  const baixar = async (id) => {
    const res = await obterFichaGrs(id);
    if (res?.success) await gerarPdfFichaGrs(res.data);
  };

  const linhas = resultado?.data || [];
  const total = resultado?.total || 0;

  return (
    <>
      <form
        className={styles.cardFiltros}
        onSubmit={(e) => {
          e.preventDefault();
          consultar(1);
        }}
      >
        <div className={styles.cardFiltrosHeader}>
          <h4>Filtros de consulta</h4>
        </div>
        <div className={styles.gridFiltros}>
          <div className={styles.colAnimalGrs}>
            <label>Animal (nome ou ID CCZ)</label>
            <div className={buscaStyles.inputWrapperWithIcon} ref={buscaRef}>
              <input
                value={filtros.busca}
                onChange={(e) => digitarBusca(e.target.value)}
                onClick={abrirBusca}
                onFocus={abrirBusca}
                placeholder="Nome do animal ou ID CCZ"
                autoComplete="off"
              />
              <span
                className={buscaStyles.arrowIcon}
                onClick={() => (dropAberto ? setDropAberto(false) : abrirBusca())}
              >
                {dropAberto ? "▲" : "▼"}
              </span>
              {dropAberto && (
                <div className={buscaStyles.tableDropdownMenu}>
                  <div className={buscaStyles.tableContainerScroll}>
                    <table className={buscaStyles.patientTableDropdown}>
                      <thead>
                        <tr>
                          <th>ID</th>
                          <th>Animal</th>
                          <th>Tutor</th>
                          <th>Data</th>
                        </tr>
                      </thead>
                      <tbody>
                        {buscandoOpcoes ? (
                          <tr>
                            <td colSpan="4" className={buscaStyles.noDataTd}>
                              Buscando registros...
                            </td>
                          </tr>
                        ) : registrosBusca.length > 0 ? (
                          registrosBusca.map((o) => (
                            <tr
                              key={o.id}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                escolherRegistro(o);
                              }}
                            >
                              <td>{o.id}</td>
                              <td className={buscaStyles.boldName}>
                                {o.animalNome || o.animalId || "—"}
                              </td>
                              <td>{o.tutorNome || "—"}</td>
                              <td>{o.data ? o.data.split("-").reverse().join("/") : "—"}</td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan="4" className={buscaStyles.noDataTd}>
                              Nenhum registro encontrado
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
          <div className={styles.colNumeroGrs}>
            <label>Número da ficha</label>
            <select
              value={filtros.numero}
              onChange={(e) => alterar("numero", e.target.value)}
            >
              <option value="">Todas</option>
              {numerosFicha.map((n) => (
                <option key={n} value={n}>
                  {String(n).padStart(4, "0")}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.colPeriodoGrs}>
            <label>Período da investigação</label>
            <div className={styles.periodo}>
              <input
                type="date"
                value={filtros.periodoInicio}
                onChange={(e) => alterar("periodoInicio", e.target.value)}
                aria-label="Período da investigação — de"
              />
              <span>até</span>
              <input
                type="date"
                value={filtros.periodoFim}
                onChange={(e) => alterar("periodoFim", e.target.value)}
                aria-label="Período da investigação — até"
              />
            </div>
          </div>
        </div>

        <div className={styles.separadorFiltros} />

        <div className={styles.filtrosAcoes}>
          <button
            type="submit"
            className={styles.btnPrimario}
            disabled={consultando}
          >
            <Filter size={16} /> {consultando ? "Consultando..." : "Filtrar"}
          </button>
          <button
            type="button"
            className={styles.btnGhost}
            onClick={() => {
              setFiltros(FILTROS_VAZIOS);
              setResultado(null);
              setErro("");
            }}
          >
            Limpar filtros
          </button>
        </div>
      </form>

      {erro && <div className={styles.avisoErro}>{erro}</div>}

      {!resultado ? (
        <div className={styles.estadoInicial}>
          <SearchX size={40} />
          <h3>Nenhuma consulta realizada</h3>
          <p>Defina os filtros e clique em Filtrar para ver as fichas GRS.</p>
        </div>
      ) : (
        <div className={styles.resultados}>
          <div className={styles.resumo}>
            <span>
              <strong>{total}</strong>{" "}
              {total === 1 ? "registro encontrado" : "registros encontrados"}
            </span>
            <span className={styles.resumoPagina}>
              Página {resultado.pagina} de {resultado.totalPaginas}
            </span>
          </div>

          <div className={styles.tabelaWrapper}>
            <table className={styles.tabela}>
              <thead>
                <tr>
                  <th>Nº</th>
                  <th>Data</th>
                  <th>Animal</th>
                  <th>Tutor</th>
                  <th>Município</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {linhas.length ? (
                  linhas.map((l) => (
                    <tr
                      key={l.id}
                      className={styles.linhaClicavel}
                      onClick={() => abrir(l.id)}
                    >
                      <td>{String(l.numero).padStart(4, "0")}</td>
                      <td>{formatarData(l.dataInvestigacao)}</td>
                      <td>
                        <strong>{rotulo(l.animalNome)}</strong>
                        <div className={styles.celulaSecundaria}>
                          {l.animalId}
                        </div>
                      </td>
                      <td>
                        {rotulo(l.tutorNome)}
                        <div className={styles.celulaSecundaria}>
                          {l.tutorCpf || ""}
                        </div>
                      </td>
                      <td>{rotulo(l.municipio)}</td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <div
                          className={styles.acoesDetalhe}
                          style={{ padding: 0, border: 0 }}
                        >
                          <button
                            type="button"
                            className={styles.btnGhost}
                            title="Visualizar"
                            onClick={() => abrir(l.id)}
                          >
                            <Eye size={15} /> Visualizar
                          </button>
                          {onEditar && (
                            <button
                              type="button"
                              className={styles.btnGhost}
                              title="Editar"
                              onClick={() => onEditar(l.id)}
                            >
                              <Pencil size={15} /> Editar
                            </button>
                          )}
                          <button
                            type="button"
                            className={styles.btnGhost}
                            title="Baixar PDF"
                            onClick={() => baixar(l.id)}
                          >
                            <FileDown size={15} /> PDF
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan="6" className={styles.tabelaVazia}>
                      Nenhuma ficha GRS encontrada com os filtros informados.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {resultado.totalPaginas > 1 && (
            <div className={styles.paginacao}>
              <button
                type="button"
                className={styles.btnGhost}
                disabled={resultado.pagina <= 1 || consultando}
                onClick={() => consultar(resultado.pagina - 1)}
              >
                ← Anterior
              </button>
              <span>
                Página {resultado.pagina} de {resultado.totalPaginas}
              </span>
              <button
                type="button"
                className={styles.btnGhost}
                disabled={
                  resultado.pagina >= resultado.totalPaginas || consultando
                }
                onClick={() => consultar(resultado.pagina + 1)}
              >
                Próxima →
              </button>
            </div>
          )}
        </div>
      )}

      {detalhe && (
        <div className={styles.painelFundo} onClick={() => setDetalhe(null)}>
          <div
            className={styles.painelDetalhe}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={styles.painelTopo}>
              <h3>
                Ficha GRS nº{" "}
                {detalhe.numero ? String(detalhe.numero).padStart(4, "0") : "—"}
              </h3>
              <button
                type="button"
                className={styles.btnFechar}
                onClick={() => setDetalhe(null)}
                title="Fechar"
              >
                ×
              </button>
            </div>
            <div className={styles.corpoDetalhe}>
              <div className={styles.cardSection}>
                <div className={styles.sectionHeaderTitle}>Identificação</div>
                <div className={styles.grid3}>
                  <CampoLeitura
                    label="Animal"
                    valor={rotulo(detalhe.animalNome)}
                  />
                  <CampoLeitura label="ID CCZ" valor={detalhe.animalId} />
                  <CampoLeitura
                    label="Data da investigação"
                    valor={formatarData(detalhe.dataInvestigacao)}
                  />
                  <CampoLeitura
                    label="Tutor"
                    valor={rotulo(detalhe.propNome)}
                  />
                  <CampoLeitura
                    label="CPF do tutor"
                    valor={rotulo(detalhe.propCpf)}
                  />
                  <CampoLeitura
                    label="Município"
                    valor={rotulo(detalhe.municipio)}
                  />
                </div>
              </div>

              <div className={styles.cardSection}>
                <div className={styles.sectionHeaderTitle}>
                  Questionário investigativo
                </div>
                <div className={styles.grid3}>
                  <CampoLeitura
                    label={`${numeroQuestaoGrs("municipioOrigem")}. Município de origem do animal`}
                    valor={rotulo(detalhe.municipioOrigem)}
                  />
                  <CampoLeitura
                    label={`${numeroQuestaoGrs("qtdCaes")}. Cães no local`}
                    valor={
                      detalhe.qtdCaes === null ? "—" : String(detalhe.qtdCaes)
                    }
                  />
                  <CampoLeitura
                    label={`${numeroQuestaoGrs("vacinado")}. Vacinado contra Leishmaniose`}
                    valor={rotulo(detalhe.vacinado)}
                  />
                  <CampoLeitura
                    label={`${numeroQuestaoGrs("comprovanteVacina")}. Comprovante de vacinação`}
                    valor={rotulo(detalhe.comprovanteVacina)}
                  />
                  <CampoLeitura
                    label={`${numeroQuestaoGrs("sinaisClinicos")}. Sinais clínicos`}
                    valor={rotulo(detalhe.sinaisClinicos)}
                  />
                  <CampoLeitura
                    label={`${numeroQuestaoGrs("emTratamento")}. Em tratamento`}
                    valor={rotulo(detalhe.emTratamento)}
                  />
                  <CampoLeitura
                    label={`${numeroQuestaoGrs("testeTrDpp")}. Teste TR-DPP realizado`}
                    valor={rotulo(detalhe.testeTrDpp)}
                  />
                  <CampoLeitura
                    label={`${numeroQuestaoGrs("coleiraRepelente")}. Coleira repelente`}
                    valor={rotulo(detalhe.coleiraRepelente)}
                  />
                  <CampoLeitura
                    label="Responsável pelo registro"
                    valor={rotulo(detalhe.responsavelNome)}
                  />
                </div>
              </div>
            </div>
            <div className={styles.acoesDetalhe}>
              {onEditar && (
                <button
                  type="button"
                  className={styles.btnGhost}
                  onClick={() => {
                    const id = detalhe.id;
                    setDetalhe(null);
                    onEditar(id);
                  }}
                >
                  <Pencil size={15} /> Editar
                </button>
              )}
              <button
                type="button"
                className={styles.btnPrimario}
                onClick={() => baixar(detalhe.id)}
              >
                <FileDown size={16} /> Baixar PDF
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function CampoLeitura({ label, valor }) {
  return (
    <div className={styles.campoLeitura}>
      <label>{label}</label>
      <input value={valor} readOnly />
    </div>
  );
}
