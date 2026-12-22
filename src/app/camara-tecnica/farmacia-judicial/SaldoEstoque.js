'use client';

import { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import Pagination from '@/components/Pagination';
import BotaoAcao from '@/components/BotaoAcao';
import BarraAcoesCadastro from '@/components/cadastros/BarraAcoesCadastro';
import { FileDown, Upload, AlertTriangle, Clock, PackageX, Settings2 } from 'lucide-react';
import ImportarEstoqueModal from './ImportarEstoqueModal';
import ImportarEntradasModal from './ImportarEntradasModal';
import styles from './SaldoEstoque.module.css';

const LOTE_VAZIO = {
  numeroLote: '',
  fornecedor: '',
  qtdInicial: '',
  valorUnitario: '',
  dataEntrada: '',
  dataValidade: '',
};

const hoje = () => new Date().toISOString().split('T')[0];

const NOVA_ENTRADA_VAZIA = {
  medicamentoId: '',
  qtdInicial: '',
  valorUnitario: '',
  dataEntrada: hoje(),
  fornecedor: '',
  numeroLote: '',
  dataValidade: '',
};

// Motivos da baixa de estoque (mesma lista do backend — actions.js).
const MOTIVOS_BAIXA = [
  { valor: 'VENCIMENTO', label: 'Vencimento' },
  { valor: 'AVARIA', label: 'Avaria' },
  { valor: 'PERDA_EXTRAVIO', label: 'Perda ou extravio' },
  { valor: 'RECOLHIMENTO', label: 'Recolhimento' },
  { valor: 'OUTROS', label: 'Outros motivos' },
];

// dd/mm/aaaa (exibição) a partir de aaaa-mm-dd (banco)
const formatBR = (iso) => {
  if (!iso) return '—';
  const [a, m, d] = iso.split('-');
  if (!a || !m || !d) return iso;
  return `${d}/${m}/${a}`;
};

// Helper para gerar download de planilha com 1 aba
const baixarPlanilhaSimples = (dadosFormatados, nomeAba, nomeArquivo) => {
  if (!dadosFormatados || dadosFormatados.length === 0) {
    return alert('Nenhum dado para exportar.');
  }
  const worksheet = XLSX.utils.json_to_sheet(dadosFormatados);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, nomeAba);
  worksheet['!cols'] = Object.keys(dadosFormatados[0]).map((key) => ({
    wch: Math.max(key.length + 5, 18),
  }));
  XLSX.writeFile(workbook, nomeArquivo);
};

export default function TabSaldoEstoque({
  estoqueAgrupado = [],
  estoqueLotes = [],
  catalogo = [],
  onUpdateLote = () => {},
  onCreateLote = () => {},
  onAjustarEstoque = () => {},
  onGetAjustes = async () => [],
  onDarBaixa = async () => ({ success: false }),
  onConfigurarEstoqueMinimo = async () => ({ success: false }),
  alertasEstoque = null,
  diasAvisoVencimento = 30,
  onAlterarDiasAviso = async () => null,
  loading = false,
  podeImportar = false,
  podeDarBaixa = false,
  podeConfigurarMinimo = false,
}) {
  // Importação de estoque por planilha (só administrador do módulo).
  const [importarAberto, setImportarAberto] = useState(false);
  const [importarEntradasAberto, setImportarEntradasAberto] = useState(false);
  // Ajuste de estoque (saldo) por medicamento.
  const [ajusteMed, setAjusteMed] = useState(null); // medicamento selecionado
  const [ajusteTab, setAjusteTab] = useState('AJUSTAR'); // 'AJUSTAR' | 'HISTORICO'
  const [novoSaldo, setNovoSaldo] = useState('');
  const [justificativa, setJustificativa] = useState('');
  const [salvandoAjuste, setSalvandoAjuste] = useState(false);
  const [ajustes, setAjustes] = useState([]);
  const [carregandoAjustes, setCarregandoAjustes] = useState(false);

  // ── ALERTAS DE ESTOQUE (indicadores + filtro + popup) ───────────────────
  // Filtro ativo na tabela: null | 'VENCIDOS' | 'PROXIMOS' | 'BAIXO_ZERADO'
  const [filtroAlerta, setFiltroAlerta] = useState(null);
  // Popup "Atenção ao estoque": uma vez por sessão do navegador.
  // Prazo de alerta de vencimento em edição no painel de indicadores.
  const [diasInput, setDiasInput] = useState(String(diasAvisoVencimento || 30));
  const [salvandoDias, setSalvandoDias] = useState(false);

  // ── BAIXA DE ESTOQUE (por lote) ─────────────────────────────────────────
  const [baixaCtx, setBaixaCtx] = useState(null); // { lote, medicamento }
  const [baixaQtd, setBaixaQtd] = useState('');
  const [baixaMotivo, setBaixaMotivo] = useState('');
  const [baixaJustificativa, setBaixaJustificativa] = useState('');
  const [salvandoBaixa, setSalvandoBaixa] = useState(false);

  // ── ESTOQUE MÍNIMO ──────────────────────────────────────────────────────
  const [minimoMed, setMinimoMed] = useState(null);
  const [minimoValor, setMinimoValor] = useState('');
  const [salvandoMinimo, setSalvandoMinimo] = useState(false);

  // Paginação da listagem consolidada (20 medicamentos por página). A página é
  // sempre calculada sobre o array já consolidado por medicamento — nunca sobre
  // as movimentações — e limitada ao total, então nenhum registro se repete.
  // O cálculo depende de `estoqueFiltrado`, definido mais abaixo: fica num
  // bloco posterior para não ler o array antes da inicialização (TDZ).
  const [pagina, setPagina] = useState(1);
  const POR_PAGINA = 20;
  // ── Alertas: classificação por medicamento e por lote ───────────────────
  // Situação do medicamento pelo saldo DISPONÍVEL (exclui lotes vencidos):
  //   ZERADO → disponível <= 0
  //   BAIXO  → mínimo configurado e disponível <= mínimo
  //   OK     → demais (inclusive medicamento sem mínimo configurado)
  const situacaoMedicamento = (med) => {
    const disponivel = Number(med.qtdDisponivel ?? med.qtdTotal ?? 0);
    const minimo =
      med.estoqueMinimo === null || med.estoqueMinimo === undefined
        ? null
        : Number(med.estoqueMinimo);
    if (disponivel <= 0) return 'ZERADO';
    if (minimo !== null && disponivel <= minimo) return 'BAIXO';
    return 'OK';
  };

  // Lotes com saldo físico positivo, classificados pela validade.
  const lotesComAlerta = useMemo(() => {
    const dias = Number(diasAvisoVencimento) || 30;
    const limite = new Date();
    limite.setHours(0, 0, 0, 0);
    limite.setDate(limite.getDate() + dias);
    return (estoqueLotes || [])
      .map((l) => {
        const saldo = Number(l.qtdAtual ?? 0);
        const validade = l.dataValidade ? String(l.dataValidade).slice(0, 10) : null;
        let situacao = 'VALIDO';
        if (saldo > 0 && validade) {
          const [a, m, d] = validade.split('-').map(Number);
          const dataVal = new Date(a, (m || 1) - 1, d || 1);
          const hojeData = new Date();
          hojeData.setHours(0, 0, 0, 0);
          if (dataVal < hojeData) situacao = 'VENCIDO';
          else if (dataVal <= limite) situacao = 'PROXIMO';
        }
        return { ...l, saldoAtual: saldo, situacaoLote: situacao };
      })
      .filter((l) => l.saldoAtual > 0);
  }, [estoqueLotes, diasAvisoVencimento]);

  const lotesVencidos = useMemo(
    () => lotesComAlerta.filter((l) => l.situacaoLote === 'VENCIDO'),
    [lotesComAlerta],
  );
  const lotesProximos = useMemo(
    () => lotesComAlerta.filter((l) => l.situacaoLote === 'PROXIMO'),
    [lotesComAlerta],
  );

  // Contagens: indicadores de LOTE contam lotes; o terceiro conta
  // MEDICAMENTOS (estoque baixo ou zerado), sem duplicar por lote.
  const indicadores = useMemo(() => {
    const zerados = estoqueAgrupado.filter((m) => situacaoMedicamento(m) === 'ZERADO');
    const baixos = estoqueAgrupado.filter((m) => situacaoMedicamento(m) === 'BAIXO');
    return {
      vencidos: lotesVencidos.length,
      proximos: lotesProximos.length,
      baixoZerado: zerados.length + baixos.length,
      zerados: zerados.length,
      baixos: baixos.length,
    };
  }, [estoqueAgrupado, lotesVencidos, lotesProximos]);

  // Medicamentos afetados pelos alertas de lote (para o filtro da tabela).
  const medicamentosVencidos = useMemo(() => {
    const ids = new Set(lotesVencidos.map((l) => String(l.medicamentoId)));
    return estoqueAgrupado.filter((m) => ids.has(String(m.medicamentoId)));
  }, [estoqueAgrupado, lotesVencidos]);

  const medicamentosProximos = useMemo(() => {
    const ids = new Set(lotesProximos.map((l) => String(l.medicamentoId)));
    return estoqueAgrupado.filter((m) => ids.has(String(m.medicamentoId)));
  }, [estoqueAgrupado, lotesProximos]);

  const medicamentosBaixoZerado = useMemo(
    () =>
      estoqueAgrupado.filter((m) => {
        const s = situacaoMedicamento(m);
        return s === 'BAIXO' || s === 'ZERADO';
      }),
    [estoqueAgrupado],
  );

  // Lista exibida na tabela: aplica o filtro do indicador clicado.
  const estoqueFiltrado = useMemo(() => {
    if (filtroAlerta === 'VENCIDOS') return medicamentosVencidos;
    if (filtroAlerta === 'PROXIMOS') return medicamentosProximos;
    if (filtroAlerta === 'BAIXO_ZERADO') return medicamentosBaixoZerado;
    return estoqueAgrupado;
  }, [
    filtroAlerta,
    estoqueAgrupado,
    medicamentosVencidos,
    medicamentosProximos,
    medicamentosBaixoZerado,
  ]);

  const totalPaginas = Math.max(1, Math.ceil(estoqueFiltrado.length / POR_PAGINA));
  const paginaAtual = Math.min(pagina, totalPaginas);

  const estoquePagina = useMemo(() => {
    const inicio = (paginaAtual - 1) * POR_PAGINA;
    return estoqueFiltrado.slice(inicio, inicio + POR_PAGINA);
  }, [estoqueFiltrado, paginaAtual]);

  const abrirAjuste = (med) => {
    setAjusteMed(med);
    setAjusteTab('AJUSTAR');
    setNovoSaldo(String(med.qtdTotal ?? 0));
    setJustificativa('');
    setAjustes([]);
  };

  const fecharAjuste = () => {
    setAjusteMed(null);
    setNovoSaldo('');
    setJustificativa('');
    setAjustes([]);
  };

  const carregarHistoricoAjustes = async (med) => {
    setCarregandoAjustes(true);
    const lista = await onGetAjustes(med.medicamentoId);
    setAjustes(Array.isArray(lista) ? lista : []);
    setCarregandoAjustes(false);
  };

  const trocarTabAjuste = (tab) => {
    setAjusteTab(tab);
    if (tab === 'HISTORICO' && ajusteMed) {
      carregarHistoricoAjustes(ajusteMed);
    }
  };

  const confirmarAjuste = async () => {
    if (justificativa.trim() === '') return alert('Informe a justificativa.');
    setSalvandoAjuste(true);
    const res = await onAjustarEstoque(ajusteMed.medicamentoId, {
      saldoNovo: novoSaldo,
      justificativa: justificativa.trim(),
    });
    setSalvandoAjuste(false);
    if (res?.success !== false) fecharAjuste();
  };

  // ── Ações de baixa de estoque ───────────────────────────────────────────
  const abrirBaixa = (lote, medicamento) => {
    setBaixaCtx({ lote, medicamento });
    setBaixaQtd('');
    setBaixaMotivo('');
    setBaixaJustificativa('');
  };

  const fecharBaixa = () => {
    setBaixaCtx(null);
    setBaixaQtd('');
    setBaixaMotivo('');
    setBaixaJustificativa('');
  };

  const saldoLoteCtx = Number(baixaCtx?.lote?.saldoAtual ?? baixaCtx?.lote?.qtdAtual ?? 0);
  const qtdBaixaNum = Number(baixaQtd);
  const qtdBaixaValida =
    Number.isInteger(qtdBaixaNum) && qtdBaixaNum > 0 && qtdBaixaNum <= saldoLoteCtx;
  const saldoResultante = qtdBaixaValida ? saldoLoteCtx - qtdBaixaNum : saldoLoteCtx;

  const preencherBaixaTotal = () => setBaixaQtd(String(saldoLoteCtx));

  const confirmarBaixa = async () => {
    if (!qtdBaixaValida) {
      return alert(`Informe uma quantidade inteira entre 1 e ${saldoLoteCtx}.`);
    }
    if (!baixaMotivo) return alert('Selecione o motivo da baixa.');
    if (baixaJustificativa.trim().length < 10) {
      return alert('Informe a justificativa da baixa (mínimo 10 caracteres).');
    }
    setSalvandoBaixa(true);
    const res = await onDarBaixa({
      loteId: baixaCtx.lote.loteId,
      quantidade: qtdBaixaNum,
      motivo: baixaMotivo,
      justificativa: baixaJustificativa.trim(),
    });
    setSalvandoBaixa(false);
    if (res?.success === false) return alert(res.error || 'Não foi possível dar baixa.');
    fecharBaixa();
  };

  // ── Ações de estoque mínimo ─────────────────────────────────────────────
  const abrirMinimo = (med) => {
    setMinimoMed(med);
    setMinimoValor(
      med.estoqueMinimo === null || med.estoqueMinimo === undefined
        ? ''
        : String(med.estoqueMinimo),
    );
  };

  const fecharMinimo = () => {
    setMinimoMed(null);
    setMinimoValor('');
  };

  const confirmarMinimo = async () => {
    setSalvandoMinimo(true);
    const res = await onConfigurarEstoqueMinimo(minimoMed.medicamentoId, {
      estoqueMinimo: minimoValor === '' ? null : minimoValor,
    });
    setSalvandoMinimo(false);
    if (res?.success === false) return alert(res.error || 'Não foi possível salvar o mínimo.');
    fecharMinimo();
  };

  // ── Prazo de alerta de vencimento (configuração centralizada) ───────────
  const aplicarDiasAviso = async () => {
    const n = Number(diasInput);
    if (!Number.isInteger(n) || n < 1 || n > 365) {
      return alert('Informe um prazo em dias entre 1 e 365.');
    }
    setSalvandoDias(true);
    await onAlterarDiasAviso(n);
    setSalvandoDias(false);
  };

  // Medicamento cujo histórico está aberto (null = fechado).
  const [historicoMed, setHistoricoMed] = useState(null);
  // Id do lote em edição no histórico.
  const [editandoLoteId, setEditandoLoteId] = useState(null);
  const [formLote, setFormLote] = useState(LOTE_VAZIO);
  const [salvando, setSalvando] = useState(false);

  // Modal de nova entrada de estoque.
  const [showEntrada, setShowEntrada] = useState(false);
  const [formEntrada, setFormEntrada] = useState(NOVA_ENTRADA_VAZIA);
  const [salvandoEntrada, setSalvandoEntrada] = useState(false);

  const abrirEntrada = () => {
    setFormEntrada(NOVA_ENTRADA_VAZIA);
    setShowEntrada(true);
  };

  const fecharEntrada = () => {
    setShowEntrada(false);
    setFormEntrada(NOVA_ENTRADA_VAZIA);
  };

  const salvarEntrada = async (e) => {
    e.preventDefault();
    if (!formEntrada.medicamentoId) return alert('Selecione o medicamento.');
    if (!formEntrada.qtdInicial) return alert('Informe a quantidade.');
    if (!formEntrada.numeroLote || !formEntrada.fornecedor)
      return alert('Informe o lote e o fornecedor.');
    if (!formEntrada.dataEntrada || !formEntrada.dataValidade)
      return alert('Informe a data de entrada e a validade.');

    setSalvandoEntrada(true);
    const res = await onCreateLote(formEntrada);
    setSalvandoEntrada(false);
    if (res?.success !== false) fecharEntrada();
  };

  const lotesDoMedicamento = historicoMed
    ? estoqueLotes.filter(
        (l) => String(l.medicamentoId) === String(historicoMed.medicamentoId),
      )
    : [];

  const abrirHistorico = (med) => {
    setHistoricoMed(med);
    setEditandoLoteId(null);
    setFormLote(LOTE_VAZIO);
  };

  const fecharHistorico = () => {
    setHistoricoMed(null);
    setEditandoLoteId(null);
    setFormLote(LOTE_VAZIO);
  };

  const iniciarEdicao = (lote) => {
    setEditandoLoteId(lote.loteId);
    setFormLote({
      numeroLote: lote.numeroLote || '',
      fornecedor: lote.fornecedor || '',
      qtdInicial: lote.qtdInicial ?? '',
      valorUnitario: lote.valorUnitario ?? '',
      dataEntrada: lote.dataEntrada || '',
      dataValidade: lote.dataValidade || '',
    });
  };

  const cancelarEdicao = () => {
    setEditandoLoteId(null);
    setFormLote(LOTE_VAZIO);
  };

  const salvarEdicao = async (loteId) => {
    setSalvando(true);
    const res = await onUpdateLote(loteId, formLote);
    setSalvando(false);
    if (res?.success !== false) {
      setEditandoLoteId(null);
      setFormLote(LOTE_VAZIO);
    }
  };

  // ── Popup "Atenção ao estoque": só quando há pendência e uma vez por sessão
  // A decisão é derivada do estado (sem setState dentro do efeito): o popup
  // aparece enquanto houver pendência e a sessão do navegador ainda não o
  // tiver marcado como visto. Fechar marca a sessão e o estado local.
  const temPendenciaEstoque =
    !!alertasEstoque &&
    (Number(alertasEstoque.lotesVencidos || 0) > 0 ||
      Number(alertasEstoque.lotesProximosVencimento || 0) > 0 ||
      Number(alertasEstoque.medicamentosAlerta || 0) > 0);
  const [popupDispensado, setPopupDispensado] = useState(false);
  // `sessionStorage` só existe no cliente: a marcação "visto nesta sessão" é
  // conferida depois da montagem. O popup aparece enquanto houver pendência e
  // a sessão do navegador ainda não o tiver marcado como visto.
  const [popupVistoNaSessao, setPopupVistoNaSessao] = useState(false);
  useEffect(() => {
    const marcar = () => {
      let visto = false;
      try {
        visto = window.sessionStorage.getItem('farmacia_popup_estoque_visto') === '1';
      } catch {
        visto = false; /* sessionStorage indisponível: mostra uma vez no carregamento */
      }
      if (visto) setPopupVistoNaSessao(true);
    };
    const id = window.setTimeout(marcar, 0);
    return () => window.clearTimeout(id);
  }, []);
  const popupVisivel =
    temPendenciaEstoque && !popupDispensado && !popupVistoNaSessao;
  const fecharPopup = () => {
    setPopupDispensado(true);
    try {
      window.sessionStorage.setItem('farmacia_popup_estoque_visto', '1');
    } catch {
      /* sessionStorage indisponível */
    }
  };

  // ── EXPORTAÇÃO CONSOLIDADA EM EXCEL (2 ABAS: SALDO + AJUSTES MANUAIS) ──
  const exportarEstoqueEAjustesExcel = async () => {
    if (estoqueAgrupado.length === 0) {
      return alert('Nenhum medicamento cadastrado para exportar.');
    }

    // 1. Formata dados da Aba 1: Saldo de Estoque
    const dadosEstoque = estoqueAgrupado.map((med) => {
      const temEstoque = Number(med.qtdTotal) > 0;
      return {
        Medicamento: med.medicamentoNome || '—',
        Concentração: med.dosagem || '—',
        Tipo: med.tipo || '—',
        'Qtd. em Estoque': Number(med.qtdTotal || 0),
        'Valor Unitário (R$)': Number(med.valorUnitario || 0),
        'Valor Total (R$)': Number(med.qtdTotal || 0) * Number(med.valorUnitario || 0),
        Status: temEstoque ? 'Com estoque' : 'Sem estoque',
      };
    });

    // 2. Busca e formata dados da Aba 2: Histórico de Ajustes Manuais
    let todosAjustes = [];
    if (typeof onGetAjustes === 'function') {
      try {
        const res = await onGetAjustes();
        if (Array.isArray(res)) {
          todosAjustes = res;
        } else if (ajustes.length > 0) {
          todosAjustes = ajustes;
        }
      } catch (err) {
        console.error('Erro ao buscar ajustes para relatório:', err);
      }
    }

    const dadosAjustes = todosAjustes.map((a) => ({
      Medicamento: a.medicamentoNome || ajusteMed?.medicamentoNome || '—',
      Data: a.dataAjuste || '—',
      'Saldo Anterior': Number(a.saldoAnterior || 0),
      'Novo Saldo': Number(a.saldoNovo || 0),
      Diferença: Number(a.delta) >= 0 ? `+${a.delta}` : `${a.delta}`,
      Justificativa: a.justificativa || '—',
      Responsável: a.responsavel || '—',
    }));

    // 3. Monta a planilha com 2 abas
    const workbook = XLSX.utils.book_new();

    const wsEstoque = XLSX.utils.json_to_sheet(dadosEstoque);
    wsEstoque['!cols'] = Object.keys(dadosEstoque[0] || {}).map((key) => ({
      wch: Math.max(key.length + 5, 18),
    }));
    XLSX.utils.book_append_sheet(workbook, wsEstoque, 'Saldo de Estoque');

    if (dadosAjustes.length > 0) {
      const wsAjustes = XLSX.utils.json_to_sheet(dadosAjustes);
      wsAjustes['!cols'] = Object.keys(dadosAjustes[0] || {}).map((key) => ({
        wch: Math.max(key.length + 5, 18),
      }));
      XLSX.utils.book_append_sheet(workbook, wsAjustes, 'Ajustes Manuais');
    }

    // 4. Efetua o download do arquivo .xlsx
    const dataHoje = hoje();
    XLSX.writeFile(workbook, `Relatorio_Estoque_e_Ajustes_${dataHoje}.xlsx`);
  };

  // ── EXPORTAR HISTÓRICO DE AJUSTES APENAS DO MEDICAMENTO SELECIONADO NA MODAL ──
  const exportarAjustesMedicamentoEspecifico = async () => {
    if (!ajusteMed) return;

    let listaParaExportar = ajustes;

    if (listaParaExportar.length === 0) {
      setCarregandoAjustes(true);
      const res = await onGetAjustes(ajusteMed.medicamentoId);
      listaParaExportar = Array.isArray(res) ? res : [];
      setAjustes(listaParaExportar);
      setCarregandoAjustes(false);
    }

    if (listaParaExportar.length === 0) {
      return alert('Nenhum ajuste registrado para este medicamento.');
    }

    const dadosFormatados = listaParaExportar.map((a) => ({
      Medicamento: ajusteMed.medicamentoNome || '—',
      Data: a.dataAjuste || '—',
      'Saldo Anterior': Number(a.saldoAnterior || 0),
      'Novo Saldo': Number(a.saldoNovo || 0),
      Diferença: a.delta >= 0 ? `+${a.delta}` : `${a.delta}`,
      Justificativa: a.justificativa || '—',
      Responsável: a.responsavel || '—',
    }));

    const nomeMed = (ajusteMed.medicamentoNome || 'Medicamento').replace(/[^a-zA-Z0-9]/g, '_');
    baixarPlanilhaSimples(dadosFormatados, 'Ajustes', `Ajustes_Estoque_${nomeMed}.xlsx`);
  };

  return (
    <div className={styles.card}>
      <BarraAcoesCadastro>
        <BotaoAcao
          variante="create"
          className={styles.botaoNovaEntrada}
          onClick={abrirEntrada}
        >
          Nova entrada
        </BotaoAcao>

        <BotaoAcao
          variante="export"
          onClick={exportarEstoqueEAjustesExcel}
          disabled={loading || estoqueAgrupado.length === 0}
        >
          <FileDown size={16} />
          <span>Exportar Estoque</span>
        </BotaoAcao>

        {podeImportar && (
          <BotaoAcao
            variante="import"
            className="barraAcaoDireita"
            onClick={() => setImportarAberto(true)}
          >
            <Upload size={16} />
            <span>Importar Estoque</span>
          </BotaoAcao>
        )}
      </BarraAcoesCadastro>

      {/* ── INDICADORES DE ALERTA (topo da página de estoque) ── */}
      <div className={styles.indicadores}>
        <button
          type="button"
          className={`${styles.indicadorCard} ${styles.indicadorVermelho} ${
            filtroAlerta === 'VENCIDOS' ? styles.indicadorAtivo : ''
          }`}
          onClick={() =>
            setFiltroAlerta((atual) => (atual === 'VENCIDOS' ? null : 'VENCIDOS'))
          }
          title="Filtrar lotes vencidos"
        >
          <span className={styles.indicadorIcone}>
            <AlertTriangle size={18} />
          </span>
          <span className={styles.indicadorTexto}>
            <span className={styles.indicadorRotulo}>Lotes vencidos</span>
            <span className={styles.indicadorValor}>{indicadores.vencidos}</span>
          </span>
        </button>

        <button
          type="button"
          className={`${styles.indicadorCard} ${styles.indicadorAmarelo} ${
            filtroAlerta === 'PROXIMOS' ? styles.indicadorAtivo : ''
          }`}
          onClick={() =>
            setFiltroAlerta((atual) => (atual === 'PROXIMOS' ? null : 'PROXIMOS'))
          }
          title={`Filtrar lotes com validade nos próximos ${diasAvisoVencimento} dias`}
        >
          <span className={styles.indicadorIcone}>
            <Clock size={18} />
          </span>
          <span className={styles.indicadorTexto}>
            <span className={styles.indicadorRotulo}>Próximos do vencimento</span>
            <span className={styles.indicadorValor}>{indicadores.proximos}</span>
          </span>
        </button>

        <button
          type="button"
          className={`${styles.indicadorCard} ${styles.indicadorCinza} ${
            filtroAlerta === 'BAIXO_ZERADO' ? styles.indicadorAtivo : ''
          }`}
          onClick={() =>
            setFiltroAlerta((atual) => (atual === 'BAIXO_ZERADO' ? null : 'BAIXO_ZERADO'))
          }
          title="Filtrar medicamentos com estoque baixo ou zerado"
        >
          <span className={styles.indicadorIcone}>
            <PackageX size={18} />
          </span>
          <span className={styles.indicadorTexto}>
            <span className={styles.indicadorRotulo}>Estoque baixo ou zerado</span>
            <span className={styles.indicadorValor}>{indicadores.baixoZerado}</span>
          </span>
        </button>
      </div>

      {/* Prazo de alerta de vencimento — configuração centralizada */}
      <div className={styles.alertaConfig}>
        <span className={styles.alertaConfigTexto}>
          Alerta de vencimento próximo: lotes com validade em até
        </span>
        <input
          type="number"
          min="1"
          max="365"
          className={styles.alertaConfigInput}
          value={diasInput}
          onChange={(e) => setDiasInput(e.target.value)}
          aria-label="Dias de antecedência do alerta de vencimento"
        />
        <span className={styles.alertaConfigTexto}>dias</span>
        <button
          type="button"
          className={styles.alertaConfigBtn}
          onClick={aplicarDiasAviso}
          disabled={salvandoDias || String(diasInput) === String(diasAvisoVencimento)}
        >
          {salvandoDias ? 'Aplicando...' : 'Aplicar'}
        </button>
        {filtroAlerta && (
          <button
            type="button"
            className={styles.limparFiltroBtn}
            onClick={() => setFiltroAlerta(null)}
          >
            Limpar filtro
          </button>
        )}
      </div>

      {importarAberto && (
        <ImportarEstoqueModal
          onFechar={() => setImportarAberto(false)}
          onImportado={() => window.location.reload()}
        />
      )}

      {importarEntradasAberto && (
        <ImportarEntradasModal
          onFechar={() => setImportarEntradasAberto(false)}
          onImportado={() => window.location.reload()}
        />
      )}

      {loading ? (
        <div className={styles.loadingBox}>Carregando estoque...</div>
      ) : (
        <div className={styles.tableWrapper}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Medicamento</th>
                <th>Concentração</th>
                <th>Tipo</th>
                <th>Qtd. em estoque</th>
                <th>Disponível</th>
                <th>Estoque mínimo</th>
                <th>Valor Unit. (R$)</th>
                <th>Status</th>
                <th style={{ textAlign: 'center' }}>Histórico</th>
              </tr>
            </thead>
            <tbody>
              {estoqueFiltrado.length === 0 ? (
                <tr>
                  <td colSpan="9" style={{ textAlign: 'center', color: '#64748b' }}>
                    {filtroAlerta
                      ? 'Nenhum medicamento encontrado para o filtro selecionado.'
                      : 'Nenhum medicamento cadastrado. Cadastre e dê entrada em um lote.'}
                  </td>
                </tr>
              ) : (
                estoquePagina.map((med) => {
                  const temEstoque = Number(med.qtdTotal) > 0;
                  const situacao = situacaoMedicamento(med);
                  const disponivel = Number(med.qtdDisponivel ?? med.qtdTotal ?? 0);
                  const minimo =
                    med.estoqueMinimo === null || med.estoqueMinimo === undefined
                      ? null
                      : Number(med.estoqueMinimo);
                  return (
                    <tr key={med.medicamentoId}>
                      <td><strong>{med.medicamentoNome}</strong></td>
                      <td>{med.dosagem || '—'}</td>
                      <td>{med.tipo || '—'}</td>
                      <td>
                        <button
                          type="button"
                          className={styles.qtyBtn}
                          onClick={() => abrirAjuste(med)}
                          title="Ajustar saldo"
                        >
                          <strong className={temEstoque ? styles.positiveQty : styles.zeroQty}>
                            {med.qtdTotal}
                          </strong>
                        </button>
                      </td>
                      <td>
                        <strong
                          className={disponivel > 0 ? styles.positiveQty : styles.zeroQty}
                        >
                          {disponivel}
                        </strong>
                      </td>
                      <td>
                        {podeConfigurarMinimo ? (
                          <button
                            type="button"
                            className={styles.minimoBtn}
                            onClick={() => abrirMinimo(med)}
                            title="Configurar estoque mínimo"
                          >
                            <Settings2 size={14} />
                            <span>{minimo === null ? 'Definir' : minimo}</span>
                          </button>
                        ) : minimo === null ? (
                          '—'
                        ) : (
                          minimo
                        )}
                      </td>
                      <td>R$ {Number(med.valorUnitario || 0).toFixed(2)}</td>
                      <td>
                        <span
                          className={`${styles.statusBadge} ${
                            situacao === 'ZERADO'
                              ? styles.statusEmpty
                              : situacao === 'BAIXO'
                                ? styles.statusBaixo
                                : styles.statusOk
                          }`}
                        >
                          {situacao === 'ZERADO'
                            ? 'Sem estoque'
                            : situacao === 'BAIXO'
                              ? 'Estoque baixo'
                              : 'Com estoque'}
                        </span>
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <button
                          type="button"
                          className={styles.historyBtn}
                          onClick={() => abrirHistorico(med)}
                        >
                          Histórico
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {!loading && estoqueFiltrado.length > 0 && (
        <Pagination
          currentPage={paginaAtual}
          totalPages={totalPaginas}
          totalItems={estoqueFiltrado.length}
          itemsPerPage={POR_PAGINA}
          onPageChange={setPagina}
        />
      )}

      {/* MODAL DE HISTÓRICO DE ENTRADAS DO MEDICAMENTO */}
      {historicoMed && (
        <div className={styles.modalOverlay} onClick={fecharHistorico}>
          <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <div>
                <h3 className={styles.modalTitle}>Histórico de entradas</h3>
                <p className={styles.modalSubtitle}>
                  {historicoMed.medicamentoNome}
                  {historicoMed.dosagem ? ` — ${historicoMed.dosagem}` : ''}
                </p>
              </div>
              <button type="button" className={styles.modalClose} onClick={fecharHistorico}>
                ✕
              </button>
            </div>

            <div className={styles.modalBody}>
              <div className={styles.tableWrapper}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Data Entrada</th>
                      <th>Validade</th>
                      <th>Lote</th>
                      <th>Qtd</th>
                      <th>Saldo</th>
                      <th>Situação</th>
                      <th>Valor Unit.</th>
                      <th>Fornecedor</th>
                      <th style={{ textAlign: 'center' }}>Ação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lotesDoMedicamento.length === 0 ? (
                      <tr>
                        <td colSpan="9" style={{ textAlign: 'center', color: '#64748b' }}>
                          Nenhuma entrada registrada para este medicamento.
                        </td>
                      </tr>
                    ) : (
                      lotesDoMedicamento.map((lote) => {
                        const emEdicao = editandoLoteId === lote.loteId;
                        if (!emEdicao) {
                          const loteAlerta = lotesComAlerta.find(
                            (l) => String(l.loteId) === String(lote.loteId),
                          );
                          const saldoLote = Number(loteAlerta?.saldoAtual ?? lote.qtdAtual ?? 0);
                          const sitLote = loteAlerta?.situacaoLote || 'VALIDO';
                          return (
                            <tr key={lote.loteId}>
                              <td>{formatBR(lote.dataEntrada)}</td>
                              <td>{formatBR(lote.dataValidade)}</td>
                              <td>{lote.numeroLote}</td>
                              <td>{lote.qtdInicial}</td>
                              <td>
                                <strong
                                  className={saldoLote > 0 ? styles.positiveQty : styles.zeroQty}
                                >
                                  {saldoLote}
                                </strong>
                              </td>
                              <td>
                                <span
                                  className={`${styles.statusBadge} ${
                                    sitLote === 'VENCIDO'
                                      ? styles.statusEmpty
                                      : sitLote === 'PROXIMO'
                                        ? styles.statusBaixo
                                        : saldoLote <= 0
                                          ? styles.statusEmpty
                                          : styles.statusOk
                                  }`}
                                >
                                  {saldoLote <= 0
                                    ? 'Sem saldo'
                                    : sitLote === 'VENCIDO'
                                      ? 'Vencido'
                                      : sitLote === 'PROXIMO'
                                        ? 'Próximo do vencimento'
                                        : 'Dentro da validade'}
                                </span>
                              </td>
                              <td>R$ {Number(lote.valorUnitario || 0).toFixed(2)}</td>
                              <td>{lote.fornecedor}</td>
                              <td style={{ textAlign: 'center' }}>
                                <div className={styles.loteAcoes}>
                                  <button
                                    type="button"
                                    className={styles.editBtn}
                                    onClick={() => iniciarEdicao(lote)}
                                  >
                                    Editar
                                  </button>
                                  {podeDarBaixa && saldoLote > 0 && (
                                    <button
                                      type="button"
                                      className={styles.baixaBtn}
                                      onClick={() =>
                                        abrirBaixa({ ...lote, saldoAtual: saldoLote }, historicoMed)
                                      }
                                    >
                                      Dar baixa
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        }
                        return (
                          <tr key={lote.loteId} className={styles.editingRow}>
                            <td>
                              <input
                                type="date"
                                className={styles.cellInput}
                                value={formLote.dataEntrada}
                                onChange={(e) =>
                                  setFormLote({ ...formLote, dataEntrada: e.target.value })
                                }
                              />
                            </td>
                            <td>
                              <input
                                type="date"
                                className={styles.cellInput}
                                value={formLote.dataValidade}
                                onChange={(e) =>
                                  setFormLote({ ...formLote, dataValidade: e.target.value })
                                }
                              />
                            </td>
                            <td>
                              <input
                                type="text"
                                className={styles.cellInput}
                                value={formLote.numeroLote}
                                onChange={(e) =>
                                  setFormLote({ ...formLote, numeroLote: e.target.value })
                                }
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                min="0"
                                className={styles.cellInputSmall}
                                value={formLote.qtdInicial}
                                onChange={(e) =>
                                  setFormLote({ ...formLote, qtdInicial: e.target.value })
                                }
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                className={styles.cellInputSmall}
                                value={formLote.valorUnitario}
                                onChange={(e) =>
                                  setFormLote({ ...formLote, valorUnitario: e.target.value })
                                }
                              />
                            </td>
                            <td>
                              <input
                                type="text"
                                className={styles.cellInput}
                                value={formLote.fornecedor}
                                onChange={(e) =>
                                  setFormLote({ ...formLote, fornecedor: e.target.value })
                                }
                              />
                            </td>
                            <td className={styles.editActionsCell}>
                              <button
                                type="button"
                                className={styles.saveBtn}
                                onClick={() => salvarEdicao(lote.loteId)}
                                disabled={salvando}
                              >
                                {salvando ? '...' : 'Salvar'}
                              </button>
                              <button
                                type="button"
                                className={styles.cancelBtn}
                                onClick={cancelarEdicao}
                                disabled={salvando}
                              >
                                Cancelar
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE NOVA ENTRADA DE ESTOQUE */}
      {showEntrada && (
        <div className={styles.modalOverlay} onClick={fecharEntrada}>
          <div className={styles.modalNarrow} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <h3 className={styles.modalTitle}>Registrar nova entrada</h3>
              <button type="button" className={styles.modalClose} onClick={fecharEntrada}>
                ✕
              </button>
            </div>

            {/* Importação de entradas por planilha, dentro do próprio modal. */}
            {podeImportar && (
              <div className={styles.entradaImportar}>
                <BotaoAcao
                  variante="import"
                  onClick={() => {
                    fecharEntrada();
                    setImportarEntradasAberto(true);
                  }}
                >
                  <Upload size={16} /> Importar Excel
                </BotaoAcao>
              </div>
            )}

            <form onSubmit={salvarEntrada} className={styles.entradaBody}>
              <div className={styles.fieldGroup}>
                <label>Medicamento *</label>
                <select
                  value={formEntrada.medicamentoId}
                  onChange={(e) =>
                    setFormEntrada({ ...formEntrada, medicamentoId: e.target.value })
                  }
                  required
                >
                  <option value="">-- Selecione o medicamento --</option>
                  {catalogo.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.nome}{m.dosagem ? ` (${m.dosagem})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className={styles.entradaGrid}>
                <div className={styles.fieldGroup}>
                  <label>Quantidade *</label>
                  <input
                    type="number"
                    min="1"
                    placeholder="Ex: 500"
                    value={formEntrada.qtdInicial}
                    onChange={(e) =>
                      setFormEntrada({ ...formEntrada, qtdInicial: e.target.value })
                    }
                    required
                  />
                </div>

                <div className={styles.fieldGroup}>
                  <label>Valor Unitário (R$)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="Ex: 12.50"
                    value={formEntrada.valorUnitario}
                    onChange={(e) =>
                      setFormEntrada({ ...formEntrada, valorUnitario: e.target.value })
                    }
                  />
                </div>

                <div className={styles.fieldGroup}>
                  <label>Data de Entrada *</label>
                  <input
                    type="date"
                    value={formEntrada.dataEntrada}
                    onChange={(e) =>
                      setFormEntrada({ ...formEntrada, dataEntrada: e.target.value })
                    }
                    required
                  />
                </div>

                <div className={styles.fieldGroup}>
                  <label>Fornecedor *</label>
                  <input
                    type="text"
                    placeholder="Ex: Eurofarma"
                    value={formEntrada.fornecedor}
                    onChange={(e) =>
                      setFormEntrada({ ...formEntrada, fornecedor: e.target.value })
                    }
                    required
                  />
                </div>

                <div className={styles.fieldGroup}>
                  <label>Lote *</label>
                  <input
                    type="text"
                    placeholder="Ex: LOTE-2026-X"
                    value={formEntrada.numeroLote}
                    onChange={(e) =>
                      setFormEntrada({ ...formEntrada, numeroLote: e.target.value })
                    }
                    required
                  />
                </div>

                <div className={styles.fieldGroup}>
                  <label>Validade *</label>
                  <input
                    type="date"
                    value={formEntrada.dataValidade}
                    onChange={(e) =>
                      setFormEntrada({ ...formEntrada, dataValidade: e.target.value })
                    }
                    required
                  />
                </div>
              </div>

              <div className={styles.entradaActions}>
                <button
                  type="button"
                  className={styles.cancelBtn}
                  onClick={fecharEntrada}
                  disabled={salvandoEntrada}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className={styles.saveBtn}
                  disabled={salvandoEntrada}
                >
                  {salvandoEntrada ? 'Salvando...' : 'Registrar entrada'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL DE BAIXA DE ESTOQUE (POR LOTE) */}
      {baixaCtx && (
        <div className={styles.modalOverlay} onClick={fecharBaixa}>
          <div className={styles.modalNarrow} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <div>
                <h3 className={styles.modalTitle}>Dar baixa no lote</h3>
                <p className={styles.modalSubtitle}>
                  {baixaCtx.medicamento?.medicamentoNome}
                  {baixaCtx.medicamento?.dosagem ? ` — ${baixaCtx.medicamento.dosagem}` : ''}
                  {baixaCtx.medicamento?.tipo ? ` · ${baixaCtx.medicamento.tipo}` : ''}
                </p>
              </div>
              <button type="button" className={styles.modalClose} onClick={fecharBaixa}>
                ✕
              </button>
            </div>

            <div className={styles.entradaBody}>
              <div className={styles.baixaResumo}>
                <div className={styles.baixaResumoItem}>
                  <span className={styles.baixaResumoLabel}>Lote</span>
                  <span className={styles.baixaResumoValor}>{baixaCtx.lote.numeroLote}</span>
                </div>
                <div className={styles.baixaResumoItem}>
                  <span className={styles.baixaResumoLabel}>Validade</span>
                  <span className={styles.baixaResumoValor}>
                    {formatBR(baixaCtx.lote.dataValidade)}
                  </span>
                </div>
                <div className={styles.baixaResumoItem}>
                  <span className={styles.baixaResumoLabel}>Saldo físico do lote</span>
                  <span className={styles.baixaResumoValor}>{saldoLoteCtx}</span>
                </div>
              </div>

              <div className={styles.entradaGrid}>
                <div className={styles.fieldGroup}>
                  <label>Quantidade para baixa *</label>
                  <input
                    type="number"
                    min="1"
                    max={saldoLoteCtx}
                    value={baixaQtd}
                    onChange={(e) => setBaixaQtd(e.target.value)}
                    placeholder="Ex: 10"
                  />
                </div>
                <div className={styles.fieldGroup}>
                  <label>Saldo resultante</label>
                  <div className={styles.saldoResultante}>
                    <strong>{saldoResultante}</strong>
                    <span>unidades</span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                className={styles.baixaTotalBtn}
                onClick={preencherBaixaTotal}
                disabled={saldoLoteCtx <= 0}
              >
                Dar baixa total ({saldoLoteCtx})
              </button>

              <div className={styles.fieldGroup}>
                <label>Motivo da baixa *</label>
                <select
                  value={baixaMotivo}
                  onChange={(e) => setBaixaMotivo(e.target.value)}
                >
                  <option value="">-- Selecione o motivo --</option>
                  {MOTIVOS_BAIXA.map((m) => (
                    <option key={m.valor} value={m.valor}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className={styles.fieldGroup}>
                <label>Justificativa *</label>
                <textarea
                  rows={3}
                  placeholder="Descreva o motivo da baixa (mínimo 10 caracteres)."
                  value={baixaJustificativa}
                  onChange={(e) => setBaixaJustificativa(e.target.value)}
                />
              </div>

              <p className={styles.ajusteNote}>
                A baixa gera uma movimentação própria de saída, com usuário, data e
                horário registrados. O lote é preservado e o saldo não muda sem este
                registro.
              </p>

              <div className={styles.entradaActions}>
                <button
                  type="button"
                  className={styles.cancelBtn}
                  onClick={fecharBaixa}
                  disabled={salvandoBaixa}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className={styles.confirmarBtn}
                  onClick={confirmarBaixa}
                  disabled={salvandoBaixa}
                >
                  {salvandoBaixa ? 'Registrando...' : 'Confirmar baixa'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE ESTOQUE MÍNIMO */}
      {minimoMed && (
        <div className={styles.modalOverlay} onClick={fecharMinimo}>
          <div className={styles.modalNarrow} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <div>
                <h3 className={styles.modalTitle}>Estoque mínimo</h3>
                <p className={styles.modalSubtitle}>
                  {minimoMed.medicamentoNome}
                  {minimoMed.dosagem ? ` — ${minimoMed.dosagem}` : ''}
                </p>
              </div>
              <button type="button" className={styles.modalClose} onClick={fecharMinimo}>
                ✕
              </button>
            </div>

            <div className={styles.entradaBody}>
              <div className={styles.fieldGroup}>
                <label>Estoque mínimo (unidades)</label>
                <input
                  type="number"
                  min="0"
                  value={minimoValor}
                  onChange={(e) => setMinimoValor(e.target.value)}
                  placeholder="Deixe vazio para não acompanhar"
                />
              </div>
              <p className={styles.ajusteNote}>
                O medicamento é classificado como <strong>estoque baixo</strong> quando o
                saldo disponível para dispensação for igual ou inferior a este mínimo.
                Sem mínimo configurado, não há limite arbitrário.
              </p>
              <div className={styles.entradaActions}>
                <button
                  type="button"
                  className={styles.cancelBtn}
                  onClick={fecharMinimo}
                  disabled={salvandoMinimo}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className={styles.confirmarBtn}
                  onClick={confirmarMinimo}
                  disabled={salvandoMinimo}
                >
                  {salvandoMinimo ? 'Salvando...' : 'Salvar mínimo'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* POPUP "ATENÇÃO AO ESTOQUE" (uma vez por sessão) */}
      {popupVisivel && alertasEstoque && (
        <div className={styles.modalOverlay} onClick={fecharPopup}>
          <div className={styles.modalNarrow} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <div>
                <h3 className={styles.modalTitle}>Atenção ao estoque</h3>
                <p className={styles.modalSubtitle}>
                  Há pendências que exigem verificação.
                </p>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                onClick={fecharPopup}
              >
                ✕
              </button>
            </div>

            <div className={styles.entradaBody}>
              <ul className={styles.popupLista}>
                <li>
                  <strong>{alertasEstoque.lotesVencidos}</strong> lote(s) vencido(s)
                </li>
                <li>
                  <strong>{alertasEstoque.lotesProximosVencimento}</strong> lote(s) próximos
                  do vencimento
                </li>
                <li>
                  <strong>{alertasEstoque.medicamentosAlerta}</strong> medicamento(s) com
                  estoque baixo ou zerado
                </li>
              </ul>

              <div className={styles.entradaActions}>
                <button
                  type="button"
                  className={styles.cancelBtn}
                  onClick={fecharPopup}
                >
                  Fechar
                </button>
                <button
                  type="button"
                  className={styles.confirmarBtn}
                  onClick={() => {
                    const primeiro =
                      alertasEstoque.lotesVencidos > 0
                        ? 'VENCIDOS'
                        : alertasEstoque.lotesProximosVencimento > 0
                          ? 'PROXIMOS'
                          : 'BAIXO_ZERADO';
                    setFiltroAlerta(primeiro);
                    fecharPopup();
                  }}
                >
                  Ver registros
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE AJUSTE DE ESTOQUE (SALDO) */}
      {ajusteMed && (
        <div className={styles.modalOverlay} onClick={fecharAjuste}>
          <div className={styles.ajusteModal} onClick={(e) => e.stopPropagation()}>
            <div className={styles.ajusteHeader}>
              <div>
                <h3 className={styles.ajusteTitle}>Ajuste de Estoque</h3>
                <p className={styles.ajusteSubtitle}>{ajusteMed.medicamentoNome}</p>
              </div>
              <button type="button" className={styles.ajusteClose} onClick={fecharAjuste}>
                ✕
              </button>
            </div>

            <div className={styles.ajusteTabs} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button
                  type="button"
                  className={`${styles.ajusteTab} ${ajusteTab === 'AJUSTAR' ? styles.ajusteTabActive : ''}`}
                  onClick={() => trocarTabAjuste('AJUSTAR')}
                >
                  Ajustar Saldo
                </button>
                <button
                  type="button"
                  className={`${styles.ajusteTab} ${ajusteTab === 'HISTORICO' ? styles.ajusteTabActive : ''}`}
                  onClick={() => trocarTabAjuste('HISTORICO')}
                >
                  Histórico
                </button>
              </div>

              {/* BOTÃO EXPORTAR AJUSTES DAQUELE MEDICAMENTO EM EXCEL */}
              {ajusteTab === 'HISTORICO' && (
                <button
                  type="button"
                  onClick={exportarAjustesMedicamentoEspecifico}
                  className={styles.historyBtn}
                  disabled={carregandoAjustes}
                  style={{ backgroundColor: '#16a34a', color: '#fff' }}
                >
                  Exportar Ajustes (Excel)
                </button>
              )}
            </div>

            {ajusteTab === 'AJUSTAR' ? (
              <div className={styles.ajusteBody}>
                <div className={styles.saldoRow}>
                  <div className={styles.saldoCard}>
                    <span className={styles.saldoLabel}>SALDO ATUAL</span>
                    <span className={styles.saldoValor}>{ajusteMed.qtdTotal}</span>
                    <span className={styles.saldoUnidade}>unidades</span>
                  </div>
                  <span className={styles.saldoArrow}>→</span>
                  <div className={`${styles.saldoCard} ${styles.saldoCardNovo}`}>
                    <span className={styles.saldoLabelNovo}>NOVO SALDO</span>
                    <input
                      type="number"
                      min="0"
                      className={styles.saldoInput}
                      value={novoSaldo}
                      onChange={(e) => setNovoSaldo(e.target.value)}
                    />
                    <span className={styles.saldoUnidade}>unidades</span>
                  </div>
                </div>

                <div className={styles.fieldGroup}>
                  <label>Justificativa *</label>
                  <textarea
                    rows={3}
                    placeholder="Ex.: Conferência física, vencimento de lote, perda, etc."
                    value={justificativa}
                    onChange={(e) => setJustificativa(e.target.value)}
                  />
                </div>

                <p className={styles.ajusteNote}>
                  O ajuste fica registrado com data e responsável.
                </p>

                <div className={styles.entradaActions}>
                  <button
                    type="button"
                    className={styles.cancelBtn}
                    onClick={fecharAjuste}
                    disabled={salvandoAjuste}
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    className={styles.confirmarBtn}
                    onClick={confirmarAjuste}
                    disabled={salvandoAjuste}
                  >
                    {salvandoAjuste ? 'Salvando...' : 'Confirmar Ajuste'}
                  </button>
                </div>
              </div>
            ) : (
              <div className={styles.ajusteBody}>
                <div className={styles.tableWrapper}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Data</th>
                        <th>Saldo ant.</th>
                        <th>Novo saldo</th>
                        <th>Justificativa</th>
                        <th>Responsável</th>
                      </tr>
                    </thead>
                    <tbody>
                      {carregandoAjustes ? (
                        <tr>
                          <td colSpan="5" style={{ textAlign: 'center', color: '#64748b' }}>
                            Carregando histórico...
                          </td>
                        </tr>
                      ) : ajustes.length === 0 ? (
                        <tr>
                          <td colSpan="5" style={{ textAlign: 'center', color: '#64748b' }}>
                            Nenhum ajuste registrado.
                          </td>
                        </tr>
                      ) : (
                        ajustes.map((a) => (
                          <tr key={a.id}>
                            <td>{a.dataAjuste}</td>
                            <td>{a.saldoAnterior}</td>
                            <td>
                              <strong>{a.saldoNovo}</strong>{' '}
                              <span className={a.delta >= 0 ? styles.positiveQty : styles.zeroQty}>
                                ({a.delta >= 0 ? '+' : ''}{a.delta})
                              </span>
                            </td>
                            <td>{a.justificativa}</td>
                            <td>{a.responsavel || '—'}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}