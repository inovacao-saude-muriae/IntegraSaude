"use server";

// ═══════════════════════════════════════════════════════════════════════════
// FICHA GRS — QUESTIONÁRIO/ROTEIRO INVESTIGATIVO DE LEISHMANIOSE
// (CCZ > Zoonoses > Ficha GRS)
//
// Registros PRÓPRIOS em ccz_fichas_grs: nunca se misturam com Leishmaniose,
// Esporotricose ou Ficha de Fiscalização.
//
// SNAPSHOT HISTÓRICO: ao salvar, os dados do animal e do tutor são copiados
// para a ficha. Alterações posteriores nos cadastros centrais NÃO reescrevem
// as fichas já emitidas — o PDF representa sempre o que foi investigado.
//
// PERMISSÕES (padrão do CCZ): visualizar / criar / editar / exportar
// (baixar o PDF) na funcionalidade `zoonoses`.
// ═══════════════════════════════════════════════════════════════════════════

import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requirePermissao } from "@/lib/auth";
import { MODULOS, usuarioTemPermissao } from "@/lib/permissions";
import { registrarAuditoria } from "@/lib/audit";

const FUNCIONALIDADE = "zoonoses";
const ENTIDADE = "FichaGrs";
const PAGINA_TAMANHO = 50;
const FUSO_OFFSET_MS = 3 * 60 * 60 * 1000;

const texto = (v) => String(v ?? "").trim();
const opcional = (v) => {
  const t = texto(v);
  return t === null || t === "" ? null : t;
};
const simNao = (v, permitidos = ["Sim", "Não"]) => {
  const t = texto(v);
  return permitidos.includes(t) ? t : null;
};

function responder(erro) {
  const status = erro?.status || 500;
  if (status >= 400 && status < 500) {
    return {
      success: false,
      error: erro?.message || "Requisição inválida.",
      status,
    };
  }
  console.error("[Ficha GRS] erro:", erro);
  return {
    success: false,
    error: "Erro ao processar a solicitação.",
    status: 500,
  };
}

function dataOuNull(valor) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto(valor));
  if (!m) return null;
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function diaLocalParaUtc(valor, limite) {
  const d = dataOuNull(valor);
  if (!d) return null;
  return new Date(
    d.getTime() - FUSO_OFFSET_MS + (limite === "fim" ? 86400000 - 1 : 0),
  );
}

const MAPA_ACENTOS = {
  á: "a",
  à: "a",
  ã: "a",
  â: "a",
  ä: "a",
  é: "e",
  è: "e",
  ê: "e",
  ë: "e",
  í: "i",
  ì: "i",
  î: "i",
  ï: "i",
  ó: "o",
  ò: "o",
  õ: "o",
  ô: "o",
  ö: "o",
  ú: "u",
  ù: "u",
  û: "u",
  ü: "u",
  ç: "c",
  ñ: "n",
};
const normalizar = (v) =>
  String(v ?? "")
    .toLowerCase()
    .replace(/[áàãâäéèêëíìîïóòõôöúùûüçñ]/g, (c) => MAPA_ACENTOS[c] || c)
    .trim();

function formatarEndereco(e) {
  if (!e) return "";
  const partes = [];
  if (e.logradouro) partes.push(e.logradouro);
  if (e.numero) partes.push(e.numero);
  if (e.complemento) partes.push(e.complemento);
  if (e.bairro) partes.push(e.bairro);
  if (e.cidade && e.uf) partes.push(`${e.cidade}/${e.uf}`);
  return partes.join(", ");
}

// ── DADOS DO FORMULÁRIO ────────────────────────────────────────────────────
export async function obterDadosFormularioFichaGrs() {
  try {
    const user = await requirePermissao(
      MODULOS.CCZ,
      FUNCIONALIDADE,
      "visualizar",
    );
    const registro = await prisma.user.findUnique({
      where: { id: user.id },
      select: { cpf: true, nome: true, cargo: true },
    });

    return {
      success: true,
      responsavel: {
        cpf: registro?.cpf || user.cpf || user.id,
        nome: registro?.nome || user.nome || "",
        // Cargo só quando realmente cadastrado — nunca presumido.
        cargo: registro?.cargo || "",
      },
      podeCriar: await usuarioTemPermissao(
        user,
        MODULOS.CCZ,
        FUNCIONALIDADE,
        "criar",
      ),
      podeEditar: await usuarioTemPermissao(
        user,
        MODULOS.CCZ,
        FUNCIONALIDADE,
        "editar",
      ),
      // A funcionalidade zoonoses do catálogo não define "exportar":
      // baixar o PDF é a própria leitura do registro salvo.
      podeExportar: false,
    };
  } catch (erro) {
    return responder(erro);
  }
}

// ── BUSCA DO ANIMAL (mesma busca funcional da Esporotricose) ───────────────
export async function buscarAnimaisFichaGrs(termo = "") {
  try {
    await requirePermissao(MODULOS.CCZ, FUNCIONALIDADE, "visualizar");

    const t = normalizar(termo);
    const digitos = String(termo || "").replace(/\D/g, "");
    const porIdExato = t.length >= 3;

    const encontrados = t
      ? await prisma.$queryRaw`
          SELECT a.id
          FROM ccz_animais a
          LEFT JOIN ccz_tutores t ON t.pessoa_cpf = a.pessoa_cpf
          LEFT JOIN pessoa p ON p.cpf = t.pessoa_cpf
          WHERE
            translate(lower(coalesce(a.nome, '')), 'áàãâäéèêëíìîïóòõôöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn') LIKE ${"%" + t + "%"}
            OR (${porIdExato} AND lower(a.id) = ${t})
            OR (${!porIdExato} AND lower(a.id) LIKE ${"%" + t + "%"})
            OR translate(lower(coalesce(a.especie, '')), 'áàãâäéèêëíìîïóòõôöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn') LIKE ${"%" + t + "%"}
            OR translate(lower(coalesce(p.nome_completo, '')), 'áàãâäéèêëíìîïóòõôöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn') LIKE ${"%" + t + "%"}
            OR (${digitos} <> '' AND p.cpf LIKE ${"%" + digitos + "%"})
          ORDER BY a.data_cadastro DESC
          LIMIT 50
        `
      : await prisma.$queryRaw`
          SELECT a.id FROM ccz_animais a ORDER BY a.data_cadastro DESC LIMIT 50
        `;

    const ids = encontrados.map((r) => r.id);
    if (!ids.length) return { success: true, data: [] };

    const registros = await prisma.animal.findMany({
      where: { id: { in: ids } },
      orderBy: { dataCadastro: "desc" },
      include: {
        tutor: {
          include: {
            pessoa: {
              include: { enderecos: { where: { enderecoAtual: true } } },
            },
          },
        },
      },
    });

    return {
      success: true,
      data: registros.map((a) => {
        const pessoa = a.tutor?.pessoa || null;
        const endereco = pessoa?.enderecos?.[0] || null;
        return {
          id: a.id,
          nome: a.nome || "",
          especie: a.especie || "",
          sexo: a.sexo === "F" ? "Fêmea" : a.sexo === "M" ? "Macho" : "",
          porte: a.porte || "",
          idade: a.idade || "",
          raca: a.raca || "",
          pelagem: a.pelagem || "",
          tutor: pessoa
            ? {
                nome: pessoa.nomeCompleto || "",
                cpf: pessoa.cpf || "",
                telefone: pessoa.telefone || "",
                // RG e profissão pertencem ao cadastro do tutor (ccz_tutores).
                naturalidade: "",
                rg: a.tutor?.rg || "",
                profissao: a.tutor?.profissao || "",
                cep: endereco?.cep || "",
                endereco: formatarEndereco(endereco),
                municipio: endereco?.cidade || "",
                bairro: endereco?.bairro || "",
              }
            : null,
        };
      }),
    };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message };
    }
    console.error("Erro ao buscar animais (Ficha GRS):", error);
    return { success: false, error: "Erro ao buscar animais." };
  }
}

// ── SALVAR ─────────────────────────────────────────────────────────────────
export async function salvarFichaGrs(dados = {}) {
  try {
    const user = await requirePermissao(MODULOS.CCZ, FUNCIONALIDADE, "criar");
    const idExistente = texto(dados.id);
    if (idExistente) {
      await requirePermissao(MODULOS.CCZ, FUNCIONALIDADE, "editar");
    }

    const animalId = texto(dados.animalId);
    if (!animalId) {
      return {
        success: false,
        error: "Selecione o animal da investigação.",
        status: 400,
      };
    }

    const animal = await prisma.animal.findUnique({
      where: { id: animalId },
      include: {
        tutor: {
          include: {
            pessoa: {
              include: { enderecos: { where: { enderecoAtual: true } } },
            },
          },
        },
      },
    });
    if (!animal) {
      return { success: false, error: "Animal não encontrado.", status: 404 };
    }

    const dataInvestigacao = dataOuNull(dados.dataInvestigacao) || new Date();
    const qtdCaes = texto(dados.qtdCaes);
    const qtdNumero = qtdCaes === "" ? null : Number(qtdCaes);
    if (qtdNumero !== null && (!Number.isInteger(qtdNumero) || qtdNumero < 0)) {
      return {
        success: false,
        error: "Informe um número válido de cães no local.",
        status: 400,
      };
    }

    const pessoa = animal.tutor?.pessoa || null;
    const endereco = pessoa?.enderecos?.[0] || null;
    const usuario = await prisma.user.findUnique({
      where: { id: user.id },
      select: { cpf: true, nome: true },
    });

    const base = {
      animalId: animal.id,
      pessoaCpf: pessoa?.cpf || null,
      dataInvestigacao,

      // 01-03
      srsGrs: opcional(dados.srsGrs),
      municipio: opcional(dados.municipio),
      // 04-12 — dados informados na ficha prevalecem; o cadastro central só
      // completa o que o profissional não preencheu (nunca o contrário).
      propNome: opcional(dados.propNome) || pessoa?.nomeCompleto || null,
      propNaturalidade: opcional(dados.propNaturalidade),
      propRg: opcional(dados.propRg) || animal.tutor?.rg || null,
      propCpf: opcional(dados.propCpf) || pessoa?.cpf || null,
      propProfissao:
        opcional(dados.propProfissao) || animal.tutor?.profissao || null,
      propEndereco:
        opcional(dados.propEndereco) || formatarEndereco(endereco) || null,
      propTelefone: opcional(dados.propTelefone) || pessoa?.telefone || null,
      propCep: opcional(dados.propCep) || endereco?.cep || null,
      propMunicipio: opcional(dados.propMunicipio) || endereco?.cidade || null,
      // 13-18
      animalNome: opcional(dados.animalNome) || animal.nome || null,
      animalSexo:
        opcional(dados.animalSexo) ||
        (animal.sexo === "F"
          ? "Fêmea"
          : animal.sexo === "M"
            ? "Macho"
            : animal.sexo) ||
        null,
      animalPelagem:
        opcional(dados.animalPelagem) || animal.pelagem || null,
      animalPorte: opcional(dados.animalPorte) || animal.porte || null,
      animalIdade: opcional(dados.animalIdade) || animal.idade || null,
      animalRaca: opcional(dados.animalRaca) || animal.raca || null,

      // 22-24
      municipioOrigem: opcional(dados.municipioOrigem),
      qtdCaes: qtdNumero,
      deslocouOutraArea: simNao(dados.deslocouOutraArea),
      deslocouParaOnde:
        dados.deslocouOutraArea === "Sim"
          ? opcional(dados.deslocouParaOnde)
          : null,
      deslocouHaQuantoTempo:
        dados.deslocouOutraArea === "Sim"
          ? opcional(dados.deslocouHaQuantoTempo)
          : null,

      // 25-26
      vacinado: simNao(dados.vacinado),
      comprovanteVacina: simNao(dados.comprovanteVacina),
      assinaturaVet:
        dados.comprovanteVacina === "Sim" ? simNao(dados.assinaturaVet) : null,
      vetNome: dados.assinaturaVet === "Sim" ? opcional(dados.vetNome) : null,
      vetCrmv: dados.assinaturaVet === "Sim" ? opcional(dados.vetCrmv) : null,
      vetCrmvNumero:
        dados.assinaturaVet === "Sim" ? opcional(dados.vetCrmvNumero) : null,
      vetCrmvEstado:
        dados.assinaturaVet === "Sim"
          ? opcional(dados.vetCrmvEstado)?.toUpperCase().slice(0, 2) || null
          : null,

      // 27
      sinaisClinicos: simNao(dados.sinaisClinicos),
      lesoesCutaneas:
        dados.sinaisClinicos === "Sim" ? simNao(dados.lesoesCutaneas) : null,
      onicogrifose:
        dados.sinaisClinicos === "Sim" ? simNao(dados.onicogrifose) : null,
      lesoesOculares:
        dados.sinaisClinicos === "Sim" ? simNao(dados.lesoesOculares) : null,
      estadoNutricional:
        dados.sinaisClinicos === "Sim" ? simNao(dados.estadoNutricional) : null,
      estadoNutricionalDesc:
        dados.sinaisClinicos === "Sim" && dados.estadoNutricional === "Não"
          ? opcional(dados.estadoNutricionalDesc)
          : null,
      outrosAchados:
        dados.sinaisClinicos === "Sim" ? simNao(dados.outrosAchados) : null,
      outrosAchadosDesc:
        dados.sinaisClinicos === "Sim" && dados.outrosAchados === "Sim"
          ? opcional(dados.outrosAchadosDesc)
          : null,

      // 28
      emTratamento: simNao(dados.emTratamento),
      tratVeterinario:
        dados.emTratamento === "Sim" ? opcional(dados.tratVeterinario) : null,
      tratCrmv: dados.emTratamento === "Sim" ? opcional(dados.tratCrmv) : null,
      tratCrmvNumero:
        dados.emTratamento === "Sim" ? opcional(dados.tratCrmvNumero) : null,
      tratLocal:
        dados.emTratamento === "Sim" ? opcional(dados.tratLocal) : null,
      tratMedicamento:
        dados.emTratamento === "Sim" ? opcional(dados.tratMedicamento) : null,

      // 29-34
      laudoExames: simNao(dados.laudoExames),
      laudoSolicitado:
        dados.laudoExames === "Sim" ? simNao(dados.laudoSolicitado) : null,
      contatoOutros: simNao(dados.contatoOutros),
      viajouFora: simNao(dados.viajouFora),
      viajouForaDesc:
        dados.viajouFora === "Sim" ? opcional(dados.viajouForaDesc) : null,
      pessoaDoenca: simNao(dados.pessoaDoenca),
      pessoaDoencaDesc:
        dados.pessoaDoenca === "Sim" ? opcional(dados.pessoaDoencaDesc) : null,
      condicoesSanitarias: simNao(dados.condicoesSanitarias),
      condicoesSanitariasDesc:
        dados.condicoesSanitarias === "Não"
          ? opcional(dados.condicoesSanitariasDesc)
          : null,
      testeTrDpp: simNao(dados.testeTrDpp),
      trDppResultado:
        dados.testeTrDpp === "Sim"
          ? simNao(dados.trDppResultado, ["Reagente", "Não reagente"])
          : null,
      coleiraRepelente: simNao(dados.coleiraRepelente),

      // 36
      autoridade1Nome: opcional(dados.autoridade1Nome),
      autoridade1Masp: opcional(dados.autoridade1Masp),
      autoridade1Funcao: opcional(dados.autoridade1Funcao),
      autoridade2Nome: opcional(dados.autoridade2Nome),
      autoridade2Masp: opcional(dados.autoridade2Masp),
      autoridade2Funcao: opcional(dados.autoridade2Funcao),
      autoridade3Nome: opcional(dados.autoridade3Nome),
      autoridade3Masp: opcional(dados.autoridade3Masp),
      autoridade3Funcao: opcional(dados.autoridade3Funcao),
      localData: opcional(dados.localData),

      // 37
      testemunha1Nome: opcional(dados.testemunha1Nome),
      testemunha1Rg: opcional(dados.testemunha1Rg),
      testemunha1Endereco: opcional(dados.testemunha1Endereco),
      testemunha2Nome: opcional(dados.testemunha2Nome),
      testemunha2Rg: opcional(dados.testemunha2Rg),
      testemunha2Endereco: opcional(dados.testemunha2Endereco),

      responsavelCpf: usuario?.cpf || user.cpf || user.id,
      responsavelNome: usuario?.nome || user.nome || "",
      criadoPor: user.id,
    };

    const salvo = await prisma.$transaction(async (tx) => {
      if (idExistente) {
        const atual = await tx.fichaGrs.findUnique({
          where: { id: idExistente },
        });
        if (!atual) {
          throw Object.assign(new Error("Ficha GRS não encontrada."), {
            status: 404,
          });
        }
        return tx.fichaGrs.update({ where: { id: idExistente }, data: base });
      }

      // Número sequencial da ficha (identificação no rodapé e na consulta).
      const maior = await tx.fichaGrs.aggregate({ _max: { numero: true } });
      return tx.fichaGrs.create({
        data: {
          id: randomUUID(),
          numero: (maior._max.numero || 0) + 1,
          ...base,
        },
      });
    });

    await registrarAuditoria({
      user,
      acao: idExistente ? "EDITAR" : "CRIAR",
      modulo: "CCZ",
      entidade: ENTIDADE,
      entidadeId: salvo.id,
      descricao: `Ficha GRS nº ${salvo.numero} do animal ${salvo.animalId} (${
        idExistente ? "corrigida" : "registrada"
      })`,
      detalhes: {
        numero: salvo.numero,
        animalId: salvo.animalId,
        tutorCpf: salvo.pessoaCpf,
        dataInvestigacao: salvo.dataInvestigacao,
      },
    });

    return { success: true, id: salvo.id, numero: salvo.numero };
  } catch (erro) {
    return responder(erro);
  }
}

// ── CONSULTA ───────────────────────────────────────────────────────────────
/**
 * Busca suspensa do campo do animal na consulta da Ficha GRS: últimos
 * registros (ou os que casam com o termo) para a tabela do campo.
 */
export async function buscarFichasGrsConsulta(termo = "") {
  try {
    await requirePermissao(MODULOS.CCZ, FUNCIONALIDADE, "visualizar");
    const termoLimpo = String(termo || "").trim();
    const condicao = termoLimpo
      ? Prisma.sql`WHERE (
          f.animal_nome ILIKE ${"%" + termoLimpo + "%"} OR
          f.animal_id ILIKE ${"%" + termoLimpo + "%"} OR
          f.prop_nome ILIKE ${"%" + termoLimpo + "%"})`
      : Prisma.sql``;

    const linhas = await prisma.$queryRaw(Prisma.sql`
      SELECT f.id, f.numero, f.data_investigacao, f.animal_nome, f.animal_id, f.prop_nome
        FROM public.ccz_fichas_grs f
        ${condicao}
       ORDER BY f.data_investigacao DESC, f.created_at DESC
       LIMIT 8`);

    return {
      success: true,
      data: linhas.map((l) => ({
        id: l.id,
        numero: l.numero,
        animalId: l.animal_id || "",
        animalNome: l.animal_nome || "",
        tutorNome: l.prop_nome || "",
        data:
          l.data_investigacao instanceof Date
            ? l.data_investigacao.toISOString().slice(0, 10)
            : String(l.data_investigacao || "").slice(0, 10),
      })),
    };
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      return { success: false, error: error.message, data: [] };
    }
    console.error("Erro ao buscar fichas GRS (CCZ):", error);
    return { success: false, error: "Erro ao buscar registros.", data: [] };
  }
}

export async function listarFichasGrs(filtros = {}) {
  try {
    await requirePermissao(MODULOS.CCZ, FUNCIONALIDADE, "visualizar");

    const condicoes = [];
    const termo = texto(filtros.busca);
    if (termo) {
      condicoes.push(Prisma.sql`(
        f.animal_nome ILIKE ${"%" + termo + "%"} OR
        f.animal_id ILIKE ${"%" + termo + "%"})`);
    }
    const tutor = texto(filtros.tutor);
    if (tutor) {
      const digitos = tutor.replace(/\D/g, "");
      condicoes.push(Prisma.sql`(
        f.prop_nome ILIKE ${"%" + tutor + "%"} OR
        (${digitos} <> '' AND replace(replace(replace(COALESCE(f.prop_cpf, ''), '.', ''), '-', ''), ' ', '') ILIKE ${"%" + digitos + "%"}))`);
    }
    const numero = texto(filtros.numero).replace(/\D/g, "");
    if (numero) condicoes.push(Prisma.sql`f.numero = ${Number(numero)}`);
    const de = diaLocalParaUtc(filtros.periodoInicio, "inicio");
    const ate = diaLocalParaUtc(filtros.periodoFim, "fim");
    if (de) condicoes.push(Prisma.sql`f.data_investigacao >= ${de}`);
    if (ate) condicoes.push(Prisma.sql`f.data_investigacao <= ${ate}`);

    const where = condicoes.length
      ? Prisma.join(condicoes, " AND ")
      : Prisma.sql`1=1`;
    const pagina = Math.max(1, Number(filtros.pagina) || 1);
    const offset = (pagina - 1) * PAGINA_TAMANHO;

    const [linhas, total] = await Promise.all([
      prisma.$queryRaw(Prisma.sql`
        SELECT f.id, f.numero, f.data_investigacao, f.animal_nome, f.animal_id,
               f.prop_nome, f.prop_cpf, f.municipio
        FROM public.ccz_fichas_grs f
        WHERE ${where}
        ORDER BY f.data_investigacao DESC, f.created_at DESC
        LIMIT ${PAGINA_TAMANHO} OFFSET ${offset}`),
      prisma.$queryRaw(
        Prisma.sql`SELECT COUNT(*)::int AS total FROM public.ccz_fichas_grs f WHERE ${where}`,
      ),
    ]);

    const totalNum = Number(total?.[0]?.total || 0);
    return {
      success: true,
      data: linhas.map((l) => ({
        id: l.id,
        numero: l.numero,
        dataInvestigacao:
          l.data_investigacao instanceof Date
            ? l.data_investigacao.toISOString().slice(0, 10)
            : String(l.data_investigacao).slice(0, 10),
        animalNome: l.animal_nome || "",
        animalId: l.animal_id,
        tutorNome: l.prop_nome || "",
        tutorCpf: l.prop_cpf || "",
        municipio: l.municipio || "",
      })),
      total: totalNum,
      pagina,
      totalPaginas: Math.max(1, Math.ceil(totalNum / PAGINA_TAMANHO)),
    };
  } catch (erro) {
    return responder(erro);
  }
}

export async function obterFichaGrs(id) {
  try {
    await requirePermissao(MODULOS.CCZ, FUNCIONALIDADE, "visualizar");

    const f = await prisma.fichaGrs.findUnique({ where: { id: texto(id) } });
    if (!f)
      return {
        success: false,
        error: "Ficha GRS não encontrada.",
        status: 404,
      };

    const ymd = (d) => (d ? new Date(d).toISOString().slice(0, 10) : "");
    return {
      success: true,
      data: {
        ...f,
        dataInvestigacao: ymd(f.dataInvestigacao),
        createdAt: f.createdAt ? new Date(f.createdAt).toISOString() : null,
        updatedAt: f.updatedAt ? new Date(f.updatedAt).toISOString() : null,
      },
    };
  } catch (erro) {
    return responder(erro);
  }
}
