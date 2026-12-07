"use client";

// ═══════════════════════════════════════════════════════════════════════════
// ROTA — Processos Administrativos › Consultar Registros
//
// Mesmo padrão da Consulta da Farmácia Judicial: card de filtros, Filtrar /
// Limpar filtros à direita, estado inicial sem consulta, tabela com 100
// registros por página (filtros no backend), linha clicável para o detalhe e
// exportação Excel completa (respeita os filtros, sem paginação).
// ═══════════════════════════════════════════════════════════════════════════

import { useEffect, useState } from "react";
import { Filter, SearchX, FileDown, Eye, Pencil } from "lucide-react";
import BotaoAcao from "@/components/BotaoAcao";
import SeletorPaciente from "@/components/SeletorPaciente";
import {
  listarRotas,
  obterRota,
  dadosExportacaoRota,
  obterBairrosRota,
} from "./actions";
import { DEMANDAS_ROTA, ENTREGAS_ROTA, LETRAS_ROTA } from "./constantes";
import { gerarExcelRota } from "./rotaExcel";
import styles from "./Rota.module.css";

const FILTROS_VAZIOS = {
  paciente: "",
  numeroProcesso: "",
  demanda: "TODOS",
  diagnostico: "",
  entregaDias: "",
  rota: "",
  bairro: "",
  insumo: "",
  dataInicio: "",
  dataFim: "",
};

const rotuloDemanda = (v) =>
  DEMANDAS_ROTA.find((d) => d.valor === v)?.rotulo || v || "—";

const rotuloEntrega = (v) =>
  ENTREGAS_ROTA.find((e) => e.valor === Number(v))?.rotulo || "—";

const formatarCpf = (v) => {
  const d = String(v || "").replace(/\D/g, "");
  return d.length === 11
    ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`
    : v || "—";
};

export default function ConsultarRotas({
  podeEditar = false,
  podeExportar = false,
  onEditar,
}) {
  const [filtros, setFiltros] = useState(FILTROS_VAZIOS);
  const [resultado, setResultado] = useState(null);
  const [consultando, setConsultando] = useState(false);
  const [exportando, setExportando] = useState(false);
  const [erro, setErro] = useState("");
  const [detalhe, setDetalhe] = useState(null);
  // Paciente escolhido na busca suspensa (o filtro vai pelo nome completo).
  const [pacienteSelecionado, setPacienteSelecionado] = useState(null);
  // Bairros do cadastro central das pessoas com registro de Rota.
  const [bairros, setBairros] = useState([]);

  useEffect(() => {
    let ativo = true;
    obterBairrosRota().then((r) => {
      if (ativo && r?.success) setBairros(r.bairros || []);
    });
    return () => {
      ativo = false;
    };
  }, []);

  const alterar = (campo, valor) =>
    setFiltros((prev) => ({ ...prev, [campo]: valor }));

  const consultar = async (pagina = 1) => {
    setConsultando(true);
    setErro("");
    const r = await listarRotas({ ...filtros, pagina });
    setConsultando(false);
    if (!r?.success) {
      setErro(r?.error || "Erro ao consultar os registros.");
      return;
    }
    setResultado(r);
  };

  const limparFiltros = () => {
    setFiltros({ ...FILTROS_VAZIOS });
    setPacienteSelecionado(null);
    setResultado(null);
    setErro("");
  };

  const abrirDetalhe = async (id) => {
    setErro("");
    const r = await obterRota(id);
    if (!r?.success) return setErro(r?.error || "Erro ao abrir o registro.");
    setDetalhe(r.registro);
  };

  const exportar = async () => {
    setExportando(true);
    setErro("");
    const r = await dadosExportacaoRota(filtros);
    setExportando(false);
    if (!r?.success) return setErro(r?.error || "Erro ao exportar os registros.");
    if (!r.registros.length) return setErro("Nenhum registro para exportar.");
    gerarExcelRota({ registros: r.registros, insumos: r.insumos });
  };

  return (
    <div className={styles.container}>
        {erro && (
          <div className={styles.avisoErro}>
            <span>{erro}</span>
            <button type="button" onClick={() => setErro("")} title="Fechar">
              ×
            </button>
          </div>
        )}

        <div className={styles.cardFiltros}>
          <div className={styles.cardFiltrosHeader}>
            <h4>Filtros da Consulta</h4>
          </div>
          <div className={styles.filtrosLinhas}>
            {/* Linha 1 — identificação do processo (4 colunas proporcionais). */}
            <div className={`${styles.linhaFiltros} ${styles.linhaIdentificacao}`}>
            {/* Paciente no mesmo campo de busca suspensa das demais telas:
                ao clicar, abre a tabela de pessoas e os nomes vão surgindo. */}
            <div className={styles.fieldGroup}>
              <SeletorPaciente
                label="Buscar Registro"
                required
                placeholder="Digite o nome ou CPF do paciente..."
                value={pacienteSelecionado}
                onSelect={(pessoa) => {
                  setPacienteSelecionado(pessoa);
                  alterar("paciente", pessoa ? pessoa.nomeCompleto || "" : "");
                }}
                incluirIndisponiveis
              />
            </div>
            <div className={styles.fieldGroup}>
              <label>Número do Processo</label>
              <input
                value={filtros.numeroProcesso}
                onChange={(e) => alterar("numeroProcesso", e.target.value)}
                placeholder="Número do processo"
              />
            </div>

            <div className={styles.fieldGroup}>
              <label>Demanda</label>
              <select
                value={filtros.demanda}
                onChange={(e) => alterar("demanda", e.target.value)}
              >
                <option value="TODOS" disabled hidden>
                  Todos
                </option>
                {DEMANDAS_ROTA.map((d) => (
                  <option key={d.valor} value={d.valor}>
                    {d.rotulo}
                  </option>
                ))}
              </select>
            </div>
            </div>

            {/* Linha 2 — informações da rota (5 colunas proporcionais). */}
            <div className={`${styles.linhaFiltros} ${styles.linhaRota}`}>
            <div className={styles.fieldGroup}>
              <label>Entrega</label>
              <select
                value={filtros.entregaDias}
                onChange={(e) => alterar("entregaDias", e.target.value)}
              >
                <option value="" disabled hidden>
                  Todas
                </option>
                {ENTREGAS_ROTA.map((e) => (
                  <option key={e.valor} value={String(e.valor)}>
                    {e.rotulo}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.fieldGroup}>
              <label>Rota</label>
              <select
                value={filtros.rota}
                onChange={(e) => alterar("rota", e.target.value)}
              >
                <option value="" disabled hidden>
                  Todas
                </option>
                {LETRAS_ROTA.map((letra) => (
                  <option key={letra} value={letra}>
                    {letra}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.fieldGroup}>
              <label>Bairro</label>
              <select
                value={filtros.bairro}
                onChange={(e) => alterar("bairro", e.target.value)}
              >
                <option value="" disabled hidden>
                  Todos
                </option>
                {bairros.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>
            </div>

            <div className={styles.linhaAcoes}>

            <div className={styles.fieldGroup}>
              <label>Período de Cadastro</label>
              <div className={styles.periodo}>
                <input
                  type="date"
                  value={filtros.dataInicio}
                  onChange={(e) => alterar("dataInicio", e.target.value)}
                />
                <span>até</span>
                <input
                  type="date"
                  value={filtros.dataFim}
                  onChange={(e) => alterar("dataFim", e.target.value)}
                />
              </div>
            </div>
            </div>

            {/* Separador entre as datas e a linha de ações — mesmo padrão das
                consultas de Processos, Bloqueios, Junta e CCZ. */}
            <div className={styles.separadorFiltros} />

            {/* Abaixo do separador: Filtrar, Limpar filtros e Exportar Excel,
                alinhados à direita. */}
            <div className={styles.filtrosAcoes}>
              <button
                type="button"
                className={styles.btnPrimario}
                onClick={() => consultar(1)}
                disabled={consultando}
              >
                <Filter size={16} />{" "}
                {consultando ? "Consultando..." : "Filtrar"}
              </button>
              <button
                type="button"
                className={styles.btnGhost}
                onClick={limparFiltros}
              >
                Limpar filtros
              </button>
              {podeExportar && (
                <BotaoAcao variante="export" onClick={exportar} disabled={exportando}>
                  <FileDown size={16} />{" "}
                  {exportando ? "Exportando..." : "Exportar Excel"}
                </BotaoAcao>
              )}
            </div>
          </div>
        </div>

        {resultado === null ? (
          <div className={styles.estadoInicial}>
            <SearchX size={40} />
            <h3>Nenhuma consulta realizada</h3>
            <p>
              Informe os filtros desejados e clique em Filtrar. Sem filtros, a
              consulta devolve todos os registros de Rota.
            </p>
          </div>
        ) : (
          <div className={styles.resultados}>
            <div className={styles.resumo}>
              <span>
                <strong>{resultado.total}</strong>{" "}
                {resultado.total === 1 ? "registro" : "registros"}
                {resultado.totalPaginas > 1 && (
                  <span className={styles.resumoPagina}>
                    {" "}
                    · página {resultado.pagina} de {resultado.totalPaginas}
                  </span>
                )}
              </span>
            </div>

            <div className={styles.tabelaWrapper}>
              <table className={styles.tabela}>
                <thead>
                  <tr>
                    <th>Paciente</th>
                    <th>Nº Processo</th>
                    <th>Nº Pasta</th>
                    <th>Demanda</th>
                    <th>Diagnóstico</th>
                    <th>Entrega</th>
                    <th>Rota</th>
                    <th>Bairro</th>
                    <th>Insumos</th>
                    <th>Cadastro</th>
                  </tr>
                </thead>
                <tbody>
                  {resultado.registros.length === 0 ? (
                    <tr>
                      <td colSpan={10} className={styles.tabelaVazia}>
                        Nenhum registro encontrado com os filtros informados.
                      </td>
                    </tr>
                  ) : (
                    resultado.registros.map((r) => (
                      <tr
                        key={r.id}
                        className={styles.linhaClicavel}
                        onClick={() => abrirDetalhe(r.id)}
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            abrirDetalhe(r.id);
                          }
                        }}
                      >
                        <td>{r.pacienteNome}</td>
                        <td>{r.numeroProcesso}</td>
                        <td>{r.numeroPasta}</td>
                        <td>{rotuloDemanda(r.demanda)}</td>
                        <td>{r.diagnostico}</td>
                        <td>{rotuloEntrega(r.entregaDias)}</td>
                        <td>{r.rota}</td>
                        <td>{r.bairro}</td>
                        <td>{r.totalInsumos}</td>
                        <td>{r.dataCadastro}</td>
                      </tr>
                    ))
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
              <h3>Registro de Rota — {detalhe.pacienteNome}</h3>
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
                <div className={styles.sectionHeaderTitle}>Paciente</div>
                <div className={styles.gridProcesso}>
                  <div className={styles.campoLeitura}>
                    <label>Nome</label>
                    <input value={detalhe.pacienteNome || ""} readOnly />
                  </div>
                  <div className={styles.campoLeitura}>
                    <label>CPF</label>
                    <input value={formatarCpf(detalhe.cpf)} readOnly />
                  </div>
                  <div className={styles.campoLeitura}>
                    <label>Bairro</label>
                    <input value={detalhe.bairro || ""} readOnly />
                  </div>
                </div>
              </div>

              <div className={styles.cardSection}>
                <div className={styles.sectionHeaderTitle}>Dados do Processo</div>
                <div className={styles.gridProcesso}>
                  <div className={styles.campoLeitura}>
                    <label>Número do Processo</label>
                    <input value={detalhe.numeroProcesso || ""} readOnly />
                  </div>
                  <div className={styles.campoLeitura}>
                    <label>Número da Pasta</label>
                    <input value={detalhe.numeroPasta || ""} readOnly />
                  </div>
                  <div className={styles.campoLeitura}>
                    <label>Demanda</label>
                    <input value={rotuloDemanda(detalhe.demanda)} readOnly />
                  </div>
                  <div className={styles.campoLeitura}>
                    <label>Entrega</label>
                    <input value={rotuloEntrega(detalhe.entregaDias)} readOnly />
                  </div>
                  <div className={styles.campoLeitura}>
                    <label>Rota</label>
                    <input value={detalhe.rota || ""} readOnly />
                  </div>
                  <div className={styles.campoLeitura}>
                    <label>Data do Cadastro</label>
                    <input
                      value={`${detalhe.dataCadastro || "—"} ${detalhe.horaCadastro || ""}`.trim()}
                      readOnly
                    />
                  </div>
                </div>
                <div className={styles.campoLeituraLargo}>
                  <label>Diagnóstico</label>
                  <input value={detalhe.diagnostico || ""} readOnly />
                </div>
              </div>

              <div className={styles.cardSection}>
                <div className={styles.sectionHeaderTitle}>
                  Insumos ({detalhe.insumos?.length || 0})
                </div>
                <div className={styles.tabelaWrapper}>
                  <table className={styles.tabela}>
                    <thead>
                      <tr>
                        <th>Insumo</th>
                        <th>Quantidade</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detalhe.insumos?.length ? (
                        detalhe.insumos.map((i) => (
                          <tr key={i.id}>
                            <td>{i.nome}</td>
                            <td>{i.quantidade}</td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td colSpan={2} className={styles.tabelaVazia}>
                            Nenhum insumo vinculado.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
            <div className={styles.acoesDetalhe}>
              <button
                type="button"
                className={styles.btnGhost}
                onClick={() => setDetalhe(null)}
              >
                <Eye size={15} /> Fechar
              </button>
              {podeEditar && onEditar && (
                <button
                  type="button"
                  className={styles.btnEditar}
                  onClick={() => {
                    const id = detalhe.id;
                    setDetalhe(null);
                    onEditar(id);
                  }}
                >
                  <Pencil size={15} /> Editar
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
