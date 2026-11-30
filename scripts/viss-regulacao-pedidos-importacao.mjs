// Teste direcionado: Regulação › Pedidos — Importação por Excel.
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
const OUT = `${process.env.TEMP}/regulacao-pedidos-importacao`;
fs.mkdirSync(OUT, { recursive: true });
let ok = 0, falhas = 0;
const check = (n, c, x = "") => { c ? ok++ : falhas++; console.log(`  ${c ? "OK  " : "FALHA"} ${n} ${c ? "" : x}`); };

const CPFS = ["22233344405", "33344455506", "44455566607", "55566677708"];
const CNS = ["898001160123456", "898001160123457", "898001160123458", "898001160123459"];
const TIPO = "ZZ CATEGORIA UM";
const TIPO2 = "ZZ CATEGORIA DOIS";
const PROC = "ZZ RESSONANCIA CATEGORIA UM";
const PROC2 = "ZZ RESSONANCIA CATEGORIA UM CRANIO";
const PROC3 = "ZZ TOMOGRAFIA CATEGORIA DOIS";
const PROC_SUS = "ZZ CONSULTA CATEGORIA SUS";
const UBS = "ZZ UBS TESTE IMPORTACAO";
const MED = "ZZ MEDICO TESTE IMPORTACAO";

const db = new Client({ connectionString: dbUrl });
await db.connect();
let token, tipoId, tipo2Id, susId, ubsId, medId;

async function limpar() {
  await db.query("DELETE FROM regula_pedidos_historicos WHERE pedido_id IN (SELECT id FROM regula_pedidos_exames WHERE pessoa_cpf = ANY($1))", [CPFS]).catch(() => {});
  await db.query("DELETE FROM regula_pedidos_exames WHERE pessoa_cpf = ANY($1)", [CPFS]);
  await db.query("DELETE FROM pessoa_endereco WHERE pessoa_cpf = ANY($1)", [CPFS]);
  await db.query("DELETE FROM pessoa WHERE cpf = ANY($1)", [CPFS]);
  await db.query("DELETE FROM regula_procedimentos WHERE nome = ANY($1)", [[PROC, PROC2, PROC3, PROC_SUS]]);
  await db.query("DELETE FROM regula_tipo_exame WHERE nome = ANY($1)", [[TIPO, TIPO2]]);
  await db.query("DELETE FROM regula_ubs WHERE cnes = 'ZZIMP-UBS'");
  await db.query("DELETE FROM regula_medicos WHERE crm = 'ZZ999'");
  await db.query("DELETE FROM regula_cotas_financeiras WHERE tipo_cota = ANY($1) AND ano IN ('2026','2027')", [[TIPO, TIPO2, "SUS"]]);
  if (token) await db.query("DELETE FROM user_sessions WHERE token = $1", [token]);
}

try {
  await limpar();
  for (const [i, cpf] of CPFS.entries()) {
    await db.query(
      "INSERT INTO pessoa (cpf,nome_completo,sexo,data_nascimento,nome_mae,telefone,cns) VALUES ($1,$2,'Feminino','1985-04-02','MAE FICTICIA','32999990000',$3)",
      [cpf, `ZZ PACIENTE IMPORTACAO ${i + 1}`, CNS[i]],
    );
  }
  tipoId = (await db.query("INSERT INTO regula_tipo_exame (nome) VALUES ($1) RETURNING id", [TIPO])).rows[0].id;
  tipo2Id = (await db.query("INSERT INTO regula_tipo_exame (nome) VALUES ($1) RETURNING id", [TIPO2])).rows[0].id;
  await db.query("INSERT INTO regula_procedimentos (tipo_exame_id,nome,valor) VALUES ($1,$2,250.00),($1,$3,180.00)", [tipoId, PROC, PROC2]);
  await db.query("INSERT INTO regula_procedimentos (tipo_exame_id,nome,valor) VALUES ($1,$2,320.00)", [tipo2Id, PROC3]);
  ubsId = (await db.query("INSERT INTO regula_ubs (cnes,nome) VALUES ('ZZIMP-UBS',$1) RETURNING id", [UBS])).rows[0].id;
  medId = (await db.query("INSERT INTO regula_medicos (crm,uf_crm,nome,especialidade) VALUES ('ZZ999','MG',$1,'RADIOLOGIA') RETURNING id", [MED])).rows[0].id;
  // Cotas por CATEGORIA (Tipo de Exame). SUS existe só em 02/2026 para o teste de divergência.
  await db.query(
    "INSERT INTO regula_cotas_financeiras (tipo_cota,mes,ano,valor_teto) VALUES ($1,'03','2026',10000.00),($1,'04','2026',8000.00),($1,'03','2027',10000.00),($2,'05','2026',6000.00)",
    [TIPO, TIPO2],
  );
  // Categoria SUS: o Financeiro só lista SUS / Credenciamento / OCI.
  susId = (await db.query("SELECT id FROM regula_tipo_exame WHERE upper(btrim(nome))='SUS'")).rows[0]?.id
    ?? (await db.query("INSERT INTO regula_tipo_exame (nome) VALUES ('SUS') RETURNING id")).rows[0].id;
  await db.query("INSERT INTO regula_procedimentos (tipo_exame_id,nome,valor) VALUES ($1,$2,100.00)", [susId, PROC_SUS]);
  await db.query("INSERT INTO regula_cotas_financeiras (tipo_cota,mes,ano,valor_teto) VALUES ('SUS','03','2026',5000.00)");
} catch (e) { console.log("setup falhou:", e.message); await limpar(); await db.end(); process.exit(1); }

const admin = (await db.query("SELECT id FROM users WHERE login='admin.sistema'")).rows[0];
token = await new SignJWT({ userId: admin.id, nome: "Admin", primeiroAcesso: false }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("2h").sign(new TextEncoder().encode(secret));
await db.query("INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '2 hours',now())", [admin.id, token]);

const COLUNAS = ["Data Solicitação", "Paciente", "CNS", "Nome do Exame", "Procedimento", "Classificação Risco", "Tipo Cota", "UBS Responsável", "Médico Solicitante", "Local Encaminhamento", "Médico Responsável", "Status", "Status comunicação", "Data Comunicação", "Observação", "Motivo liberação", "Data Liberacao", "Valor", "Municipio Origem", "Data Faturado", "Mes", "Ano"];
check("planilha com as 22 colunas (Nome do Exame, sem Municipio Pagador)", COLUNAS.length === 22 && COLUNAS.includes("Nome do Exame") && !COLUNAS.includes("Municipio Pagador"));

const linha = (o = {}) => [
  o.dataSolicitacao ?? "15/01/2026", o.paciente ?? "ZZ PACIENTE IMPORTACAO 1", o.cns ?? CNS[0],
  o.exame ?? TIPO, o.procedimento ?? PROC, o.risco ?? "Amarelo", o.cota ?? TIPO, o.ubs ?? UBS,
  o.medicoSolicitante ?? MED, o.local ?? "HSP", o.medicoResponsavel ?? MED,
  o.status ?? "Liberado", o.statusComunicacao ?? "Avisado", o.dataComunicacao ?? "12/02/2026",
  o.observacao ?? "Importado por teste", o.motivo ?? "Autorizado", o.dataLiberacao ?? "10/02/2026",
  o.valor ?? "250,00", o.municipioOrigem ?? "", o.dataFaturado ?? "", o.mes ?? "3", o.ano ?? "2026",
];

function escrever(nome, linhas) {
  const planilha = XLSX.utils.aoa_to_sheet([COLUNAS, ...linhas]);
  const livro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(livro, planilha, "Pedidos");
  const caminho = `${OUT}/${nome}`;
  XLSX.writeFile(livro, caminho);
  return caminho;
}

const arquivoPrincipal = escrever("pedidos-importacao.xlsx", [
  linha({}),                                                                                        // 2 valor = cadastro (250)
  linha({ valor: "300,00", dataSolicitacao: "16/01/2026" }),                                          // 3 valor > cadastro
  linha({ valor: "", dataSolicitacao: "17/01/2026" }),                                                // 4 valor em branco → cadastro
  linha({ cota: "SUS", dataSolicitacao: "18/01/2026" }),                                              // 5 divergência cota × categoria
  linha({ exame: "TOMOGRAFIA COMPUTADORIZADA", dataSolicitacao: "19/01/2026" }),                       // 6 divergência exame × categoria
  linha({ status: "Aguardando", dataSolicitacao: "20/01/2026" }),                                      // 7 aguardando, sem débito
  linha({}),                                                                                          // 8 repetido (igual à linha 2)
  linha({ exame: "SUS", procedimento: PROC_SUS, cota: "SUS", valor: "900,00", dataSolicitacao: "21/01/2026" }), // 9 valor histórico 900
]);

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, acceptDownloads: true });
  await page.context().addCookies([{ name: "session_token", value: token, url: BASE }]);
  await page.goto(`${BASE}/regulacao?tab=LISTA_ESPERA`, { waitUntil: "networkidle" });
  check("botão Importar Excel visível para quem tem a permissão", await page.locator('button:has-text("Importar Excel")').isVisible());

  const resumoMapa = async () =>
    page.evaluate(() => {
      const out = {};
      document.querySelectorAll('[role="dialog"] div').forEach((d) => {
        const s = d.querySelector(":scope > span");
        const v = d.querySelector(":scope > strong");
        if (s && v) out[s.textContent.trim()] = Number(v.textContent.trim());
      });
      return out;
    });

  await page.click('button:has-text("Importar Excel")');
  await page.setInputFiles('input[type="file"]', arquivoPrincipal);
  try { await page.waitForSelector("text=Total de linhas", { timeout: 60000 }); }
  catch (e) { console.log("DEBUG:", (await page.innerText('[role="dialog"]')).slice(0, 500)); throw e; }
  const r0 = await resumoMapa();
  const previa = await page.innerText('[role="dialog"]');
  check("prévia: 8 linhas, 5 válidas", r0["Total de linhas"] === 8 && r0["Válidos"] === 5, JSON.stringify(r0));
  check("prévia: 1 divergência de cota (bloqueada)", r0["Divergência de cota"] === 1, JSON.stringify(r0));
  check("prévia: 1 divergência de exame (bloqueada)", r0["Divergência de exame"] === 1, JSON.stringify(r0));
  check("prévia: 1 inválido e 1 pendente", r0["Inválidos"] === 1 && r0["Pendentes"] === 1, JSON.stringify(r0));
  check("prévia: 2 valores divergentes do cadastro", r0["Valor divergente do cadastro"] === 2, JSON.stringify(r0));
  check("prévia: 4 pedidos consomem cota", r0["Consomem cota"] === 4, JSON.stringify(r0));
  const colunas = await page.evaluate(() =>
    [...document.querySelectorAll('[role="dialog"] table thead th')].map((t) => t.textContent.trim()),
  );
  check("prévia mostra colunas de valor planilha, cadastro e diferença",
    colunas.includes("Valor planilha") && colunas.includes("Valor cadastro") && colunas.includes("Diferença"),
    JSON.stringify(colunas));
  const linhaValor = await page.evaluate(() => {
    const tr = [...document.querySelectorAll('[role="dialog"] tbody tr')].find((r) => r.textContent.includes("300,00"));
    return tr ? [...tr.querySelectorAll("td")].map((td) => td.textContent.trim()) : null;
  });
  check("linha com 300,00 mostra cadastro 250,00 e diferença 50,00",
    !!linhaValor && linhaValor.includes("R$ 300,00") && linhaValor.includes("R$ 250,00") && linhaValor.includes("R$ 50,00"),
    JSON.stringify(linhaValor));

  const [dl] = await Promise.all([page.waitForEvent("download"), page.click('button:has-text("Relatório de inconsistências")')]);
  const arqInc = `${OUT}/${dl.suggestedFilename()}`; await dl.saveAs(arqInc);
  const inc = XLSX.utils.sheet_to_json(XLSX.readFile ? XLSX.readFile(arqInc).Sheets.Inconsistencias : XLSX.read(fs.readFileSync(arqInc)).Sheets.Inconsistencias);
  check("relatório de inconsistências com linha e motivo", inc.length === 3 && inc.every((r) => r.Linha && r.Motivo !== "—"), JSON.stringify(inc).slice(0, 300));

  await page.click('button:has-text("Confirmar importação")');
  try { await page.waitForSelector("text=Importação concluída", { timeout: 120000 }); }
  catch (e) { console.log("DEBUG2:", await page.evaluate(() => { const e = document.querySelector('[role="alert"]'); const t = e ? e.textContent : "sem alerta"; const i = t.indexOf("Argument"); return i >= 0 ? t.slice(i, i + 500) : t.slice(-300); })); throw e; }
  check("resultado: 5 pedidos criados", /5 pedido\(s\) criado\(s\)/.test(await page.innerText('[role="dialog"]')));
  await page.keyboard.press("Escape");

  const pedidos = (await db.query(
    "SELECT status, competencia_cota, tipo_cota, valor, data_solicitacao FROM regula_pedidos_exames WHERE pessoa_cpf = ANY($1) ORDER BY id",
    [CPFS],
  )).rows;
  check("5 pedidos gravados", pedidos.length === 5, String(pedidos.length));
  const porData = (d) => pedidos.find((p) => p.data_solicitacao.toISOString().slice(0, 10) === d);
  check("valor igual ao cadastro preservado (250,00)", Number(porData("2026-01-15").valor) === 250, JSON.stringify(porData("2026-01-15")));
  check("valor da planilha prevalece sobre o cadastro (300,00)", Number(porData("2026-01-16").valor) === 300, JSON.stringify(porData("2026-01-16")));
  check("valor em branco usa o cadastro (250,00)", Number(porData("2026-01-17").valor) === 250, JSON.stringify(porData("2026-01-17")));
  check("preço do procedimento não foi alterado", Number((await db.query("SELECT valor FROM regula_procedimentos WHERE id=(SELECT id FROM regula_procedimentos WHERE nome=$1)", [PROC])).rows[0].valor) === 250);
  check("competência vem de Mes/Ano (2026-03)", pedidos.every((p) => p.competencia_cota === "2026-03"), JSON.stringify(pedidos.map((p) => p.competencia_cota)));
  check("cota pela categoria do procedimento",
    pedidos.filter((p) => p.tipo_cota === TIPO).length === 4 &&
    pedidos.filter((p) => p.tipo_cota === "SUS").length === 1,
    JSON.stringify(pedidos.map((p) => p.tipo_cota)));

  const debito = (await db.query(
    "SELECT COALESCE(SUM(COALESCE(p.valor, pr.valor)),0)::text AS total FROM regula_pedidos_exames p JOIN regula_procedimentos pr ON pr.id=p.procedimento_id WHERE p.pessoa_cpf = ANY($1) AND p.status='Liberado' AND p.competencia_cota='2026-03' AND p.tipo_cota=$2",
    [CPFS, TIPO],
  )).rows[0].total;
  check("débito 03/2026 = R$ 800,00 (250 + 300 + 250)", Number(debito) === 800, debito);
  const aguardando = (await db.query(
    "SELECT count(*)::int AS n FROM regula_pedidos_exames WHERE pessoa_cpf = ANY($1) AND status='Aguardando' AND competencia_cota='2026-03' AND tipo_cota=$2",
    [CPFS, TIPO],
  )).rows[0].n;
  check("pedido Aguardando existe e não entra no débito", aguardando === 1 && Number(debito) === 800, String(aguardando));

  // Reimportação: nada novo, nenhum débito novo.
  await page.click('button:has-text("Importar Excel")');
  await page.setInputFiles('input[type="file"]', arquivoPrincipal);
  await page.waitForSelector("text=Total de linhas", { timeout: 60000 });
  const r1 = await resumoMapa();
  check("reimportação: 6 duplicados e 0 válidos", r1.Duplicados === 6 && r1["Válidos"] === 0, JSON.stringify(r1));
  check("confirmar desabilitado sem válidos", await page.locator('button:has-text("Confirmar importação")').isDisabled());
  await page.keyboard.press("Escape");
  const total = (await db.query("SELECT count(*)::int AS n FROM regula_pedidos_exames WHERE pessoa_cpf = ANY($1)", [CPFS])).rows[0].n;
  check("reimportação não cria pedidos (continua 5)", total === 5, String(total));
  const debito2 = (await db.query(
    "SELECT COALESCE(SUM(COALESCE(p.valor, pr.valor)),0)::text AS total FROM regula_pedidos_exames p JOIN regula_procedimentos pr ON pr.id=p.procedimento_id WHERE p.pessoa_cpf = ANY($1) AND p.status='Liberado' AND p.competencia_cota='2026-03' AND p.tipo_cota=$2",
    [CPFS, TIPO],
  )).rows[0].total;
  check("reimportação não duplica débito (R$ 800,00)", Number(debito2) === 800, debito2);

  // Financeiro: usa o valor efetivamente armazenado no pedido.
  const fin = (await db.query(
    `SELECT c.tipo_cota, c.mes, c.ano, c.valor_teto::text AS teto,
            COALESCE((SELECT SUM(COALESCE(p.valor, pr.valor))
                      FROM regula_pedidos_exames p
                      JOIN regula_procedimentos pr ON pr.id = p.procedimento_id
                      WHERE p.status='Liberado' AND upper(btrim(p.tipo_cota))=upper(btrim(c.tipo_cota))
                        AND p.competencia_cota=(c.ano||'-'||c.mes)),0)::text AS utilizado
     FROM regula_cotas_financeiras c WHERE c.tipo_cota=$1 AND c.ano='2026' AND c.mes='03'`,
    [TIPO],
  )).rows[0];
  check("Financeiro: utilizado 03/2026 = R$ 800,00 de R$ 10.000,00", Number(fin.utilizado) === 800 && Number(fin.teto) === 10000, JSON.stringify(fin));

  await page.goto(`${BASE}/regulacao?tab=FINANCEIRO`, { waitUntil: "networkidle" });
  await page.selectOption('select:below(:text("COTA"))', { index: 0 }).catch(() => {});
  const selects = page.locator("select");
  await selects.nth(0).selectOption("03").catch(() => {});
  await selects.nth(1).selectOption("2026").catch(() => {});
  await page.waitForTimeout(1200);
  const textoFin = await page.innerText("body");
    check("Financeiro exibe GASTO R$ 900,00 da cota SUS (valor do pedido, não do cadastro)",
    /GASTO \| R\$ 900,00/.test(textoFin.replace(/\n+/g, " | ")), textoFin.replace(/\n+/g, " | ").slice(0, 700));

  // Volume e layout.
  const volume = Array.from({ length: 600 }, (_, i) => {
    const d = new Date(Date.UTC(2027, 0, 1 + i));
    const iso = `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
    return linha({ status: "Aguardando", dataSolicitacao: iso, mes: "3", ano: "2027", valor: "250,00" });
  });
  const arquivoVolume = escrever("pedidos-volume.xlsx", volume);
  await page.goto(`${BASE}/regulacao?tab=LISTA_ESPERA`, { waitUntil: "networkidle" });
  await page.click('button:has-text("Importar Excel")');
  await page.setInputFiles('input[type="file"]', arquivoVolume);
  await page.waitForSelector("text=Total de linhas", { timeout: 180000 });
  const r2 = await resumoMapa();
  check("volume: 600 linhas válidas na prévia", r2["Válidos"] === 600, JSON.stringify(r2));
  await page.click('button:has-text("Confirmar importação")');
  await page.waitForSelector("text=Importação concluída", { timeout: 180000 });
  check("volume: 600 pedidos criados em lotes", /600 pedido\(s\) criado\(s\)/.test(await page.innerText('[role="dialog"]')));
  await page.keyboard.press("Escape");

  for (const [w, h] of [[1280, 720], [1366, 768]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(`${BASE}/regulacao?tab=LISTA_ESPERA`, { waitUntil: "networkidle" });
    await page.click('button:has-text("Importar Excel")');
    await page.setInputFiles('input[type="file"]', arquivoPrincipal);
    await page.waitForSelector("text=Total de linhas", { timeout: 60000 });
    const g = await page.evaluate(() => {
      const m = document.querySelector('[role="dialog"] > div');
      const r = m.getBoundingClientRect();
      return { dentro: r.width <= innerWidth && r.height <= innerHeight, scrollX: document.documentElement.scrollWidth > innerWidth };
    });
    check(`${w}x${h}: modal cabe na tela sem rolagem horizontal`, g.dentro && !g.scrollX, JSON.stringify(g));
    await page.screenshot({ path: `${OUT}/modal-${w}x${h}.png` });
    await page.keyboard.press("Escape");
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
