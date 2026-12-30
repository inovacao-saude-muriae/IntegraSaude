"use client";

// ═══════════════════════════════════════════════════════════════════════════
// ROTA — Processos Administrativos › Novo Registro
//
// MESMOS componentes, classes e acabamento da Farmácia Judicial
// (CadastroProcessoFarmacia.js / CadastroProcessoFarmacia.module.css): container de
// identificação do paciente, cards com título institucional, fieldGroup,
// treatmentGrid, removeRowBtn e addRowBtn.
// ═══════════════════════════════════════════════════════════════════════════

import { useState } from "react";
import { Trash2 } from "lucide-react";
import IdentificacaoPaciente from "@/components/IdentificacaoPaciente";
import { useConfirm } from "@/components/ConfirmDialog";
import { buscarPacientesRota, obterPastaRota, salvarRota } from "./actions";
import { DEMANDAS_ROTA, ENTREGAS_ROTA, LETRAS_ROTA } from "./constantes";
import styles from "./ProcessosAdministrativosRota.module.css";

const FORM_VAZIO = {
  id: null,
  pessoaCpf: "",
  numeroProcesso: "",
  numeroPasta: "",
  pastaBloqueada: false,
  demanda: "",
  diagnostico: "",
  entregaDias: "",
  rota: "",
  bairro: "",
};

const INSUMO_VAZIO = { nome: "", quantidade: "" };

export default function CadastroProcessoRota({ registroInicial = null, onSalvo }) {
  const confirm = useConfirm();
  const inicial = registroInicial
    ? {
        ...FORM_VAZIO,
        ...registroInicial,
        entregaDias: String(registroInicial.entregaDias ?? ""),
        insumos: undefined,
      }
    : null;

  const [pessoa, setPessoa] = useState(
    inicial && inicial.pessoaCpf
      ? {
          cpf: inicial.pessoaCpf,
          nomeCompleto: inicial.pacienteNome || "",
          bairro: inicial.bairro || "",
        }
      : null,
  );
  const [buscaTexto, setBuscaTexto] = useState(inicial?.pacienteNome || "");
  const [form, setForm] = useState(inicial ? { ...inicial } : { ...FORM_VAZIO });
  const [insumos, setInsumos] = useState(
    registroInicial?.insumos?.length
      ? registroInicial.insumos.map((i) => ({
          nome: i.nome,
          quantidade: String(i.quantidade),
        }))
      : [{ ...INSUMO_VAZIO }],
  );
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const [sucesso, setSucesso] = useState("");

  const atualizar = (campo, valor) =>
    setForm((prev) => ({ ...prev, [campo]: valor }));

  const buscarPessoas = async (termo) => {
    const lista = await buscarPacientesRota(termo);
    return Array.isArray(lista) ? lista : [];
  };

  const handleSelectPessoa = async (p) => {
    if (!p) {
      setPessoa(null);
      setBuscaTexto("");
      setForm((prev) => ({
        ...prev,
        pessoaCpf: "",
        bairro: "",
        numeroPasta: "",
        pastaBloqueada: false,
      }));
      return;
    }
    setPessoa(p);
    setBuscaTexto(p.nomeCompleto || p.nome || "");
    // Pasta do MÓDULO: vem de rota_pastas; existindo, o campo fica bloqueado.
    const resPasta = await obterPastaRota(p.cpf);
    const pastaDaPessoa = String(resPasta?.numeroPasta || "").trim();
    setForm((prev) => ({
      ...prev,
      numeroPasta: pastaDaPessoa || (prev.pessoaCpf === p.cpf ? prev.numeroPasta : ""),
      pastaBloqueada: Boolean(pastaDaPessoa),
      pessoaCpf: p.cpf,
      // Bairro vem do endereço do cadastro central; sem bairro fica vazio e
      // nada volta para a pessoa ao salvar.
      bairro: p.bairro || "",
    }));
  };

  const atualizarInsumo = (indice, campo, valor) =>
    setInsumos((prev) =>
      prev.map((item, i) => (i === indice ? { ...item, [campo]: valor } : item)),
    );

  const adicionarInsumo = () =>
    setInsumos((prev) => [...prev, { ...INSUMO_VAZIO }]);

  const removerInsumo = (indice) =>
    setInsumos((prev) => prev.filter((_, i) => i !== indice));

  const limpar = () => {
    setForm({ ...FORM_VAZIO });
    setInsumos([{ ...INSUMO_VAZIO }]);
    setPessoa(null);
    setBuscaTexto("");
    setErro("");
    setSucesso("");
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErro("");
    setSucesso("");

    if (!form.pessoaCpf) return setErro("Selecione o paciente.");
    if (!form.demanda)
      return setErro("Selecione a demanda (Administrativo ou Judicial).");
    if (!form.entregaDias) return setErro("Selecione a entrega em dias úteis.");
    if (!form.rota) return setErro("Selecione a rota (A a Z).");
    if (
      !insumos.some((i) => String(i.nome).trim() && Number(i.quantidade) > 0)
    )
      return setErro("Informe ao menos um insumo com quantidade.");

    // ROT-4 — troca de titular: confirmação ESPECÍFICA, como nos Processos
    // Judiciais. O backend também exige `confirmarTrocaPaciente === true`.
    const cpfOriginal = registroInicial?.pessoaCpf || "";
    const trocandoTitular = Boolean(form.id) && form.pessoaCpf !== cpfOriginal;
    const payload = {
      id: form.id,
      pessoaCpf: form.pessoaCpf,
      numeroProcesso: form.numeroProcesso,
      numeroPasta: form.numeroPasta,
      demanda: form.demanda,
      diagnostico: form.diagnostico,
      entregaDias: Number(form.entregaDias),
      rota: form.rota,
      bairro: form.bairro,
      insumos: insumos
        .filter((i) => String(i.nome).trim())
        .map((i) => ({ nome: i.nome, quantidade: Number(i.quantidade) })),
    };

    if (trocandoTitular) {
      const okTroca = await confirm({
        title: "Trocar o paciente vinculado",
        message:
          "Você está mudando o paciente titular deste registro de Rota. " +
          "Os insumos e o histórico passam a pertencer ao novo paciente. Confirmar a troca?",
        confirmText: "Trocar paciente",
      });
      if (!okTroca) return;
      payload.confirmarTrocaPaciente = true;
    }

    setSalvando(true);
    const resultado = await salvarRota(payload);
    setSalvando(false);

    if (!resultado?.success) {
      setErro(resultado?.error || "Não foi possível salvar o registro.");
      return;
    }
    setSucesso(
      form.id ? "Registro de Rota atualizado." : "Registro de Rota salvo.",
    );
    if (onSalvo) onSalvo(resultado.id);
    if (!form.id) {
      setForm({ ...FORM_VAZIO });
      setInsumos([{ ...INSUMO_VAZIO }]);
      setPessoa(null);
      setBuscaTexto("");
    }
  };

  return (
    /* O container branco único fica em ProcessosAdministrativosRotaTab (abrange as abas e as duas
       abas de conteúdo). Aqui só os blocos internos, preservando a hierarquia. */
    <form onSubmit={handleSubmit} className={styles.container}>
      {erro && (
        <div className={styles.avisoErro}>
          <span>{erro}</span>
          <button type="button" onClick={() => setErro("")} title="Fechar">
            ×
          </button>
        </div>
      )}
      {sucesso && (
        <div className={styles.avisoSucesso}>
          <span>{sucesso}</span>
          <button type="button" onClick={() => setSucesso("")} title="Fechar">
            ×
          </button>
        </div>
      )}

      {/* 1 — PACIENTE (container único compartilhado) */}
      <IdentificacaoPaciente
        titulo="Identificação do Paciente"
        tituloClassName={styles.sectionHeaderTitle}
        buscaLabel="Paciente"
        buscaPlaceholder="Digite o nome ou CPF para buscar..."
        buscaTexto={buscaTexto}
        onBuscaTextoChange={setBuscaTexto}
        onSelect={handleSelectPessoa}
        buscar={buscarPessoas}
        incluirIndisponiveis
        cpfSelecionado={form.pessoaCpf}
        paciente={
          pessoa
            ? {
                nomeMae: pessoa.nomeMae,
                dataNascimento: pessoa.dataNascimento,
                sexo: pessoa.sexo,
                telefone: pessoa.telefone,
                cpf: pessoa.cpf,
                cns: pessoa.cns,
                situacao: pessoa.situacao,
                ubsReferencia: pessoa.ubsReferencia,
                logradouro: pessoa.logradouro,
                numero: pessoa.numero,
                complemento: pessoa.complemento,
                bairro: pessoa.bairro,
                cidade: pessoa.cidade,
                uf: pessoa.uf,
                cep: pessoa.cep,
              }
            : null
        }
      />

      {/* 2 — DADOS DO PROCESSO */}
      <div className={styles.cardSection}>
        <h3 className={styles.sectionHeaderTitle}>Dados do Processo</h3>
        <div className={styles.gridProcesso}>
          <div className={styles.fieldGroup}>
            <label>Número do Processo *</label>
            <input
              value={form.numeroProcesso}
              onChange={(e) => atualizar("numeroProcesso", e.target.value)}
              placeholder="Informe o número do processo"
              maxLength={100}
              required
            />
          </div>
          <div className={styles.fieldGroup}>
            <label>Número da Pasta *</label>
            <input
              value={form.numeroPasta}
              onChange={(e) => atualizar("numeroPasta", e.target.value)}
              // A pasta é do PACIENTE no módulo: existindo, fica bloqueada.
              readOnly={form.pastaBloqueada}
              placeholder="Informe o número da pasta"
              maxLength={50}
              required
            />
            {form.pastaBloqueada ? (
              <span className={styles.fieldHint}>
                O paciente já possui pasta na Rota: o número é do paciente e vale
                para todos os registros dele.
              </span>
            ) : null}
          </div>
          <div className={styles.fieldGroup}>
            <label>Demanda *</label>
            <select
              value={form.demanda}
              onChange={(e) => atualizar("demanda", e.target.value)}
              required
            >
              <option value="" disabled hidden>
                Selecione...
              </option>
              {DEMANDAS_ROTA.map((d) => (
                <option key={d.valor} value={d.valor}>
                  {d.rotulo}
                </option>
              ))}
            </select>
          </div>
          <div className={`${styles.fieldGroup} ${styles.campoLinha}`}>
            <label>Diagnóstico *</label>
            <input
              value={form.diagnostico}
              onChange={(e) => atualizar("diagnostico", e.target.value)}
              placeholder="Informe o diagnóstico"
              maxLength={500}
              required
            />
          </div>
        </div>
      </div>

      {/* 3 — ENTREGA E ROTA (três colunas proporcionais) */}
      <div className={styles.cardSection}>
        <h3 className={styles.sectionHeaderTitle}>Entrega e Rota</h3>
        <div className={styles.gridProcesso}>
          <div className={styles.fieldGroup}>
            <label>Entrega *</label>
            <select
              value={form.entregaDias}
              onChange={(e) => atualizar("entregaDias", e.target.value)}
              required
            >
              <option value="" disabled hidden>
                Selecione...
              </option>
              {ENTREGAS_ROTA.map((e) => (
                <option key={e.valor} value={String(e.valor)}>
                  {e.rotulo}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.fieldGroup}>
            <label>Rota *</label>
            <select
              value={form.rota}
              onChange={(e) => atualizar("rota", e.target.value)}
              required
            >
              <option value="" disabled hidden>
                Selecione...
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
            <input
              value={form.bairro}
              onChange={(e) => atualizar("bairro", e.target.value)}
              placeholder="Bairro do paciente"
              maxLength={120}
              className={styles.campoDerivado}
            />
          </div>
        </div>
      </div>

      {/* 4 — INSUMOS */}
      <div className={styles.cardSection}>
        <h3 className={styles.sectionHeaderTitle}>Insumos</h3>
        <table className={styles.tabelaInsumos}>
          <thead>
            <tr>
              <th className={styles.colInsumoNome}>Nome do Insumo</th>
              <th className={styles.colInsumoQtd}>Quantidade</th>
              <th className={styles.colInsumoAcoes}>Ações</th>
            </tr>
          </thead>
          <tbody>
            {insumos.map((item, indice) => (
              <tr key={indice}>
                <td>
                  <input
                    value={item.nome}
                    onChange={(e) =>
                      atualizarInsumo(indice, "nome", e.target.value)
                    }
                    placeholder="Nome do insumo"
                    maxLength={150}
                  />
                </td>
                <td>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={item.quantidade}
                    onChange={(e) =>
                      atualizarInsumo(indice, "quantidade", e.target.value)
                    }
                    placeholder="Qtd."
                  />
                </td>
                <td className={styles.celulaAcoes}>
                  <button
                    type="button"
                    className={styles.removeRowBtn}
                    onClick={() => removerInsumo(indice)}
                    disabled={insumos.length === 1}
                    title="Remover insumo"
                    aria-label="Remover insumo"
                  >
                    <Trash2 size={15} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <button
          type="button"
          className={`${styles.addRowBtn} ${styles.adicionarInsumo}`}
          onClick={adicionarInsumo}
        >
          + Adicionar Insumo
        </button>
      </div>

      <div className={styles.formActions}>
        <button
          type="button"
          className={styles.secondaryBtn}
          onClick={limpar}
          disabled={salvando}
        >
          Limpar
        </button>
        <button
          type="submit"
          className={styles.primaryBtn}
          disabled={salvando}
        >
          {salvando ? "Salvando..." : "Salvar Registro"}
        </button>
      </div>
    </form>
  );
}
