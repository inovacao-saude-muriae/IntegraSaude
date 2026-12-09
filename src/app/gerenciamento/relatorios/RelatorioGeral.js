"use client";

// RELATÓRIO GERAL — ferramenta centralizada de consulta da Pessoa Central.
//
// Estrutura: pesquisa da pessoa → identificação (container compartilhado) →
// visão geral → detalhamento por módulo → linha do tempo → auditoria.
// Os dados vêm exclusivamente do backend (`/api/gerenciamento/relatorio-geral`),
// que já aplica as permissões por módulo; aqui nada é inventado: módulo sem
// permissão aparece como restrito e módulo sem vínculo não é exibido.

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  History,
  Loader2,
  SearchX,
  ShieldCheck,
  X,
} from "lucide-react";
import IdentificacaoPaciente from "@/components/IdentificacaoPaciente";
import Pagination from "@/components/Pagination";
import { dataLocalBrDeInstante } from "@/lib/datas/diaLocal";
import { gerarPdfRelatorioGeral } from "./relatorioGeralPdf";
import {
  exportarAuditoriaExcel,
  exportarRelatorioExcel,
} from "./relatorioGeralExcel";
import styles from "./RelatorioGeral.module.css";

const NOME_MODULO = {
  REGULACAO: "Regulação",
  FARMACIA: "Farmácia Judicial",
  PROCESSOS: "Processos Judiciais",
  ROTA: "Processos Administrativos",
  JUNTA: "Junta Reguladora",
  CCZ: "CCZ",
};

// Datas sempre no dia de Brasília — a mesma convenção do servidor.
const dataBr = (v) => dataLocalBrDeInstante(v) || "—";
const dataHoraBr = (v) => {
  const d = v ? new Date(v) : null;
  if (!d || Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "America/Sao_Paulo",
  });
};
const valor = (v) => (v === null || v === undefined || v === "" ? "—" : v);
const moeda = (v) =>
  v === null || v === undefined
    ? "—"
    : Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// ── Busca de pessoas (mesmo endpoint/componente dos demais módulos) ────────
async function buscarPessoas(termo) {
  const resposta = await fetch(
    `/api/gerenciamento/relatorio-geral?termo=${encodeURIComponent(termo)}`,
    { cache: "no-store" },
  );
  const dados = await resposta.json();
  if (!resposta.ok) throw new Error(dados.error || "Falha na busca");
  return (dados.results || []).map((p) => ({
    cpf: p.cpf,
    // `nomeCompleto` é a propriedade que o SeletorPaciente usa na coluna
    // USUÁRIO/NOME; `nome` é mantida para a faixa de seleção do relatório.
    nome: p.nome,
    nomeCompleto: p.nomeCompleto || p.nome,
    cns: p.cns,
    nomeMae: p.nomeMae,
    dataNascimento: p.dataNascimento,
    situacao: p.situacao,
    ubs: p.ubs,
  }));
}

export default function RelatorioGeral() {
  const [buscaTexto, setBuscaTexto] = useState("");
  const [cpfSelecionado, setCpfSelecionado] = useState("");
  const [relatorio, setRelatorio] = useState(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState("");
  const [aba, setAba] = useState("GERAL");
  const [secoesAbertas, setSecoesAbertas] = useState({});

  const carregar = useCallback(async (cpf) => {
    setCarregando(true);
    setErro("");
    try {
      const resposta = await fetch(
        `/api/gerenciamento/relatorio-geral?cpf=${encodeURIComponent(cpf)}`,
        { cache: "no-store" },
      );
      const dados = await resposta.json();
      if (!resposta.ok) throw new Error(dados.error || "Erro ao carregar o relatório");
      setRelatorio(dados);
      // Todas as seções nascem abertas: seção vazia nem é renderizada.
      const abertas = {};
      for (const chave of Object.keys(dados.modulos || {})) abertas[chave] = true;
      setSecoesAbertas(abertas);
    } catch (e) {
      setRelatorio(null);
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }, []);

  const selecionar = (pessoa) => {
    if (!pessoa) return;
    setCpfSelecionado(pessoa.cpf);
    setBuscaTexto(pessoa.nomeCompleto || pessoa.nome || "");
    setAba("GERAL");
    carregar(pessoa.cpf);
  };

  const limpar = () => {
    setCpfSelecionado("");
    setBuscaTexto("");
    setRelatorio(null);
    setErro("");
  };

  const identificacao = useMemo(() => {
    if (!relatorio) return null;
    const i = relatorio.identificacao;
    return {
      cpf: i.cpf,
      nomeCompleto: i.nome,
      cns: i.cns,
      dataNascimento: i.dataNascimento,
      sexo: i.sexo,
      nomeMae: i.nomeMae,
      telefone: i.telefone,
      endereco: i.endereco,
      situacao: i.situacao,
      ubs: i.ubs,
    };
  }, [relatorio]);

  return (
    <div className={styles.container}>
      {/* ── Pesquisa + identificação ── */}
      <IdentificacaoPaciente
        titulo="Relatório Geral da Pessoa"
        tituloClassName={styles.tituloSecao}
        buscaLabel="Pesquisar Pessoa"
        buscaPlaceholder="Nome completo, CPF ou CNS..."
        buscaTexto={buscaTexto}
        onBuscaTextoChange={setBuscaTexto}
        onSelect={selecionar}
        buscar={buscarPessoas}
        cpfSelecionado={cpfSelecionado}
        paciente={identificacao}
        modoRelatorio
      />

      {relatorio && (
        <div className={styles.faixaInfo}>
          <span>
            <strong>UBS de referência:</strong> {valor(relatorio.identificacao.ubs)}
          </span>
          <span>
            <strong>Nº da pasta:</strong> {valor(relatorio.identificacao.numeroPasta)}
          </span>
          <button type="button" className={styles.btnSecundario} onClick={limpar}>
            <X size={15} /> Limpar consulta
          </button>
        </div>
      )}

      {carregando && (
        <p className={styles.estado}>
          <Loader2 size={16} className={styles.girando} /> Carregando dados da pessoa...
        </p>
      )}

      {!carregando && erro && (
        <p className={styles.estadoErro}>
          <AlertTriangle size={16} /> {erro}
        </p>
      )}

      {!carregando && !erro && !relatorio && (
        <div className={styles.vazio}>
          <SearchX size={38} />
          <p>Nenhuma consulta realizada</p>
          <span>Pesquise a pessoa por nome completo, CPF ou CNS.</span>
        </div>
      )}

      {relatorio && !carregando && (
        <>
          {relatorio.restritos?.length > 0 && (
            <p className={styles.aviso}>
              <ShieldCheck size={15} /> Sem permissão de leitura em:{" "}
              {relatorio.restritos.map((m) => NOME_MODULO[m] || m).join(", ")}.
            </p>
          )}

          <div className="paginaAbas" role="tablist" aria-label="Relatório Geral">
            {[
              ["GERAL", "Visão Geral"],
              ["MODULOS", "Detalhamento por Módulo"],
              ["LINHA", "Linha do Tempo"],
              ...(relatorio.permissoes.auditoria ? [["AUDITORIA", "Auditoria"]] : []),
            ].map(([chave, rotulo]) => (
              <button
                key={chave}
                type="button"
                role="tab"
                aria-selected={aba === chave}
                className={`paginaAba ${aba === chave ? "paginaAbaAtiva" : ""}`}
                onClick={() => setAba(chave)}
              >
                {rotulo}
              </button>
            ))}
          </div>

          <div className={styles.acoesExportacao}>
            <button
              type="button"
              className={styles.btnSecundario}
              onClick={() => gerarPdfRelatorioGeral(relatorio)}
            >
              <FileText size={15} /> Exportar PDF
            </button>
            {relatorio.permissoes.exportar && (
              <button
                type="button"
                className={styles.btnSecundario}
                onClick={() => exportarRelatorioExcel(relatorio)}
              >
                <FileSpreadsheet size={15} /> Exportar Excel
              </button>
            )}
          </div>

          {aba === "GERAL" && <VisaoGeral relatorio={relatorio} />}
          {aba === "MODULOS" && (
            <Detalhamento
              relatorio={relatorio}
              abertas={secoesAbertas}
              onToggle={(chave) =>
                setSecoesAbertas((a) => ({ ...a, [chave]: !a[chave] }))
              }
            />
          )}
          {aba === "LINHA" && <LinhaDoTempo relatorio={relatorio} />}
          {aba === "AUDITORIA" && relatorio.permissoes.auditoria && (
            <AuditoriaPessoa relatorio={relatorio} />
          )}
        </>
      )}
    </div>
  );
}

// ── Visão geral ────────────────────────────────────────────────────────────
function VisaoGeral({ relatorio }) {
  const r = relatorio.resumo;
  const cards = [
    ["Regulação", "Pedidos", r.regulacao, "REGULACAO"],
    ["Farmácia Judicial", "Dispensações", r.farmaciaDispensacoes, "FARMACIA"],
    ["Farmácia Judicial", "Medicamentos", r.farmaciaMedicamentos, "FARMACIA"],
    ["Processos Judiciais", "Processos", r.processos, "PROCESSOS"],
    ["Processos Judiciais", "Bloqueios", r.bloqueios, "PROCESSOS"],
    ["Processos Administrativos", "Registros", r.rota, "ROTA"],
    ["Junta Reguladora", "Atendimentos", r.junta, "JUNTA"],
    ["CCZ", "Animais", r.animais, "CCZ"],
    ["CCZ", "Acompanhamentos", r.cczRegistros, "CCZ"],
  ];
  const semVinculo = cards.every(([, , n]) => !n);
  return (
    <section className={styles.bloco}>
      <h3 className={styles.blocoTitulo}>Visão geral dos vínculos</h3>
      <div className={styles.cards}>
        {cards.map(([modulo, rotulo, numero, chave], i) => (
          <div
            key={`${chave}-${rotulo}-${i}`}
            className={`${styles.card} ${!numero ? styles.cardZero : ""}`}
          >
            <span className={styles.cardModulo}>{modulo}</span>
            <strong className={styles.cardNumero}>{numero}</strong>
            <span className={styles.cardRotulo}>{rotulo}</span>
          </div>
        ))}
      </div>
      {semVinculo && (
        <p className={styles.aviso}>
          Esta pessoa não possui registros vinculados nos módulos autorizados.
        </p>
      )}
    </section>
  );
}

// ── Detalhamento por módulo ────────────────────────────────────────────────
function Secao({ chave, titulo, total, aberta, onToggle, children }) {
  return (
    <section className={styles.secao}>
      <button type="button" className={styles.secaoCabecalho} onClick={onToggle}>
        <span>{titulo}</span>
        <span className={styles.secaoTotal}>
          {total} registro{total === 1 ? "" : "s"}
        </span>
        <span className={styles.secaoSeta}>{aberta ? "−" : "+"}</span>
      </button>
      {aberta && <div className={styles.secaoCorpo}>{children}</div>}
    </section>
  );
}

function Tabela({ colunas, linhas }) {
  return (
    <div className={styles.tabelaWrapper}>
      <table className={styles.tabela}>
        <thead>
          <tr>
            {colunas.map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {linhas.map((linha, i) => (
            <tr key={i}>
              {linha.map((celula, j) => (
                <td key={j}>{valor(celula)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Detalhamento({ relatorio, abertas, onToggle }) {
  const { modulos } = relatorio;
  const chaves = Object.keys(modulos);
  if (chaves.length === 0) {
    return <p className={styles.aviso}>Nenhum módulo com registros vinculados.</p>;
  }

  return (
    <div className={styles.secoes}>
      {modulos.REGULACAO && (
        <Secao
          chave="REGULACAO"
          titulo="Regulação — solicitações"
          total={modulos.REGULACAO.total}
          aberta={abertas.REGULACAO}
          onToggle={() => onToggle("REGULACAO")}
        >
          <Tabela
            colunas={["Data", "Procedimento", "Risco", "Cota", "Situação", "Liberação", "Valor"]}
            linhas={modulos.REGULACAO.itens.map((i) => [
              dataBr(i.data),
              i.titulo,
              i.classificacaoRisco,
              i.cota,
              i.situacao,
              dataBr(i.dataLiberacao),
              moeda(i.valor),
            ])}
          />
        </Secao>
      )}

      {modulos.FARMACIA && (
        <Secao
          chave="FARMACIA"
          titulo="Farmácia Judicial — dispensações"
          total={modulos.FARMACIA.total}
          aberta={abertas.FARMACIA}
          onToggle={() => onToggle("FARMACIA")}
        >
          <Tabela
            colunas={["Data", "Medicamento", "Lote", "Quantidade"]}
            linhas={modulos.FARMACIA.itens.map((i) => [
              dataBr(i.data),
              i.titulo,
              i.subtitulo,
              i.quantidade,
            ])}
          />
          {modulos.FARMACIA.tratamentos.length > 0 && (
            <>
              <h4 className={styles.subtitulo}>Medicamentos vinculados</h4>
              <Tabela
                colunas={["Medicamento", "Qtd. prevista/mês", "Situação"]}
                linhas={modulos.FARMACIA.tratamentos.map((t) => [
                  t.medicamento,
                  t.qtdPrevista,
                  t.ativo ? "Ativo" : "Inativo",
                ])}
              />
            </>
          )}
        </Secao>
      )}

      {modulos.PROCESSOS && (
        <Secao
          chave="PROCESSOS"
          titulo="Processos Judiciais"
          total={modulos.PROCESSOS.total}
          aberta={abertas.PROCESSOS}
          onToggle={() => onToggle("PROCESSOS")}
        >
          <Tabela
            colunas={["Cadastro", "Processo", "Pasta", "Especialidade", "Situação"]}
            linhas={modulos.PROCESSOS.itens.map((i) => [
              dataBr(i.data),
              i.titulo,
              i.subtitulo,
              i.especialidade,
              i.situacao,
            ])}
          />
          {modulos.PROCESSOS.itens.some((i) => i.bloqueios.length > 0) && (
            <>
              <h4 className={styles.subtitulo}>Bloqueios judiciais</h4>
              <Tabela
                colunas={["Data do bloqueio", "Processo", "Valor", "Observação"]}
                linhas={modulos.PROCESSOS.itens.flatMap((i) =>
                  i.bloqueios.map((b) => [
                    dataBr(b.data),
                    i.titulo,
                    moeda(b.valor),
                    b.observacao,
                  ]),
                )}
              />
            </>
          )}
        </Secao>
      )}

      {modulos.ROTA && (
        <Secao
          chave="ROTA"
          titulo="Processos Administrativos — rota"
          total={modulos.ROTA.total}
          aberta={abertas.ROTA}
          onToggle={() => onToggle("ROTA")}
        >
          <Tabela
            colunas={["Cadastro", "Processo", "Pasta", "Demanda", "Entrega", "Rota", "Bairro"]}
            linhas={modulos.ROTA.itens.map((i) => [
              dataBr(i.data),
              i.titulo,
              i.subtitulo,
              i.demanda,
              i.entrega,
              i.rota,
              i.bairro,
            ])}
          />
          {modulos.ROTA.itens.some((i) => i.insumos.length > 0) && (
            <>
              <h4 className={styles.subtitulo}>Insumos vinculados</h4>
              <Tabela
                colunas={["Processo", "Insumo", "Quantidade"]}
                linhas={modulos.ROTA.itens.flatMap((i) =>
                  i.insumos.map((x) => [i.titulo, x.nome, x.quantidade]),
                )}
              />
            </>
          )}
        </Secao>
      )}

      {modulos.JUNTA && (
        <Secao
          chave="JUNTA"
          titulo="Junta Reguladora — atendimentos"
          total={modulos.JUNTA.total}
          aberta={abertas.JUNTA}
          onToggle={() => onToggle("JUNTA")}
        >
          <Tabela
            colunas={["Data", "Serviço", "Especialidade", "Situação", "Responsável"]}
            linhas={modulos.JUNTA.itens.map((i) => [
              dataBr(i.data),
              i.titulo,
              i.subtitulo,
              i.situacao,
              i.profissional,
            ])}
          />
        </Secao>
      )}

      {modulos.CCZ && (
        <Secao
          chave="CCZ"
          titulo="CCZ — animais sob responsabilidade"
          total={modulos.CCZ.total}
          aberta={abertas.CCZ}
          onToggle={() => onToggle("CCZ")}
        >
          <Tabela
            colunas={["ID", "Animal", "Espécie / raça", "Situação", "Cadastro"]}
            linhas={modulos.CCZ.itens.map((i) => [
              i.id,
              i.titulo,
              i.subtitulo,
              i.situacao,
              dataBr(i.data),
            ])}
          />
          {modulos.CCZ.itens.some(
            (a) =>
              a.procedimentos.length ||
              a.fiscalizacoes.length ||
              a.leishmanioses.length ||
              a.esporotricose.length ||
              a.fichasGrs.length ||
              a.denuncias.length,
          ) && (
            <>
              <h4 className={styles.subtitulo}>Acompanhamentos</h4>
              <Tabela
                colunas={["Data", "Animal", "Tipo", "Situação", "Desfecho / detalhe"]}
                linhas={modulos.CCZ.itens.flatMap((a) => [
                  ...a.procedimentos.map((x) => [dataBr(x.data), a.titulo, "Procedimento", x.situacao, x.tipo]),
                  ...a.fiscalizacoes.map((x) => [dataBr(x.data), a.titulo, `Fiscalização · ${valor(x.zoonose)}`, x.situacao, x.desfecho]),
                  ...a.leishmanioses.map((x) => [dataBr(x.data), a.titulo, "Leishmaniose", x.situacao, x.desfecho]),
                  ...a.esporotricose.map((x) => [dataBr(x.data), a.titulo, "Esporotricose", x.situacao, x.desfecho]),
                  ...a.fichasGrs.map((x) => [dataBr(x.data), a.titulo, "Ficha GRS", x.doenca, ""]),
                  ...a.denuncias.map((x) => [dataBr(x.data), a.titulo, "Denúncia", x.situacao, x.tipo]),
                ])}
              />
            </>
          )}
        </Secao>
      )}
    </div>
  );
}

// ── Linha do tempo ─────────────────────────────────────────────────────────
function LinhaDoTempo({ relatorio }) {
  const eventos = relatorio.linhaDoTempo || [];
  if (eventos.length === 0) {
    return <p className={styles.aviso}>Nenhum evento registrado para esta pessoa.</p>;
  }
  return (
    <section className={styles.bloco}>
      <h3 className={styles.blocoTitulo}>
        <History size={16} /> Linha do tempo ({eventos.length})
      </h3>
      <div className={styles.tabelaWrapper}>
        <table className={styles.tabela}>
          <thead>
            <tr>
              <th>Data</th>
              <th>Módulo</th>
              <th>Tipo</th>
              <th>Descrição</th>
              <th>Situação</th>
            </tr>
          </thead>
          <tbody>
            {eventos.map((e, i) => (
              <tr key={`${e.registro}-${i}`}>
                <td>
                  {dataBr(e.data)}
                  {e.tipo === "tecnica" && (
                    <span className={styles.marcaTecnica}>gravação</span>
                  )}
                </td>
                <td>{valor(e.modulo)}</td>
                <td>{valor(e.tipoRegistro)}</td>
                <td>{valor(e.descricao)}</td>
                <td>{valor(e.situacao)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {relatorio.linhaDoTempoTruncada && (
        <p className={styles.aviso}>
          Exibindo os 400 eventos mais recentes. Refine pela aba Auditoria.
        </p>
      )}
    </section>
  );
}

// ── Auditoria da pessoa ────────────────────────────────────────────────────
function AuditoriaPessoa({ relatorio }) {
  const cpf = relatorio.identificacao.cpf;
  const [filtros, setFiltros] = useState({
    modulo: "",
    funcionalidade: "",
    acao: "",
    usuario: "",
    dataInicio: "",
    dataFim: "",
  });
  const [aplicados, setAplicados] = useState(filtros);
  const [pagina, setPagina] = useState(1);
  const [dados, setDados] = useState({ itens: [], total: 0, paginas: 1 });
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState("");

  const consultar = useCallback(
    async (filtrosAtivos, paginaAtual) => {
      try {
        const params = new URLSearchParams({ cpf, page: String(paginaAtual), limit: "20" });
        for (const [k, v] of Object.entries(filtrosAtivos)) {
          if (v) params.set(k, v);
        }
        const resposta = await fetch(
          `/api/gerenciamento/relatorio-geral/auditoria?${params.toString()}`,
          { cache: "no-store" },
        );
        const json = await resposta.json();
        if (!resposta.ok) throw new Error(json.error || "Erro ao consultar a auditoria");
        setDados(json);
      } catch (e) {
        setDados({ itens: [], total: 0, paginas: 1 });
        setErro(e.message);
      }
    },
    [cpf],
  );

  // A primeira página é carregada ao abrir a aba; mudar de página ou aplicar
  // filtros dispara nova consulta. O estado de carregamento é ligado aqui
  // (fora do corpo do efeito), não dentro da função de busca.
  useEffect(() => {
    let cancelado = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carregamento inicial/carregamento de dados; comportamento intencional
    setCarregando(true);
    consultar(aplicados, pagina).finally(() => {
      if (!cancelado) setCarregando(false);
    });
    return () => {
      cancelado = true;
    };
  }, [consultar, aplicados, pagina]);

  const exportar = async () => {
    try {
      const params = new URLSearchParams({ cpf, exportar: "1" });
      for (const [k, v] of Object.entries(aplicados)) {
        if (v) params.set(k, v);
      }
      const resposta = await fetch(
        `/api/gerenciamento/relatorio-geral/auditoria?${params.toString()}`,
        { cache: "no-store" },
      );
      const json = await resposta.json();
      if (!resposta.ok) throw new Error(json.error || "Erro ao exportar a auditoria");
      exportarAuditoriaExcel(json.itens, relatorio.identificacao.nome);
    } catch (e) {
      setErro(e.message);
    }
  };

  return (
    <section className={styles.bloco}>
      <h3 className={styles.blocoTitulo}>
        <ShieldCheck size={16} /> Auditoria da pessoa
      </h3>

      <div className={styles.filtrosAuditoria}>
        <label>
          Módulo
          <input
            value={filtros.modulo}
            onChange={(e) => setFiltros({ ...filtros, modulo: e.target.value })}
            placeholder="Ex.: REGULACAO"
          />
        </label>
        <label>
          Funcionalidade
          <input
            value={filtros.funcionalidade}
            onChange={(e) => setFiltros({ ...filtros, funcionalidade: e.target.value })}
            placeholder="Ex.: pedido_exame"
          />
        </label>
        <label>
          Operação
          <input
            value={filtros.acao}
            onChange={(e) => setFiltros({ ...filtros, acao: e.target.value })}
            placeholder="Ex.: CRIAR"
          />
        </label>
        <label>
          Usuário
          <input
            value={filtros.usuario}
            onChange={(e) => setFiltros({ ...filtros, usuario: e.target.value })}
            placeholder="Nome ou CPF"
          />
        </label>
        <label>
          De
          <input
            type="date"
            value={filtros.dataInicio}
            onChange={(e) => setFiltros({ ...filtros, dataInicio: e.target.value })}
          />
        </label>
        <label>
          Até
          <input
            type="date"
            value={filtros.dataFim}
            onChange={(e) => setFiltros({ ...filtros, dataFim: e.target.value })}
          />
        </label>
      </div>

      <div className={styles.filtrosAcoes}>
        <button
          type="button"
          className={styles.btnPrimario}
          onClick={() => {
            setPagina(1);
            setAplicados({ ...filtros });
          }}
        >
          <Filter size={15} /> Filtrar
        </button>
        <button
          type="button"
          className={styles.btnSecundario}
          onClick={() => {
            const vazio = {
              modulo: "",
              funcionalidade: "",
              acao: "",
              usuario: "",
              dataInicio: "",
              dataFim: "",
            };
            setFiltros(vazio);
            setAplicados(vazio);
            setPagina(1);
          }}
        >
          Limpar filtros
        </button>
        {relatorio.permissoes.auditoriaExportar && (
          <button type="button" className={styles.btnSecundario} onClick={exportar}>
            <Download size={15} /> Exportar auditoria
          </button>
        )}
      </div>

      {carregando && (
        <p className={styles.estado}>
          <Loader2 size={16} className={styles.girando} /> Consultando a auditoria...
        </p>
      )}
      {!carregando && erro && (
        <p className={styles.estadoErro}>
          <AlertTriangle size={16} /> {erro}
        </p>
      )}
      {!carregando && !erro && dados.itens.length === 0 && (
        <p className={styles.aviso}>
          Nenhum evento de auditoria registrado para esta pessoa com os filtros atuais.
        </p>
      )}

      {dados.itens.length > 0 && (
        <>
          <div className={styles.tabelaWrapper}>
            <table className={styles.tabela}>
              <thead>
                <tr>
                  <th>Data e hora</th>
                  <th>Usuário</th>
                  <th>Módulo</th>
                  <th>Funcionalidade</th>
                  <th>Operação</th>
                  <th>Registro afetado</th>
                </tr>
              </thead>
              <tbody>
                {dados.itens.map((a) => (
                  <tr key={a.id}>
                    <td>{dataHoraBr(a.data)}</td>
                    <td>{valor(a.usuario)}</td>
                    <td>{valor(a.modulo)}</td>
                    <td>{valor(a.funcionalidade)}</td>
                    <td>{valor(a.acao)}</td>
                    <td>{valor(a.descricao || a.registro)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            currentPage={pagina}
            totalPages={dados.paginas}
            totalItems={dados.total}
            itemsPerPage={20}
            onPageChange={setPagina}
          />
        </>
      )}
    </section>
  );
}
