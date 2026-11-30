// Teste direcionado: Regulação › Pedidos — Importação por Excel.
// Usa a planilha real de referência (24 colunas, 10 pedidos) com pacientes,
// UBS, médicos e cotas FICTÍCIOS criados e removidos pela própria suíte.
// Requer servidor em localhost:3000.
import fs from "fs";
import { chromium } from "playwright";
import { SignJWT } from "jose";
import { Client } from "pg";
import XLSX from "xlsx";

const env = fs.readFileSync(".env.local", "utf8");
const dbUrl = (env.match(/DATABASE_URL\s*=\s*"?([^"\r\n]*)/) || [])[1];
const secret = (env.match(/JWT_SECRET\s*=\s*(.*)/) || [])[1].trim().replace(/^"|"$/g, "");
const BASE = "http://localhost:3000";
const OUT = `${process.env.TEMP}/regulacao-pedidos-importacao`;
fs.mkdirSync(OUT, { recursive: true });
let ok = 0, falhas = 0;
const check = (n, c, x = "") => { c ? ok++ : falhas++; console.log(`  ${c ? "OK  " : "FALHA"} ${n} ${c ? "" : x}`); };

// ── Dados fictícios ────────────────────────────────────────────────────────
const CPFS = ["11122233396", "22233344407", "33344455518", "44455566629", "55566677730", "66677788841", "77788899952"];
const CNS_OK = [
  "898000000000011", "898000000000012", "898000000000013", "898000000000014",
  "898000000000015", "898000000000016", "898000000000017",
];
const CNS_FORA = ["898000000000091", "898000000000092"]; // linhas 10 e 11: não cadastrados
const UBS = "ZZ UBS REFERENCIA IMPORTACAO";
const MED = "LUCIANA DE ABREU ABOUL HOSN"; // existe na planilha (linha 8)
const TIPO_RESSONANCIA = "RESSONÂNCIA";

const db = new Client({ connectionString: dbUrl });
await db.connect();
let token, ubsId, medId, tipoExameId;

async function limpar() {
  await db.query("DELETE FROM regula_pedidos_historicos WHERE pedido_id IN (SELECT id FROM regula_pedidos_exames WHERE pessoa_cpf = ANY($1))", [CPFS]).catch(() => {});
  await db.query("DELETE FROM regula_pedidos_exames WHERE pessoa_cpf = ANY($1)", [CPFS]);
  await db.query("DELETE FROM pessoa_endereco WHERE pessoa_cpf = ANY($1)", [CPFS]);
  await db.query("DELETE FROM pessoa WHERE cpf = ANY($1)", [CPFS]);
  await db.query("DELETE FROM regula_ubs WHERE cnes = 'ZZIMP-UBS'");
  await db.query("DELETE FROM regula_medicos WHERE crm = 'ZZ999'");
  await db.query("DELETE FROM regula_cotas_financeiras WHERE ano = '2026' AND mes = '07' AND tipo_cota IN ('OCI','Credenciamento')");
  if (token) await db.query("DELETE FROM user_sessions WHERE token = $1", [token]);
}

try {
  await limpar();
  ubsId = (await db.query("INSERT INTO regula_ubs (cnes,nome) VALUES ('ZZIMP-UBS',$1) RETURNING id", [UBS])).rows[0].id;
  medId = (await db.query("INSERT INTO regula_medicos (crm,uf_crm,nome,especialidade) VALUES ('ZZ999','MG',$1,'RADIOLOGIA') RETURNING id", [MED])).rows[0].id;
  for (const [i, cpf] of CPFS.entries()) {
    await db.query(
      "INSERT INTO pessoa (cpf,nome_completo,sexo,data_nascimento,nome_mae,telefone,cns,ubs_referencia_id) VALUES ($1,$2,'Feminino','1985-04-02','MAE FICTICIA','32999990000',$3,$4)",
      [cpf, `ZZ PACIENTE IMPORTACAO ${i + 1}`, CNS_OK[i], ubsId],
    );
  }
  tipoExameId = (await db.query("SELECT id FROM regula_tipo_exame WHERE upper(btrim(nome))='RESSONÂNCIA'")).rows[0].id;
  // Tetos fictícios da competência 07/2026 para as cotas administrativas usadas na planilha.
  await db.query(
    "INSERT INTO regula_cotas_financeiras (tipo_exame_id,tipo_cota,mes,ano,valor_teto) VALUES ($1,'OCI','07','2026',10000.00),($1,'Credenciamento','07','2026',10000.00)",
    [tipoExameId],
  );
} catch (e) { console.log("setup falhou:", e.message); await limpar(); await db.end(); process.exit(1); }

const admin = (await db.query("SELECT id FROM users WHERE login='admin.sistema'")).rows[0];
token = await new SignJWT({ userId: admin.id, nome: "Admin", primeiroAcesso: false }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("2h").sign(new TextEncoder().encode(secret));
await db.query("INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '2 hours',now())", [admin.id, token]);

// ── Planilha de referência: 24 colunas, cabeçalho reconhecido por nome ─────
const CABECALHO = ["ID", "Protocolo", "Data Solicitação", "Paciente", "CNS", "Procedimento", "Classificação Risco", "Tipo Cota", "UBS Responsável", "Médico Solicitante", "Local Encaminhamento", "Médico Responsável", "Status", "Status comunicação", "Data Comunicação", "Observação", "Motivo liberação", "Data Liberacao", "Valor", "Nome do Exame", "Municipio Origem", "Data Faturado", "Mes", "Ano"];
const ARQUIVO_REF = "C:/Users/Jefinny/Downloads/Pastaaa1.xlsx";
const livroRef = XLSX.readFile(ARQUIVO_REF);
const linhasRef = XLSX.utils.sheet_to_json(livroRef.Sheets[livroRef.SheetNames[0]], { header: 1, raw: true, defval: "" });
check("planilha de referência com 24 colunas e 10 pedidos",
  linhasRef[0].length === 24 && linhasRef.length === 10, `${linhasRef[0].length}/${linhasRef.length}`);

// Isolamento: só a coluna CNS é trocada por identificadores fictícios. Datas,
// status, Tipo Cota, UBS, médicos e valores permanecem exatamente como no
// arquivo de referência.
const CNS_POR_LINHA = [...CNS_OK, ...CNS_FORA];
const matrizRef = linhasRef.map((l, i) => (i === 0 ? l : l.map((v, j) => (j === 4 ? CNS_POR_LINHA[i - 1] : v))));

function escrever(nome, matriz) {
  const planilha = XLSX.utils.aoa_to_sheet(matriz);
  const livro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(livro, planilha, "Pedidos");
  const caminho = `${OUT}/${nome}`;
  XLSX.writeFile(livro, caminho);
  return caminho;
}
const arquivoRef = escrever("pedidos-referencia.xlsx", matrizRef);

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
  // Somente a tabela da prévia (a de consumo por competência tem 4 colunas).
  const linhasTabela = async () =>
    page.evaluate(() => [...document.querySelectorAll('[role="dialog"] tbody tr')]
      .map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent.trim()))
      .filter((tds) => tds.length >= 13));

  await page.click('button:has-text("Importar Excel")');
  await page.setInputFiles('input[type="file"]', arquivoRef);
  await page.waitForSelector("text=Total de linhas", { timeout: 90000 });
  const r0 = await resumoMapa();
  check("prévia: 9 linhas lidas (colunas extras não deslocam dados)", r0["Total de linhas"] === 9, JSON.stringify(r0));
  check("prévia: 7 válidos (Liberados com cota válida)", r0["Válidos"] === 7, JSON.stringify(r0));
  check("prévia: 2 pendentes (CNS não localizado nas linhas 10 e 11)", r0["Pendentes"] === 2, JSON.stringify(r0));
  check("prévia: 0 inválidos (datas, UBS e médicos não bloqueiam)", r0["Inválidos"] === 0, JSON.stringify(r0));
  check("prévia: 7 válidos com advertência (médicos/UBS)", r0["Válidos com advertência"] === 7, JSON.stringify(r0));
  check("prévia: 7 pedidos consomem cota", r0["Consomem cota"] === 7, JSON.stringify(r0));

  const tabela = await linhasTabela();
  check("prévia: 9 linhas na tabela", tabela.length === 9, String(tabela.length));
  const semMedico = tabela.filter((l) => /Médico solicitante .* não localizado/.test(l[13]));
  check("médicos não localizados viram advertência, sem bloquear", semMedico.length >= 3, JSON.stringify(semMedico.map((l) => l[0])));
  check("médico homônimo em 2 cadastros não vincula por suposição",
    /ambíguo/.test(tabela.find((l) => l[0] === "8")?.[13] || ""), JSON.stringify(tabela.find((l) => l[0] === "8")));
  check("UBS vinculada vem da Pessoa Central", tabela.slice(0, 7).every((l) => l[12] === UBS), JSON.stringify(tabela.map((l) => l[12])));

  // Associação manual das duas linhas com CNS não localizado.
  for (const [passo, cpf] of [[0, CPFS[5]], [1, CPFS[6]]]) {
    const indice = 0;
    const linha = tabela[indice];
    const campo = page.locator('[role="dialog"] tbody tr', { has: page.locator('input[placeholder*="Associar paciente"]') }).nth(indice).locator('input[placeholder*="Associar paciente"]');
    await campo.fill(cpf);
    await page.waitForSelector('[role="dialog"] tbody button', { timeout: 30000 });
    await page.waitForTimeout(1500);
    await page.evaluate((i) => {
      const tr = [...document.querySelectorAll('[role="dialog"] tbody tr')]
        .filter((r) => r.querySelector('input[placeholder*="Associar paciente"]'))[i];
      const b = tr?.querySelector("button");
      if (b) b.click();
    }, indice);
    await page.waitForFunction(
      (esperado) => {
        let pendentes = null;
        document.querySelectorAll('[role="dialog"] div').forEach((d) => {
          const s = d.querySelector(":scope > span");
          const v = d.querySelector(":scope > strong");
          if (s && v && s.textContent.trim() === "Pendentes") pendentes = Number(v.textContent.trim());
        });
        return pendentes === esperado;
      },
      1 - passo,
      { timeout: 60000 },
    ).catch(() => {});
    void linha;
  }
  const r1 = await resumoMapa();
  check("após associação manual: 9 válidos e 0 pendentes", r1["Válidos"] === 9 && r1["Pendentes"] === 0, JSON.stringify(r1));

  const [dl] = await Promise.all([page.waitForEvent("download"), page.click('button:has-text("Relatório de inconsistências")')]);
  const arqInc = `${OUT}/${dl.suggestedFilename()}`; await dl.saveAs(arqInc);
  const inc = XLSX.utils.sheet_to_json(XLSX.readFile(arqInc).Sheets.Inconsistencias);
  check("relatório de inconsistências separa erros, pendências e advertências",
    inc.length >= 7 && inc.every((r) => "Erros" in r && "Pendências" in r && "Advertências" in r), JSON.stringify(inc[0]));

  await page.click('button:has-text("Confirmar importação")');
  await page.waitForSelector("text=Importação concluída", { timeout: 180000 });
  check("resultado: 9 pedidos criados", /9 pedido\(s\) criado\(s\)/.test(await page.innerText('[role="dialog"]')));
  await page.keyboard.press("Escape");

  const pedidos = (await db.query(
    `SELECT p.id, p.status, p.competencia_cota, p.tipo_cota, p.valor::text AS valor,
            p.data_solicitacao, p.data_comunicacao, p.data_liberacao,
            p.ubs_responsavel_id, p.medico_solicitante_id, pr.tipo_exame_id
     FROM regula_pedidos_exames p JOIN regula_procedimentos pr ON pr.id=p.procedimento_id
     WHERE p.pessoa_cpf = ANY($1) ORDER BY p.id`,
    [CPFS],
  )).rows;
  check("9 pedidos gravados", pedidos.length === 9, String(pedidos.length));

  const iso = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
  check("1. data numérica do Excel (45978.5 → 17/11/2025) sem deslocar o dia",
    pedidos.every((p) => iso(p.data_solicitacao) === "2025-11-17"), JSON.stringify(pedidos.map((p) => iso(p.data_solicitacao))));
  check("1b. Data Comunicação 46196.5 → 23/06/2026",
    iso(pedidos[0].data_comunicacao) === "2026-06-23", JSON.stringify(pedidos.map((p) => iso(p.data_comunicacao))));
  check("1c. Data Liberacao 46204.5 → 01/07/2026",
    iso(pedidos[0].data_liberacao) === "2026-07-01", JSON.stringify(pedidos.map((p) => iso(p.data_liberacao))));
  check("1d. data válida nunca substituída pela data atual",
    pedidos.every((p) => iso(p.data_solicitacao) !== new Date().toISOString().slice(0, 10)));

  const tipoDoProcedimento = (await db.query(
    "SELECT tipo_exame_id FROM regula_procedimentos WHERE nome = 'R M DE MEMBRO INFERIOR (UNILATERAL)'",
  )).rows[0].tipo_exame_id;
  check("2. categoria do exame vem do procedimento (RESSONÂNCIA)",
    pedidos.every((p) => p.tipo_exame_id === tipoDoProcedimento) &&
    Number((await db.query("SELECT count(*)::int AS n FROM regula_tipo_exame WHERE id=$1 AND upper(btrim(nome))='RESSONÂNCIA'", [tipoDoProcedimento])).rows[0].n) === 1,
    JSON.stringify(pedidos.map((p) => p.tipo_exame_id)));
  check("3. OCI e Credenciamento preservados como cota administrativa",
    pedidos.filter((p) => p.tipo_cota === "OCI").length === 3 &&
    pedidos.filter((p) => p.tipo_cota === "Credenciamento").length === 4,
    JSON.stringify(pedidos.map((p) => p.tipo_cota)));
  check("4. UBS do pedido é a de referência do paciente",
    pedidos.every((p) => p.ubs_responsavel_id === ubsId), JSON.stringify(pedidos.map((p) => p.ubs_responsavel_id)));
  check("5. médico só vincula com correspondência segura (homônimo fica nulo)",
    pedidos.filter((p) => p.medico_solicitante_id === null).length === 3,
    JSON.stringify(pedidos.map((p) => p.medico_solicitante_id)));
  check("6. Aguardando aceitos sem competência",
    pedidos.filter((p) => p.status === "Aguardando" && p.competencia_cota === null).length === 2,
    JSON.stringify(pedidos.map((p) => [p.status, p.competencia_cota])));
  check("6b. Aguardando sem débito (só Liberado consome cota)",
    pedidos.filter((p) => p.status === "Liberado").length === 7, String(pedidos.filter((p) => p.status === "Liberado").length));
  check("8. Liberados com competência 2026-07",
    pedidos.filter((p) => p.status === "Liberado").every((p) => p.competencia_cota === "2026-07"),
    JSON.stringify(pedidos.map((p) => p.competencia_cota)));
  check("9. valor histórico da planilha preservado (268,75)",
    pedidos.every((p) => Number(p.valor) === 268.75), JSON.stringify(pedidos.map((p) => p.valor)));
  check("preço do procedimento não foi alterado",
    Number((await db.query("SELECT valor FROM regula_procedimentos WHERE nome='R M DE MEMBRO INFERIOR (UNILATERAL)'")).rows[0].valor) === 268.75);

  const debito = (await db.query(
    `SELECT COALESCE(SUM(COALESCE(p.valor, pr.valor)),0)::text AS total
     FROM regula_pedidos_exames p JOIN regula_procedimentos pr ON pr.id=p.procedimento_id
     WHERE p.pessoa_cpf = ANY($1) AND p.status='Liberado' AND p.competencia_cota='2026-07'`,
    [CPFS],
  )).rows[0].total;
  check("débito 07/2026 = R$ 1.881,25 (7 × 268,75)", Number(debito) === 1881.25, debito);

  // Reimportação: nada novo, nenhum débito novo.
  await page.click('button:has-text("Importar Excel")');
  await page.setInputFiles('input[type="file"]', arquivoRef);
  await page.waitForSelector("text=Total de linhas", { timeout: 90000 });
  const r2 = await resumoMapa();
  check("10. reimportação: 7 duplicados e 0 válidos", r2.Duplicados === 7 && r2["Válidos"] === 0, JSON.stringify(r2));
  check("confirmar desabilitado sem válidos", await page.locator('button:has-text("Confirmar importação")').isDisabled());
  await page.keyboard.press("Escape");
  const total = (await db.query("SELECT count(*)::int AS n FROM regula_pedidos_exames WHERE pessoa_cpf = ANY($1)", [CPFS])).rows[0].n;
  check("10b. reimportação não cria pedidos (continua 9)", total === 9, String(total));
  const debito2 = (await db.query(
    `SELECT COALESCE(SUM(COALESCE(p.valor, pr.valor)),0)::text AS total
     FROM regula_pedidos_exames p JOIN regula_procedimentos pr ON pr.id=p.procedimento_id
     WHERE p.pessoa_cpf = ANY($1) AND p.status='Liberado' AND p.competencia_cota='2026-07'`,
    [CPFS],
  )).rows[0].total;
  check("10c. reimportação não duplica débito (R$ 1.881,25)", Number(debito2) === 1881.25, debito2);

  // Layout.
  for (const [w, h] of [[1280, 720], [1366, 768]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(`${BASE}/regulacao?tab=LISTA_ESPERA`, { waitUntil: "networkidle" });
    await page.click('button:has-text("Importar Excel")');
    await page.setInputFiles('input[type="file"]', arquivoRef);
    await page.waitForSelector("text=Total de linhas", { timeout: 90000 });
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
