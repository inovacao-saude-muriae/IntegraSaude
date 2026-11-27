// ═══════════════════════════════════════════════════════════════════════════
// PDF OFICIAL — FICHA GRS
// Questionário/Roteiro Investigativo de Leishmaniose (CCZ > Zoonoses).
//
// Reproduz o documento oficial: numeração original das questões (01 a 37),
// seções do modelo físico, assinaturas das autoridades sanitárias e
// testemunhas. O cabeçalho usa a logomarca oficial da Prefeitura de Muriaé,
// existente em public/img/logo/prefeitura.png — nenhuma outra imagem é usada.
//
// O documento representa EXATAMENTE o registro salvo (snapshot histórico).
// ═══════════════════════════════════════════════════════════════════════════

import { criarDocumentoCcz } from "./documentoCcz";

export const LOGO_PREFEITURA_GRS = "/img/logo/prefeitura.png";

// Logo horizontal (proporção 2888 × 1195): largura fixa, altura proporcional.
const LOGO_LARGURA = 46;
const LOGO_ALTURA = (LOGO_LARGURA * 1195) / 2888;

let cacheLogo = null;
let carregandoLogo = null;

/** Data URL da logomarca da Prefeitura, reduzida à resolução impressa. */
export function obterLogoPrefeitura() {
  if (cacheLogo) return Promise.resolve(cacheLogo);
  if (carregandoLogo) return carregandoLogo;

  carregandoLogo = new Promise((resolve) => {
    if (typeof window === "undefined" || typeof Image === "undefined") {
      resolve(null);
      return;
    }
    const img = new Image();
    img.onload = () => {
      try {
        const largura = 460;
        const altura = Math.round((largura * 1195) / 2888);
        const canvas = document.createElement("canvas");
        canvas.width = largura;
        canvas.height = altura;
        const ctx = canvas.getContext("2d");
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, 0, 0, largura, altura);
        cacheLogo = canvas.toDataURL("image/png");
      } catch {
        cacheLogo = null;
      }
      resolve(cacheLogo);
    };
    img.onerror = () => resolve(null);
    img.src = LOGO_PREFEITURA_GRS;
  });

  return carregandoLogo;
}

const texto = (v) => String(v ?? "").trim();

/** Valor preenchido ou a linha de preenchimento do modelo em papel. */
const valor = (v) => {
  const t = texto(v);
  return t === "" ? "—" : t;
};

const ymd = (d) => {
  if (!d) return "";
  if (typeof d === "string") return d.slice(0, 10);
  return new Date(d).toISOString().slice(0, 10);
};

const dataBR = (d) => {
  const iso = ymd(d);
  if (!iso) return "";
  const [a, m, dia] = iso.split("-");
  return `${dia}/${m}/${a}`;
};

const simNao = (v) => (texto(v) ? texto(v) : "—");

export async function gerarPdfFichaGrs(registro = {}) {
  const logo = await obterLogoPrefeitura();

  const doc = new (await import("jspdf")).jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const MARGEM = 15;
  const LARGURA = 180;
  const paginaAltura = doc.internal.pageSize.getHeight();
  const limiteY = () => paginaAltura - 22;
  let y = MARGEM;

  const AZUL = [15, 23, 42];
  const AZUL_MEDIO = [30, 58, 95];
  const CINZA_ROTULO = [100, 116, 139];
  const CINZA_TEXTO = [30, 41, 59];
  const CINZA_LINHA = [203, 213, 225];

  const novaPagina = (altura = 12) => {
    if (y + altura > limiteY()) {
      doc.addPage();
      y = MARGEM;
      return true;
    }
    return false;
  };

  // ── CABEÇALHO INSTITUCIONAL (logomarca da Prefeitura) ────────────────────
  if (logo) {
    try {
      doc.addImage(logo, "PNG", MARGEM, y, LOGO_LARGURA, LOGO_ALTURA);
    } catch {
      /* sem a imagem o documento continua válido */
    }
  }
  const blocoX = MARGEM + (logo ? LOGO_LARGURA + 5 : 0);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...AZUL);
  doc.text("PREFEITURA MUNICIPAL DE MURIAÉ", blocoX, y + 5);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text("SECRETARIA MUNICIPAL DE SAÚDE", blocoX, y + 9.6);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.text("CENTRO DE CONTROLE DE ZOONOSES", blocoX, y + 14.2);

  y += Math.max(LOGO_ALTURA, 15) + 3;
  doc.setDrawColor(...AZUL);
  doc.setLineWidth(0.25);
  doc.line(MARGEM, y, MARGEM + LARGURA, y);
  y += 7;

  // ── TÍTULO ───────────────────────────────────────────────────────────────
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11.5);
  doc.setTextColor(...AZUL);
  doc.text(
    "QUESTIONÁRIO/ROTEIRO INVESTIGATIVO DE LEISHMANIOSE",
    MARGEM + LARGURA / 2,
    y,
    { align: "center" },
  );
  y += 5;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(...CINZA_ROTULO);
  const identificacao = [
    registro.numero ? `Nº ${String(registro.numero).padStart(4, "0")}` : "",
    registro.dataInvestigacao
      ? `Investigação de ${dataBR(registro.dataInvestigacao)}`
      : "",
    registro.animalId ? `Animal ${registro.animalId}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  if (identificacao) {
    doc.text(identificacao, MARGEM + LARGURA / 2, y, { align: "center" });
    y += 5;
  }
  y += 1;

  // ── HELPERS ──────────────────────────────────────────────────────────────
  const secao = (titulo) => {
    novaPagina(14);
    doc.setFillColor(...AZUL_MEDIO);
    doc.rect(MARGEM, y, LARGURA, 6, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.8);
    doc.setTextColor(255, 255, 255);
    doc.text(String(titulo).toUpperCase(), MARGEM + 2.5, y + 4.2);
    y += 8.5;
  };

  // Linha de campo: rótulo pequeno + valor destacado. Aceita 1 a 3 colunas.
  const linha = (campos) => {
    const colunas = campos.filter(Boolean);
    if (!colunas.length) return;
    const larguraCol = LARGURA / colunas.length;
    const preparar = (c) => {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.4);
      const rotulo = doc.splitTextToSize(
        texto(c.rotulo).toUpperCase(),
        larguraCol - 4,
      );
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.4);
      const v = doc.splitTextToSize(valor(c.valor), larguraCol - 4);
      return { rotulo, v, x: MARGEM + c.indice * larguraCol };
    };
    const cols = colunas.map((c, i) => preparar({ ...c, indice: i }));
    const alturaRotulo = Math.max(...cols.map((c) => c.rotulo.length)) * 2.7;
    const alturaValor = Math.max(...cols.map((c) => c.v.length)) * 3.7;
    const altura = alturaRotulo + alturaValor + 3.4;
    novaPagina(altura + 2);

    cols.forEach((c) => {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.4);
      doc.setTextColor(...CINZA_ROTULO);
      doc.text(c.rotulo, c.x, y);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.4);
      doc.setTextColor(...CINZA_TEXTO);
      doc.text(c.v, c.x, y + alturaRotulo + 3);
    });
    y += altura;
    doc.setDrawColor(...CINZA_LINHA);
    doc.setLineWidth(0.15);
    doc.line(MARGEM, y - 1.6, MARGEM + LARGURA, y - 1.6);
  };

  // Pergunta numerada (mantém a numeração original) + resposta.
  const pergunta = (numero, enunciado, resposta, complemento = "") => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.2);
    const linhas = doc.splitTextToSize(
      numero ? `${numero}. ${enunciado}` : enunciado,
      LARGURA - (texto(resposta) ? 30 : 0),
    );
    const altura = linhas.length * 3.6 + (texto(complemento) ? 4.4 : 0) + 4;
    novaPagina(altura);
    doc.setTextColor(...CINZA_TEXTO);
    doc.text(linhas, MARGEM, y + 3);
    if (texto(resposta)) {
      doc.setFont("helvetica", "bold");
      doc.setTextColor(...AZUL);
      doc.text(texto(resposta).toUpperCase(), MARGEM + LARGURA, y + 3, {
        align: "right",
      });
    }
    y += linhas.length * 3.6 + 1.6;
    if (texto(complemento)) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.8);
      doc.setTextColor(...CINZA_ROTULO);
      const comp = doc.splitTextToSize(texto(complemento), LARGURA - 4);
      doc.text(comp, MARGEM + 3, y + 2.6);
      y += comp.length * 3.3;
    }
    y += 2.2;
  };

  // ── 01-03 ────────────────────────────────────────────────────────────────
  secao("Identificação da investigação");
  linha([
    { rotulo: "01. SRS/GRS", valor: registro.srsGrs },
    { rotulo: "02. Município", valor: registro.municipio },
    {
      rotulo: "03. Data da investigação",
      valor: dataBR(registro.dataInvestigacao),
    },
  ]);

  // ── 04-12 ────────────────────────────────────────────────────────────────
  secao("Dados do proprietário ou responsável pelo animal");
  linha([{ rotulo: "04. Nome", valor: registro.propNome }]);
  linha([
    { rotulo: "05. Naturalidade", valor: registro.propNaturalidade },
    { rotulo: "06. RG", valor: registro.propRg },
    { rotulo: "07. CPF", valor: registro.propCpf },
  ]);
  linha([
    { rotulo: "08. Profissão", valor: registro.propProfissao },
    { rotulo: "10. Fone", valor: registro.propTelefone },
    { rotulo: "11. CEP", valor: registro.propCep },
  ]);
  linha([
    {
      rotulo: "09. Endereço (av., rua, nº, bairro)",
      valor: registro.propEndereco,
    },
    { rotulo: "12. Município", valor: registro.propMunicipio },
  ]);

  // ── 13-18 ────────────────────────────────────────────────────────────────
  secao("Dados do animal");
  linha([
    { rotulo: "13. Nome", valor: registro.animalNome },
    { rotulo: "14. Sexo", valor: registro.animalSexo },
    { rotulo: "15. Cor da pelagem", valor: registro.animalPelagem },
  ]);
  linha([
    { rotulo: "16. Porte", valor: registro.animalPorte },
    { rotulo: "17. Idade", valor: registro.animalIdade },
    { rotulo: "18. Raça", valor: registro.animalRaca },
  ]);

  // ── QUESTIONÁRIO ─────────────────────────────────────────────────────────
  secao("Questionário investigativo");

  pergunta(22, "Município de origem do animal", "", registro.municipioOrigem);
  pergunta(
    23,
    "Quantos cães existem no local?",
    registro.qtdCaes !== null && registro.qtdCaes !== undefined
      ? String(registro.qtdCaes)
      : "",
  );
  pergunta(
    24,
    "O animal ou sua genitora se deslocou para outra área nos últimos 2 anos?",
    simNao(registro.deslocouOutraArea),
    registro.deslocouOutraArea === "Sim"
      ? [
          registro.deslocouParaOnde
            ? `Para onde: ${registro.deslocouParaOnde}`
            : "",
          registro.deslocouHaQuantoTempo
            ? `Há quanto tempo: ${registro.deslocouHaQuantoTempo}`
            : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : "",
  );
  pergunta(
    25,
    "O animal está vacinado contra Leishmaniose? Se sim, responder à questão 26.",
    simNao(registro.vacinado),
  );
  pergunta(
    26,
    "Existe comprovante (carteira de vacinação) do animal vacinado? Se sim, possui assinatura de médico veterinário?",
    simNao(registro.comprovanteVacina),
    [
      registro.assinaturaVet
        ? `Assinatura de médico veterinário: ${registro.assinaturaVet}`
        : "",
      registro.vetNome ? `Profissional: ${registro.vetNome}` : "",
      registro.vetCrmv || registro.vetCrmvNumero
        ? `CRMV/${registro.vetCrmv || "____"} nº ${registro.vetCrmvNumero || "____"}${
            registro.vetCrmvEstado ? ` — ${registro.vetCrmvEstado}` : ""
          }`
        : "",
    ]
      .filter(Boolean)
      .join(" · "),
  );
  pergunta(
    27,
    "O animal apresenta sinal(is) clínico(s) da doença? Se sim, marcar os itens abaixo.",
    simNao(registro.sinaisClinicos),
  );
  if (registro.sinaisClinicos === "Sim") {
    linha([
      {
        rotulo:
          "Lesões cutâneas (alopecia, despigmentação, descamação, eczema, dermatites, úlceras, hiperqueratose)",
        valor: simNao(registro.lesoesCutaneas),
      },
      { rotulo: "Onicogrifose", valor: simNao(registro.onicogrifose) },
    ]);
    linha([
      { rotulo: "Lesões oculares", valor: simNao(registro.lesoesOculares) },
      {
        rotulo: "Estado nutricional satisfatório",
        valor: simNao(registro.estadoNutricional),
      },
    ]);
    if (registro.estadoNutricional === "Não") {
      linha([
        {
          rotulo: "Condições nutricionais do animal",
          valor: registro.estadoNutricionalDesc,
        },
      ]);
    }
    linha([
      {
        rotulo: "Existem outros achados clínicos",
        valor: simNao(registro.outrosAchados),
      },
      { rotulo: "Especificar", valor: registro.outrosAchadosDesc },
    ]);
  }
  pergunta(
    28,
    "O animal está em tratamento? Se sim, especificar o médico veterinário responsável e seu registro no CRMV, local do tratamento e medicamento utilizado.",
    simNao(registro.emTratamento),
    registro.emTratamento === "Sim"
      ? [
          registro.tratVeterinario
            ? `Médico veterinário: ${registro.tratVeterinario}`
            : "",
          registro.tratCrmv || registro.tratCrmvNumero
            ? `CRMV/${registro.tratCrmv || "____"} nº ${registro.tratCrmvNumero || "____"}`
            : "",
          registro.tratLocal ? `Local e endereço: ${registro.tratLocal}` : "",
          registro.tratMedicamento
            ? `Medicamento: ${registro.tratMedicamento}`
            : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : "",
  );
  pergunta(
    29,
    "Existe algum laudo clínico (médico veterinário) ou exames que comprove o diagnóstico de LV do animal suspeito? Se sim, solicitar uma cópia.",
    simNao(registro.laudoExames),
    registro.laudoSolicitado
      ? `Cópia solicitada: ${registro.laudoSolicitado}`
      : "",
  );
  pergunta(
    30,
    "O animal suspeito possui contato com outros animais ou com a vizinhança?",
    simNao(registro.contatoOutros),
  );
  pergunta(
    31,
    "O animal suspeito viajou ou permaneceu fora do seu ambiente de residência? Se sim, especificar.",
    simNao(registro.viajouFora),
    registro.viajouFora === "Sim" ? registro.viajouForaDesc : "",
  );
  pergunta(
    32,
    "Alguma pessoa envolvida com o animal declara ser portadora da doença ou apresenta histórico de febre e/ou outra patologia que possa estar associada à doença (esplenomegalia, hepatomegalia)? Se sim, especificar.",
    simNao(registro.pessoaDoenca),
    registro.pessoaDoenca === "Sim" ? registro.pessoaDoencaDesc : "",
  );
  pergunta(
    33,
    "O local de residência do animal apresenta condições higiênico-sanitárias satisfatórias e está livre de focos de insalubridade e condições favoráveis ao desenvolvimento de pragas e vetores? Se não, especificar.",
    simNao(registro.condicoesSanitarias),
    registro.condicoesSanitarias === "Não"
      ? registro.condicoesSanitariasDesc
      : "",
  );
  pergunta(
    34,
    "No momento desta investigação o profissional da vigilância em saúde realizou o teste (TR-DPP) no animal suspeito? Se sim, informar o resultado.",
    simNao(registro.testeTrDpp),
    registro.testeTrDpp === "Sim" && registro.trDppResultado
      ? `Resultado: ${registro.trDppResultado}`
      : "",
  );
  pergunta(
    null,
    "O animal foi identificado com coleira repelente contra o vetor da Leishmaniose Visceral?",
    simNao(registro.coleiraRepelente),
  );

  // ── ASSINATURA (mesmo padrão dos Termos do CCZ) ─────────────────────────
  // Linha horizontal fina, identificação centralizada ABAIXO, sem caixas.
  const larguraAssinatura = (LARGURA - 20) / 2;
  const xColunas = [MARGEM, MARGEM + larguraAssinatura + 20];
  const ALTURA_ASSINATURA = 26;

  // Linhas de uma assinatura: [nome] / [identificação]. Devolve a altura.
  const linhasAssinatura = (nome, identificacao, largura) => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    const nomeLinhas = doc.splitTextToSize(texto(nome) || " ", largura);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    const identLinhas = identificacao
      ? doc.splitTextToSize(identificacao, largura)
      : [];
    return { nomeLinhas, identLinhas };
  };

  const alturaDoBloco = (itens) =>
    Math.max(
      ...itens.map((i) => {
        const { nomeLinhas, identLinhas } = linhasAssinatura(
          i.nome,
          i.identificacao,
          larguraAssinatura,
        );
        return 10 + nomeLinhas.length * 3.4 + identLinhas.length * 3 + 4;
      }),
    );

  // Desenha 1 ou 2 assinaturas lado a lado, sempre juntas na mesma página.
  const blocoAssinaturas = (itens) => {
    const lista = itens.filter(Boolean);
    for (let i = 0; i < lista.length; i += 2) {
      const par = lista.slice(i, i + 2);
      const altura = alturaDoBloco(par);
      novaPagina(altura);
      const base = y;
      par.forEach((item, coluna) => {
        const x = xColunas[coluna];
        const centro = x + larguraAssinatura / 2;
        doc.setDrawColor(120, 130, 145);
        doc.setLineWidth(0.3);
        doc.line(x, base, x + larguraAssinatura, base);

        const { nomeLinhas, identLinhas } = linhasAssinatura(
          item.nome,
          item.identificacao,
          larguraAssinatura,
        );
        let linhaY = base + 4.2;
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8.5);
        doc.setTextColor(...AZUL);
        nomeLinhas.forEach((l) => {
          doc.text(l, centro, linhaY, { align: "center" });
          linhaY += 3.4;
        });
        if (identLinhas.length) {
          doc.setFont("helvetica", "normal");
          doc.setFontSize(7.5);
          doc.setTextColor(...CINZA_ROTULO);
          identLinhas.forEach((l) => {
            doc.text(l, centro, linhaY, { align: "center" });
            linhaY += 3;
          });
        }
      });
      y = base + altura;
    }
  };

  // ── 36 — AUTORIDADES SANITÁRIAS ──────────────────────────────────────────
  y += 4;
  secao("36. Autoridades sanitárias");
  const autoridades = [1, 2, 3].map((n) => ({
    nome: registro[`autoridade${n}Nome`],
    masp: registro[`autoridade${n}Masp`],
    funcao: registro[`autoridade${n}Funcao`],
  }));
  const identificacaoAutoridade = (a) =>
    [a.masp ? `MASP: ${a.masp}` : "", a.funcao || ""]
      .filter(Boolean)
      .join(" · ") || "Autoridade sanitária";

  blocoAssinaturas(
    autoridades.map((a) => ({
      nome: texto(a.nome) || "—",
      identificacao: identificacaoAutoridade(a),
    })),
  );

  // Local e data + assinatura do responsável pelo animal.
  y += 4;
  novaPagina(ALTURA_ASSINATURA + 12);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.6);
  doc.setTextColor(...CINZA_TEXTO);
  doc.text(
    texto(registro.localData) ||
      "Muriaé, _____ de ____________________ de __________",
    MARGEM,
    y + 3,
  );
  y += 12;
  blocoAssinaturas([
    {
      nome: texto(registro.propNome) || "—",
      identificacao: "Responsável pelo animal",
    },
  ]);
  y += 2;

  // ── 37 — RECUSA / AUSÊNCIA DO RESPONSÁVEL ────────────────────────────────
  novaPagina(ALTURA_ASSINATURA + 16);
  secao("37. Recusa / ausência do responsável");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.6);
  doc.setTextColor(...AZUL);
  doc.text(
    "POR MOTIVO DE RECUSA / AUSÊNCIA DO RESPONSÁVEL, ASSINAM AS TESTEMUNHAS:",
    MARGEM,
    y + 2,
  );
  y += 7;

  blocoAssinaturas(
    [1, 2].map((n) => {
      const detalhe = [
        registro[`testemunha${n}Rg`]
          ? `RG: ${registro[`testemunha${n}Rg`]}`
          : "",
        registro[`testemunha${n}Endereco`] || "",
      ]
        .filter(Boolean)
        .join(" · ");
      return {
        nome: texto(registro[`testemunha${n}Nome`]) || "—",
        identificacao: detalhe
          ? `${n}ª testemunha · ${detalhe}`
          : `${n}ª testemunha · RG / endereço`,
      };
    }),
  );

  // ── RODAPÉ: paginação e identificação do questionário ────────────────────
  const total = doc.internal.getNumberOfPages();
  const numero = registro.numero
    ? String(registro.numero).padStart(4, "0")
    : "______";
  for (let p = 1; p <= total; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(...CINZA_LINHA);
    doc.setLineWidth(0.2);
    doc.line(MARGEM, paginaAltura - 16, MARGEM + LARGURA, paginaAltura - 16);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.4);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `PÁGINA ${p}/${total} DO QUESTIONÁRIO/ROTEIRO INVESTIGATIVO Nº ${numero}`,
      MARGEM + LARGURA / 2,
      paginaAltura - 12,
      { align: "center" },
    );
  }

  const nome = String(registro.animalNome || registro.animalId || "ficha")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .toLowerCase()
    .replace(/^-+|-+$/g, "");
  const nomeArquivo = `ficha-grs-${numero !== "______" ? `${numero}-` : ""}${nome || "registro"}.pdf`;
  doc.save(nomeArquivo);
  return doc;
}
