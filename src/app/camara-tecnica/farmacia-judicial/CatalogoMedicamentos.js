'use client';

import { useState } from 'react';
import { useConfirm } from '@/components/ConfirmDialog';
import { normalizarNomeCaixaAlta } from '@/lib/nomeCaixaAlta';
import BotaoAcao from '@/components/BotaoAcao';
import BarraAcoesCadastro from '@/components/cadastros/BarraAcoesCadastro';
import '@/components/cadastros/padraoCadastro.css';
import styles from './CatalogoMedicamentos.module.css';

const UNIDADES = ['mg', 'ml'];
const TIPOS = ['Comprimido', 'Bisnaga', 'Frasco', 'Ampola', 'Sachê', 'Unidade'];

const FORM_VAZIO = {
  nome: '',
  concentracaoValor: '',
  concentracaoUnidade: 'mg',
  tipo: 'Comprimido',
  volumeFrasco: '', // só para o tipo Frasco (mL, inteiro positivo)
};

// Chave de unicidade do catálogo: NOME + CONCENTRAÇÃO (tipo e volume não entram).
const MSG_DUPLICADO = 'Já existe um medicamento cadastrado com este nome e concentração.';

const chaveMedicamento = (nome, dosagem) =>
  `${normalizarNomeCaixaAlta(nome)}|${String(dosagem ?? '').replace(/\s+/g, ' ').trim().toUpperCase()}`;

// Só dígitos: bloqueia letras, sinais e símbolos no volume do frasco.
const apenasDigitos = (valor) => String(valor ?? '').replace(/\D/g, '');

// Divide "500 mg" em { valor: "500", unidade: "mg" }.
const parseDosagem = (dosagem) => {
  if (!dosagem) return { valor: '', unidade: 'mg' };
  const m = String(dosagem).trim().match(/^([\d.,]+)\s*(mg|ml)?$/i);
  if (!m) return { valor: dosagem, unidade: 'mg' };
  return {
    valor: m[1] || '',
    unidade: (m[2] || 'mg').toLowerCase(),
  };
};

export default function CatalogoMedicamentos({
  acaoImportar = null, // botão "Importar Excel" (só na tela do Gerenciamento)
  catalogo = [],
  onCreateMedicamento = () => {},
  onUpdateMedicamento = () => {},
  onDeleteMedicamento = () => {},
  loading = false,
}) {
  const confirm = useConfirm();
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState(null); // null = novo cadastro
  const [form, setForm] = useState(FORM_VAZIO);
  const [salvando, setSalvando] = useState(false);

  const abrirNovo = () => {
    setEditId(null);
    setForm(FORM_VAZIO);
    setShowForm(true);
  };

  const abrirEdicao = (med) => {
    const { valor, unidade } = parseDosagem(med.dosagem);
    setEditId(med.id);
    setForm({
      nome: med.nome || '',
      concentracaoValor: valor,
      concentracaoUnidade: unidade,
      tipo: med.tipo || 'Comprimido',
      volumeFrasco: med.volumeFrascoMl ? String(med.volumeFrascoMl) : '',
    });
    setShowForm(true);
  };

  const fechar = () => {
    setShowForm(false);
    setEditId(null);
    setForm(FORM_VAZIO);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.nome.trim()) return alert('Informe o nome do medicamento.');
    const ehFrasco = form.tipo === 'Frasco';
    if (ehFrasco) {
      const volume = Number(form.volumeFrasco);
      if (!form.volumeFrasco || !Number.isSafeInteger(volume) || volume <= 0) {
        return alert('Informe o volume do frasco em mL (número inteiro positivo).');
      }
    }

    const ok = await confirm({
      title: editId ? 'Atualizar medicamento' : 'Cadastrar medicamento',
      message: editId
        ? 'Deseja salvar as alterações deste medicamento?'
        : 'Deseja cadastrar este medicamento no catálogo?',
      confirmText: 'Salvar',
    });
    if (!ok) return;

    const dosagem = String(form.concentracaoValor ?? '').trim()
      ? `${String(form.concentracaoValor).trim()} ${form.concentracaoUnidade}`
      : '';
    const nomeNormalizado = normalizarNomeCaixaAlta(form.nome);
    const conflito = catalogo.some(
      (med) =>
        String(med.id) !== String(editId ?? '') &&
        chaveMedicamento(med.nome, med.dosagem) === chaveMedicamento(nomeNormalizado, dosagem),
    );
    if (conflito) return alert(MSG_DUPLICADO);

    const payload = {
      nome: nomeNormalizado,
      tipo: form.tipo,
      dosagem,
      // Fora do tipo Frasco o volume nunca é enviado.
      volumeFrascoMl: ehFrasco ? Number(form.volumeFrasco) : null,
    };

    setSalvando(true);
    const res = editId
      ? await onUpdateMedicamento(editId, payload)
      : await onCreateMedicamento(payload);
    setSalvando(false);

    if (res?.success !== false) fechar();
  };

  const handleExcluir = async () => {
    if (!editId) return;
    const ok = await confirm({
      title: 'Excluir medicamento',
      message: `Deseja excluir "${form.nome}" do catálogo? Ele deixará de aparecer nas listas, mas o histórico de estoque é preservado.`,
      confirmText: 'Excluir',
    });
    if (!ok) return;

    setSalvando(true);
    const res = await onDeleteMedicamento(editId);
    setSalvando(false);
    if (res?.success !== false) fechar();
  };

  return (
    <div className={styles.card}>
      <BarraAcoesCadastro>
        <BotaoAcao
          variante="create"
          className="cadBotaoModulo"
          onClick={abrirNovo}
        >
          Adicionar novo
        </BotaoAcao>
        {acaoImportar && (
          <div className={styles.acaoImportarDireita}>{acaoImportar}</div>
        )}
      </BarraAcoesCadastro>

      {loading ? (
        <div className={styles.loadingBox}>Carregando medicamentos...</div>
      ) : (
        <div className={styles.tableWrapper}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Nome do medicamento</th>
                <th>Concentração</th>
                <th>Tipo</th>
                <th>Volume do frasco</th>
                <th style={{ textAlign: 'center' }}>Editar</th>
              </tr>
            </thead>
            <tbody>
              {catalogo.length === 0 ? (
                <tr>
                  <td colSpan="5" style={{ textAlign: 'center', color: '#64748b' }}>
                    Nenhum medicamento cadastrado.
                  </td>
                </tr>
              ) : (
                catalogo.map((med) => (
                  <tr key={med.id}>
                    <td><strong>{med.nome}</strong></td>
                    <td>{med.dosagem || '—'}</td>
                    <td>{med.tipo || '—'}</td>
                    <td>
                      {med.tipo === 'Frasco' && med.volumeFrascoMl
                        ? `${med.volumeFrascoMl} mL`
                        : med.tipo === 'Frasco'
                          ? <span className={styles.pendente}>Pendente</span>
                          : '—'}
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <button
                        type="button"
                        className={styles.editBtn}
                        onClick={() => abrirEdicao(med)}
                      >
                        Editar
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* MODAL DE CADASTRO / EDIÇÃO */}
      {showForm && (
        <div className={styles.modalOverlay} onClick={fechar}>
          <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <h3 className={styles.modalTitle}>
                {editId ? 'Editar medicamento' : 'Novo medicamento'}
              </h3>
              <button type="button" className={styles.modalClose} onClick={fechar}>
                ✕
              </button>
            </div>

            <form onSubmit={handleSubmit} className={styles.modalBody}>
              <div className={styles.fieldGroup}>
                <label>Nome do medicamento *</label>
                <input
                  type="text"
                  placeholder="Ex: Dipirona Sódica"
                  value={form.nome}
                  onChange={(e) =>
                    setForm({ ...form, nome: normalizarNomeCaixaAlta(e.target.value) })
                  }
                  required
                />
              </div>

              <div className={styles.fieldGroup}>
                <label>Concentração</label>
                <div className={styles.concentracaoRow}>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    placeholder="Ex: 500"
                    value={form.concentracaoValor}
                    onChange={(e) =>
                      setForm({ ...form, concentracaoValor: e.target.value })
                    }
                  />
                  <select
                    value={form.concentracaoUnidade}
                    onChange={(e) =>
                      setForm({ ...form, concentracaoUnidade: e.target.value })
                    }
                  >
                    {UNIDADES.map((u) => (
                      <option key={u} value={u}>{u}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className={styles.linhaTipoVolume}>
                <div className={styles.fieldGroup}>
                  <label>Tipo *</label>
                  <select
                    value={form.tipo}
                    onChange={(e) => {
                      const tipo = e.target.value;
                      // Trocar para outro tipo descarta o volume do frasco.
                      setForm({
                        ...form,
                        tipo,
                        volumeFrasco: tipo === 'Frasco' ? form.volumeFrasco : '',
                      });
                    }}
                  >
                    {TIPOS.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>

                {form.tipo === 'Frasco' && (
                  <div className={styles.fieldGroup}>
                    <label htmlFor="volumeFrasco">Volume do Frasco (mL) *</label>
                    <div className={styles.volumeRow}>
                      <input
                        id="volumeFrasco"
                        type="text"
                        inputMode="numeric"
                        autoComplete="off"
                        placeholder="Ex.: 100"
                        value={form.volumeFrasco}
                        onChange={(e) =>
                          setForm({ ...form, volumeFrasco: apenasDigitos(e.target.value) })
                        }
                        onKeyDown={(e) => {
                          // Bloqueia sinais, expoente, ponto e vírgula.
                          if (['-', '+', 'e', 'E', '.', ','].includes(e.key)) e.preventDefault();
                        }}
                        required
                      />
                      <span className={styles.volumeUnidade}>mL</span>
                    </div>
                  </div>
                )}
              </div>

              <div className={styles.formActions}>
                {editId && (
                  <button
                    type="button"
                    className={styles.dangerBtn}
                    onClick={handleExcluir}
                    disabled={salvando}
                  >
                    Excluir
                  </button>
                )}
                <div className={styles.formActionsRight}>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={fechar}
                    disabled={salvando}
                  >
                    Cancelar
                  </button>
                  <button type="submit" className={styles.primaryBtn} disabled={salvando}>
                    {salvando ? 'Salvando...' : editId ? 'Atualizar' : 'Salvar'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
