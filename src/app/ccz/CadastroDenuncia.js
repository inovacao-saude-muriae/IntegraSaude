"use client";

import { useState, useEffect, useRef } from "react";
import styles from "./CadastroTutor.module.css";
import { useNotify } from "@/components/ConfirmDialog";
import { buscarAnimaisCCZ } from "./animaisBuscaActions";
import { salvarDenuncia } from "./denunciasActions";

const FORM_VAZIO = {
  animalId: "",
  cep: "",
  logradouro: "",
  numero: "",
  complemento: "",
  bairro: "",
  cidade: "Muriaé",
  uf: "MG",
  pontoReferencia: "",
  descricaoCao: "",
  causouRisco: "Não",
  relato: "",
};

// Rótulos específicos por tipo de denúncia. O formulário é o mesmo; muda só a
// terminologia exibida (os campos gravados continuam idênticos).
const ROTULOS_POR_TIPO = {
  AGRESSIVO: {
    descricao: "Descrição do Cão *",
    descricaoPlaceholder: "Porte, cor, raça, características...",
    botao: "Registrar Denúncia",
  },
  DOENTE: {
    descricao: "Descrição do animal *",
    descricaoPlaceholder: "Espécie, porte, cor, sintomas/estado do animal...",
    botao: "Registrar Denúncia",
  },
};

export default function CadastroDenuncia({ tipo = "AGRESSIVO", onSalvo }) {
  const notify = useNotify();

  const rotulos = ROTULOS_POR_TIPO[tipo] || ROTULOS_POR_TIPO.AGRESSIVO;

  const [form, setForm] = useState(FORM_VAZIO);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const [cepLoading, setCepLoading] = useState(false);
  const [cepErro, setCepErro] = useState("");
  const [tutorInfo, setTutorInfo] = useState(null);

  // Busca de animal (opcional)
  const [animalNome, setAnimalNome] = useState("");
  const [animaisResultados, setAnimaisResultados] = useState([]);
  const [animaisDropAberto, setAnimaisDropAberto] = useState(false);
  const [animaisBuscando, setAnimaisBuscando] = useState(false);
  const animaisDropRef = useRef(null);

  // Fecha dropdown ao clicar fora
  useEffect(() => {
    function handleClickOutside(e) {
      if (animaisDropRef.current && !animaisDropRef.current.contains(e.target)) {
        setAnimaisDropAberto(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Busca animais
  const buscarAnimal = async (valor) => {
    setAnimalNome(valor);
    setForm((prev) => ({ ...prev, animalId: "" }));

    if (valor.trim().length < 2) {
      setAnimaisDropAberto(false);
      setAnimaisResultados([]);
      return;
    }

    setAnimaisDropAberto(true);
    setAnimaisBuscando(true);
    const res = await buscarAnimaisCCZ(valor.trim());
    setAnimaisResultados(res.success ? res.data : []);
    setAnimaisBuscando(false);
  };

  const selecionarAnimal = (animal) => {
    setForm((prev) => ({ ...prev, animalId: animal.id }));
    setAnimalNome(animal.nome || "");
    setAnimaisDropAberto(false);
    
    // Carregar informações do tutor se existir
    if (animal.tutorNome) {
      setTutorInfo({
        nome: animal.tutorNome,
        cpf: animal.pessoaCpf || "",
      });
    } else {
      setTutorInfo(null);
    }
  };

  const limparAnimal = () => {
    setForm((prev) => ({ ...prev, animalId: "" }));
    setAnimalNome("");
    setTutorInfo(null);
  };

  function handleChange(e) {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  }

  // Buscar endereço pelo CEP
  async function buscarCep(cep) {
    const cepLimpo = cep.replace(/\D/g, "");
    if (cepLimpo.length !== 8) {
      setCepErro("");
      return;
    }

    setCepLoading(true);
    setCepErro("");

    try {
      const res = await fetch(`https://viacep.com.br/ws/${cepLimpo}/json/`);
      const data = await res.json();

      if (data.erro) {
        setCepErro("CEP não encontrado");
        return;
      }

      setForm((prev) => ({
        ...prev,
        logradouro: data.logradouro || prev.logradouro,
        bairro: data.bairro || prev.bairro,
        cidade: data.localidade || prev.cidade,
        uf: data.uf || prev.uf,
        complemento: data.complemento || prev.complemento,
      }));
    } catch (error) {
      console.error("Erro ao buscar CEP:", error);
      setCepErro("Erro ao buscar CEP");
    } finally {
      setCepLoading(false);
    }
  }

  function handleCepChange(e) {
    const valor = e.target.value;
    setForm((prev) => ({ ...prev, cep: valor }));
    buscarCep(valor);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setErro("");

    setSalvando(true);
    const resultado = await salvarDenuncia({ ...form, tipo });
    setSalvando(false);

    if (resultado.sucesso) {
      notify("Denúncia registrada com sucesso!", "success");
      // Limpar formulário
      setForm(FORM_VAZIO);
      setAnimalNome("");
      if (onSalvo) onSalvo();
    } else {
      setErro(resultado.erro || "Erro ao registrar denúncia");
    }
  }

  return (
    <div className={styles.container}>
      {erro && <div className={styles.alertErro}>{erro}</div>}

      <div className={styles.camposBloco}>
        <form onSubmit={handleSubmit}>
          {/* ── ANIMAL ─────────────────────────────────────────────────── */}
          <div className={styles.formSectionTitle}>Animal</div>

          <div className={styles.grid}>
            <div className={`${styles.field} ${styles.colAnimalDenuncia}`}>
              <label htmlFor="animalNome">Animal</label>
              <div
                className={styles.inputWrapperWithIcon}
                ref={animaisDropRef}
              >
                <input
                  id="animalNome"
                  type="text"
                  value={animalNome}
                  onChange={(e) => buscarAnimal(e.target.value)}
                  placeholder="Digite o nome ou ID"
                  autoComplete="off"
                />
                <span className={styles.arrowIcon}>
                  {animaisDropAberto ? "▲" : "▼"}
                </span>

                {animaisDropAberto && (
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
                                Buscando...
                              </td>
                            </tr>
                          ) : animaisResultados.length === 0 ? (
                            <tr>
                              <td colSpan="4" className={styles.noDataTd}>
                                Nenhum animal encontrado
                              </td>
                            </tr>
                          ) : (
                            animaisResultados.map((animal) => (
                              <tr
                                key={animal.id}
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  selecionarAnimal(animal);
                                }}
                              >
                                <td>{animal.id}</td>
                                <td className={styles.boldName}>{animal.nome}</td>
                                <td>{animal.especie}</td>
                                <td>{animal.tutorNome}</td>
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

            <div className={`${styles.field} ${styles.colTutorDenuncia}`}>
              <label>Tutor</label>
              {tutorInfo ? (
                <div className={styles.valorSomenteLeitura}>
                  <div className={styles.valorNome}>{tutorInfo.nome}</div>
                  {tutorInfo.cpf && (
                    <div className={styles.valorApoio}>CPF: {tutorInfo.cpf}</div>
                  )}
                </div>
              ) : (
                <div className={styles.valorVazio}>
                  Selecione um animal com tutor
                </div>
              )}
            </div>

            {form.animalId && (
              <div className={`${styles.field} ${styles.colAcaoDenuncia}`}>
                <label>&nbsp;</label>
                <button
                  type="button"
                  className={styles.btnLimpar}
                  onClick={limparAnimal}
                >
                  Limpar
                </button>
              </div>
            )}
          </div>

          {/* ── LOCALIZAÇÃO ────────────────────────────────────────────── */}
          <div className={styles.formSectionTitle}>Localização</div>

          <div className={styles.grid}>
            <div className={`${styles.field} ${styles.colSm}`}>
              <label htmlFor="cep">CEP</label>
              <input
                id="cep"
                type="text"
                name="cep"
                value={form.cep}
                onChange={handleCepChange}
                placeholder="00000-000"
                maxLength={9}
              />
              {cepLoading && <p className={styles.hint}>Buscando endereço...</p>}
              {cepErro && <p className={styles.hintErro}>{cepErro}</p>}
            </div>

            <div className={`${styles.field} ${styles.colMd}`}>
              <label htmlFor="bairro">Bairro</label>
              <input
                id="bairro"
                type="text"
                name="bairro"
                value={form.bairro}
                onChange={handleChange}
                placeholder="Bairro"
              />
            </div>

            <div className={`${styles.field} ${styles.colLg}`}>
              <label htmlFor="logradouro">Logradouro / Rua</label>
              <input
                id="logradouro"
                type="text"
                name="logradouro"
                value={form.logradouro}
                onChange={handleChange}
                placeholder="Rua, avenida..."
              />
            </div>

            <div className={`${styles.field} ${styles.colSm}`}>
              <label htmlFor="numero">Número</label>
              <input
                id="numero"
                type="text"
                name="numero"
                value={form.numero}
                onChange={handleChange}
                placeholder="Nº"
              />
            </div>

            <div className={`${styles.field} ${styles.colMd}`}>
              <label htmlFor="complemento">Complemento</label>
              <input
                id="complemento"
                type="text"
                name="complemento"
                value={form.complemento}
                onChange={handleChange}
                placeholder="Apto, bloco..."
              />
            </div>

            <div className={`${styles.field} ${styles.colMd}`}>
              <label htmlFor="cidade">Cidade</label>
              <input
                id="cidade"
                type="text"
                name="cidade"
                value={form.cidade}
                onChange={handleChange}
                placeholder="Cidade"
              />
            </div>

            <div className={`${styles.field} ${styles.colXs}`}>
              <label htmlFor="uf">UF</label>
              <input
                id="uf"
                type="text"
                name="uf"
                value={form.uf}
                onChange={handleChange}
                placeholder="UF"
                maxLength={2}
              />
            </div>

            <div className={`${styles.field} ${styles.colLg}`}>
              <label htmlFor="pontoReferencia">Ponto de referência</label>
              <input
                id="pontoReferencia"
                type="text"
                name="pontoReferencia"
                value={form.pontoReferencia}
                onChange={handleChange}
                placeholder="Próximo ao mercado X..."
              />
            </div>
          </div>

          {/* ── INFORMAÇÕES DO INCIDENTE ───────────────────────────────── */}
          <div className={styles.formSectionTitle}>Informações do Incidente</div>

          <div className={styles.grid}>
            <div className={`${styles.field} ${styles.colLg}`}>
              <label htmlFor="descricaoCao">{rotulos.descricao} </label>
              <input
                id="descricaoCao"
                type="text"
                name="descricaoCao"
                value={form.descricaoCao}
                onChange={handleChange}
                required
                placeholder={rotulos.descricaoPlaceholder}
              />
            </div>

            <div className={`${styles.field} ${styles.colSm}`}>
              <label htmlFor="causouRisco">Cão mordeu/causou risco? *</label>
              <select
                id="causouRisco"
                name="causouRisco"
                value={form.causouRisco}
                onChange={handleChange}
                required
              >
                <option value="Não">Não</option>
                <option value="Sim">Sim</option>
              </select>
            </div>

            <div className={`${styles.field} ${styles.colFull}`}>
              <label htmlFor="relato">Relato *</label>
              <textarea
                id="relato"
                name="relato"
                value={form.relato}
                onChange={handleChange}
                required
                rows={5}
                placeholder="Descreva detalhadamente o que ocorreu..."
              />
            </div>
          </div>

          <div className={styles.formActions}>
            <button
              type="submit"
              className={styles.btnPrimary}
              disabled={salvando}
            >
              {salvando ? "Salvando..." : rotulos.botao}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
