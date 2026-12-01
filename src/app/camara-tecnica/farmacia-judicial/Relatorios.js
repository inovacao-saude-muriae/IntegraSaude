'use client';

import { useState } from 'react';
import * as XLSX from 'xlsx';
import { FileDown } from 'lucide-react';
import BotaoAcao from '@/components/BotaoAcao';
import styles from './Relatorios.module.css';
import {
  getRelatorioEntradas,
  getRelatorioSaidas,
  getRelatorioSaidaPorMedicamento,
} from './actions';

const TIPOS_RELATORIO = [
  { value: 'ENTRADAS', label: 'Registro de entradas' },
  { value: 'SAIDAS', label: 'Registro de saídas (dispensações)' },
  { value: 'SAIDA_MED', label: 'Saída por medicamento' },
];

const brl = (v) =>
  Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const num = (v) => Number(v || 0).toLocaleString('pt-BR');
const soma = (lista, f) => lista.reduce((t, i) => t + f(i), 0);

const BUSCAS = {
  ENTRADAS: getRelatorioEntradas,
  SAIDAS: getRelatorioSaidas,
  SAIDA_MED: getRelatorioSaidaPorMedicamento,
};

export default function TabRelatorios() {
  const [tipoRelatorio, setTipoRelatorio] = useState('');
  const [dataInicial, setDataInicial] = useState('');
  const [dataFinal, setDataFinal] = useState('');
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(false);
  // Resultado da última geração: tipo + período usados e os registros.
  const [resultado, setResultado] = useState(null);

  const periodoInvalido = !!(dataInicial && dataFinal && dataInicial > dataFinal);

  const trocarTipoRelatorio = (valor) => {
    setTipoRelatorio(valor);
    setResultado(null);
    setErro('');
  };

  const handleGerarRelatorio = async (e) => {
    e.preventDefault();
    if (!tipoRelatorio) return setErro('Selecione o tipo de relatório.');
    if (periodoInvalido) return setErro('A data inicial não pode ser posterior à data final.');
    setErro('');
    setCarregando(true);
    try {
      const dados = await BUSCAS[tipoRelatorio](dataInicial || null, dataFinal || null);
      setResultado({ tipo: tipoRelatorio, inicio: dataInicial, fim: dataFinal, dados: dados || [] });
    } catch {
      setErro('Não foi possível gerar o relatório. Tente novamente.');
    } finally {
      setCarregando(false);
    }
  };

  const dados = resultado?.dados || [];
  const br = (iso) => (iso ? iso.split('-').reverse().join('-') : '');
  const sufixoArquivo = resultado
    ? `${br(resultado.inicio) || 'Inicio'}_a_${br(resultado.fim) || 'Hoje'}`
    : 'Geral';
  const textoPeriodo = resultado
    ? resultado.inicio || resultado.fim
      ? `de ${resultado.inicio ? br(resultado.inicio).replaceAll('-', '/') : 'início'} até ${resultado.fim ? br(resultado.fim).replaceAll('-', '/') : 'hoje'}`
      : 'todo o período'
    : '';

  const baixarPlanilha = (dadosFormatados, nomeAba, nomeArquivo) => {
    if (dadosFormatados.length === 0) {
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

  const exportarEntradas = () => {
    baixarPlanilha(
      dados.map((d) => ({
        'Data Entrada': d.dataEntrada || '—',
        Medicamento: d.medicamentoNome || '—',
        Dosagem: d.dosagem || '—',
        Quantidade: Number(d.quantidade || 0),
        'Valor Unitário (R$)': Number(d.valorUnitario || 0),
        'Valor Total (R$)': Number(d.quantidade || 0) * Number(d.valorUnitario || 0),
        Fornecedor: d.fornecedor || '—',
        Lote: d.numeroLote || '—',
        Validade: d.dataValidade || '—',
      })),
      'Entradas',
      `Relatorio_Entradas_${sufixoArquivo}.xlsx`,
    );
  };

  const exportarSaidas = () => {
    baixarPlanilha(
      dados.map((d) => ({
        'Data Saída': d.dataDispensacao || '—',
        Paciente: d.pacienteNome || '—',
        CPF: d.cpf || '—',
        Medicamento: d.medicamentoNome || '—',
        Dosagem: d.dosagem || '—',
        Quantidade: Number(d.quantidade || 0),
        'Responsável / Obs': d.observacao || '—',
        'Protocolo / Pasta': `#${d.numeroPasta || '—'}`,
      })),
      'Saidas',
      `Relatorio_Saidas_${sufixoArquivo}.xlsx`,
    );
  };

  const exportarSaidaMed = () => {
    baixarPlanilha(
      dados.map((d) => ({
        Medicamento: d.medicamentoNome || '—',
        Concentração: d.dosagem || '—',
        'Quantidade Saída': Number(d.totalSaida || 0),
        'Meses com Saída': Number(d.mesesComSaida || 0),
        'Média Mensal': Number(d.mediaMensal || 0),
      })),
      'SaidaPorMedicamento',
      `Relatorio_SaidaPorMedicamento_${sufixoArquivo}.xlsx`,
    );
  };

  const vazio = {
    ENTRADAS: 'Nenhum registro de entrada no período selecionado.',
    SAIDAS: 'Nenhuma saída registrada no período selecionado.',
    SAIDA_MED: 'Nenhuma saída registrada no período selecionado.',
  };
  const cfg = {
    ENTRADAS: { titulo: 'Registro de Entrada de Medicamentos', exportar: exportarEntradas, unidade: 'registro(s) encontrado(s)' },
    SAIDAS: { titulo: 'Registro de Saídas (Dispensações)', exportar: exportarSaidas, unidade: 'registro(s) encontrado(s)' },
    SAIDA_MED: { titulo: 'Saída por Medicamento', exportar: exportarSaidaMed, unidade: 'medicamento(s) com saída' },
  }[resultado?.tipo];
  const ncols = { ENTRADAS: 8, SAIDAS: 6, SAIDA_MED: 5 }[resultado?.tipo];

  return (
    <div className={styles.container}>
      {/* FILTROS */}
      <div className={styles.filterCard}>
        <h3 className={styles.filterTitle}>Filtros do Relatório</h3>

        <form onSubmit={handleGerarRelatorio} className={styles.filterGrid}>
          <div className={styles.fieldGroup}>
            <label htmlFor="rel-tipo">Tipo de Relatório</label>
            <select id="rel-tipo" value={tipoRelatorio} onChange={(e) => trocarTipoRelatorio(e.target.value)}>
              <option value="">Selecione o relatório</option>
              {TIPOS_RELATORIO.map((t) => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </select>
          </div>

          <div className={styles.fieldGroup}>
            <label htmlFor="rel-ini">Data Inicial</label>
            <input id="rel-ini" type="date" lang="pt-BR" value={dataInicial} max={dataFinal || undefined}
              onChange={(e) => setDataInicial(e.target.value)} />
          </div>

          <div className={styles.fieldGroup}>
            <label htmlFor="rel-fim">Data Final</label>
            <input id="rel-fim" type="date" lang="pt-BR" value={dataFinal} min={dataInicial || undefined}
              onChange={(e) => setDataFinal(e.target.value)} />
          </div>

          <div className={styles.btnGroup}>
            <button type="submit" className={styles.gerarBtn} disabled={carregando || !tipoRelatorio || periodoInvalido}>
              {carregando ? 'Gerando...' : 'Gerar Relatório'}
            </button>
          </div>
        </form>
        {(erro || periodoInvalido) && (
          <small className={styles.semAnos} role="alert">
            {erro || 'A data inicial não pode ser posterior à data final.'}
          </small>
        )}
      </div>

      {resultado && (
        <div className={styles.tableCard}>
          <div className={styles.tableHeader}>
            <div>
              <h4>{cfg.titulo}</h4>
              <small>{dados.length} {cfg.unidade} · {textoPeriodo}</small>
            </div>
            <div className={styles.actionsGroup}>
              <BotaoAcao variante="export" onClick={cfg.exportar}>
                <FileDown size={16} /> Exportar Excel
              </BotaoAcao>
            </div>
          </div>

          <div className={styles.tableWrapper}>
            <table className={styles.table}>
              <thead>
                {resultado.tipo === 'ENTRADAS' && (
                  <tr>
                    <th>Data Entrada</th><th>Medicamento</th>
                    <th className={styles.num}>Qtd</th>
                    <th className={styles.num}>V. Unitário</th>
                    <th className={styles.num}>V. Total</th>
                    <th>Fornecedor</th><th>Lote</th><th>Validade</th>
                  </tr>
                )}
                {resultado.tipo === 'SAIDAS' && (
                  <tr>
                    <th>Data</th><th>Paciente</th><th>Medicamento</th>
                    <th className={styles.num}>Qtd</th><th>Responsável</th><th>Protocolo</th>
                  </tr>
                )}
                {resultado.tipo === 'SAIDA_MED' && (
                  <tr>
                    <th>Medicamento</th><th>Concentração</th>
                    <th className={styles.num}>Quantidade saída</th>
                    <th className={styles.num}>Meses com saída</th>
                    <th className={styles.num}>Média mensal</th>
                  </tr>
                )}
              </thead>
              <tbody>
                {dados.length === 0 ? (
                  <tr><td colSpan={ncols} className={styles.emptyTd}>{vazio[resultado.tipo]}</td></tr>
                ) : resultado.tipo === 'ENTRADAS' ? (
                  dados.map((item, idx) => (
                    <tr key={item.loteId || idx}>
                      <td>{item.dataEntrada}</td>
                      <td><strong>{item.medicamentoNome}</strong> ({item.dosagem})</td>
                      <td className={styles.num}><strong>{num(item.quantidade)}</strong></td>
                      <td className={styles.num}>{brl(item.valorUnitario)}</td>
                      <td className={styles.num}>{brl(Number(item.quantidade || 0) * Number(item.valorUnitario || 0))}</td>
                      <td>{item.fornecedor}</td>
                      <td>{item.numeroLote}</td>
                      <td>{item.dataValidade}</td>
                    </tr>
                  ))
                ) : resultado.tipo === 'SAIDAS' ? (
                  dados.map((item, idx) => (
                    <tr key={item.dispensacaoId || idx}>
                      <td>{item.dataDispensacao}</td>
                      <td><strong>{item.pacienteNome}</strong></td>
                      <td>{item.medicamentoNome} ({item.dosagem})</td>
                      <td className={styles.num}><strong>{num(item.quantidade)}</strong></td>
                      <td>{item.observacao}</td>
                      <td>#{item.numeroPasta}</td>
                    </tr>
                  ))
                ) : (
                  dados.map((item, idx) => (
                    <tr key={item.medicamentoId || idx}>
                      <td><strong>{item.medicamentoNome}</strong></td>
                      <td>{item.dosagem || '—'}</td>
                      <td className={styles.num}><strong>{num(item.totalSaida)}</strong></td>
                      <td className={styles.num}>{item.mesesComSaida}</td>
                      <td className={styles.num}><strong>{Number(item.mediaMensal || 0).toLocaleString('pt-BR')}</strong> / mês</td>
                    </tr>
                  ))
                )}
              </tbody>
              {dados.length > 0 && resultado.tipo === 'ENTRADAS' && (
                <tfoot><tr>
                  <td colSpan="2">Total</td>
                  <td className={styles.num}>{num(soma(dados, (i) => Number(i.quantidade || 0)))}</td>
                  <td></td>
                  <td className={styles.num}>{brl(soma(dados, (i) => Number(i.quantidade || 0) * Number(i.valorUnitario || 0)))}</td>
                  <td colSpan="3"></td>
                </tr></tfoot>
              )}
              {dados.length > 0 && resultado.tipo === 'SAIDAS' && (
                <tfoot><tr>
                  <td colSpan="3">Total</td>
                  <td className={styles.num}>{num(soma(dados, (i) => Number(i.quantidade || 0)))}</td>
                  <td colSpan="2"></td>
                </tr></tfoot>
              )}
              {dados.length > 0 && resultado.tipo === 'SAIDA_MED' && (
                <tfoot><tr>
                  <td colSpan="2">Total</td>
                  <td className={styles.num}>{num(soma(dados, (i) => Number(i.totalSaida || 0)))}</td>
                  <td colSpan="2"></td>
                </tr></tfoot>
              )}
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
