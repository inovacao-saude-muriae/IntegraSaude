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
import {
  numeroCampoGrs,
  numeroQuestaoGrs,
  numeroAssinaturaGrs,
  REFERENCIAS_GRS,
} from "./fichaGrsNumeracao";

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

  // Respiro padrão entre a barra azul do título da seção e o bloco de
  // assinaturas (mm) — usado nas seções 36 e 37.
  const RESPIRO_ASSINATURAS = 8;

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
  // Respiro interno uniforme em TODAS as células (≈2 mm acima do rótulo,
  // ≈1,7 mm entre rótulo e valor e ≈2,5 mm abaixo do valor), com altura
  // calculada pelo conteúdo e divisória afastada do texto.
  const ESP_ACIMA_ROTULO = 2.2;
  const ESP_ROTULO_VALOR = 1.8;
  const ESP_ABAIXO_VALOR = 2.6;

  const linha = (campos) => {
    const colunas = campos.filter(Boolean);
    if (!colunas.length) return;
    const larguraCol = LARGURA / colunas.length;

    const preparar = (c, indice) => {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.4);
      const rotulo = [].concat(
        doc.splitTextToSize(texto(c.rotulo).toUpperCase(), larguraCol - 4),
      );
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.4);
      const v = [].concat(doc.splitTextToSize(valor(c.valor), larguraCol - 4));
      return { rotulo, v, x: MARGEM + indice * larguraCol };
    };

    const cols = colunas.map((c, i) => preparar(c, i));

    // A linha inteira cresce junto com a célula mais alta (endereço, etc.).
    const alturaRotulo = Math.max(...cols.map((c) => c.rotulo.length)) * 2.8;
    const alturaValor = Math.max(...cols.map((c) => c.v.length)) * 3.7;
    const altura =
      ESP_ACIMA_ROTULO +
      alturaRotulo +
      ESP_ROTULO_VALOR +
      alturaValor +
      ESP_ABAIXO_VALOR;

    novaPagina(altura + 2);

    // Divisória superior (exceto na primeira linha, logo após a seção).
    const topo = y;
    if (topo > MARGEM + 1) {
      doc.setDrawColor(...CINZA_LINHA);
      doc.setLineWidth(0.15);
      doc.line(MARGEM, topo, MARGEM + LARGURA, topo);
    }

    cols.forEach((c) => {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.4);
      doc.setTextColor(...CINZA_ROTULO);
      doc.text(c.rotulo, c.x, topo + ESP_ACIMA_ROTULO + 2.4);

      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.4);
      doc.setTextColor(...CINZA_TEXTO);
      doc.text(
        c.v,
        c.x,
        topo + ESP_ACIMA_ROTULO + alturaRotulo + ESP_ROTULO_VALOR + 2.6,
      );
    });

    y = topo + altura;

    doc.setDrawColor(...CINZA_LINHA);
    doc.setLineWidth(0.15);
    doc.line(MARGEM, y, MARGEM + LARGURA, y);
  };

  // Pergunta numerada (mantém a numeração original) com a resposta e os
  // complementares SEMPRE abaixo e alinhados à esquerda — nunca no canto
  // direito da página e nunca em tabela de duas colunas.
  const RECUO_COMPLEMENTO = 3;

  // Linha de complementar: rótulo discreto + valor regular, com quebra
  // automática dentro da largura útil.
  const complementar = (rotulo, valor) => {
    const conteudo = texto(valor);
    if (!conteudo) return;

    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.4);
    const rotuloLinhas = [].concat(
      doc.splitTextToSize(`${texto(rotulo)}:`, LARGURA - RECUO_COMPLEMENTO),
    );
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    const valorLinhas = [].concat(
      doc.splitTextToSize(conteudo, LARGURA - RECUO_COMPLEMENTO),
    );

    const altura = rotuloLinhas.length * 3.2 + valorLinhas.length * 3.6 + 2.4;
    novaPagina(altura);

    let yTexto = y + 3.2;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.4);
    doc.setTextColor(...CINZA_ROTULO);
    rotuloLinhas.forEach((l) => {
      doc.text(l, MARGEM + RECUO_COMPLEMENTO, yTexto);
      yTexto += 3.2;
    });

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...CINZA_TEXTO);
    valorLinhas.forEach((l) => {
      doc.text(l, MARGEM + RECUO_COMPLEMENTO, yTexto);
      yTexto += 3.6;
    });

    y += altura;
  };

  // Pergunta em negrito, resposta logo abaixo e complementares em seguida.
  const pergunta = (numero, enunciado, resposta, complementares = []) => {
    const itens = (Array.isArray(complementares) ? complementares : []).filter(
      (c) => c && texto(c.valor),
    );
    const respostaTexto = texto(resposta);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.2);
    const linhasPergunta = [].concat(
      doc.splitTextToSize(
        numero ? `${numero}. ${enunciado}` : enunciado,
        LARGURA,
      ),
    );
    const alturaPergunta = linhasPergunta.length * 3.6;
    const alturaResposta = respostaTexto ? 4.6 : 0;

    // Bloco medido antes de desenhar: pergunta, resposta e complementares
    // permanecem na mesma página sempre que couberem juntos.
    const alturaComplementares = itens.reduce((total, item) => {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.4);
      const r = [].concat(
        doc.splitTextToSize(
          `${texto(item.rotulo)}:`,
          LARGURA - RECUO_COMPLEMENTO,
        ),
      ).length;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      const v = [].concat(
        doc.splitTextToSize(texto(item.valor), LARGURA - RECUO_COMPLEMENTO),
      ).length;
      return total + r * 3.2 + v * 3.6 + 2.4;
    }, 0);

    novaPagina(
      Math.min(
        alturaPergunta + alturaResposta + alturaComplementares + 5,
        limiteY() - MARGEM,
      ),
    );

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.2);
    doc.setTextColor(...AZUL);
    doc.text(linhasPergunta, MARGEM, y + 3);
    y += alturaPergunta;

    if (respostaTexto) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.4);
      doc.setTextColor(...CINZA_TEXTO);
      doc.text(respostaTexto, MARGEM + RECUO_COMPLEMENTO, y + 4);
      y += alturaResposta;
    }

    itens.forEach((item) => complementar(item.rotulo, item.valor));

    y += 3;
  };

  // ── 01-03 ────────────────────────────────────────────────────────────────
  secao("Identificação da investigação");
  linha([
    { rotulo: `${numeroCampoGrs("srsGrs")}. SRS/GRS`, valor: registro.srsGrs },
    {
      rotulo: `${numeroCampoGrs("municipio")}. Município`,
      valor: registro.municipio,
    },
    {
      rotulo: `${numeroCampoGrs("dataInvestigacao")}. Data da investigação`,
      valor: dataBR(registro.dataInvestigacao),
    },
  ]);

  // ── 04-12 ────────────────────────────────────────────────────────────────
  secao("Dados do proprietário ou responsável pelo animal");
  linha([
    { rotulo: `${numeroCampoGrs("propNome")}. Nome`, valor: registro.propNome },
  ]);
  linha([
    {
      rotulo: `${numeroCampoGrs("propNaturalidade")}. Naturalidade`,
      valor: registro.propNaturalidade,
    },
    { rotulo: `${numeroCampoGrs("propRg")}. RG`, valor: registro.propRg },
    { rotulo: `${numeroCampoGrs("propCpf")}. CPF`, valor: registro.propCpf },
  ]);
  linha([
    {
      rotulo: `${numeroCampoGrs("propProfissao")}. Profissão`,
      valor: registro.propProfissao,
    },
    {
      rotulo: `${numeroCampoGrs("propTelefone")}. Fone`,
      valor: registro.propTelefone,
    },
    { rotulo: `${numeroCampoGrs("propCep")}. CEP`, valor: registro.propCep },
  ]);
  linha([
    {
      rotulo: `${numeroCampoGrs("propEndereco")}. Endereço (av., rua, nº, bairro)`,
      valor: registro.propEndereco,
    },
    {
      rotulo: `${numeroCampoGrs("propMunicipio")}. Município`,
      valor: registro.propMunicipio,
    },
  ]);

  // ── 13-18 ────────────────────────────────────────────────────────────────
  secao("Dados do animal");
  linha([
    {
      rotulo: `${numeroCampoGrs("animalNome")}. Nome`,
      valor: registro.animalNome,
    },
    {
      rotulo: `${numeroCampoGrs("animalSexo")}. Sexo`,
      valor: registro.animalSexo,
    },
    {
      rotulo: `${numeroCampoGrs("animalPelagem")}. Cor da pelagem`,
      valor: registro.animalPelagem,
    },
  ]);
  linha([
    {
      rotulo: `${numeroCampoGrs("animalPorte")}. Porte`,
      valor: registro.animalPorte,
    },
    {
      rotulo: `${numeroCampoGrs("animalIdade")}. Idade`,
      valor: registro.animalIdade,
    },
    {
      rotulo: `${numeroCampoGrs("animalRaca")}. Raça`,
      valor: registro.animalRaca,
    },
  ]);

  // ── QUESTIONÁRIO ─────────────────────────────────────────────────────────
  secao("Questionário investigativo");

  pergunta(
    numeroQuestaoGrs("municipioOrigem"),
    "Município de origem do animal",
    valor(registro.municipioOrigem),
  );
  pergunta(
    numeroQuestaoGrs("qtdCaes"),
    "Quantos cães existem no local?",
    registro.qtdCaes !== null && registro.qtdCaes !== undefined
      ? String(registro.qtdCaes)
      : "—",
  );
  pergunta(
    numeroQuestaoGrs("deslocouOutraArea"),
    "O animal ou sua genitora se deslocou para outra área nos últimos 2 anos?",
    simNao(registro.deslocouOutraArea),
    registro.deslocouOutraArea === "Sim"
      ? [
          { rotulo: "Para onde", valor: registro.deslocouParaOnde },
          { rotulo: "Há quanto tempo", valor: registro.deslocouHaQuantoTempo },
        ]
      : [],
  );
  pergunta(
    numeroQuestaoGrs("vacinado"),
    `O animal está vacinado contra Leishmaniose? Se sim, responder à questão ${REFERENCIAS_GRS.comprovanteVacina}.`,
    simNao(registro.vacinado),
  );
  pergunta(
    numeroQuestaoGrs("comprovanteVacina"),
    "Existe comprovante (carteira de vacinação) do animal vacinado? Se sim, possui assinatura de médico veterinário?",
    simNao(registro.comprovanteVacina),
    registro.comprovanteVacina === "Sim"
      ? [
          {
            rotulo: "Assinatura de médico veterinário",
            valor: registro.assinaturaVet,
          },
          { rotulo: "Nome do profissional", valor: registro.vetNome },
          {
            rotulo: "CRMV (UF)",
            valor: registro.vetCrmvEstado || registro.vetCrmv,
          },
          { rotulo: "Nº do registro no CRMV", valor: registro.vetCrmvNumero },
        ]
      : [],
  );

  // 27 — avaliação clínica: cada informação em linha própria, sem colunas.
  pergunta(
    numeroQuestaoGrs("sinaisClinicos"),
    "O animal apresenta sinais clínicos da doença? Se sim, marcar os itens abaixo.",
    simNao(registro.sinaisClinicos),
    registro.sinaisClinicos === "Sim"
      ? [
          {
            rotulo:
              "Sinais clínicos observados — Lesões cutâneas (alopecia, despigmentação, descamação, eczema, dermatites, úlceras, hiperqueratose)",
            valor: simNao(registro.lesoesCutaneas),
          },
          { rotulo: "Onicogrifose", valor: simNao(registro.onicogrifose) },
          { rotulo: "Lesões oculares", valor: simNao(registro.lesoesOculares) },
          {
            rotulo: "Estado nutricional satisfatório",
            valor: simNao(registro.estadoNutricional),
          },
          {
            rotulo: "Condições nutricionais do animal",
            valor:
              registro.estadoNutricional === "Não"
                ? registro.estadoNutricionalDesc
                : "",
          },
          {
            rotulo: "Existem outros achados clínicos",
            valor: simNao(registro.outrosAchados),
          },
          {
            rotulo: "Descrição dos outros achados",
            valor: registro.outrosAchadosDesc,
          },
        ]
      : [],
  );

  pergunta(
    numeroQuestaoGrs("emTratamento"),
    "O animal está em tratamento? Se sim, especificar o médico veterinário responsável e seu registro no CRMV, local do tratamento e medicamento utilizado.",
    simNao(registro.emTratamento),
    registro.emTratamento === "Sim"
      ? [
          { rotulo: "Médico veterinário", valor: registro.tratVeterinario },
          { rotulo: "CRMV (UF)", valor: registro.tratCrmv },
          { rotulo: "Nº do registro no CRMV", valor: registro.tratCrmvNumero },
          {
            rotulo: "Local e endereço do atendimento",
            valor: registro.tratLocal,
          },
          {
            rotulo: "Medicamento e posologia",
            valor: registro.tratMedicamento,
          },
        ]
      : [],
  );
  pergunta(
    numeroQuestaoGrs("laudoExames"),
    "Existe algum laudo clínico (médico veterinário) ou exames que comprovem o diagnóstico de LV do animal suspeito? Se sim, solicitar uma cópia.",
    simNao(registro.laudoExames),
    registro.laudoExames === "Sim"
      ? [{ rotulo: "Providência", valor: "Solicitar uma cópia." }]
      : [],
  );
  pergunta(
    numeroQuestaoGrs("contatoOutros"),
    "O animal suspeito possui contato com outros animais ou com a vizinhança?",
    simNao(registro.contatoOutros),
  );
  pergunta(
    numeroQuestaoGrs("viajouFora"),
    "O animal suspeito viajou ou permaneceu fora do seu ambiente de residência? Se sim, especificar.",
    simNao(registro.viajouFora),
    registro.viajouFora === "Sim"
      ? [{ rotulo: "Especifique", valor: registro.viajouForaDesc }]
      : [],
  );
  pergunta(
    numeroQuestaoGrs("pessoaDoenca"),
    "Alguma pessoa envolvida com o animal declara ser portadora da doença ou apresenta histórico de febre e/ou outra patologia que possa estar associada à doença (esplenomegalia, hepatomegalia)? Se sim, especificar.",
    simNao(registro.pessoaDoenca),
    registro.pessoaDoenca === "Sim"
      ? [{ rotulo: "Especifique", valor: registro.pessoaDoencaDesc }]
      : [],
  );
  pergunta(
    numeroQuestaoGrs("condicoesSanitarias"),
    "O local de residência do animal apresenta condições higiênico-sanitárias satisfatórias e está livre de focos de insalubridade e de condições que promovam ambiente favorável ao desenvolvimento de pragas e vetores? Se não, especificar.",
    simNao(registro.condicoesSanitarias),
    registro.condicoesSanitarias === "Não"
      ? [{ rotulo: "Especifique", valor: registro.condicoesSanitariasDesc }]
      : [],
  );
  pergunta(
    numeroQuestaoGrs("testeTrDpp"),
    "No momento desta investigação o profissional da vigilância em saúde realizou o teste (TR-DPP) no animal suspeito? Se sim, informar o resultado.",
    simNao(registro.testeTrDpp),
    registro.testeTrDpp === "Sim"
      ? [
          {
            rotulo: "Resultado do teste TR-DPP",
            valor: registro.trDppResultado,
          },
        ]
      : [],
  );
  pergunta(
    numeroQuestaoGrs("coleiraRepelente"),
    "O animal foi identificado com coleira repelente contra o vetor da Leishmaniose Visceral?",
    simNao(registro.coleiraRepelente),
  );

  // ── ASSINATURAS (padrão dos Termos do CCZ) ───────────────────────────────
  // Linha fina com espaço real para assinatura manual, nome centralizado
  // abaixo e identificação (função/MASP/RG/endereço) abaixo do nome.
  const LARGURA_ASSINATURA = (LARGURA - 20) / 2;
  const xColunas = [MARGEM, MARGEM + LARGURA_ASSINATURA + 20];

  // Espaço livre acima da linha (para assinar) e distância linha → nome.
  const ESPACO_ASSINATURA = 30;
  const NOME_APOS_LINHA = 5;

  // Altura (mm) de uma assinatura: espaço de assinatura, linha, nome e
  // identificação, medidos com a fonte e a largura reais.
  const alturaAssinatura = (largura, item = {}) => {
    const limite = largura - 2;
    let altura = ESPACO_ASSINATURA + NOME_APOS_LINHA;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    const nome = texto(item.nome);
    altura += nome
      ? [].concat(doc.splitTextToSize(nome, limite)).length * 3.6
      : 3.6;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    const identificacao = texto(item.identificacao);
    if (identificacao) {
      altura +=
        [].concat(doc.splitTextToSize(identificacao, limite)).length * 3.2;
    }
    return altura;
  };

  // Desenha uma assinatura: o `topo` é o início do espaço livre; a linha fica
  // ESPACO_ASSINATURA abaixo dele.
  const desenharAssinatura = (x, topo, largura, item = {}) => {
    const centro = x + largura / 2;
    const limite = largura - 2;
    const linhaY = topo + ESPACO_ASSINATURA;

    doc.setDrawColor(120, 130, 145);
    doc.setLineWidth(0.3);
    doc.line(x, linhaY, x + largura, linhaY);

    let textoY = linhaY + NOME_APOS_LINHA;
    const nome = texto(item.nome);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    if (nome) {
      doc.setTextColor(...AZUL);
      [].concat(doc.splitTextToSize(nome, limite)).forEach((l) => {
        doc.text(l, centro, textoY, { align: "center" });
        textoY += 3.6;
      });
    } else {
      textoY += 3.6;
    }

    const identificacao = texto(item.identificacao);
    if (identificacao) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(...CINZA_ROTULO);
      [].concat(doc.splitTextToSize(identificacao, limite)).forEach((l) => {
        doc.text(l, centro, textoY, { align: "center" });
        textoY += 3.2;
      });
    }
  };

  // Altura de uma linha de assinaturas = a da mais alta do par.
  const alturaLinha = (itens) =>
    Math.max(
      ...itens
        .filter(Boolean)
        .map((it) => alturaAssinatura(LARGURA_ASSINATURA, it)),
    );

  // Uma linha de assinaturas lado a lado; `topo` opcional (grade de 2×2).
  const desenharLinha = (itens, topo = y) => {
    const lista = itens.filter(Boolean);
    if (!lista.length) return topo;
    lista.forEach((item, coluna) => {
      desenharAssinatura(xColunas[coluna], topo, LARGURA_ASSINATURA, item);
    });
    return topo + alturaLinha(lista);
  };

  // Somente participantes EFETIVAMENTE informados geram assinatura.
  const autoridades = [1, 2, 3]
    .map((n) => {
      const nome = texto(registro[`autoridade${n}Nome`]);
      const masp = texto(registro[`autoridade${n}Masp`]);
      const funcao = texto(registro[`autoridade${n}Funcao`]);
      if (!nome && !masp && !funcao) return null;
      return {
        nome,
        identificacao: [
          funcao || (nome ? "Autoridade sanitária" : ""),
          masp ? `MASP: ${masp}` : "",
        ]
          .filter(Boolean)
          .join(" · "),
      };
    })
    .filter(Boolean);

  // Responsável pelo animal entra na mesma grade, na ordem das autoridades.
  const responsavel = texto(registro.propNome)
    ? {
        nome: texto(registro.propNome),
        identificacao: "Responsável pelo animal",
      }
    : null;
  const assinaturas36 = responsavel
    ? [...autoridades, responsavel]
    : [...autoridades];

  const testemunhas = [1, 2]
    .map((n) => {
      const nome = texto(registro[`testemunha${n}Nome`]);
      const rg = texto(registro[`testemunha${n}Rg`]);
      const endereco = texto(registro[`testemunha${n}Endereco`]);
      if (!nome) return null;
      return {
        nome,
        identificacao: [`${n}ª testemunha`, rg ? `RG: ${rg}` : "", endereco]
          .filter(Boolean)
          .join(" · "),
      };
    })
    .filter(Boolean);

  const localData =
    texto(registro.localData) ||
    "Muriaé, ______ de __________________ de __________.";

  // Agrupa em linhas de duas colunas, preenchendo na ordem recebida.
  const emLinhas = (itens) => {
    const linhas = [];
    for (let i = 0; i < itens.length; i += 2)
      linhas.push(itens.slice(i, i + 2));
    return linhas;
  };

  // Desenha um bloco de assinaturas (cada linha indivisível) e devolve o y.
  const desenharBloco = (itens) => {
    const linhas = emLinhas(itens);
    linhas.forEach((linha, indice) => {
      novaPagina(alturaLinha(linha) + (indice ? ENTRE_LINHAS : 4));
      if (indice) y += ENTRE_LINHAS;
      y = desenharLinha(linha);
    });
    return y;
  };

  const ENTRE_LINHAS = 10;
  const aviso37 =
    "POR MOTIVO DE RECUSA / AUSÊNCIA DO RESPONSÁVEL, ASSINAM AS TESTEMUNHAS:";
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.6);
  const alturaAviso37 =
    [].concat(doc.splitTextToSize(aviso37, LARGURA)).length * 3.4;

  const alturaTitulo36 = 8.5 + RESPIRO_ASSINATURAS;
  const alturaBloco36 = emLinhas(assinaturas36).reduce(
    (total, linha, indice) =>
      total + alturaLinha(linha) + (indice ? ENTRE_LINHAS : 0),
    0,
  );
  const alturaTitulo37 = 8.5 + RESPIRO_ASSINATURAS + alturaAviso37 + 10;
  const alturaBloco37 = testemunhas.length ? alturaLinha(testemunhas) : 0;
  const alturaLocalData = 12;

  const alturaTotal =
    (assinaturas36.length ? alturaTitulo36 + alturaBloco36 + ENTRE_LINHAS : 0) +
    (testemunhas.length ? alturaTitulo37 + alturaBloco37 + ENTRE_LINHAS : 0) +
    alturaLocalData;

  // Mantém o conjunto junto quando cabe numa página.
  novaPagina(Math.min(alturaTotal, limiteY() - MARGEM));

  // ── 36 — AUTORIDADES SANITÁRIAS (+ responsável pelo animal) ──────────────
  if (assinaturas36.length) {
    y += 4;
    secao(`${numeroAssinaturaGrs("autoridades")}. Autoridades sanitárias`);
    y += RESPIRO_ASSINATURAS;
    desenharBloco(assinaturas36);
    y += ENTRE_LINHAS;
  }

  // ── 37 — TESTEMUNHAS (somente quando houver testemunha informada) ────────
  if (testemunhas.length) {
    novaPagina(alturaTitulo37 + alturaBloco37);
    secao(
      `${numeroAssinaturaGrs("testemunhas")}. Recusa / ausência do responsável`,
    );
    y += RESPIRO_ASSINATURAS;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.6);
    doc.setTextColor(...AZUL);
    doc.text(aviso37, MARGEM, y + 2);
    y += alturaAviso37 + 10;
    desenharBloco(testemunhas);
    y += ENTRE_LINHAS;
  }

  // ── LOCAL E DATA (último elemento do documento) ──────────────────────────
  novaPagina(alturaLocalData);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.6);
  doc.setTextColor(...CINZA_TEXTO);
  doc.text(localData, MARGEM, y + 3);
  y += 10;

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
