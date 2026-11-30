// Teste direcionado: Regulação › Financeiro por Tipo de Exame.
// Dados FICTÍCIOS criados e removidos pela própria suíte. Requer servidor em localhost:3000.
import fs from "fs";
import { chromium } from "playwright";
import { SignJWT } from "jose";
import { Client } from "pg";
import * as XLSX from "xlsx";

const env = fs.readFileSync(".env.local", "utf8");
const dbUrl = (env.match(/DATABASE_URL\s*=\s*"?([^"\r\n]*)/) || [])[1];
const secret = (env.match(/JWT_SECRET\s*=\s*(.*)/) || [])[1].trim().replace(/^"|"$/g, "");
const BASE = "http://localhost:3000";
const OUT = `${process.env.TEMP}/regulacao-financeiro-tipo-exame`;
fs.mkdirSync(OUT, { recursive: true });
let ok = 0, falhas = 0;
const check = (n, c, x = "") => { c ? ok++ : falhas++; console.log(`  ${c ? "OK  " : "FALHA"} ${n} ${c ? "" : x}`); };

const CPFS = ["77788899900", "88899900011"];
const CNS = ["898001160123460", "898001160123461"];
const TIPO_RM = "ZZ RESSONANCIA MAGNETICA";
const TIPO_TC = "ZZ TOMOGRAFIA COMPUTADORIZADA";
const PROC_RM = "ZZ RM CRANIO FINANCEIRO";
const PROC_TC = "ZZ TC CRANIO FINANCEIRO";
const UBS = "ZZ UBS FINANCEIRO";
const MED = "ZZ MEDICO FINANCEIRO";
const ANO = "2027";

const db = new Client({ connectionString: dbUrl });
await db.connect();
let token, rmId, tcId, ubsId, medId, procRmId, procTcId;

async function limpar() {
  await db.query("DELETE FROM regula_pedidos_exames WHERE pessoa_cpf = ANY($1)", [CPFS]);
  await db.query("DELETE FROM pessoa WHERE cpf = ANY($1)", [CPFS]);
  await db.query("DELETE FROM regula_procedimentos WHERE nome = ANY($1)", [[PROC_RM, PROC_TC]]);
  await db.query("DELETE FROM regula_cotas_financeiras WHERE tipo_exame_id = ANY($1)", [[rmId, tcId].filter(Boolean)]);
  await db.query("DELETE FROM regula_planejamento_cidade WHERE tipo_exame_id = ANY($1)", [[rmId, tcId].filter(Boolean)]);
  await db.query("DELETE FROM regula_tipo_exame WHERE nome = ANY($1)", [[TIPO_RM, TIPO_TC]]);
  await db.query("DELETE FROM regula_ubs WHERE cnes = 'ZZFIN-UBS'");
  await db.query("DELETE FROM regula_medicos WHERE crm = 'ZZ888'");
  if (token) await db.query("DELETE FROM user_sessions WHERE token = $1", [token]);
}

try {
  await limpar();
  for (const [i, cpf] of CPFS.entries()) {
    await db.query(
      "INSERT INTO pessoa (cpf,nome_completo,sexo,data_nascimento,nome_mae,telefone,cns) VALUES ($1,$2,'Masculino','1990-06-10','MAE FICTICIA','32999991111',$3)",
      [cpf, `ZZ PACIENTE FINANCEIRO ${i + 1}`, CNS[i]],
    );
  }
  rmId = (await db.query("INSERT INTO regula_tipo_exame (nome) VALUES ($1) RETURNING id", [TIPO_RM])).rows[0].id;
  tcId = (await db.query("INSERT INTO regula_tipo_exame (nome) VALUES ($1) RETURNING id", [TIPO_TC])).rows[0].id;
  procRmId = (await db.query("INSERT INTO regula_procedimentos (tipo_exame_id,nome,valor) VALUES ($1,$2,400.00) RETURNING id", [rmId, PROC_RM])).rows[0].id;
  procTcId = (await db.query("INSERT INTO regula_procedimentos (tipo_exame_id,nome,valor) VALUES ($1,$2,150.00) RETURNING id", [tcId, PROC_TC])).rows[0].id;
  ubsId = (await db.query("INSERT INTO regula_ubs (cnes,nome) VALUES ('ZZFIN-UBS',$1) RETURNING id", [UBS])).rows[0].id;
  medId = (await db.query("INSERT INTO regula_medicos (crm,uf_crm,nome,especialidade) VALUES ('ZZ888','MG',$1,'RADIOLOGIA') RETURNING id", [MED])).rows[0].id;
  // Tetos independentes por categoria.
  await db.query(
    "INSERT INTO regula_cotas_financeiras (tipo_exame_id,tipo_cota,mes,ano,valor_teto) VALUES ($1,'SUS','04',$3,10000.00),($2,'SUS','04',$3,5000.00),($2,$4,'04',$3,5000.00)",
    [rmId, tcId, ANO, TIPO_TC],
  );
} catch (e) { console.log("setup falhou:", e.message); await limpar(); await db.end(); process.exit(1); }

const admin = (await db.query("SELECT id FROM users WHERE login='admin.sistema'")).rows[0];
token = await new SignJWT({ userId: admin.id, nome: "Admin", primeiroAcesso: false }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("2h").sign(new TextEncoder().encode(secret));
await db.query("INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '2 hours',now())", [admin.id, token]);

// Pedidos: 2 de RM (400 cada) e 1 de TC (150), liberados em 04/2027.
async function criarPedido({ cpf, cns, procId, tipoCota, valor, competencia, status }) {
  const r = await db.query(
    `INSERT INTO regula_pedidos_exames
      (pessoa_cpf,cns_paciente,procedimento_id,ubs_responsavel_id,medico_solicitante_id,classificacao_risco,
       tipo_cota,status,motivo_liberacao,data_solicitacao,data_liberacao,competencia_cota,valor)
     VALUES ($1,$2,$3,$4,$5,'Amarelo',$6,$7,'Autorizado',$8,$9,$10,$11) RETURNING id`,
    [cpf, cns, procId, ubsId, medId, tipoCota, status, `${ANO}-04-05`, `${ANO}-04-10`, competencia, valor],
  );
  return r.rows[0].id;
}

const browser = await chromium.launch();
try {
  await criarPedido({ cpf: CPFS[0], cns: CNS[0], procId: procRmId, tipoCota: "SUS", valor: "400.00", competencia: `${ANO}-04`, status: "Liberado" });
  await criarPedido({ cpf: CPFS[1], cns: CNS[1], procId: procRmId, tipoCota: "SUS", valor: "500.00", competencia: `${ANO}-04`, status: "Liberado" });
  await criarPedido({ cpf: CPFS[0], cns: CNS[0], procId: procTcId, tipoCota: "SUS", valor: "150.00", competencia: `${ANO}-04`, status: "Liberado" });
  // Aguardando: não consome.
  await criarPedido({ cpf: CPFS[1], cns: CNS[1], procId: procTcId, tipoCota: "SUS", valor: "999.00", competencia: `${ANO}-04`, status: "Aguardando" });

  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  await page.context().addCookies([{ name: "session_token", value: token, url: BASE }]);

  const resumo = async () =>
    page.evaluate(() => {
      const out = {};
      document.querySelectorAll("strong").forEach(() => {});
      const barra = document.querySelector('[class*="summaryBar"]');
      if (!barra) return out;
      barra.querySelectorAll('[class*="summaryStat"]').forEach((s) => {
        const l = s.querySelector('[class*="summaryLabel"]');
        const v = s.querySelector("strong");
        if (l && v) out[l.textContent.trim()] = v.textContent.trim();
      });
      return out;
    });

  await page.goto(`${BASE}/regulacao?tab=FINANCEIRO`, { waitUntil: "networkidle" });

  // 1. Dropdown
  const select = page.locator('select').first();
  const opcoes = await select.locator("option").allTextContents();
  check("dropdown Tipo de Exame com opção inicial", opcoes[0] === "Selecione o tipo de exame", JSON.stringify(opcoes.slice(0, 3)));
  check("dropdown lista categorias de regula_tipo_exame", opcoes.includes(TIPO_RM) && opcoes.includes(TIPO_TC), JSON.stringify(opcoes));
  const valorOpcao = await select.locator(`option:has-text("${TIPO_RM}")`).getAttribute("value");
  check("opção usa o id real da categoria", Number(valorOpcao) === rmId, String(valorOpcao));
  check("sem categoria: aviso no lugar dos indicadores",
    /Selecione o tipo de exame/.test(await page.innerText("body")) && Object.keys(await resumo()).length === 0);

  await page.selectOption('select >> nth=0', String(rmId));
  await page.locator('select >> nth=1').selectOption("04");
  await page.locator('select >> nth=2').selectOption(ANO);
  await page.waitForTimeout(1200);

  // 2. Ressonância
  let r = await resumo();
  const orcamentoRm = r[`${TIPO_RM} · Orçamento`];
  check("Ressonância: orçamento próprio R$ 10.000,00", orcamentoRm === "R$ 10.000,00", JSON.stringify(r));
  check("Ressonância: utilizado R$ 900,00 (400 + 500)", r["Valor Utilizado"] === "R$ 900,00", JSON.stringify(r));
  check("Ressonância: saldo R$ 9.100,00", r["Saldo Disponível"] === "R$ 9.100,00", JSON.stringify(r));
  check("Ressonância: 2 pedidos liberados", r["Pedidos Liberados"] === "2", JSON.stringify(r));

  // 3. Tomografia (troca sem recarregar a página)
  const urlAntes = page.url();
  await page.selectOption('select >> nth=0', String(tcId));
  await page.waitForTimeout(1200);
  r = await resumo();
  check("troca de categoria sem recarregar a página", page.url() === urlAntes);
  check("Tomografia: orçamento próprio R$ 5.000,00", r[`${TIPO_TC} · Orçamento`] === "R$ 5.000,00", JSON.stringify(r));
  check("Tomografia: utilizado R$ 150,00 (Aguardando não conta)", r["Valor Utilizado"] === "R$ 150,00", JSON.stringify(r));
  check("Tomografia: 1 pedido liberado", r["Pedidos Liberados"] === "1", JSON.stringify(r));

  // 4/5. Independência entre categorias
  check("orçamentos independentes por categoria", orcamentoRm === "R$ 10.000,00" && r[`${TIPO_TC} · Orçamento`] === "R$ 5.000,00");

  // 6. Planejamento dos 12 meses e salvamento independente
  const tabela = async () =>
    page.evaluate(() => {
      const t = document.querySelector('[class*="cotasTable"]');
      if (!t) return null;
      return {
        meses: [...t.querySelectorAll("thead th")].map((th) => th.textContent.trim()),
        linhas: [...t.querySelectorAll("tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map((td) => (td.querySelector("input") ? td.querySelector("input").value : td.textContent.trim()))),
      };
    });
  const t0 = await tabela();
  check("tabela mantém os 12 meses", t0 && t0.meses.length === 14 && t0.meses[12] === "Dez" && t0.meses[13] === "TOTAL", JSON.stringify(t0?.meses));
  check("mensagem quando a categoria não tem planejamento",
    /Nenhum planejamento cadastrado para .* em 2027/.test(await page.innerText("body")));

  const primeiroInput = page.locator('[class*="cotasTable"] tbody tr').first().locator("input").first();
  await primeiroInput.fill("1234.56");
  await primeiroInput.blur();
  await page.waitForTimeout(1200);
  const gravado = (await db.query(
    "SELECT cidade, mes, valor::text FROM regula_planejamento_cidade WHERE tipo_exame_id=$1 AND ano=$2",
    [tcId, ANO],
  )).rows;
  check("planejamento gravado na categoria Tomografia", gravado.length === 1 && Number(gravado[0].valor) === 1234.56 && gravado[0].mes === "01", JSON.stringify(gravado));
  const outraCategoria = (await db.query(
    "SELECT count(*)::int n FROM regula_planejamento_cidade WHERE tipo_exame_id=$1 AND ano=$2",
    [rmId, ANO],
  )).rows[0].n;
  check("salvar em Tomografia não cria valor em Ressonância", outraCategoria === 0, String(outraCategoria));

  await page.selectOption('select >> nth=0', String(rmId));
  await page.waitForTimeout(1200);
  const t1 = await tabela();
  check("Ressonância continua sem planejamento (valores não misturados)", t1.linhas.every((l) => l.slice(1, 13).every((v) => v === "")));

  const inputRm = page.locator('[class*="cotasTable"] tbody tr').first().locator("input").nth(3);
  await inputRm.fill("800");
  await inputRm.blur();
  await page.waitForTimeout(1200);
  const rmGravado = (await db.query(
    "SELECT mes, valor::text FROM regula_planejamento_cidade WHERE tipo_exame_id=$1 AND ano=$2",
    [rmId, ANO],
  )).rows;
  const tcDepois = (await db.query(
    "SELECT mes, valor::text FROM regula_planejamento_cidade WHERE tipo_exame_id=$1 AND ano=$2",
    [tcId, ANO],
  )).rows;
  check("planejamento independente por categoria e mês",
    rmGravado.length === 1 && rmGravado[0].mes === "04" && Number(rmGravado[0].valor) === 800 &&
    tcDepois.length === 1 && Number(tcDepois[0].valor) === 1234.56,
    JSON.stringify({ rmGravado, tcDepois }));

  // 7. Pedidos importados pelo Excel entram no consumo da categoria
  const COLUNAS = ["Data Solicitação", "Paciente", "CNS", "Nome do Exame", "Procedimento", "Classificação Risco", "Tipo Cota", "UBS Responsável", "Médico Solicitante", "Local Encaminhamento", "Médico Responsável", "Status", "Status comunicação", "Data Comunicação", "Observação", "Motivo liberação", "Data Liberacao", "Valor", "Municipio Origem", "Data Faturado", "Mes", "Ano"];
  const planilha = XLSX.utils.aoa_to_sheet([
    COLUNAS,
    [`06/04/${ANO}`, "ZZ PACIENTE FINANCEIRO 1", CNS[0], TIPO_TC, PROC_TC, "Amarelo", TIPO_TC, UBS, MED, "HSP", MED, "Liberado", "Avisado", `12/04/${ANO}`, "Importado", "Autorizado", `10/04/${ANO}`, "250,00", "", "", "4", ANO],
  ]);
  const livro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(livro, planilha, "Pedidos");
  const arquivo = `${OUT}/pedidos-financeiro.xlsx`;
  XLSX.writeFile(livro, arquivo);

  await page.goto(`${BASE}/regulacao?tab=LISTA_ESPERA`, { waitUntil: "networkidle" });
  await page.click('button:has-text("Importar Excel")');
  await page.setInputFiles('input[type="file"]', arquivo);
  await page.waitForSelector("text=Total de linhas", { timeout: 60000 });
  await page.click('button:has-text("Confirmar importação")');
  await page.waitForSelector("text=Importação concluída", { timeout: 120000 });
  await page.keyboard.press("Escape");

  await page.goto(`${BASE}/regulacao?tab=FINANCEIRO`, { waitUntil: "networkidle" });
  await page.selectOption('select >> nth=0', String(tcId));
  await page.locator('select >> nth=1').selectOption("04");
  await page.locator('select >> nth=2').selectOption(ANO);
  await page.waitForTimeout(1500);
  r = await resumo();
  check("pedido importado entra no consumo da categoria (150 + 250)",
    r["Valor Utilizado"] === "R$ 400,00" && r["Pedidos Liberados"] === "2", JSON.stringify(r));

  // 8. Pedido liberado manualmente (mesma gravação do fluxo de liberação)
  const manualId = await criarPedido({ cpf: CPFS[1], cns: CNS[1], procId: procTcId, tipoCota: "SUS", valor: "150.00", competencia: `${ANO}-04`, status: "Aguardando" });
  await db.query(
    "UPDATE regula_pedidos_exames SET status='Liberado', tipo_cota='SUS', data_liberacao=$2, competencia_cota=$3 WHERE id=$1",
    [manualId, `${ANO}-04-20`, `${ANO}-04`],
  );
  await page.reload({ waitUntil: "networkidle" });
  await page.selectOption('select >> nth=0', String(tcId));
  await page.locator('select >> nth=1').selectOption("04");
  await page.locator('select >> nth=2').selectOption(ANO);
  await page.waitForTimeout(1500);
  r = await resumo();
  check("liberação manual soma no consumo (400 + 150)",
    r["Valor Utilizado"] === "R$ 550,00" && r["Pedidos Liberados"] === "3", JSON.stringify(r));
  const rmAinda = await (async () => {
    await page.selectOption('select >> nth=0', String(rmId));
    await page.waitForTimeout(1200);
    return resumo();
  })();
  check("liberação de Tomografia não altera Ressonância",
    rmAinda["Valor Utilizado"] === "R$ 900,00" && rmAinda["Saldo Disponível"] === "R$ 9.100,00", JSON.stringify(rmAinda));

  // 9. Competência financeira
  await page.selectOption('select >> nth=0', String(tcId));
  await page.locator('select >> nth=1').selectOption("05");
  await page.waitForTimeout(1200);
  r = await resumo();
  check("competência 05/2027 não herda o consumo de 04/2027",
    r["Valor Utilizado"] === "R$ 0,00" && r["Pedidos Liberados"] === "0", JSON.stringify(r));

  // 10. Responsividade
  for (const [w, h] of [[1280, 720], [1366, 768]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.locator('select >> nth=1').selectOption("04");
    await page.waitForTimeout(900);
    const g = await page.evaluate(() => {
      const t = document.querySelector('[class*="cotasTable"]');
      const c = document.querySelector('[class*="tableResponsive"]');
      return {
        scrollPagina: document.documentElement.scrollWidth > innerWidth,
        tabelaCabe: t && c ? t.getBoundingClientRect().width <= c.getBoundingClientRect().width + 1 : false,
      };
    });
    check(`${w}x${h}: tabela cabe no container sem rolagem da página`, !g.scrollPagina && g.tabelaCabe, JSON.stringify(g));
    await page.screenshot({ path: `${OUT}/financeiro-${w}x${h}.png`, fullPage: false });
  }
} catch (e) {
  falhas++;
  console.log("  FALHA exceção:", e.message);
} finally {
  await browser.close();
  await limpar();
  await db.end();
  console.log(`\n${ok} OK / ${falhas} FALHA`);
  process.exit(falhas ? 1 : 0);
}
