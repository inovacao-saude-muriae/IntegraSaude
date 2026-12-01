'use client';

import { useState } from 'react';
import styles from './Financeiro.module.css';
import BotaoEditar from '@/components/BotaoEditar';
import { usePermissoesRegulacao } from './PermissoesRegulacaoContext';

const DEFAULT_MONTHS_LIST = [
  { value: "01", name: "Jan" },
  { value: "02", name: "Fev" },
  { value: "03", name: "Mar" },
  { value: "04", name: "Abr" },
  { value: "05", name: "Mai" },
  { value: "06", name: "Jun" },
  { value: "07", name: "Jul" },
  { value: "08", name: "Ago" },
  { value: "09", name: "Set" },
  { value: "10", name: "Out" },
  { value: "11", name: "Nov" },
  { value: "12", name: "Dez" },
];

const NOME_MES = {
  "01": "Janeiro", "02": "Fevereiro", "03": "Março", "04": "Abril",
  "05": "Maio", "06": "Junho", "07": "Julho", "08": "Agosto",
  "09": "Setembro", "10": "Outubro", "11": "Novembro", "12": "Dezembro",
};

const LISTA_COTAS_OFICIAIS = ['SUS', 'Credenciamento', 'OCI'];

// Cotas que cada categoria (Tipo de Exame) realmente possui. Regra de negócio
// do Financeiro: a tela mostra apenas as cotas da categoria selecionada.
// Categoria fora do mapa mantém as três cotas (comportamento anterior).
const COTAS_POR_CATEGORIA = {
  CINTILOGRAFIA: ['SUS'],
  RESSONANCIA: ['Credenciamento', 'SUS', 'OCI'],
  TOMOGRAFIA: ['SUS', 'Credenciamento'],
};

const chaveCategoria = (nome) =>
  String(nome ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

/** Cotas da categoria, na ordem oficial (SUS, Credenciamento, OCI). */
const cotasDaCategoria = (nome) => {
  const chave = chaveCategoria(nome);
  const achada =
    COTAS_POR_CATEGORIA[chave] ||
    COTAS_POR_CATEGORIA[
      Object.keys(COTAS_POR_CATEGORIA).find((k) => chave.includes(k)) || ''
    ];
  if (!achada) return LISTA_COTAS_OFICIAIS;
  return LISTA_COTAS_OFICIAIS.filter((c) => achada.includes(c));
};

const LISTA_CIDADES = [
  'ALÉM PARAÍBA',
  'LEOPOLDINA-CATAGUASES',
  'MANHUAÇU',
];

const brl = (v) =>
  `R$ ${(Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Faixas de cor do consumo: verde até 50%, âmbar 50–80%, vermelho >= 80%.
const nivelConsumo = (pct) => {
  if (pct >= 80) return 'estouro';
  if (pct >= 50) return 'alerta';
  return 'ok';
};

const CORES_NIVEL = {
  ok: '#16a34a',
  alerta: '#d97706',
  estouro: '#dc2626',
};

// Gráfico de rosca (donut) em SVG puro, sem dependência externa.
function Donut({ pct, cor, tamanho = 78, espessura = 9 }) {
  const raio = (tamanho - espessura) / 2;
  const circ = 2 * Math.PI * raio;
  const p = Math.max(0, Math.min(100, pct));
  const preenchido = (p / 100) * circ;

  return (
    <svg width={tamanho} height={tamanho} className={styles.donut}>
      <circle
        cx={tamanho / 2}
        cy={tamanho / 2}
        r={raio}
        fill="none"
        stroke="#e2e8f0"
        strokeWidth={espessura}
      />
      <circle
        cx={tamanho / 2}
        cy={tamanho / 2}
        r={raio}
        fill="none"
        stroke={cor}
        strokeWidth={espessura}
        strokeDasharray={`${preenchido} ${circ - preenchido}`}
        strokeDashoffset={circ / 4}
        strokeLinecap="round"
        transform={`rotate(-90 ${tamanho / 2} ${tamanho / 2})`}
        style={{ transition: 'stroke-dasharray 0.4s ease' }}
      />
      <text
        x="50%"
        y="50%"
        dominantBaseline="central"
        textAnchor="middle"
        className={styles.donutText}
      >
        {p.toFixed(0)}%
      </text>
    </svg>
  );
}

export default function Financeiro({
  finMonth,
  setFinMonth = () => {},
  finYear,
  setFinYear = () => {},
  finTipoExameId = '',
  setFinTipoExameId = () => {},
  tiposExame = [],
  calcularConsumoCategoria = () => ({ totalUsed: 0, liberados: 0 }),
  MONTHS_LIST = DEFAULT_MONTHS_LIST,
  calculateMonthQuotaDetails = () => ({ totalLimit: 0, totalUsed: 0, available: 0 }),
  handleOpenDefineTetoModal = () => {},
  planejamentoCidades = [],
  handleSavePlanejamentoCidade = async () => {},
}) {
  const { podeEditarFinanceiro } = usePermissoesRegulacao();

  const currentDate = new Date();
  const currentMonthStr = String(currentDate.getMonth() + 1).padStart(2, '0');
  const currentYearStr = String(currentDate.getFullYear());

  const activeMonth = finMonth || currentMonthStr;
  const activeYear = finYear || currentYearStr;

  // ── Planejamento por cidade ────────────────────────────────────────────
  const [tableData, setTableData] = useState({});
  const [prevPlanejamento, setPrevPlanejamento] = useState(null);

  // Sincronização direta durante a renderização (sem depender de useEffect)
  if (prevPlanejamento !== planejamentoCidades) {
    setPrevPlanejamento(planejamentoCidades);

    const base = {};
    LISTA_CIDADES.forEach((cidade) => {
      base[cidade] = Array(12).fill(0);
    });
    (planejamentoCidades || []).forEach((p) => {
      const idx = Number(p.mes) - 1;
      if (!base[p.cidade]) base[p.cidade] = Array(12).fill(0);
      if (idx >= 0 && idx < 12) base[p.cidade][idx] = Number(p.valor) || 0;
    });

    setTableData(base);
  }

  const handleCellChange = (cidade, monthIndex, value) => {
    if (!podeEditarFinanceiro) return;
    const numericValue = parseFloat(value) || 0;
    setTableData((prev) => {
      const updatedRow = [...(prev[cidade] || Array(12).fill(0))];
      updatedRow[monthIndex] = numericValue;
      return { ...prev, [cidade]: updatedRow };
    });
  };

  const handleCellBlur = async (cidade, monthIndex) => {
    if (!podeEditarFinanceiro) return;
    const valor = (tableData[cidade] || [])[monthIndex] || 0;
    const mes = String(monthIndex + 1).padStart(2, '0');
    await handleSavePlanejamentoCidade(cidade, mes, valor);
  };

  const calculateRowTotal = (cidade) =>
    (tableData[cidade] || []).reduce((sum, val) => sum + (val || 0), 0);

  const totalMes = (idx) =>
    LISTA_CIDADES.reduce((sum, cidade) => sum + ((tableData[cidade] || [])[idx] || 0), 0);

  const totalGeralAno = LISTA_CIDADES.reduce((sum, cidade) => sum + calculateRowTotal(cidade), 0);

  const availableYears = [
    currentYearStr,
    String(Number(currentYearStr) + 1),
    String(Number(currentYearStr) + 2),
  ];

  // Categoria selecionada: orçamento e consumo próprios, nunca misturados.
  const categoriaSelecionada = (tiposExame || []).find(
    (t) => String(t.id) === String(finTipoExameId),
  ) || null;

  // ── Detalhes por cota da categoria selecionada ─────────────────────────
  // Só as cotas que a categoria realmente possui (Cintilografia: SUS;
  // Ressonância: Credenciamento, SUS, OCI; Tomografia: SUS, Credenciamento).
  const cotasDaSelecionada = cotasDaCategoria(categoriaSelecionada?.nome);
  const detalhesPorCota = cotasDaSelecionada.map((tipoCota) => {
    const d = calculateMonthQuotaDetails(tipoCota, activeYear, activeMonth) || {
      totalLimit: 0, totalUsed: 0, available: 0,
    };
    const pct = d.totalLimit > 0 ? (d.totalUsed / d.totalLimit) * 100 : 0;
    return { tipoCota, ...d, pct };
  });
  const consumoCategoria = categoriaSelecionada
    ? calcularConsumoCategoria(categoriaSelecionada.id, activeYear, activeMonth) || {
        totalUsed: 0, liberados: 0,
      }
    : { totalUsed: 0, liberados: 0 };
  const orcamentoCategoria = detalhesPorCota.reduce(
    (sum, d) => sum + (d.totalLimit || 0), 0,
  );
  const categoriaPct = orcamentoCategoria > 0
    ? (consumoCategoria.totalUsed / orcamentoCategoria) * 100
    : 0;
  const categoriaNivel = nivelConsumo(categoriaPct);

  // Navegação de mês/ano
  const irMes = (delta) => {
    let m = Number(activeMonth) + delta;
    let y = Number(activeYear);
    if (m < 1) { m = 12; y -= 1; }
    if (m > 12) { m = 1; y += 1; }
    setFinMonth(String(m).padStart(2, '0'));
    setFinYear(String(y));
  };

  return (
    <div className={styles.financeContainer}>
      {/* CABEÇALHO DE COMPETÊNCIA */}
      <div className={styles.periodHeader}>
        <div className={styles.periodTitle}>
          <h2>Controle Financeiro de Cotas</h2>
          <span>Competência de {NOME_MES[activeMonth] || activeMonth} / {activeYear}</span>
        </div>

        <div className={styles.periodNav}>
          <label className={styles.examFilter}>
            <span>Tipo de Exame</span>
            <select
              className={styles.periodSelect}
              value={finTipoExameId}
              onChange={(e) => setFinTipoExameId(e.target.value)}
            >
              <option value="">Selecione o tipo de exame</option>
              {tiposExame.map((t) => (
                <option key={t.id} value={t.id}>{t.nome}</option>
              ))}
            </select>
          </label>
          <button type="button" className={styles.navArrow} onClick={() => irMes(-1)} title="Mês anterior">‹</button>
          <select className={styles.periodSelect} value={activeMonth} onChange={(e) => setFinMonth(e.target.value)}>
            {MONTHS_LIST.map((m) => (
              <option key={m.value} value={m.value}>{m.name}</option>
            ))}
          </select>
          <select className={styles.periodSelect} value={activeYear} onChange={(e) => setFinYear(e.target.value)}>
            {availableYears.map((yr) => (
              <option key={yr} value={yr}>{yr}</option>
            ))}
          </select>
          <button type="button" className={styles.navArrow} onClick={() => irMes(1)} title="Próximo mês">›</button>
        </div>
      </div>

      {!categoriaSelecionada ? (
        <div className={styles.avisoCategoria}>
          Selecione o tipo de exame para visualizar orçamento, consumo e saldo da categoria.
        </div>
      ) : (
      <>
      {/* FAIXA DE RESUMO (CONSOLIDADO) */}
      <div className={`${styles.summaryBar} ${styles[`summary_${categoriaNivel}`]}`}>
        <div className={styles.summaryDonut}>
          <Donut pct={categoriaPct} cor={CORES_NIVEL[categoriaNivel]} tamanho={96} espessura={11} />
        </div>
        <div className={styles.summaryStats}>
          <div className={styles.summaryStat}>
            <span className={styles.summaryLabel}>{categoriaSelecionada?.nome} · Orçamento</span>
            <strong className={styles.summaryTotal}>{brl(orcamentoCategoria)}</strong>
          </div>
          <div className={styles.summaryStat}>
            <span className={styles.summaryLabel}>Valor Utilizado</span>
            <strong className={styles.summarySpent}>{brl(consumoCategoria.totalUsed)}</strong>
          </div>
          <div className={styles.summaryStat}>
            <span className={styles.summaryLabel}>Saldo Disponível</span>
            <strong className={(orcamentoCategoria - consumoCategoria.totalUsed) >= 0 ? styles.summaryPositive : styles.summaryNegative}>
              {brl(orcamentoCategoria - consumoCategoria.totalUsed)}
            </strong>
          </div>
          <div className={styles.summaryStat}>
            <span className={styles.summaryLabel}>Pedidos Liberados</span>
            <strong className={styles.summaryTotal}>{consumoCategoria.liberados}</strong>
          </div>
        </div>
      </div>

      {/* CARDS POR COTA */}
      <div className={styles.financeCardsGrid}>
        {detalhesPorCota.map((d) => {
          const nivel = nivelConsumo(d.pct);
          const cor = CORES_NIVEL[nivel];
          return (
            <div
              key={d.tipoCota}
              className={styles.quotaCard}
              style={{ borderTopColor: cor }}
            >
              <div className={styles.quotaCardHeader}>
                <div>
                  <span className={styles.quotaLabel}>Cota</span>
                  <h3 className={styles.quotaName}>{d.tipoCota}</h3>
                </div>
                {d.pct > 100 && <span className={styles.badgeEstouro}>Estourou</span>}
                {d.pct <= 100 && nivel === 'estouro' && <span className={styles.badgeEstouro}>Acabando</span>}
                {nivel === 'alerta' && <span className={styles.badgeAlerta}>Atenção</span>}
              </div>

              <div className={styles.quotaCardBody}>
                <Donut pct={d.pct} cor={cor} />
                <div className={styles.quotaNumbers}>
                  <div>
                    <span className={styles.mutedText}>Teto</span>
                    <div className={styles.amountTotal}>{brl(d.totalLimit)}</div>
                  </div>
                  <div>
                    <span className={styles.mutedText}>Gasto</span>
                    <div className={styles.amountSpent}>{brl(d.totalUsed)}</div>
                  </div>
                </div>
              </div>

              <div className={styles.quotaCardFooter}>
                <div>
                  <span className={styles.mutedText}>Saldo</span>
                  <div className={d.available >= 0 ? styles.positiveText : styles.negativeText}>
                    {brl(d.available)}
                  </div>
                </div>
                {podeEditarFinanceiro && (
                  <BotaoEditar
                    onClick={() => handleOpenDefineTetoModal(d.tipoCota, d.totalLimit)}
                    title="Editar Teto de Gastos"
                  >
                    Teto
                  </BotaoEditar>
                )}
              </div>
            </div>
          );
        })}
      </div>

      </>
      )}

      {/* PLANEJAMENTO MENSAL POR CIDADE */}
      <div className={`${styles.card} ${styles.tableCard}`}>
        <div className={styles.tableHead}>
          <div>
            <h3 className={styles.tableTitle}>Planejamento Mensal por Cidade</h3>
            <p className={styles.tableSubtitle}>
              Ano {activeYear} · salvo automaticamente ao sair de cada campo (registrado para auditoria).
            </p>
          </div>
          <div className={styles.tableTotalPill}>
            Total do ano: <strong>{brl(totalGeralAno)}</strong>
          </div>
        </div>

        {!categoriaSelecionada ? (
          <p className={styles.tableEmpty}>
            Selecione o tipo de exame para visualizar e editar o planejamento da categoria.
          </p>
        ) : totalGeralAno === 0 ? (
          <p className={styles.tableEmpty}>
            Nenhum planejamento cadastrado para {categoriaSelecionada.nome} em {activeYear}.
          </p>
        ) : null}

        <div className={styles.tableResponsive}>
          <table className={styles.cotasTable}>
            {/* Larguras proporcionais: 12 meses iguais + Cidade e Total.
                Percentuais somam 100%, então a tabela nunca excede o container. */}
            <colgroup>
              <col style={{ width: "17%" }} />
              {DEFAULT_MONTHS_LIST.map((m) => (
                <col key={m.value} style={{ width: "5.75%" }} />
              ))}
              <col style={{ width: "14%" }} />
            </colgroup>
            <thead>
              <tr>
                <th className={styles.stickyCol}>Cidade</th>
                {DEFAULT_MONTHS_LIST.map((m) => (
                  <th key={m.value}>{m.name}</th>
                ))}
                <th className={styles.totalHeadCell}>TOTAL</th>
              </tr>
            </thead>
            <tbody>
              {LISTA_CIDADES.map((cidade) => {
                const totalRow = calculateRowTotal(cidade);
                return (
                  <tr key={cidade}>
                    <td className={`${styles.cotaNameCell} ${styles.stickyCol}`}>
                      <strong>{cidade}</strong>
                    </td>
                    {(tableData[cidade] || Array(12).fill(0)).map((val, idx) => (
                      <td key={idx}>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          className={styles.cellInput}
                          value={val === 0 ? '' : val}
                          placeholder="—"
                          readOnly={!podeEditarFinanceiro}
                          onChange={(e) => handleCellChange(cidade, idx, e.target.value)}
                          onBlur={() => handleCellBlur(cidade, idx)}
                        />
                      </td>
                    ))}
                    <td className={styles.totalCell}>
                      <strong>{brl(totalRow)}</strong>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className={styles.totalRow}>
                <td className={styles.stickyCol}><strong>TOTAL</strong></td>
                {DEFAULT_MONTHS_LIST.map((m, idx) => (
                  <td key={m.value} className={styles.totalMesCell}>
                    {totalMes(idx) > 0 ? brl(totalMes(idx)) : '—'}
                  </td>
                ))}
                <td className={styles.grandTotalCell}><strong>{brl(totalGeralAno)}</strong></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}