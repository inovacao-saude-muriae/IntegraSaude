"use client";

import { useState, useEffect, useRef } from "react";
import styles from "./CadastroAnimal.module.css";
// Barra de ações do padrão de cadastro (o mesmo de Pacientes):
// "Adicionar novo" à esquerda e o separador abaixo dos botões.
import BotaoAcao from "@/components/BotaoAcao";
import BarraAcoesCadastro from "@/components/cadastros/BarraAcoesCadastro";
import { useConfirm, useNotify } from "@/components/ConfirmDialog";
import { documentoPaciente } from "@/app/regulacao/constants";
import {
  buscarPessoasCCZ,
  salvarAnimal,
  buscarAnimaisCCZ,
  obterAnimal,
  excluirAnimal,
} from "./actions";
import { compressImage } from "@/lib/imageCompression";
import { Trash2 } from "lucide-react";
import SituacaoPessoa, {
  pessoaAptaParaVinculo,
} from "@/components/cadastros/SituacaoPessoa";
import "@/components/cadastros/padraoCadastro.css";

const MAX_FOTO_BYTES = 5 * 1024 * 1024; // ~5MB

const FORM_VAZIO = {
  fotoUrl: "",
  id: "",
  nome: "",
  especie: "",
  sexo: "",
  porte: "",
  idade: "",
  racaPelagem: "",
  possuiIdentificacao: "Não",
  possuiResponsavel: "Não",
  pessoaCpf: "",
  castrado: "Não",
  doencaCronica: "Não",
  qualDoenca: "",
  apetiteNormal: "Sim",
  sintomasVomitoDiarreia: "Não",
  emTratamento: "Não",
  qualTratamento: "",
  observacoes: "",
  situacao: "",
  dataDevolucao: "",
};

export default function CadastroAnimal({
  animalInicial = null,
  onSalvo,
  onCancelar,
  podeExcluir = false,
}) {
  const confirm = useConfirm();
  const notify = useNotify();

  const editando = Boolean(animalInicial?.id);
  const [excluindo, setExcluindo] = useState(false);
  const [modoEdicao, setModoEdicao] = useState(editando);
  const [animalCarregado, setAnimalCarregado] = useState(animalInicial);
  const [form, setForm] = useState(animalInicial || FORM_VAZIO);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const [fotoErro, setFotoErro] = useState("");

  // Busca de animal via campo Nome
  const [animaisResultados, setAnimaisResultados] = useState([]);
  const [animaisDropAberto, setAnimaisDropAberto] = useState(false);
  const [animaisBuscando, setAnimaisBuscando] = useState(false);
  const animaisDropRef = useRef(null);

  // Busca de PESSOA para vincular como tutor (campo "Possui tutor? = Sim").
  const [tutorTermo, setTutorTermo] = useState(animalInicial?.tutorNome || "");
  const [tutorNome, setTutorNome] = useState(animalInicial?.tutorNome || "");
  const [tutorResultados, setTutorResultados] = useState([]);
  const [tutorSituacao, setTutorSituacao] = useState("");
  const [tutorDropAberto, setTutorDropAberto] = useState(false);
  const [tutorBuscando, setTutorBuscando] = useState(false);
  const tutorDropRef = useRef(null);

  // Fecha o dropdown de tutor ao clicar fora.
  useEffect(() => {
    function handleClickOutside(e) {
      if (tutorDropRef.current && !tutorDropRef.current.contains(e.target)) {
        setTutorDropAberto(false);
      }
      if (
        animaisDropRef.current &&
        !animaisDropRef.current.contains(e.target)
      ) {
        setAnimaisDropAberto(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Busca pessoas (nome ou CPF) ao digitar >= 2 caracteres.
  const buscarTutor = async (valor) => {
    setTutorTermo(valor);
    setTutorNome(valor);
    // Ao digitar, limpa a seleção anterior até escolher de novo.
    setForm((prev) => ({ ...prev, pessoaCpf: "" }));
    setTutorSituacao("");
    if (valor.trim().length < 2) {
      setTutorDropAberto(false);
      setTutorResultados([]);
      return;
    }
    setTutorDropAberto(true);
    setTutorBuscando(true);
    const res = await buscarPessoasCCZ(valor.trim());
    setTutorResultados(res.success ? res.data : []);
    setTutorBuscando(false);
  };

  const selecionarTutor = (p) => {
    setForm((prev) => ({ ...prev, pessoaCpf: p.cpf }));
    setTutorNome(p.nomeCompleto || "");
    setTutorTermo(p.nomeCompleto || "");
    // Situação cadastral da pessoa (fonte única): tutor falecido não recebe
    // NOVO animal — o botão de salvar fica desabilitado. O backend refaz a
    // verificação ao gravar.
    setTutorSituacao(p.situacao || "");
    setTutorDropAberto(false);
  };

  // Busca animais ao digitar no campo Nome
  const buscarAnimalPorNome = async (valor) => {
    setForm((prev) => ({ ...prev, nome: valor }));

    if (modoEdicao || editando) {
      return;
    }

    // Se o campo estiver vazio, apenas limpa os resultados
    if (!valor || valor.trim().length === 0) {
      setAnimaisResultados([]);
      return;
    }

    // Faz a busca somente se houver texto
    setAnimaisDropAberto(true);
    setAnimaisBuscando(true);
    const res = await buscarAnimaisCCZ(valor.trim());
    setAnimaisResultados(res.success ? res.data : []);
    setAnimaisBuscando(false);
  };

  const selecionarAnimal = async (animal) => {
    setAnimaisDropAberto(false);
    setAnimaisBuscando(true);
    const res = await obterAnimal(animal.id);
    setAnimaisBuscando(false);

    if (res.success) {
      setForm(res.data);
      setAnimalCarregado(res.data);
      setTutorNome(res.data.tutorNome || "");
      setTutorTermo(res.data.tutorNome || "");
    }
  };

  const iniciarEdicao = () => {
    setModoEdicao(true);
  };

  // "Adicionar novo" da barra de ações (mesmo comportamento de Pacientes):
  // limpa o formulário e volta ao cadastro; aberto pela ficha (animalInicial),
  // sai da edição devolvendo o controle à galeria.
  const novoAnimal = () => {
    if (editando) {
      onCancelar?.();
      return;
    }
    setAnimalCarregado(null);
    setForm(FORM_VAZIO);
    setModoEdicao(false);
    setFotoErro("");
    setAnimaisResultados([]);
    setAnimaisDropAberto(false);
    setTutorNome("");
    setTutorTermo("");
    setTutorSituacao("");
    setTutorDropAberto(false);
    setErro("");
  };

  const cancelarOperacao = () => {
    // Edição aberta pela ficha (animalInicial): cancelar devolve o controle a
    // quem abriu (a galeria), sem salvar nada e sem deixar estado preso.
    if (editando) {
      onCancelar?.();
      return;
    }
    if (animalCarregado) {
      setForm(animalCarregado);
      setModoEdicao(false);
    } else if (onCancelar) {
      onCancelar();
    } else {
      setForm(FORM_VAZIO);
      setModoEdicao(false);
    }
  };

  const atualizar = (campo, valor) =>
    setForm((prev) => ({ ...prev, [campo]: valor }));

  // ── Foto: lê como data URL, comprime e gera preview ───────────────────────
  const handleFoto = async (e) => {
    const file = e.target.files?.[0];
    setFotoErro("");
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setFotoErro("Selecione um arquivo de imagem válido.");
      return;
    }
    if (file.size > MAX_FOTO_BYTES) {
      setFotoErro("A imagem deve ter no máximo 5MB.");
      return;
    }

    try {
      setFotoErro("Processando imagem...");
      const { compressed } = await compressImage(file, {
        maxWidth: 800,
        maxHeight: 800,
        quality: 0.85,
      });

      // Use compressed image for storage
      atualizar("fotoUrl", compressed);
      setFotoErro("");
    } catch (error) {
      setFotoErro(error.message || "Erro ao processar a imagem.");
    }
  };

  // ── Dropdowns com campo condicional ao lado ───────────────────────────────
  const handlePossuiResponsavel = (valor) => {
    setForm((prev) => ({
      ...prev,
      possuiResponsavel: valor,
      // Limpa o tutor selecionado quando passa para "Não".
      pessoaCpf: valor === "Sim" ? prev.pessoaCpf : "",
    }));
    if (valor !== "Sim") {
      setTutorTermo("");
      setTutorNome("");
      setTutorResultados([]);
      setTutorDropAberto(false);
    }
  };

  const handleDoencaCronica = (valor) => {
    setForm((prev) => ({
      ...prev,
      doencaCronica: valor,
      qualDoenca: valor === "Sim" ? prev.qualDoenca : "",
    }));
  };

  const handleSituacao = (valor) => {
    setForm((prev) => ({
      ...prev,
      situacao: valor,
      // O campo de data (mesma coluna dataDevolucao) existe para as situações
      // "Devolvido" (data da devolução) e "Adotado" (data da adoção); preserva
      // o valor nesses casos e limpa para "CCZ"/"" (a action também grava null
      // quando a situação não é Devolvido nem Adotado).
      dataDevolucao:
        valor === "Devolvido" || valor === "Adotado" ? prev.dataDevolucao : "",
    }));
  };

  const handleEmTratamento = (valor) => {
    setForm((prev) => ({
      ...prev,
      emTratamento: valor,
      qualTratamento: valor === "Sim" ? prev.qualTratamento : "",
    }));
  };

  const limpar = () => {
    setForm(FORM_VAZIO);
    setErro("");
    setFotoErro("");
    setTutorTermo("");
    setTutorNome("");
    setTutorResultados([]);
    setTutorDropAberto(false);
  };

  const salvar = async (e) => {
    e.preventDefault();

    // ID é obrigatório e não pode ser vazio/apenas espaços (validação cliente;
    // a action valida de novo no servidor e também a unicidade).
    if (!form.id || !form.id.trim()) {
      setErro("O ID do animal é obrigatório.");
      await notify({
        tipo: "erro",
        title: "Campo obrigatório",
        message: "Informe o ID do animal. Esse campo não pode ficar em branco.",
      });
      return;
    }

    const ok = await confirm({
      title: animalCarregado ? "Atualizar animal" : "Cadastrar animal",
      message: animalCarregado
        ? "Deseja salvar as alterações deste animal?"
        : "Deseja confirmar o cadastro deste animal?",
      confirmText: animalCarregado ? "Atualizar" : "Cadastrar",
    });
    if (!ok) return;

    setSalvando(true);
    // Informa à action se é edição (id é PK existente) ou criação (id não pode
    // repetir). `editando` cobre o fluxo de edição direta; `animalCarregado`
    // cobre a edição de um animal localizado pela busca.
    const res = await salvarAnimal({
      ...form,
      editando: editando || Boolean(animalCarregado),
    });
    setSalvando(false);

    if (res.success) {
      setErro("");
      await notify({
        tipo: "sucesso",
        title: "Pronto",
        message: animalCarregado
          ? "Animal atualizado com sucesso!"
          : "Animal salvo com sucesso!",
      });
      if (editando && onSalvo) {
        onSalvo();
      } else {
        setForm(FORM_VAZIO);
        setAnimalCarregado(null);
        setModoEdicao(false);
        setTutorNome("");
        setTutorTermo("");
      }
    } else {
      setErro(res.error || "Não foi possível salvar o animal.");
    }
  };

  const camposDesabilitados = !modoEdicao && !editando;

  const doencaDesabilitada =
    camposDesabilitados || form.doencaCronica !== "Sim";
  const tratamentoDesabilitado =
    camposDesabilitados || form.emTratamento !== "Sim";
  const tutorDesabilitado =
    camposDesabilitados || form.possuiResponsavel !== "Sim";

  // Exclusão: só para quem tem a permissão e só quando o backend não encontrar
  // nenhum registro vinculado (procedimentos, esporotricose, leishmaniose,
  // denúncias). O backend revalida no momento da exclusão.
  const excluirAnimalAtual = async () => {
    if (!animalCarregado?.id || !podeExcluir) return;
    const ok = await confirm({
      title: "Excluir animal",
      message: `Excluir o animal "${animalCarregado.nome || "sem nome"}" (ID CCZ: ${animalCarregado.id})?\n\nEsta ação é definitiva e só é permitida quando não existe nenhum registro vinculado.`,
      confirmText: "Excluir",
    });
    if (!ok) return;
    setExcluindo(true);
    const res = await excluirAnimal(animalCarregado.id);
    setExcluindo(false);
    if (res.success) {
      await notify({ tipo: "sucesso", message: "Animal excluído." });
      if (onSalvo) onSalvo();
      else if (onCancelar) onCancelar();
    } else {
      await notify({
        tipo: "erro",
        message: res.error || "Erro ao excluir o animal.",
      });
    }
  };

  return (
    <div className={styles.container}>
      {erro && <div className={styles.alertErro}>{erro}</div>}

      <form onSubmit={salvar} className={`${styles.card} ${styles.formCard}`}>
        {/* Mesma barra de ações de Pacientes: botões à esquerda e o separador
            abaixo deles, dentro do card único do formulário. */}
        <BarraAcoesCadastro>
          <BotaoAcao variante="create" onClick={novoAnimal}>
            Adicionar novo
          </BotaoAcao>
        </BarraAcoesCadastro>

        <div className={styles.camposBloco}>
          <div className={styles.formSectionTitle}>Identificação</div>
          <div className={styles.grid}>
            {/* Foto do animal */}
            <div className={`${styles.field} ${styles.colFull}`}>
              <label>Foto do animal</label>
              <div className={styles.fotoBloco}>
                {form.fotoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={form.fotoUrl}
                    alt="Pré-visualização do animal"
                    className={styles.fotoPreview}
                  />
                ) : (
                  <div className={styles.fotoPlaceholder}>Sem foto</div>
                )}
                <div className={styles.fotoControles}>
                  {/* Seletor estilizado: o input nativo fica oculto e o label
                      (btnGhost) dispara o mesmo onChange. */}
                  <label className={styles.btnGhost} htmlFor="ccz-animal-foto">
                    Escolher arquivo
                  </label>
                  <input
                    id="ccz-animal-foto"
                    type="file"
                    accept="image/*"
                    onChange={handleFoto}
                    className={styles.fotoInput}
                  />
                  {form.fotoUrl && (
                    <button
                      type="button"
                      className={styles.btnGhost}
                      onClick={() => atualizar("fotoUrl", "")}
                    >
                      Remover foto
                    </button>
                  )}
                  {fotoErro && (
                    <small className={styles.hintErro}>{fotoErro}</small>
                  )}
                </div>
              </div>
            </div>

            {/* Id do animal (campo pequeno). Digitado pelo usuário, obrigatório
                e único. Na edição o id é a PK e não pode ser alterado. */}
            <div className={`${styles.field} ${styles.colXs}`}>
              <label>Id do animal *</label>
              <input
                type="text"
                value={form.id}
                onChange={(e) => atualizar("id", e.target.value)}
                placeholder="Ex: ANM-001"
                required
                disabled={camposDesabilitados || editando}
              />
            </div>

            {/* Nome do animal - COM BUSCA */}
            <div
              className={`${styles.field} ${styles.colNome}`}
              style={{ position: "relative" }}
              ref={animaisDropRef}
            >
              <label>Nome do Animal</label>
              <div className={styles.inputWrapperWithIcon}>
                <input
                  type="text"
                  value={form.nome}
                  placeholder={
                    modoEdicao || editando
                      ? ""
                      : "Digite nome ou ID para buscar..."
                  }
                  onChange={(e) => buscarAnimalPorNome(e.target.value)}
                  onFocus={() => {
                    if (!modoEdicao && !editando) {
                      setAnimaisDropAberto(true);
                    }
                  }}
                  autoComplete="off"
                />
                {!modoEdicao && !editando && (
                  <span
                    className={styles.arrowIcon}
                    onClick={() => setAnimaisDropAberto(!animaisDropAberto)}
                  >
                    {animaisDropAberto ? "▲" : "▼"}
                  </span>
                )}
              </div>
              {!modoEdicao && !editando && animaisDropAberto && (
                <div className={styles.tableDropdownMenu}>
                  <div className={styles.tableContainerScroll}>
                    <table className={styles.patientTableDropdown}>
                      <thead>
                        <tr>
                          <th>ID</th>
                          <th>Nome</th>
                          <th>Espécie</th>
                          <th>Tutor</th>
                        </tr>
                      </thead>
                      <tbody>
                        {animaisBuscando ? (
                          <tr>
                            <td colSpan="4" className={styles.noDataTd}>
                              Buscando animais...
                            </td>
                          </tr>
                        ) : animaisResultados.length > 0 ? (
                          animaisResultados.map((a) => (
                            <tr
                              key={a.id}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                selecionarAnimal(a);
                              }}
                            >
                              <td>{a.id}</td>
                              <td className={styles.boldName}>
                                {a.nome || "Sem nome"}
                              </td>
                              <td>{a.especie}</td>
                              <td>{a.tutorNome || "-"}</td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan="4" className={styles.noDataTd}>
                              {form.nome.trim()
                                ? "Nenhum animal encontrado"
                                : "Digite para buscar animais..."}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* Idade */}
            <div className={`${styles.field} ${styles.colTercos}`}>
              <label>Idade</label>
              <input
                type="text"
                value={form.idade}
                onChange={(e) => atualizar("idade", e.target.value)}
                placeholder="Ex: 2 anos"
                disabled={camposDesabilitados}
              />
            </div>

            {/* Espécie */}
            <div className={`${styles.field} ${styles.colTerco}`}>
              <label>Espécie *</label>
              <select
                value={form.especie}
                onChange={(e) => atualizar("especie", e.target.value)}
                required
                disabled={camposDesabilitados}
              >
                <option value="">-- Selecione --</option>
                <option value="Canina">Canina</option>
                <option value="Felina">Felina</option>
                <option value="Outro">Outro</option>
              </select>
            </div>

            {/* Sexo (exibe Macho/Fêmea; a action persiste M/F) */}
            <div className={`${styles.field} ${styles.colTerco}`}>
              <label>Sexo *</label>
              <select
                value={form.sexo}
                onChange={(e) => atualizar("sexo", e.target.value)}
                required
                disabled={camposDesabilitados}
              >
                <option value="">-- Selecione --</option>
                <option value="Macho">Macho</option>
                <option value="Fêmea">Fêmea</option>
              </select>
            </div>

            {/* Porte */}
            <div className={`${styles.field} ${styles.colTerco}`}>
              <label>Porte *</label>
              <select
                value={form.porte}
                onChange={(e) => atualizar("porte", e.target.value)}
                required
                disabled={camposDesabilitados}
              >
                <option value="">-- Selecione --</option>
                <option value="Grande">Grande</option>
                <option value="Médio">Médio</option>
                <option value="Pequeno">Pequeno</option>
              </select>
            </div>

            {/* Raça/Pelagem */}
            <div className={`${styles.field} ${styles.colLg}`}>
              <label>Raça/Pelagem</label>
              <input
                type="text"
                value={form.racaPelagem || ""}
                onChange={(e) => atualizar("racaPelagem", e.target.value)}
                placeholder="Ex: SRD, curta"
                maxLength={100}
                disabled={camposDesabilitados}
              />
            </div>

            {/* Possui identificação (coleira, chip ou outro) */}
            <div className={`${styles.field} ${styles.colTercos}`}>
              <label>Possui identificação?</label>
              <select
                value={form.possuiIdentificacao || "Não"}
                onChange={(e) =>
                  atualizar("possuiIdentificacao", e.target.value)
                }
                disabled={camposDesabilitados}
              >
                <option value="Não">Não</option>
                <option value="Sim">Sim</option>
              </select>
            </div>

            {/* Situação do animal (vazio = Não informado) */}
            <div className={`${styles.field} ${styles.colTercos}`}>
              <label>Situação</label>
              <select
                value={form.situacao}
                onChange={(e) => handleSituacao(e.target.value)}
                disabled={camposDesabilitados}
              >
                <option value="">Não informado</option>
                <option value="Adotado">Adotado</option>
                <option value="Devolvido">Devolvido</option>
                <option value="CCZ">CCZ</option>
              </select>
            </div>

            {/* Campo de data (mesma coluna dataDevolucao): aparece para
                "Devolvido" (Data da devolução) e "Adotado" (Data da adoção).
                Campo opcional (não trava cadastros antigos). Oculto para
                "CCZ"/"", situações em que a action grava null. */}
            {(form.situacao === "Devolvido" || form.situacao === "Adotado") && (
              <div className={`${styles.field} ${styles.colSm}`}>
                <label>
                  {form.situacao === "Adotado"
                    ? "Data da adoção"
                    : "Data da devolução"}
                </label>
                <input
                  type="date"
                  value={form.dataDevolucao || ""}
                  onChange={(e) => atualizar("dataDevolucao", e.target.value)}
                  disabled={camposDesabilitados}
                />
              </div>
            )}
          </div>

          <div className={styles.formSectionTitle}>Dados clínicos</div>
          <div className={styles.grid}>
            {/* Situação cadastral do tutor selecionado (fonte única, somente
                leitura). Falecido destaca em vermelho e bloqueia o vínculo. */}
            {form.possuiResponsavel === "Sim" &&
              form.pessoaCpf &&
              tutorSituacao && (
                <div className={`${styles.field} ${styles.colLg}`}>
                  <SituacaoPessoa situacao={tutorSituacao} />
                </div>
              )}

            {/* Possui tutor? + seletor de tutor ao lado */}
            <div className={`${styles.field} ${styles.colLg}`}>
              <label>Possui tutor?</label>
              <div className={styles.rowComposta}>
                <div className={styles.colControle}>
                  <select
                    value={form.possuiResponsavel}
                    onChange={(e) => handlePossuiResponsavel(e.target.value)}
                    disabled={camposDesabilitados}
                  >
                    <option value="Não">Não</option>
                    <option value="Sim">Sim</option>
                  </select>
                </div>
                <div
                  className={styles.colAnexo}
                  style={{ position: "relative" }}
                  ref={tutorDropRef}
                >
                  <input
                    type="text"
                    value={tutorNome}
                    placeholder={
                      tutorDesabilitado ? "—" : "Digite nome ou CPF do tutor..."
                    }
                    onChange={(e) => buscarTutor(e.target.value)}
                    disabled={tutorDesabilitado}
                    autoComplete="off"
                  />
                  {!tutorDesabilitado && tutorDropAberto && (
                    <div className={styles.tableDropdownMenu}>
                      <div className={styles.tableContainerScroll}>
                        <table className={styles.patientTableDropdown}>
                          <thead>
                            <tr>
                              <th>CPF / CNS</th>
                              <th>Nome</th>
                              <th>Nome da mãe</th>
                              <th>Data nasc.</th>
                            </tr>
                          </thead>
                          <tbody>
                            {tutorResultados.length > 0 ? (
                              tutorResultados.map((p) => (
                                <tr
                                  key={p.cpf}
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    selecionarTutor(p);
                                  }}
                                  className={
                                    form.pessoaCpf === p.cpf
                                      ? styles.selectedRow
                                      : ""
                                  }
                                >
                                  <td>
                                    {documentoPaciente({
                                      cpf: p.cpf,
                                      cns: p.cns,
                                    })}
                                  </td>
                                  <td className={styles.boldName}>
                                    {p.nomeCompleto}
                                  </td>
                                  <td>{p.nomeMae || "Não informada"}</td>
                                  <td>
                                    {p.dataNascimento
                                      ? p.dataNascimento
                                          .split("-")
                                          .reverse()
                                          .join("/")
                                      : "-"}
                                  </td>
                                </tr>
                              ))
                            ) : (
                              <tr>
                                <td colSpan="4" className={styles.noDataTd}>
                                  {tutorBuscando
                                    ? "Buscando pessoas..."
                                    : "Nenhuma pessoa encontrada."}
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
            </div>

            {/* Castrado */}
            <div className={`${styles.field} ${styles.colSm}`}>
              <label>Castrado</label>
              <select
                value={form.castrado}
                onChange={(e) => atualizar("castrado", e.target.value)}
                disabled={camposDesabilitados}
              >
                <option value="Não">Não</option>
                <option value="Sim">Sim</option>
              </select>
            </div>

            {/* Doença Crônica? */}
            <div className={`${styles.field} ${styles.colSm}`}>
              <label>Doença Crônica?</label>
              <select
                value={form.doencaCronica}
                onChange={(e) => handleDoencaCronica(e.target.value)}
                disabled={camposDesabilitados}
              >
                <option value="Não">Não</option>
                <option value="Sim">Sim</option>
              </select>
            </div>

            {/* Qual doença (só aparece se "Sim") */}
            {form.doencaCronica === "Sim" && (
              <div className={`${styles.field} ${styles.colMd}`}>
                <label>Qual doença?</label>
                <input
                  type="text"
                  value={form.qualDoenca}
                  onChange={(e) => atualizar("qualDoenca", e.target.value)}
                  placeholder="Ex: diabetes, insuficiência renal, etc."
                  disabled={camposDesabilitados}
                />
              </div>
            )}

            {/* Apetite */}
            <div className={`${styles.field} ${styles.colSm}`}>
              <label>Apetite</label>
              <select
                value={form.apetiteNormal}
                onChange={(e) => atualizar("apetiteNormal", e.target.value)}
                disabled={camposDesabilitados}
              >
                <option value="Sim">Sim</option>
                <option value="Não">Não</option>
              </select>
            </div>

            {/* Vômito / Diarreia */}
            <div className={`${styles.field} ${styles.colSm}`}>
              <label>Vômito / Diarreia</label>
              <select
                value={form.sintomasVomitoDiarreia}
                onChange={(e) =>
                  atualizar("sintomasVomitoDiarreia", e.target.value)
                }
                disabled={camposDesabilitados}
              >
                <option value="Não">Não</option>
                <option value="Sim">Sim</option>
              </select>
            </div>

            {/* Em tratamento? */}
            <div className={`${styles.field} ${styles.colSm}`}>
              <label>Em tratamento?</label>
              <select
                value={form.emTratamento}
                onChange={(e) => handleEmTratamento(e.target.value)}
                disabled={camposDesabilitados}
              >
                <option value="Não">Não</option>
                <option value="Sim">Sim</option>
              </select>
            </div>

            {/* Qual tratamento (só aparece se "Sim") */}
            {form.emTratamento === "Sim" && (
              <div className={`${styles.field} ${styles.colLg}`}>
                <label>Qual tratamento?</label>
                <textarea
                  rows={2}
                  value={form.qualTratamento}
                  onChange={(e) => atualizar("qualTratamento", e.target.value)}
                  placeholder="Descreva o tratamento (medicamentos, frequência, etc.)"
                  disabled={camposDesabilitados}
                />
              </div>
            )}

            {/* Observação */}
            <div className={`${styles.field} ${styles.colFull}`}>
              <label>Observação</label>
              <textarea
                rows={3}
                value={form.observacoes}
                onChange={(e) => atualizar("observacoes", e.target.value)}
                disabled={camposDesabilitados}
              />
            </div>
          </div>
        </div>

        <div className={styles.formActions}>
          {animalCarregado && podeExcluir && (
            <button
              type="button"
              className={styles.btnPerigo}
              onClick={excluirAnimalAtual}
              disabled={excluindo}
            >
              <Trash2 size={16} aria-hidden="true" />
              {excluindo ? "Excluindo..." : "Excluir Animal"}
            </button>
          )}
          {!editando && !modoEdicao && animalCarregado && (
            <button
              type="button"
              className={styles.btnOutline}
              onClick={iniciarEdicao}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{ marginRight: "0.5rem" }}
              >
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
              </svg>
              Editar
            </button>
          )}
          {(modoEdicao || editando) && (
            <>
              <button
                type="button"
                className={styles.btnGhost}
                onClick={cancelarOperacao}
                disabled={salvando}
              >
                Cancelar
              </button>
              <button
                type="submit"
                className={styles.btnPrimary}
                disabled={
                  salvando ||
                  (Boolean(form.pessoaCpf) &&
                    Boolean(tutorSituacao) &&
                    !pessoaAptaParaVinculo(tutorSituacao))
                }
              >
                {salvando
                  ? "Salvando..."
                  : animalCarregado
                    ? "Atualizar"
                    : "Salvar"}
              </button>
            </>
          )}
        </div>
      </form>
    </div>
  );
}
