"use client";

// ═══════════════════════════════════════════════════════════════════════════
// ROTA — Processos Administrativos › Novo Registro
//
// Reutiliza o container de identificação (IdentificacaoPaciente), o
// SeletorPaciente e os estilos/containers da Farmácia Judicial. O paciente é
// sempre a Pessoa Central: o vínculo é por CPF e o bairro vem do endereço
// atual do cadastro (editável apenas neste registro).
// ═══════════════════════════════════════════════════════════════════════════

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import IdentificacaoPaciente from "@/components/IdentificacaoPaciente";
import { buscarPacientesRota, salvarRota } from "./actions";
import { DEMANDAS_ROTA, ENTREGAS_ROTA, LETRAS_ROTA } from "./constantes";
import styles from "../../farmacia-judicial/ConsultarProcessos.module.css";

const FORM_VAZIO = {
  id: null,
  pessoaCpf: "",
  numeroProcesso: "",
  numeroPasta: "",
  demanda: "",
  diagnostico: "",
  entregaDias: "",
  rota: "",
  bairro: "",
};

const INSUMO_VAZIO = { nome: "", quantidade: "" };

export default function NovoRegistroRota({ registroInicial = null, onSalvo }) {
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
          bairro: inicial.bairroCentral || inicial.bairro || "",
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

  const handleSelectPessoa = (p) => {
    if (!p) {
      setPessoa(null);
      setBuscaTexto("");
      atualizar("pessoaCpf", "");
      atualizar("bairro", "");
      return;
    }
    setPessoa(p);
    setBuscaTexto(p.nomeCompleto || p.nome || "");
    setForm((prev) => ({
      ...prev,
      pessoaCpf: p.cpf,
      // Bairro vem do endereço do cadastro central; sem bairro, fica vazio e
      // pode ser preenchido só para este registro (nada volta para a pessoa).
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

    setSalvando(true);
    const resultado = await salvarRota({
      id: form.id,
      pessoaCpf: form.pessoaCpf,
      numeroProcesso: form.numeroProcesso,
      numeroPasta: form.numeroPasta,
      demanda: form.demanda,
      diagnostico: form.diagnostico,
      entregaDias: Number(form.entregaDias),
      rota: form.rota,
      bairro: form.bairro,
      insumos: insumos.map((i) => ({
        nome: i.nome,
        quantidade: Number(i.quantidade),
      })),
    });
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
    <form onSubmit={handleSubmit} className={styles.container}>
      <div className={styles.mainWrapper}>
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

        {/* BLOCO 1 — PACIENTE */}
        <IdentificacaoPaciente
          titulo="1. Identificação do Paciente"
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

        {/* BLOCO 2 — DADOS DO PROCESSO */}
        <div className={styles.cardSection}>
          <h3 className={styles.sectionHeaderTitle}>2. Dados do Processo</h3>
          <div className={styles.grid3}>
            <div className={styles.campoLeitura}>
              <label>Número do Processo *</label>
              <input
                value={form.numeroProcesso}
                onChange={(e) => atualizar("numeroProcesso", e.target.value)}
                placeholder="Informe o número do processo"
                maxLength={100}
                required
              />
            </div>
            <div className={styles.campoLeitura}>
              <label>Número da Pasta *</label>
              <input
                value={form.numeroPasta}
                onChange={(e) => atualizar("numeroPasta", e.target.value)}
                placeholder="Informe o número da pasta"
                maxLength={50}
                required
              />
            </div>
            <div className={styles.campoLeitura}>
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
          </div>
          <div className={styles.campoLeituraLargo}>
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

        {/* BLOCO 3 — ENTREGA E ROTA */}
        <div className={styles.cardSection}>
          <h3 className={styles.sectionHeaderTitle}>3. Entrega e Rota</h3>
          <div className={styles.grid3}>
            <div className={styles.campoLeitura}>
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
            <div className={styles.campoLeitura}>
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
            <div className={styles.campoLeitura}>
              <label>Bairro</label>
              <input
                value={form.bairro}
                onChange={(e) => atualizar("bairro", e.target.value)}
                placeholder="Bairro do paciente"
                maxLength={120}
              />
            </div>
          </div>
        </div>

        {/* BLOCO 4 — INSUMOS */}
        <div className={styles.cardSection}>
          <h3 className={styles.sectionHeaderTitle}>4. Insumos</h3>
          <div className={styles.tabelaWrapper}>
            <table className={styles.tabela}>
              <thead>
                <tr>
                  <th style={{ width: "55%" }}>Nome do insumo</th>
                  <th style={{ width: "20%" }}>Quantidade</th>
                  <th style={{ width: "25%" }}>Ações</th>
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
                        style={{ width: "100%" }}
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
                        style={{ width: "100%" }}
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className={styles.btnGhost}
                        onClick={() => removerInsumo(indice)}
                        disabled={insumos.length === 1}
                        title="Remover insumo"
                      >
                        <Trash2 size={15} /> Remover
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className={styles.filtrosAcoes} style={{ marginTop: "0.875rem" }}>
            <button
              type="button"
              className={styles.btnGhost}
              onClick={adicionarInsumo}
            >
              <Plus size={16} /> Adicionar Insumo
            </button>
          </div>
        </div>

        <div className={styles.acoesDetalhe}>
          <button type="button" className={styles.btnGhost} onClick={limpar}>
            Limpar
          </button>
          <button type="submit" className={styles.btnPrimario} disabled={salvando}>
            {salvando ? "Salvando..." : "Salvar Registro"}
          </button>
        </div>
      </div>
    </form>
  );
}
