// Helpers compartilhados de persistência de Pessoa + Endereço.
//
// São funções tx-aware (recebem um cliente de transação `tx`) para que os
// módulos (regulação, junta, CCZ) possam gravar Pessoa e Endereço na MESMA
// transação dos seus registros específicos (PacienteJunta, Tutor, etc.).
//
// Não use "use server" aqui: este arquivo é um utilitário, não server actions.

import { isCpfProvisorio, normalizarCpfChave } from "@/lib/cpf";
import { normalizarSituacaoPessoa } from "@/lib/situacaoPessoa";
import { validarCNS } from "@/lib/validations/cns";

export const soDigitos = (valor) => (valor ? String(valor).replace(/\D/g, "") : "");

/**
 * Valida um CPF conferindo os dígitos verificadores.
 * Aceita o valor formatado ou só os dígitos.
 * @returns {boolean} true se o CPF for válido.
 */
export function validarCpf(valor) {
  const cpf = soDigitos(valor);
  if (cpf.length !== 11) return false;
  // Rejeita sequências com todos os dígitos iguais (ex.: 111.111.111-11).
  if (/^(\d)\1{10}$/.test(cpf)) return false;

  const calcDigito = (base) => {
    let soma = 0;
    const peso = base.length + 1;
    for (let i = 0; i < base.length; i++) {
      soma += Number(base[i]) * (peso - i);
    }
    const resto = (soma * 10) % 11;
    return resto === 10 ? 0 : resto;
  };

  const dig1 = calcDigito(cpf.slice(0, 9));
  if (dig1 !== Number(cpf[9])) return false;

  const dig2 = calcDigito(cpf.slice(0, 10));
  if (dig2 !== Number(cpf[10])) return false;

  return true;
}

// Converte "YYYY-MM-DD" (ou Date) para Date em UTC. Lança erro se ausente.
function paraData(valor) {
  if (!valor) return null;
  if (valor instanceof Date) return valor;
  return new Date(`${valor}T00:00:00Z`);
}

/**
 * CNS da Pessoa: OPCIONAL e validado pelo validador único do sistema
 * (`validarCNS`, em @/lib/validations/cns — aceita definitivo e provisório).
 * Recusa o valor inválido em vez de recortá-lo: recortar poderia transformar
 * uma entrada incorreta em um número válido. Vazio/ausente → null.
 */
function normalizarCns(valor) {
  const texto = String(valor ?? "").replace(/\D/g, "");
  if (!texto) return null;
  if (!validarCNS(texto)) {
    throw new Error("CNS inválido. Verifique os 15 dígitos informados.");
  }
  return texto;
}

/**
 * Valida e normaliza os dados de uma Pessoa vindos de um formulário.
 * Lança Error com mensagem amigável quando um campo obrigatório falta.
 * @returns objeto pronto para prisma.pessoa.create (inclui cpf).
 */
export function normalizarPessoa(
  data,
  { exigirData = true, exigirNome = true, validarCpfChave = true } = {},
) {
  const cpf = normalizarCpfChave(data.cpf);
  // `validarCpfChave: false` é usado só quando a CHAVE não é conhecida ainda
  // (cadastro sem CPF): a chave real vem do gerador do banco, dentro da
  // transação. Os demais campos continuam validados normalmente.
  if (validarCpfChave && cpf.length !== 11 && !isCpfProvisorio(cpf)) {
    throw new Error("CPF inválido. Informe 11 dígitos.");
  }
  if (exigirNome && !data.nomeCompleto?.trim()) {
    throw new Error("Nome completo é obrigatório.");
  }
  if (exigirData && !data.dataNascimento) {
    throw new Error("Data de nascimento é obrigatória.");
  }
  // Nome da mãe é OPCIONAL (não bloqueia o cadastro).
  // Na importação (exigirNome/exigirData = false) os campos ausentes ficam
  // NULL: nada é inventado (nem data atual, nem nome fictício).

  const texto = (valor, limite) => {
    const limpo = String(valor ?? "").trim();
    return limpo ? limpo.slice(0, limite) : null;
  };

  const normalizado = {
    cpf,
    nomeCompleto: texto(data.nomeCompleto, 150),
    sexo: texto(data.sexo, 20),
    dataNascimento: paraData(data.dataNascimento) || null,
    nomeMae: texto(data.nomeMae, 150),
    telefone: soDigitos(data.telefone).slice(0, 20) || null,
    cns: normalizarCns(data.cns),
  };

  // Situação cadastral (fonte única da Pessoa central). Só é gravada quando o
  // formulário a envia — os módulos que não a exibem nunca a sobrescrevem.
  if (Object.prototype.hasOwnProperty.call(data, "situacao")) {
    normalizado.situacao = normalizarSituacaoPessoa(data.situacao);
  }

  // UBS de referência é opcional. Só inclui a chave quando o campo veio no
  // formulário, para não sobrescrever com null indevidamente nos módulos.
  if (Object.prototype.hasOwnProperty.call(data, "ubsReferenciaId")) {
    const ubsId = Number(data.ubsReferenciaId);
    normalizado.ubsReferenciaId = Number.isSafeInteger(ubsId) && ubsId > 0 ? ubsId : null;
  }

  return normalizado;
}

/**
 * Cria uma Pessoa dentro de uma transação.
 * @param {*} tx cliente Prisma de transação
 * @param {*} data dados brutos do formulário
 * @returns a Pessoa criada
 */
export async function criarPessoaTx(tx, data) {
  const pessoa = normalizarPessoa(data);
  return tx.pessoa.create({ data: pessoa });
}

/**
 * Atualiza uma Pessoa existente dentro de uma transação (não altera o CPF).
 */
export async function atualizarPessoaTx(tx, cpf, data) {
  const pessoa = normalizarPessoa(data);
  const { cpf: _, ...campos } = pessoa;
  return tx.pessoa.update({ where: { cpf: normalizarCpfChave(cpf) }, data: campos });
}

/**
 * Cria ou atualiza uma Pessoa (upsert) dentro de uma transação.
 * Útil para módulos que revincula a mesma pessoa (Junta).
 */
export async function upsertPessoaTx(tx, data) {
  const pessoa = normalizarPessoa(data);
  const { cpf, ...campos } = pessoa;
  return tx.pessoa.upsert({
    where: { cpf },
    update: campos,
    create: pessoa,
  });
}

/**
 * Grava (substitui) o endereço atual da pessoa dentro de uma transação.
 * Só grava se houver algum dado de endereço (logradouro, bairro ou cep).
 */
export async function gravarEnderecoTx(tx, cpf, data) {
  const temEndereco = data.logradouro || data.bairro || data.cep;
  if (!temEndereco) return;

  const pessoaCpf = normalizarCpfChave(cpf);
  await tx.endereco.deleteMany({ where: { pessoaCpf } });
  await tx.endereco.create({
    data: {
      pessoaCpf,
      logradouro: (data.logradouro || "").slice(0, 150),
      numero: (data.numero || "S/N").slice(0, 20),
      complemento: data.complemento ? data.complemento.slice(0, 50) : null,
      bairro: (data.bairro || "Centro").slice(0, 100),
      cidade: (data.cidade || "Muriaé").slice(0, 100),
      uf: (data.uf || "MG").slice(0, 2).toUpperCase(),
      cep: data.cep ? soDigitos(data.cep).slice(0, 8) : null,
      enderecoAtual: true,
    },
  });
}