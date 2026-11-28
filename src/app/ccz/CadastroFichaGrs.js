"use client";

// ═══════════════════════════════════════════════════════════════════════════
// FICHA GRS — QUESTIONÁRIO/ROTEIRO INVESTIGATIVO DE LEISHMANIOSE
// (CCZ > Zoonoses > Ficha GRS — aba Novo Registro)
//
// Reproduz o documento oficial com a numeração original (01 a 37).
// Os dados do tutor e do animal vêm do cadastro central ao selecionar o
// animal; o que não existir pode ser preenchido aqui, sem alterar o cadastro.
// Complementares seguem o padrão do CCZ: sempre visíveis e desabilitados até
// a resposta correspondente.
// ═══════════════════════════════════════════════════════════════════════════

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Download, Info, Save } from "lucide-react";
import styles from "./CadastroAnimal.module.css";
import {
  numeroCampoGrs,
  numeroQuestaoGrs,
  REFERENCIAS_GRS,
} from "./fichaGrsNumeracao";
import leish from "./Leishmaniose.module.css";
import fichas from "./FichaGrs.module.css";
import {
  buscarAnimaisFichaGrs,
  obterDadosFormularioFichaGrs,
  salvarFichaGrs,
} from "./fichaGrsActions";
import { gerarPdfFichaGrs } from "./fichaGrsPdf";

const SIM_NAO = ["Sim", "Não"];
const ESTADOS = [
  "AC",
  "AL",
  "AM",
  "AP",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MG",
  "MS",
  "MT",
  "PA",
  "PB",
  "PE",
  "PI",
  "PR",
  "RJ",
  "RN",
  "RO",
  "RR",
  "RS",
  "SC",
  "SE",
  "SP",
  "TO",
];

const FORM_VAZIO = {
  id: "",
  animalId: "",
  animalRotulo: "",
  dataInvestigacao: "",
  srsGrs: "",
  municipio: "",
  propNome: "",
  propNaturalidade: "",
  propRg: "",
  propCpf: "",
  propProfissao: "",
  propEndereco: "",
  propTelefone: "",
  propCep: "",
  propMunicipio: "",
  animalNome: "",
  animalSexo: "",
  animalPelagem: "",
  animalPorte: "",
  animalIdade: "",
  animalRaca: "",
  municipioOrigem: "",
  qtdCaes: "",
  deslocouOutraArea: "",
  deslocouParaOnde: "",
  deslocouHaQuantoTempo: "",
  vacinado: "",
  comprovanteVacina: "",
  assinaturaVet: "",
  vetNome: "",
  vetCrmv: "",
  vetCrmvNumero: "",
  vetCrmvEstado: "",
  sinaisClinicos: "",
  lesoesCutaneas: "",
  onicogrifose: "",
  lesoesOculares: "",
  estadoNutricional: "",
  estadoNutricionalDesc: "",
  outrosAchados: "",
  outrosAchadosDesc: "",
  emTratamento: "",
  tratVeterinario: "",
  tratCrmv: "",
  tratCrmvNumero: "",
  tratLocal: "",
  tratMedicamento: "",
  laudoExames: "",
  laudoSolicitado: "",
  contatoOutros: "",
  viajouFora: "",
  viajouForaDesc: "",
  pessoaDoenca: "",
  pessoaDoencaDesc: "",
  condicoesSanitarias: "",
  condicoesSanitariasDesc: "",
  testeTrDpp: "",
  trDppResultado: "",
  coleiraRepelente: "",
  autoridade1Nome: "",
  autoridade1Masp: "",
  autoridade1Funcao: "",
  autoridade2Nome: "",
  autoridade2Masp: "",
  autoridade2Funcao: "",
  autoridade3Nome: "",
  autoridade3Masp: "",
  autoridade3Funcao: "",
  localData: "",
  testemunha1Nome: "",
  testemunha1Rg: "",
  testemunha1Endereco: "",
  testemunha2Nome: "",
  testemunha2Rg: "",
  testemunha2Endereco: "",
};

const hojeYMD = () => {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
};

// Pergunta Sim/Não com dropdown compacto; o complemento ao lado permanece
// SEMPRE visível e fica desabilitado (fundo cinza claro) até o "Sim".
function SimNao({
  numero,
  label,
  valor,
  onChange,
  opcoes = SIM_NAO,
  obrigatorio = false,
  complemento = null,
  coluna = "",
  desabilitado = false,
  detalhe = "",
}) {
  // Habilitado só com resposta positiva; `desabilitado` força o bloqueio
  // (ex.: 27 sem sinais clínicos), sem ocultar nem mover o campo.
  // `complemento.inverso` inverte a regra: habilita no "Não" (questão 33).
  const habilitado = complemento?.inverso
    ? !desabilitado && valor === "Não"
    : !desabilitado &&
      opcoes.includes(valor) &&
      valor !== "Não" &&
      valor !== "";
  return (
    <div className={`${styles.field} ${coluna}`}>
      <label>
        {numero ? `${numero}. ` : ""}
        {label}
        {obrigatorio && <span className={leish.req}> *</span>}
        {detalhe && <span className={fichas.detalhe}>{detalhe}</span>}
      </label>
      {complemento ? (
        <div className={styles.rowComposta}>
          <div className={styles.colControleSimNao}>
            <select
              value={valor}
              onChange={(e) => onChange(e.target.value)}
              disabled={desabilitado}
            >
              <option value="">Selecione...</option>
              {opcoes.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          </div>
          {complemento.anexo && (
            <div className={styles.colAnexo}>
              <input
                value={complemento.anexo.valor || ""}
                onChange={(e) => complemento.anexo.onChange(e.target.value)}
                placeholder={complemento.anexo.placeholder}
                disabled={!habilitado}
              />
            </div>
          )}
          <div className={styles.colAnexo}>
            {complemento.tipo === "textarea" ? (
              <textarea
                rows={complemento.rows || 2}
                value={complemento.valor || ""}
                onChange={(e) => complemento.onChange(e.target.value)}
                placeholder={complemento.placeholder}
                disabled={!habilitado}
              />
            ) : complemento.tipo === "select" ? (
              <select
                value={complemento.valor || ""}
                onChange={(e) => complemento.onChange(e.target.value)}
                disabled={!habilitado}
              >
                <option value="">Selecione...</option>
                {(complemento.opcoes || []).map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            ) : (
              <input
                value={complemento.valor || ""}
                onChange={(e) => complemento.onChange(e.target.value)}
                placeholder={complemento.placeholder}
                disabled={!habilitado}
              />
            )}
          </div>
        </div>
      ) : (
        <div className={styles.simNao}>
          <select
            value={valor}
            onChange={(e) => onChange(e.target.value)}
            disabled={desabilitado}
          >
            <option value="">Selecione...</option>
            {opcoes.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}

function Campo({
  numero,
  label,
  valor,
  onChange,
  tipo = "text",
  coluna = "",
  placeholder,
  maxLength,
}) {
  return (
    <div className={`${styles.field} ${coluna}`}>
      <label>
        {numero ? `${numero}. ` : ""}
        {label}
      </label>
      <input
        type={tipo}
        value={valor || ""}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        maxLength={maxLength}
      />
    </div>
  );
}

export default function CadastroFichaGrs({ registroInicial = null, onSalvo }) {
  const [form, setForm] = useState(() => ({
    ...FORM_VAZIO,
    dataInvestigacao: hojeYMD(),
    ...(registroInicial || {}),
  }));
  const [responsavel, setResponsavel] = useState({
    nome: "",
    cargo: "",
    cpf: "",
  });
  const [permissoes, setPermissoes] = useState({
    podeCriar: true,
    podeEditar: true,
    podeExportar: true,
  });
  const [animalTermo, setAnimalTermo] = useState(
    registroInicial?.animalRotulo || "",
  );
  const [animalResultados, setAnimalResultados] = useState([]);
  const [animalDropAberto, setAnimalDropAberto] = useState(false);
  const [buscando, setBuscando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [salvo, setSalvo] = useState(null);
  const dropRef = useRef(null);

  const editando = Boolean(form.id);
  // Questão 27: os quatro campos clínicos só respondem com "Sim".
  const semSinaisClinicos = form.sinaisClinicos !== "Sim";
  // "Condições nutricionais" só com a avaliação ativa e estado não satisfatório.
  const condicoesNutricionaisHabilitadas =
    !semSinaisClinicos && form.estadoNutricional === "Não";

  useEffect(() => {
    let ativo = true;
    obterDadosFormularioFichaGrs().then((res) => {
      if (!ativo || !res?.success) return;
      setResponsavel(res.responsavel);
      setPermissoes({
        podeCriar: res.podeCriar,
        podeEditar: res.podeEditar,
        // O PDF é a leitura do registro salvo: usa a permissão de visualizar
        // quando a funcionalidade não tem a permissão de exportar.
        podeExportar: res.podeExportar || res.podeVisualizar !== false,
      });
      // Preenche a 1ª autoridade sanitária com o profissional autenticado,
      // sem atribuir cargos não cadastrados.
      setForm((prev) => ({
        ...prev,
        autoridade1Nome: prev.autoridade1Nome || res.responsavel.nome || "",
        autoridade1Funcao:
          prev.autoridade1Funcao || res.responsavel.cargo || "",
      }));
    });
    return () => {
      ativo = false;
    };
  }, []);

  useEffect(() => {
    const fechar = (e) => {
      if (dropRef.current && !dropRef.current.contains(e.target)) {
        setAnimalDropAberto(false);
      }
    };
    document.addEventListener("mousedown", fechar);
    return () => document.removeEventListener("mousedown", fechar);
  }, []);

  const atualizar = (campo, valor) =>
    setForm((prev) => ({ ...prev, [campo]: valor }));

  const buscarAnimal = async (termo) => {
    setAnimalTermo(termo);
    setAnimalDropAberto(true);
    setBuscando(true);
    const res = await buscarAnimaisFichaGrs(termo === " " ? "" : termo.trim());
    setBuscando(false);
    setAnimalResultados(res?.success ? res.data : []);
  };

  // Ao selecionar o animal, preenche APENAS o que existe no cadastro central.
  const selecionarAnimal = (a) => {
    setAnimalDropAberto(false);
    setAnimalTermo(`${a.nome || "Sem nome"} — ${a.id}`);
    setForm((prev) => ({
      ...prev,
      animalId: a.id,
      animalRotulo: `${a.nome || "Sem nome"} — ${a.id}`,
      animalNome: a.nome || "",
      animalSexo: a.sexo || "",
      animalPelagem: a.racaPelagem || "",
      animalPorte: a.porte || "",
      animalIdade: a.idade || "",
      animalRaca: prev.animalRaca || "",
      propNome: a.tutor?.nome || "",
      propCpf: a.tutor?.cpf || "",
      propRg: a.tutor?.rg || "",
      propProfissao: a.tutor?.profissao || "",
      propTelefone: a.tutor?.telefone || "",
      propEndereco: a.tutor?.endereco || "",
      propCep: a.tutor?.cep || "",
      propMunicipio: a.tutor?.municipio || "",
      municipio: prev.municipio || a.tutor?.municipio || "",
    }));
  };

  const limpar = () => {
    setForm({ ...FORM_VAZIO, dataInvestigacao: hojeYMD() });
    setAnimalTermo("");
    setAnimalResultados([]);
    setErro("");
    setOk("");
    setSalvo(null);
  };

  const salvar = async () => {
    setErro("");
    setOk("");
    if (!form.animalId) {
      setErro("Selecione o animal da investigação.");
      return;
    }
    if (!form.dataInvestigacao) {
      setErro("Informe a data da investigação.");
      return;
    }
    if (editando && !permissoes.podeEditar) {
      setErro("Você não tem permissão para editar fichas GRS.");
      return;
    }
    if (salvando) return;

    setSalvando(true);
    try {
      const res = await salvarFichaGrs(form);
      if (res?.success) {
        setSalvo({ id: res.id, numero: res.numero });
        setOk(
          editando
            ? "Ficha GRS atualizada com sucesso."
            : `Ficha GRS nº ${String(res.numero).padStart(4, "0")} registrada com sucesso.`,
        );
        if (res.id) setForm((prev) => ({ ...prev, id: res.id }));
        onSalvo?.();
      } else {
        setErro(res?.error || "Não foi possível salvar a ficha GRS.");
      }
    } catch {
      setErro("Não foi possível salvar a ficha GRS.");
    } finally {
      setSalvando(false);
    }
  };

  const baixarPdf = async () => {
    const id = salvo?.id || form.id;
    if (!id) return;
    // O PDF é gerado a partir do REGISTRO SALVO (snapshot histórico).
    const { obterFichaGrs } = await import("./fichaGrsActions");
    const res = await obterFichaGrs(id);
    if (res?.success) await gerarPdfFichaGrs(res.data);
  };

  const resultados = useMemo(
    () => animalResultados.slice(0, 20),
    [animalResultados],
  );

  return (
    <div className={fichas.wrapper}>
      <div className={fichas.cabecalho}>
        <div>
          <h2 className={fichas.titulo}>
            QUESTIONÁRIO/ROTEIRO INVESTIGATIVO DE LEISHMANIOSE
          </h2>
          <p className={fichas.subtitulo}>
            {editando
              ? `Editando a ficha${form.numero ? ` nº ${String(form.numero).padStart(4, "0")}` : ""}`
              : "Preencha os dados da investigação. As questões seguem a numeração do documento oficial."}
          </p>
        </div>
        <div className={fichas.cabecalhoAcoes}>
          <button type="button" className={styles.btnGhost} onClick={limpar}>
            Limpar
          </button>
          <button
            type="button"
            className={styles.btnPrimary}
            onClick={salvar}
            disabled={salvando}
          >
            <Save size={16} /> {salvando ? "Salvando..." : "Salvar Registro"}
          </button>
          {(salvo?.id || form.id) && permissoes.podeExportar && (
            <button
              type="button"
              className={styles.btnGhost}
              onClick={baixarPdf}
            >
              <Download size={16} /> Baixar PDF
            </button>
          )}
        </div>
      </div>

      {erro && (
        <div className={fichas.erro}>
          <AlertCircle size={16} /> {erro}
        </div>
      )}
      {ok && (
        <div className={fichas.sucesso}>
          <CheckCircle2 size={16} /> {ok}
        </div>
      )}

      {/* ── IDENTIFICAÇÃO DA INVESTIGAÇÃO + ANIMAL ── */}
      <section className={leish.bloco}>
        <h3 className={leish.blocoTitulo}>Identificação da investigação</h3>

        <div
          className={leish.grid2}
          ref={dropRef}
          style={{ position: "relative" }}
        >
          <div className={styles.field}>
            <label>Animal do CCZ *</label>
            <div className={styles.inputWrapperWithIcon}>
              <input
                type="text"
                value={animalTermo}
                placeholder="Digite o nome, o ID CCZ ou o tutor do animal..."
                onChange={(e) => buscarAnimal(e.target.value)}
                onFocus={() => {
                  setAnimalDropAberto(true);
                  if (!animalResultados.length && !animalTermo)
                    buscarAnimal(" ");
                }}
                autoComplete="off"
              />
            </div>
            {animalDropAberto && (
              <div className={styles.tableDropdownMenu}>
                <table className={styles.patientTableDropdown}>
                  <thead>
                    <tr>
                      <th>Nome</th>
                      <th>ID CCZ</th>
                      <th>Espécie</th>
                      <th>Tutor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resultados.length ? (
                      resultados.map((a) => (
                        <tr
                          key={a.id}
                          onClick={() => selecionarAnimal(a)}
                          className={
                            form.animalId === a.id ? styles.selectedRow : ""
                          }
                        >
                          <td className={styles.boldName}>
                            {a.nome || "Sem nome"}
                          </td>
                          <td>{a.id}</td>
                          <td>{a.especie || "—"}</td>
                          <td>{a.tutor?.nome || "Sem tutor"}</td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan="4" className={styles.noDataTd}>
                          {buscando
                            ? "Buscando animais..."
                            : "Nenhum animal encontrado."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className={leish.grid2}>
            <Campo
              numero={numeroCampoGrs("srsGrs")}
              label="SRS/GRS"
              valor={form.srsGrs}
              onChange={(v) => atualizar("srsGrs", v)}
            />
            <Campo
              numero={numeroCampoGrs("municipio")}
              label="Município"
              valor={form.municipio}
              onChange={(v) => atualizar("municipio", v)}
            />
          </div>
        </div>

        <div className={leish.linhaCampos}>
          <Campo
            numero={numeroCampoGrs("dataInvestigacao")}
            label="Data da investigação"
            tipo="date"
            valor={form.dataInvestigacao}
            onChange={(v) => atualizar("dataInvestigacao", v)}
          />
        </div>
      </section>

      {/* ── 04-12 PROPRIETÁRIO ── */}
      <section className={leish.bloco}>
        <h3 className={leish.blocoTitulo}>
          Dados do proprietário ou responsável pelo animal
        </h3>
        <div className={leish.linhaCampos}>
          <Campo
            numero={numeroCampoGrs("propNome")}
            label="Nome"
            valor={form.propNome}
            onChange={(v) => atualizar("propNome", v)}
          />
          <Campo
            numero={numeroCampoGrs("propNaturalidade")}
            label="Naturalidade"
            valor={form.propNaturalidade}
            onChange={(v) => atualizar("propNaturalidade", v)}
          />
          <Campo
            numero={numeroCampoGrs("propRg")}
            label="RG"
            valor={form.propRg}
            onChange={(v) => atualizar("propRg", v)}
          />
        </div>
        <div className={leish.linhaCampos}>
          <Campo
            numero={numeroCampoGrs("propCpf")}
            label="CPF"
            valor={form.propCpf}
            onChange={(v) => atualizar("propCpf", v)}
          />
          <Campo
            numero={numeroCampoGrs("propProfissao")}
            label="Profissão"
            valor={form.propProfissao}
            onChange={(v) => atualizar("propProfissao", v)}
          />
          <Campo
            numero={numeroCampoGrs("propTelefone")}
            label="Fone"
            valor={form.propTelefone}
            onChange={(v) => atualizar("propTelefone", v)}
          />
        </div>
        <div className={leish.linhaCampos}>
          <Campo
            numero={numeroCampoGrs("propEndereco")}
            label="Endereço (av., rua, nº, bairro)"
            valor={form.propEndereco}
            onChange={(v) => atualizar("propEndereco", v)}
          />
          <Campo
            numero={numeroCampoGrs("propCep")}
            label="CEP"
            valor={form.propCep}
            onChange={(v) => atualizar("propCep", v)}
          />
          <Campo
            numero={numeroCampoGrs("propMunicipio")}
            label="Município"
            valor={form.propMunicipio}
            onChange={(v) => atualizar("propMunicipio", v)}
          />
        </div>
      </section>

      {/* ── 13-18 ANIMAL ── */}
      <section className={leish.bloco}>
        <h3 className={leish.blocoTitulo}>Dados do animal</h3>
        <div className={leish.linhaCampos}>
          <Campo
            numero={numeroCampoGrs("animalNome")}
            label="Nome"
            valor={form.animalNome}
            onChange={(v) => atualizar("animalNome", v)}
          />
          <Campo
            numero={numeroCampoGrs("animalSexo")}
            label="Sexo"
            valor={form.animalSexo}
            onChange={(v) => atualizar("animalSexo", v)}
          />
          <Campo
            numero={numeroCampoGrs("animalPelagem")}
            label="Cor da pelagem"
            valor={form.animalPelagem}
            onChange={(v) => atualizar("animalPelagem", v)}
          />
        </div>
        <div className={leish.linhaCampos}>
          <Campo
            numero={numeroCampoGrs("animalPorte")}
            label="Porte"
            valor={form.animalPorte}
            onChange={(v) => atualizar("animalPorte", v)}
          />
          <Campo
            numero={numeroCampoGrs("animalIdade")}
            label="Idade"
            valor={form.animalIdade}
            onChange={(v) => atualizar("animalIdade", v)}
          />
          <Campo
            numero={numeroCampoGrs("animalRaca")}
            label="Raça"
            valor={form.animalRaca}
            onChange={(v) => atualizar("animalRaca", v)}
          />
        </div>
      </section>

      {/* ── BLOCO 1: ORIGEM, DESLOCAMENTO E VACINAÇÃO (22-26) ── */}
      <section className={leish.bloco}>
        <h3 className={leish.blocoTitulo}>Origem, deslocamento e vacinação</h3>

        <div className={fichas.blocoConteudo}>
          <div className={fichas.linhaDupla}>
            <Campo
              numero={numeroQuestaoGrs("municipioOrigem")}
              label="Município de origem do animal"
              valor={form.municipioOrigem}
              onChange={(v) => atualizar("municipioOrigem", v)}
            />
            <Campo
              numero={numeroQuestaoGrs("qtdCaes")}
              label="Quantos cães existem no local?"
              tipo="number"
              valor={form.qtdCaes}
              onChange={(v) => atualizar("qtdCaes", v)}
            />
          </div>

          <SimNao
            numero={numeroQuestaoGrs("deslocouOutraArea")}
            label="O animal ou sua genitora se deslocou para outra área nos últimos 2 anos?"
            valor={form.deslocouOutraArea}
            onChange={(v) => atualizar("deslocouOutraArea", v)}
            complemento={{
              tipo: "texto",
              valor: form.deslocouParaOnde,
              onChange: (v) => atualizar("deslocouParaOnde", v),
              placeholder: "Para onde? (município / área)",
              anexo: {
                valor: form.deslocouHaQuantoTempo,
                onChange: (v) => atualizar("deslocouHaQuantoTempo", v),
                placeholder: "Há quanto tempo? Ex.: 6 meses",
              },
            }}
          />

          <SimNao
            numero={numeroQuestaoGrs("vacinado")}
            label={`O animal está vacinado contra Leishmaniose? Se sim, responder à questão ${REFERENCIAS_GRS.comprovanteVacina}.`}
            valor={form.vacinado}
            onChange={(v) => atualizar("vacinado", v)}
          />

          <div className={fichas.grupo}>
            <div className={fichas.grupoTitulo}>
              {numeroQuestaoGrs("comprovanteVacina")}. Existe comprovante
              (carteira de vacinação) do animal vacinado?
            </div>
            <div className={fichas.linhaComprovante}>
              <div className={styles.field}>
                <label>Possui comprovante</label>
                <select
                  value={form.comprovanteVacina}
                  onChange={(e) =>
                    atualizar("comprovanteVacina", e.target.value)
                  }
                >
                  <option value="">Selecione...</option>
                  {SIM_NAO.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              </div>
              <div className={styles.field}>
                <label>Possui assinatura de médico veterinário?</label>
                <select
                  value={form.assinaturaVet}
                  onChange={(e) => atualizar("assinaturaVet", e.target.value)}
                  disabled={form.comprovanteVacina !== "Sim"}
                >
                  <option value="">Selecione...</option>
                  {SIM_NAO.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              </div>
              <div className={styles.field}>
                <label>Nome do profissional</label>
                <input
                  value={form.vetNome}
                  onChange={(e) => atualizar("vetNome", e.target.value)}
                  disabled={form.assinaturaVet !== "Sim"}
                  placeholder="Nome do médico veterinário"
                />
              </div>
            </div>
            <div className={fichas.linhaCrmv}>
              <div className={styles.field}>
                <label>CRMV — estado do conselho</label>
                <select
                  value={form.vetCrmvEstado}
                  onChange={(e) => atualizar("vetCrmvEstado", e.target.value)}
                  disabled={form.assinaturaVet !== "Sim"}
                >
                  <option value="">UF</option>
                  {ESTADOS.map((uf) => (
                    <option key={uf} value={uf}>
                      {uf}
                    </option>
                  ))}
                </select>
              </div>
              <div className={styles.field}>
                <label>Número de registro</label>
                <input
                  value={form.vetCrmvNumero}
                  onChange={(e) => atualizar("vetCrmvNumero", e.target.value)}
                  disabled={form.assinaturaVet !== "Sim"}
                  placeholder="Nº do registro no CRMV"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── BLOCO 2: AVALIAÇÃO CLÍNICA DO ANIMAL (27) ── */}
      <section className={leish.bloco}>
        <h3 className={leish.blocoTitulo}>Avaliação clínica do animal</h3>

        <div className={fichas.blocoConteudo}>
          <SimNao
            numero={numeroQuestaoGrs("sinaisClinicos")}
            label="O animal apresenta sinais clínicos da doença?"
            valor={form.sinaisClinicos}
            onChange={(v) => {
              // Ao não haver sinais clínicos, as respostas dos campos
              // dependentes são limpas no formulário (posição e visibilidade
              // preservadas; registros salvos não são afetados).
              if (v !== "Sim") {
                setForm((prev) => ({
                  ...prev,
                  sinaisClinicos: v,
                  lesoesCutaneas: "",
                  onicogrifose: "",
                  lesoesOculares: "",
                  estadoNutricional: "",
                  estadoNutricionalDesc: "",
                }));
                return;
              }
              atualizar("sinaisClinicos", v);
            }}
          />

          <div className={fichas.grupo}>
            <div className={fichas.grupoTitulo}>Sinais clínicos observados</div>
            {/* Grade 2x2: rótulo curto na linha do Sim/Não, detalhe abaixo. */}
            <div className={fichas.linhaClinicos}>
              <SimNao
                label="Lesões cutâneas"
                detalhe="alopecia, despigmentação, descamação, eczema, dermatites, úlceras, hiperqueratose"
                valor={form.lesoesCutaneas}
                onChange={(v) => atualizar("lesoesCutaneas", v)}
                desabilitado={semSinaisClinicos}
              />
              <SimNao
                label="Onicogrifose"
                detalhe="crescimento exagerado das unhas"
                valor={form.onicogrifose}
                onChange={(v) => atualizar("onicogrifose", v)}
                desabilitado={semSinaisClinicos}
              />
              <SimNao
                label="Lesões oculares"
                detalhe="coriza, conjuntivites, ceratites, ceratoconjuntivite, blefarites e/ou uveítes"
                valor={form.lesoesOculares}
                onChange={(v) => atualizar("lesoesOculares", v)}
                desabilitado={semSinaisClinicos}
              />
              <SimNao
                label="Estado nutricional satisfatório"
                valor={form.estadoNutricional}
                onChange={(v) => atualizar("estadoNutricional", v)}
                desabilitado={semSinaisClinicos}
              />
            </div>
            <div className={styles.field}>
              <label>Condições nutricionais do animal</label>
              <textarea
                rows={2}
                value={form.estadoNutricionalDesc}
                onChange={(e) =>
                  atualizar("estadoNutricionalDesc", e.target.value)
                }
                disabled={!condicoesNutricionaisHabilitadas}
                placeholder={
                  condicoesNutricionaisHabilitadas
                    ? "Descreva as condições nutricionais"
                    : "Habilitado quando o estado nutricional não for satisfatório"
                }
              />
            </div>
            {/* Mantido exatamente como estava: pergunta com o complemento ao lado. */}
            <SimNao
              label="Existem outros achados clínicos não especificados acima?"
              valor={form.outrosAchados}
              onChange={(v) => atualizar("outrosAchados", v)}
              complemento={{
                tipo: "textarea",
                valor: form.outrosAchadosDesc,
                onChange: (v) => atualizar("outrosAchadosDesc", v),
                placeholder: "Especifique os achados",
              }}
            />
          </div>
        </div>
      </section>

      {/* ── BLOCO 3: TRATAMENTO E DIAGNÓSTICO (28-29) ── */}
      <section className={leish.bloco}>
        <h3 className={leish.blocoTitulo}>Tratamento e diagnóstico</h3>

        <div className={fichas.blocoConteudo}>
          <SimNao
            numero={numeroQuestaoGrs("emTratamento")}
            label="O animal está em tratamento?"
            valor={form.emTratamento}
            onChange={(v) => atualizar("emTratamento", v)}
          />

          <div className={fichas.grupo}>
            <div className={fichas.grupoTitulo}>Dados do tratamento</div>
            <div className={fichas.linhaComprovante}>
              <div className={styles.field}>
                <label>Médico veterinário responsável</label>
                <input
                  value={form.tratVeterinario}
                  onChange={(e) => atualizar("tratVeterinario", e.target.value)}
                  disabled={form.emTratamento !== "Sim"}
                  placeholder="Nome do médico veterinário"
                />
              </div>
              <div className={styles.field}>
                <label>CRMV — UF</label>
                <input
                  value={form.tratCrmv}
                  onChange={(e) => atualizar("tratCrmv", e.target.value)}
                  disabled={form.emTratamento !== "Sim"}
                  placeholder="UF"
                  maxLength={2}
                />
              </div>
              <div className={styles.field}>
                <label>Número de registro</label>
                <input
                  value={form.tratCrmvNumero}
                  onChange={(e) => atualizar("tratCrmvNumero", e.target.value)}
                  disabled={form.emTratamento !== "Sim"}
                  placeholder="Nº do registro no CRMV"
                />
              </div>
            </div>
            <div className={fichas.linhaDupla}>
              <div className={styles.field}>
                <label>Local e endereço do atendimento</label>
                <input
                  value={form.tratLocal}
                  onChange={(e) => atualizar("tratLocal", e.target.value)}
                  disabled={form.emTratamento !== "Sim"}
                  placeholder="Clínica e endereço"
                />
              </div>
              <div className={styles.field}>
                <label>Medicamento utilizado</label>
                <input
                  value={form.tratMedicamento}
                  onChange={(e) => atualizar("tratMedicamento", e.target.value)}
                  disabled={form.emTratamento !== "Sim"}
                  placeholder="Medicamento e posologia"
                />
              </div>
            </div>
          </div>

          <SimNao
            numero={numeroQuestaoGrs("laudoExames")}
            label="Existe algum laudo clínico (médico veterinário) ou exames que comprovem o diagnóstico de LV do animal suspeito?"
            valor={form.laudoExames}
            onChange={(v) => atualizar("laudoExames", v)}
          />
          {form.laudoExames === "Sim" && (
            <p className={fichas.aviso}>
              <Info size={14} aria-hidden="true" />
              Solicitar uma cópia.
            </p>
          )}
        </div>
      </section>

      {/* ── BLOCO 4: INVESTIGAÇÃO EPIDEMIOLÓGICA E AMBIENTE (30-35) ── */}
      <section className={leish.bloco}>
        <h3 className={leish.blocoTitulo}>
          Investigação epidemiológica e ambiente
        </h3>

        <div className={fichas.blocoConteudo}>
          <SimNao
            numero={numeroQuestaoGrs("contatoOutros")}
            label="O animal suspeito possui contato com outros animais ou com a vizinhança?"
            valor={form.contatoOutros}
            onChange={(v) => atualizar("contatoOutros", v)}
          />

          <SimNao
            numero={numeroQuestaoGrs("viajouFora")}
            label="O animal suspeito viajou ou permaneceu fora do seu ambiente de residência?"
            valor={form.viajouFora}
            onChange={(v) => atualizar("viajouFora", v)}
            complemento={{
              tipo: "textarea",
              valor: form.viajouForaDesc,
              onChange: (v) => atualizar("viajouForaDesc", v),
              placeholder: "Especifique",
            }}
          />

          <SimNao
            numero={numeroQuestaoGrs("pessoaDoenca")}
            label="Alguma pessoa envolvida com o animal declara ser portadora da doença ou apresenta histórico de febre e/ou outra patologia que possa estar associada à doença (esplenomegalia, hepatomegalia)?"
            valor={form.pessoaDoenca}
            onChange={(v) => atualizar("pessoaDoenca", v)}
            complemento={{
              tipo: "textarea",
              valor: form.pessoaDoencaDesc,
              onChange: (v) => atualizar("pessoaDoencaDesc", v),
              placeholder: "Especifique",
            }}
          />

          {/* 33 — lógica própria: "Sim" (condições satisfatórias) dispensa
            detalhamento; "Não" exige a descrição do que foi encontrado. */}
          <SimNao
            numero={numeroQuestaoGrs("condicoesSanitarias")}
            label="O local de residência do animal apresenta condições higiênico-sanitárias satisfatórias e está livre de focos de insalubridade e de condições que promovam ambiente favorável ao desenvolvimento de pragas e vetores?"
            valor={form.condicoesSanitarias}
            onChange={(v) => {
              if (v === "Sim") {
                setForm((prev) => ({
                  ...prev,
                  condicoesSanitarias: v,
                  condicoesSanitariasDesc: "",
                }));
                return;
              }
              atualizar("condicoesSanitarias", v);
            }}
            complemento={{
              tipo: "textarea",
              valor: form.condicoesSanitariasDesc,
              onChange: (v) => atualizar("condicoesSanitariasDesc", v),
              placeholder: "Especifique",
              inverso: true,
            }}
          />

          <SimNao
            numero={numeroQuestaoGrs("testeTrDpp")}
            label="No momento desta investigação o profissional da vigilância em saúde realizou o teste (TR-DPP) no animal suspeito?"
            valor={form.testeTrDpp}
            onChange={(v) => {
              if (v !== "Sim") {
                // Sem teste realizado não há resultado a registrar.
                setForm((prev) => ({
                  ...prev,
                  testeTrDpp: v,
                  trDppResultado: "",
                }));
                return;
              }
              atualizar("testeTrDpp", v);
            }}
          />

          <div className={fichas.linhaCampo}>
            <div className={styles.field}>
              <label>Resultado do teste TR-DPP</label>
              <select
                value={form.trDppResultado}
                onChange={(e) => atualizar("trDppResultado", e.target.value)}
                disabled={form.testeTrDpp !== "Sim"}
              >
                <option value="">Selecione...</option>
                <option value="Reagente">Reagente</option>
                <option value="Não reagente">Não reagente</option>
              </select>
            </div>
          </div>

          <SimNao
            numero={numeroQuestaoGrs("coleiraRepelente")}
            label="O animal foi identificado com coleira repelente contra o vetor da Leishmaniose Visceral?"
            valor={form.coleiraRepelente}
            onChange={(v) => atualizar("coleiraRepelente", v)}
          />
        </div>
      </section>

      {/* ── 36 AUTORIDADES SANITÁRIAS ── */}
      <section className={leish.bloco}>
        <h3 className={leish.blocoTitulo}>36. Autoridades sanitárias</h3>
        <div className={fichas.grupo}>
          <div className={fichas.grupoTitulo}>
            Autoridade sanitária · MASP · função
          </div>
          {[1, 2, 3].map((n) => (
            <div className={leish.linhaCampos} key={n}>
              <div className={`${styles.field} ${styles.colLg}`}>
                <label>Autoridade sanitária {n} — nome</label>
                <input
                  value={form[`autoridade${n}Nome`]}
                  onChange={(e) =>
                    atualizar(`autoridade${n}Nome`, e.target.value)
                  }
                />
              </div>
              <div className={`${styles.field} ${styles.colSm}`}>
                <label>MASP</label>
                <input
                  value={form[`autoridade${n}Masp`]}
                  onChange={(e) =>
                    atualizar(`autoridade${n}Masp`, e.target.value)
                  }
                />
              </div>
              <div className={`${styles.field} ${styles.colLg}`}>
                <label>Função</label>
                <input
                  value={form[`autoridade${n}Funcao`]}
                  onChange={(e) =>
                    atualizar(`autoridade${n}Funcao`, e.target.value)
                  }
                />
              </div>
            </div>
          ))}
        </div>
        <div className={leish.linhaCampos}>
          <div className={`${styles.field} ${styles.colFull}`}>
            <label>Local e data</label>
            <input
              value={form.localData}
              onChange={(e) => atualizar("localData", e.target.value)}
              placeholder="Muriaé, ___ de ______________ de ______"
            />
          </div>
        </div>
      </section>

      {/* ── 37 TESTEMUNHAS ── */}
      <section className={leish.bloco}>
        <h3 className={leish.blocoTitulo}>
          37. Recusa / ausência do responsável
        </h3>
        <p className={leish.aviso}>
          POR MOTIVO DE RECUSA / AUSÊNCIA DO RESPONSÁVEL, ASSINAM AS
          TESTEMUNHAS:
        </p>
        {[1, 2].map((n) => (
          <div className={leish.linhaCampos} key={n}>
            <div className={`${styles.field} ${styles.colLg}`}>
              <label>{n}ª testemunha — nome</label>
              <input
                value={form[`testemunha${n}Nome`]}
                onChange={(e) =>
                  atualizar(`testemunha${n}Nome`, e.target.value)
                }
              />
            </div>
            <div className={`${styles.field} ${styles.colSm}`}>
              <label>RG</label>
              <input
                value={form[`testemunha${n}Rg`]}
                onChange={(e) => atualizar(`testemunha${n}Rg`, e.target.value)}
              />
            </div>
            <div className={`${styles.field} ${styles.colLg}`}>
              <label>Endereço</label>
              <input
                value={form[`testemunha${n}Endereco`]}
                onChange={(e) =>
                  atualizar(`testemunha${n}Endereco`, e.target.value)
                }
              />
            </div>
          </div>
        ))}
      </section>

      <div className={styles.wizardActions}>
        <button type="button" className={styles.btnGhost} onClick={limpar}>
          Limpar
        </button>
        <button
          type="button"
          className={styles.btnPrimary}
          onClick={salvar}
          disabled={salvando || (!permissoes.podeCriar && !editando)}
        >
          <Save size={16} /> {salvando ? "Salvando..." : "Salvar Registro"}
        </button>
        {(salvo?.id || form.id) && permissoes.podeExportar && (
          <button type="button" className={styles.btnGhost} onClick={baixarPdf}>
            <Download size={16} /> Baixar PDF
          </button>
        )}
      </div>
    </div>
  );
}
