"use server";

// ═══════════════════════════════════════════════════════════════════════════
// PESSOAS (PACIENTES) — Importação de planilha (Gerenciamento › Pessoas)
//
// Reutiliza a MESMA Pessoa Central (`pessoa` + `pessoa_endereco`) e as MESMAS
// regras do cadastro manual (`normalizarPessoa` / `criarPessoaTx` /
// `gravarEnderecoTx` em @/lib/pessoa). Nada de tabela paralela.
//
// O arquivo é lido no navegador autorizado: aqui só chegam as linhas já
// normalizadas. Nada é enviado a serviços externos de IA e nenhum arquivo é
// gravado em diretório público.
//
// Fluxo: `analisarImportacaoPessoas` (prévia, não grava) →
//        `importarPessoas` (grava só os novos, em lotes, idempotente).
//
// Identificação (prioridade):
//   1. CPF válido e coincidente  → EXISTENTE
//   2. CNS válido e coincidente  → EXISTENTE
//   3. Nome + nascimento (apoio) → REVISAO (possível correspondência)
//   CPF e CNS apontando para pessoas diferentes → CONFLITO (bloqueado)
//
// Linha SEM CPF (ou com CPF provisório "T…" vindo da exportação) é NOVA: recebe
// um CPF provisório gerado pelo banco, como no cadastro manual.
// ═══════════════════════════════════════════════════════════════════════════

import { prisma } from "@/lib/prisma";
import { requireImportacao } from "@/lib/auth";
import { MODULOS } from "@/lib/permissions";
import { registrarAuditoria } from "@/lib/audit";
import { revalidatePath } from "next/cache";
import { soDigitos, validarCpf, normalizarPessoa, gravarEnderecoTx } from "@/lib/pessoa";
import { gerarCpfProvisorio, isCpfProvisorio } from "@/lib/cpf";
import { normalizarNomeCaixaAlta } from "@/lib/nomeCaixaAlta";
import { validarCNS as validarCns } from "@/lib/validations/cns";

const LOTE = 50;

/** Nome/texto em CAIXA ALTA, com acentos preservados e espaços normalizados. */
function caixaAlta(valor) {
  return normalizarNomeCaixaAlta(valor);
}

/** Chave de comparação de nomes: sem acento, sem pontuação, em caixa alta. */
function chaveNome(valor) {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

/**
 * Data → "AAAA-MM-DD" (sem inverter dia/mês e sem fuso).
 * Aceita DD/MM/AAAA, DD-MM-AAAA, AAAA-MM-DD, data do Excel (serial) e Date.
 * Célula vazia → "" (o paciente é importado sem data de nascimento).
 */
function normalizarData(valor) {
  const texto = String(valor ?? "").trim();
  if (!texto) return "";
  // Data do Excel (número de série) ou célula já convertida em Date.
  if (/^\d{5}(\.\d+)?$/.test(texto)) {
    const serial = Number(texto);
    const ms = Math.round((serial - 25569) * 86400000);
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return "";
    return d.toISOString().slice(0, 10);
  }
  let dia;
  let mes;
  let ano;
  const br = texto.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  const iso = texto.match(/^(\d{4})-(\d{2})-(\d{2})/);
  // Data real do Excel chega como M/D/YY (ex.: 1/31/90) quando a célula tem
  // formato de data próprio. Aceita ano de 2 dígitos e decide dia/mês pelo
  // valor: >12 só pode ser dia; ambos <=12 mantém o padrão brasileiro (dia/mês).
  const curta = texto.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2})(?!\d)/);
  if (br) {
    [, dia, mes, ano] = br;
  } else if (iso) {
    [, ano, mes, dia] = iso;
  } else if (curta) {
    const primeiro = Number(curta[1]);
    const segundo = Number(curta[2]);
    if (primeiro > 12 && segundo <= 12) {
      dia = curta[1];
      mes = curta[2];
    } else if (segundo > 12 && primeiro <= 12) {
      // Formato americano M/D/YY.
      mes = curta[1];
      dia = curta[2];
    } else {
      dia = curta[1];
      mes = curta[2];
    }
    const dois = Number(curta[3]);
    ano = String(dois <= 29 ? 2000 + dois : 1900 + dois);
  } else {
    return "";
  }
  const d = Number(dia);
  const m = Number(mes);
  const a = Number(ano);
  if (d < 1 || d > 31 || m < 1 || m > 12 || a < 1900 || a > 2100) return "";
  const data = new Date(`${a}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}T00:00:00Z`);
  if (Number.isNaN(data.getTime()) || data.getUTCDate() !== d) return "";
  return `${a}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Mascara parcialmente CPF e CNS na prévia (LGPD). */
function mascarar(valor) {
  // CPF provisório: exibe o rótulo, como no cadastro e na ficha da pessoa.
  if (isCpfProvisorio(valor)) return "não informado";
  const digitos = soDigitos(valor);
  if (!digitos) return "—";
  if (digitos.length <= 6) return `${digitos.slice(0, 1)}${"*".repeat(digitos.length - 1)}`;
  return `${digitos.slice(0, 3)}${"*".repeat(Math.max(digitos.length - 6, 1))}${digitos.slice(-3)}`;
}

/** Normaliza uma linha recebida do cliente. */
function normalizarLinha(linha, indice) {
  const numeroLinha = Number(linha?.linha) || indice + 2;
  return {
    linha: numeroLinha,
    nomeCompleto: caixaAlta(linha?.nomeCompleto),
    cpf: soDigitos(linha?.cpf).slice(0, 11),
    cns: soDigitos(linha?.cns).slice(0, 15),
    telefone: soDigitos(linha?.telefone).slice(0, 20),
    logradouro: caixaAlta(linha?.logradouro),
    numero: String(linha?.numero ?? "").replace(/\s+/g, " ").trim().slice(0, 20),
    complemento: caixaAlta(linha?.complemento).slice(0, 50),
    bairro: caixaAlta(linha?.bairro).slice(0, 100),
    dataNascimento: normalizarData(linha?.dataNascimento),
    nomeMae: caixaAlta(linha?.nomeMae).slice(0, 150),
    cidade: caixaAlta(linha?.cidade) || "MURIAÉ",
    uf: String(linha?.uf || "MG").toUpperCase().slice(0, 2) || "MG",
    // UBS de referência vem pelo NOME da coluna "UBS" da planilha; o vínculo
    // com `regula_ubs` é resolvido no servidor (nunca por suposição).
    ubs: caixaAlta(linha?.ubs).slice(0, 150),
  };
}

/**
 * Valida e classifica as linhas. Devolve `situacao`:
 * NOVO | EXISTENTE | DUPLICADO | INVALIDO | REVISAO | CONFLITO
 */
async function classificar(linhas) {
  const registros = (Array.isArray(linhas) ? linhas : []).map(normalizarLinha);

  // Índices da Pessoa Central (CPF, CNS e nome+nascimento como apoio).
  const pessoas = await prisma.pessoa.findMany({
    select: { cpf: true, cns: true, nomeCompleto: true, dataNascimento: true },
  });
  const porCpf = new Map(pessoas.map((p) => [p.cpf, p]));
  const porCns = new Map(pessoas.filter((p) => p.cns).map((p) => [p.cns, p]));
  const porNomeNasc = new Map(
    pessoas
      .filter((p) => p.nomeCompleto && p.dataNascimento)
      .map((p) => [
        `${normalizarNomeCaixaAlta(p.nomeCompleto)}|${new Date(p.dataNascimento).toISOString().slice(0, 10)}`,
        p,
      ]),
  );

  const vistosCpf = new Map();
  const vistosCns = new Map();

  // UBS de referência: resolve o nome da planilha para `regula_ubs`. Quando há
  // mais de uma unidade com o mesmo nome, a ativa tem prioridade.
  const ubsCadastradas = await prisma.ubs.findMany({
    select: { id: true, nome: true, ativo: true },
  });
  const ubsPorNome = new Map();
  for (const u of ubsCadastradas) {
    const k = chaveNome(u.nome);
    if (!k) continue;
    const atual = ubsPorNome.get(k);
    if (!atual || (!atual.ativo && u.ativo)) ubsPorNome.set(k, u);
  }

  const classificados = registros.map((r) => {
    const problemas = [];
    const avisos = [];

    // Somente o CPF é obrigatório: nome e demais campos podem vir vazios.
    if (!r.nomeCompleto) avisos.push("Nome completo não informado.");
    else if (r.nomeCompleto.length < 5) avisos.push("Nome completo incompleto.");

    // Exportação traz o rótulo "CPF não informado" na coluna: tratar como vazio.
    // `cpfInformado`: a planilha trouxe um CPF de verdade (não vazio, não o
    // rótulo provisório exportado). Só um CPF INFORMADO pode ser "inválido".
    const cpfInformado = Boolean(r.cpf) && !isCpfProvisorio(r.cpf);
    const cpfValido = cpfInformado && validarCpf(r.cpf);
    const cnsValido = Boolean(r.cns) && validarCns(r.cns);

    // Sem CPF (ou com o rótulo de provisório exportado) a linha é aceita: o
    // CPF provisório é gerado na gravação. Só o CPF INFORMADO é validado.
    if (cpfInformado && !cpfValido) problemas.push("CPF inválido (dígitos verificadores).");
    if (!cpfInformado) avisos.push("CPF não informado: será gerado um CPF provisório.");

    if (r.cns && !cnsValido) problemas.push("CNS inválido (formato/dígitos verificadores).");
    if (!r.cns) avisos.push("CNS não informado.");
    if (!r.dataNascimento) avisos.push("Data de nascimento não informada.");
    if (!r.logradouro && !r.bairro) avisos.push("Endereço não informado.");

    // UBS de referência: opcional. Nome não encontrado no cadastro vira aviso
    // e a pessoa é gravada sem vínculo (nunca cria UBS por suposição).
    let ubsReferenciaId = null;
    if (r.ubs) {
      const achada = ubsPorNome.get(chaveNome(r.ubs));
      if (achada) ubsReferenciaId = achada.id;
      else avisos.push(`UBS "${r.ubs}" não localizada no cadastro de unidades.`);
    }

    let situacao = problemas.length ? "INVALIDO" : "NOVO";
    let detalhe = problemas.join(" ");
    let pessoaExistente = null;

    if (situacao === "NOVO") {
      const porCpfAchado = cpfValido ? porCpf.get(r.cpf) : null;
      const porCnsAchado = cnsValido ? porCns.get(r.cns) : null;

      if (porCpfAchado && porCnsAchado && porCpfAchado.cpf !== porCnsAchado.cpf) {
        situacao = "CONFLITO";
        detalhe =
          "CPF e CNS pertencem a pessoas diferentes na Pessoa Central. Importação bloqueada para esta linha.";
      } else if (porCpfAchado || porCnsAchado) {
        pessoaExistente = porCpfAchado || porCnsAchado;
        situacao = "EXISTENTE";
        detalhe = `Já cadastrado (${porCpfAchado ? "CPF" : "CNS"} coincidente). Nenhum dado será sobrescrito.`;
      } else {
        // Repetição dentro do próprio arquivo. Linhas SEM CPF não têm chave
        // para comparar (o CPF provisório é gerado só na gravação): cada uma
        // é um cadastro distinto, como no cadastro manual.
        const repeticaoCpf = r.cpf ? vistosCpf.get(r.cpf) : null;
        const repeticaoCns = cnsValido ? vistosCns.get(r.cns) : null;
        if (repeticaoCpf || repeticaoCns) {
          // Não bloqueia: a chave da Pessoa Central (CPF) garante a idempotência.
          situacao = "REVISAO_REPETIDO";
          detalhe = repeticaoCpf
            ? `CPF repetido no arquivo (linha ${repeticaoCpf}). Será gravado uma única vez.`
            : `CNS repetido no arquivo (linha ${repeticaoCns}). Será gravado uma única vez.`;
        } else {
          const possivel =
            r.nomeCompleto && r.dataNascimento
              ? porNomeNasc.get(`${r.nomeCompleto}|${r.dataNascimento}`)
              : null;
          if (possivel) {
            situacao = "REVISAO";
            detalhe =
              "Possível correspondência por nome e data de nascimento (CPF/CNS diferentes). Confira antes de importar.";
          }
        }
      }

      if (r.cpf) vistosCpf.set(r.cpf, r.linha);
      if (cnsValido) vistosCns.set(r.cns, r.linha);
    }

    // Motivos bloqueantes por tipo, para o resumo não depender do texto.
    const motivos = [];
    if (cpfInformado && !cpfValido) motivos.push("CPF");
    if (r.cns && !cnsValido) motivos.push("CNS");

    return {
      linha: r.linha,
      // Dados já normalizados, usados na gravação (não vão à prévia).
      _dados: { ...r, ubsReferenciaId },
      nomeCompleto: r.nomeCompleto,
      cpf: r.cpf,
      cns: r.cns,
      // Sem CPF: a prévia mostra o rótulo, não uma máscara vazia.
      cpfMascarado: r.cpf ? mascarar(r.cpf) : "não informado",
      cnsMascarado: mascarar(r.cns),
      dataNascimento: r.dataNascimento,
      nomeMae: r.nomeMae,
      telefone: r.telefone,
      bairro: r.bairro,
      ubs: r.ubs,
      ubsReferenciaId,
      situacao,
      motivos,
      detalhe: [detalhe, avisos.join(" ")].filter(Boolean).join(" ").trim(),
      existenteCpf: pessoaExistente?.cpf || null,
    };
  });

  const contar = (s) => classificados.filter((r) => r.situacao === s).length;
  const resumo = {
    total: classificados.length,
    novos: contar("NOVO"),
    existentes: contar("EXISTENTE"),
    duplicados: contar("DUPLICADO"),
    // Contagem pelo motivo declarado na classificação, não por busca textual:
    // o texto do detalhe também traz avisos (ex.: "CPF não informado").
    cpfInvalido: classificados.filter((r) => r.motivos.includes("CPF")).length,
    cnsInvalido: classificados.filter((r) => r.motivos.includes("CNS")).length,
    revisao: contar("REVISAO"),
    repetidos: contar("REVISAO_REPETIDO"),
    conflitos: contar("CONFLITO"),
    invalidos: contar("INVALIDO"),
    ubsNaoLocalizada: classificados.filter((r) =>
      (r.detalhe || "").includes("não localizada no cadastro de unidades"),
    ).length,
    aptos: contar("NOVO") + contar("REVISAO_REPETIDO"),
  };

  return { registros: classificados, resumo };
}

/** Prévia: classifica sem gravar nada. */
export async function analisarImportacaoPessoas(linhas) {
  try {
    await requireImportacao(MODULOS.GESTAO, "pessoas");
    const { registros, resumo } = await classificar(linhas);
    // Devolve ao cliente apenas o necessário para a conferência (dados mascarados).
    return { success: true, registros, resumo };
  } catch (error) {
    console.error("Erro ao analisar importação de pessoas:", error);
    return { success: false, error: error.message };
  }
}

/**
 * Grava somente os registros NOVOS e válidos (situacao = NOVO), em lotes.
 * Idempotente: CPF é a chave da Pessoa Central, e a classificação é refeita
 * dentro da operação — reimportar o mesmo arquivo não duplica ninguém.
 */
export async function importarPessoas(linhas) {
  try {
    const user = await requireImportacao(MODULOS.GESTAO, "pessoas");
    const { registros, resumo } = await classificar(linhas);
    // Um único registro por CPF: repetidos no arquivo são gravados uma vez só
    // (o CPF é a chave da Pessoa Central). Evita conflito dentro do lote.
    const vistos = new Set();
    const novos = registros.filter((r) => {
      if (r.situacao !== "NOVO" && r.situacao !== "REVISAO_REPETIDO") return false;
      // Sem CPF não há chave para deduplicar: cada linha é uma pessoa.
      if (!r.cpf) return true;
      if (vistos.has(r.cpf)) return false;
      vistos.add(r.cpf);
      return true;
    });

    // Reaproveita a normalização do cadastro manual para gravar.
    const porLinha = new Map(registros.map((r) => [r.linha, r._dados]));

    let inseridos = 0;
    let ignorados = 0;
    const rejeitados = [];

    for (let i = 0; i < novos.length; i += LOTE) {
      const lote = novos.slice(i, i + LOTE);
      // Transação por lote: uma falha não derruba os lotes já gravados.
      await prisma.$transaction(async (tx) => {
        for (const item of lote) {
          const dados = porLinha.get(item.linha);
          if (!dados) continue;
          try {
            // Sem CPF: chave gerada pelo banco dentro da transação.
            // `dados.cpf` pode vir nulo, ausente ou string vazia.
            const semCpf = !String(dados.cpf ?? "").trim();
            const pessoaData = normalizarPessoa(
              {
                cpf: semCpf ? "00000000000" : dados.cpf,
                nomeCompleto: dados.nomeCompleto,
                dataNascimento: dados.dataNascimento,
                nomeMae: dados.nomeMae,
                telefone: dados.telefone,
                cns: dados.cns || null,
                // Sexo não vem na planilha: fica NULL, nunca inventado.
                sexo: null,
                situacao: "ATIVO",
                // UBS de referência resolvida pelo nome da coluna "UBS".
                ubsReferenciaId: dados.ubsReferenciaId ?? null,
              },
              { exigirNome: false, exigirData: false, validarCpfChave: false },
            );
            if (semCpf) pessoaData.cpf = await gerarCpfProvisorio(tx);
            await tx.pessoa.create({ data: pessoaData });
            await gravarEnderecoTx(tx, pessoaData.cpf, {
              logradouro: dados.logradouro,
              numero: dados.numero,
              complemento: dados.complemento,
              bairro: dados.bairro,
              cidade: dados.cidade,
              uf: dados.uf,
            });
            inseridos += 1;
          } catch (e) {
            if (e.code === "P2002") {
              ignorados += 1;
            } else {
              rejeitados.push({ linha: item.linha, motivo: e.message });
            }
          }
        }
      });
    }

    await registrarAuditoria({
      user,
      acao: "CRIAR",
      modulo: "GERENCIAMENTO",
      entidade: "Pessoa",
      entidadeId: "importacao",
      descricao: `Importação de pessoas por planilha: ${inseridos} novo(s) de ${resumo.total} linha(s)`,
      // Sem dados pessoais completos nos logs técnicos.
      detalhes: {
        origem: "importacao_excel",
        total: resumo.total,
        inseridos,
        ignorados,
        existentes: resumo.existentes,
        duplicados: resumo.duplicados,
        revisao: resumo.revisao,
        conflitos: resumo.conflitos,
        invalidos: resumo.invalidos,
        rejeitados: rejeitados.length,
      },
    });

    revalidatePath("/gerenciamento/pessoas");
    revalidatePath("/regulacao");
    return { success: true, inseridos, ignorados, rejeitados, resumo };
  } catch (error) {
    console.error("Erro ao importar pessoas:", error);
    return { success: false, error: error.message };
  }
}
