// Teste direcionado: Farmácia Judicial > Relatórios (filtros, totais, exportação, layout).
// Dados FICTÍCIOS criados e removidos pela própria suíte. Requer servidor em localhost:3000.
import fs from "fs";
import { chromium } from "playwright";
import { SignJWT } from "jose";
import { Client } from "pg";

const env = fs.readFileSync(".env.local", "utf8");
const dbUrl = (env.match(/DATABASE_URL\s*=\s*"?([^"\r\n]*)/) || [])[1];
const secret = (env.match(/JWT_SECRET\s*=\s*(.*)/) || [])[1].trim().replace(/^"|"$/g, "");
const BASE = "http://localhost:3000";
const OUT = `${process.env.TEMP}/farmacia-relatorios`;
fs.mkdirSync(OUT, { recursive: true });
let ok = 0, falhas = 0;
const check = (n, c, x = "") => { c ? ok++ : falhas++; console.log(`  ${c ? "OK  " : "FALHA"} ${n} ${c ? "" : x}`); };

const db = new Client({ connectionString: dbUrl });
await db.connect();
const CPF = "11144477735", PASTA = "TESTE-REL-1", MED = "ZZ TESTE RELATORIO";
let token, medId, pacienteCriado = false;
async function limpar() {
  await db.query("DELETE FROM farmacia_dispensacoes_medicamentos WHERE paciente_pasta=$1", [PASTA]);
  await db.query("DELETE FROM farmacia_lotes_medicamentos WHERE numero_lote LIKE 'ZZREL-%'");
  await db.query("DELETE FROM farmacia_medicamentos WHERE nome=$1", [MED]);
  await db.query("DELETE FROM farmacia_pacientes WHERE numero_pasta=$1", [PASTA]);
  await db.query("DELETE FROM pessoa WHERE cpf=$1", [CPF]);
  if (token) await db.query("DELETE FROM user_sessions WHERE token=$1", [token]);
}
try {
  await limpar();
  await db.query("INSERT INTO pessoa (cpf,nome_completo,sexo,data_nascimento,nome_mae,telefone) VALUES ($1,'PACIENTE FICTICIO REL','Masculino','1980-01-01','MAE FICTICIA','32999999999')", [CPF]);
  await db.query("INSERT INTO farmacia_pacientes (numero_pasta,pessoa_cpf,numero_processo) VALUES ($1,$2,'0000000-00.2026.8.13.0000')", [PASTA, CPF]);
  medId = (await db.query("INSERT INTO farmacia_medicamentos (nome,tipo,dosagem) VALUES ($1,'Comprimido','10mg') RETURNING id", [MED])).rows[0].id;
  const lote = async (n, ent, qtd, v) => (await db.query("INSERT INTO farmacia_lotes_medicamentos (medicamento_id,numero_lote,fornecedor,qtd_inicial,valor_unitario,data_entrada,data_validade) VALUES ($1,$2,'FORN FICT',$3,$4,$5,'2030-01-01') RETURNING id", [medId, n, qtd, v, ent])).rows[0].id;
  const l25 = await lote("ZZREL-25", "2025-03-10", 100, 2.5);
  const l26 = await lote("ZZREL-26", "2026-05-20", 200, 1.25);
  const disp = (l, ts, q) => db.query("INSERT INTO farmacia_dispensacoes_medicamentos (paciente_pasta,lote_medicamento_id,qtd_entregue,data_dispensacao,observacao) VALUES ($1,$2,$3,$4,'Entregue por: TESTE')", [PASTA, l, q, ts]);
  await disp(l25, "2025-03-15T12:00:00-03:00", 10);
  // 31/12/2025 22:00 em São Paulo = 01/01/2026 01:00 UTC → deve contar como 2025
  await disp(l25, "2025-12-31T22:00:00-03:00", 5);
  await disp(l26, "2026-05-25T12:00:00-03:00", 20);
} catch (e) { console.log("setup falhou:", e.message); await limpar(); await db.end(); process.exit(1); }

const admin = (await db.query("SELECT id FROM users WHERE login='admin.sistema'")).rows[0];
token = await new SignJWT({ userId: admin.id, nome: "Admin", primeiroAcesso: false }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("2h").sign(new TextEncoder().encode(secret));
await db.query("INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '2 hours',now())", [admin.id, token]);

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, acceptDownloads: true });
  await page.context().addCookies([{ name: "session_token", value: token, url: BASE }]);
  await page.goto(`${BASE}/camara-tecnica/farmacia-judicial?tab=RELATORIOS`, { waitUntil: "networkidle" });
  const tipo = page.locator("#rel-tipo"), ini = page.locator("#rel-ini"), fim = page.locator("#rel-fim");
  const gerar = async () => { await page.click('button:has-text("Gerar Relatório")'); await page.waitForTimeout(900); };
  const tabelas = () => page.locator("table").count();
  const txt = () => page.innerText("body");

  check("página inicial sem tabelas", (await tabelas()) === 0);
  check("sem 'Mês de Referência', 'Ano' e 'Todos os relatórios'", !/Mês de Referência|Todos os Anos|Todos os relatórios/.test(await page.content()));
  check("opções do tipo: 3 modalidades", (await tipo.locator("option").allTextContents()).slice(1).length === 3);
  check("Gerar desabilitado sem tipo", await page.locator('button:has-text("Gerar Relatório")').isDisabled());

  // ENTRADAS
  await tipo.selectOption("ENTRADAS"); await gerar();
  check("ENTRADAS sem período: 1 tabela, 2 lotes", (await tabelas()) === 1 && /2 registro\(s\) encontrado\(s\) · todo o período/.test(await txt()));
  check("totais: 300 un. e R$ 500,00", /R\$\s*500,00/.test(await txt()) && /Total[\s\S]*300/.test(await txt()));
  await ini.fill("2026-01-01"); await gerar();
  check("ENTRADAS a partir de 01/01/2026: 1 lote (20/05/2026)", /1 registro\(s\)/.test(await txt()) && /20\/05\/2026/.test(await txt()) && !/10\/03\/2025/.test(await txt()));
  await ini.fill(""); await fim.fill("2025-12-31"); await gerar();
  check("ENTRADAS até 31/12/2025: 1 lote (10/03/2025)", /1 registro\(s\)/.test(await txt()) && /10\/03\/2025/.test(await txt()));
  await ini.fill("2025-03-10"); await fim.fill("2025-03-10"); await gerar();
  check("ENTRADAS dia único 10/03/2025: inclui o dia", /1 registro\(s\)/.test(await txt()));
  await ini.fill("2025-03-11"); await fim.fill("2026-05-19"); await gerar();
  check("ENTRADAS sem lotes no intervalo: mensagem clara", /Nenhum registro de entrada no período/.test(await txt()) && (await tabelas()) === 1);
  await ini.fill("2025-01-01"); await fim.fill("2025-12-31"); await gerar();
  {
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click('button:has-text("Exportar Excel")')]);
    const arq = `${OUT}/${dl.suggestedFilename()}`; await dl.saveAs(arq);
    const XLSX = (await import("xlsx")).default;
    const rows = XLSX.utils.sheet_to_json(XLSX.readFile(arq).Sheets["Entradas"]);
    check("Excel entradas respeita período (1 linha, R$ 250)", rows.length === 1 && rows[0]["Valor Total (R$)"] === 250, JSON.stringify(rows));
    check("nome do arquivo com período", /01-01-2025_a_31-12-2025/.test(dl.suggestedFilename()), dl.suggestedFilename());
  }

  // período invertido
  await ini.fill("2026-02-01"); await fim.fill("2026-01-01");
  check("período invertido bloqueia o botão e avisa", (await page.locator('button:has-text("Gerar Relatório")').isDisabled()) && /não pode ser posterior/.test(await txt()));
  await ini.fill(""); await fim.fill("");

  // SAÍDAS (data real da dispensação, fuso de São Paulo)
  await tipo.selectOption("SAIDAS");
  check("trocar tipo oculta a tabela anterior", (await tabelas()) === 0);
  await gerar();
  check("SAIDAS sem período: 3 dispensações, total 35", /3 registro\(s\)/.test(await txt()) && /Total[\s\S]*35/.test(await txt()));
  await ini.fill("2025-12-31"); await fim.fill("2025-12-31"); await gerar();
  check("SAIDAS 31/12/2025: inclui dispensação das 22h (dia final inteiro)", /1 registro\(s\)/.test(await txt()) && /31\/12\/2025 22:00/.test(await txt()));
  await ini.fill("2026-01-01"); await fim.fill("2026-01-01"); await gerar();
  check("SAIDAS 01/01/2026: nenhuma (não vaza a virada de fuso)", /Nenhuma saída registrada/.test(await txt()));
  await ini.fill("2025-03-01"); await fim.fill("2025-12-31"); await gerar();
  {
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click('button:has-text("Exportar Excel")')]);
    const arq = `${OUT}/${dl.suggestedFilename()}`; await dl.saveAs(arq);
    const XLSX = (await import("xlsx")).default;
    const rows = XLSX.utils.sheet_to_json(XLSX.readFile(arq).Sheets["Saidas"]);
    check("Excel saídas respeita período (2 linhas, 15 un.)", rows.length === 2 && rows.reduce((t, r) => t + r["Quantidade"], 0) === 15, JSON.stringify(rows));
  }

  // SAÍDA POR MEDICAMENTO
  await tipo.selectOption("SAIDA_MED"); await ini.fill("2025-01-01"); await fim.fill("2025-12-31"); await gerar();
  check("SAIDA_MED 2025: total 15 e 1 tabela", /ZZ TESTE RELATORIO[\s\S]{0,80}15/.test(await txt()) && (await tabelas()) === 1);
  {
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click('button:has-text("Exportar Excel")')]);
    const arq = `${OUT}/${dl.suggestedFilename()}`; await dl.saveAs(arq);
    const XLSX = (await import("xlsx")).default;
    const rows = XLSX.utils.sheet_to_json(XLSX.readFile(arq).Sheets["SaidaPorMedicamento"]);
    check("Excel saída por medicamento respeita período (15)", rows.length === 1 && rows[0]["Quantidade Saída"] === 15, JSON.stringify(rows));
  }

  // Layout
  for (const [w, h] of [[1280, 720], [1366, 768]]) {
    await page.setViewportSize({ width: w, height: h });
    await tipo.selectOption("ENTRADAS"); await ini.fill(""); await fim.fill(""); await gerar();
    const g = await page.evaluate(() => {
      const el = ["rel-tipo", "rel-ini", "rel-fim"].map((i) => document.getElementById(i)); const b = [...document.querySelectorAll("button")].find((x) => x.textContent.includes("Gerar Relatório"));
      const r = [...el, b].map((x) => x.getBoundingClientRect());
      return { tops: r.map((x) => Math.round(x.top)), alturas: r.map((x) => Math.round(x.height)), scrollX: document.documentElement.scrollWidth > innerWidth, wraps: [...document.querySelectorAll("[class*=tableWrapper]")].map((x) => x.scrollWidth > x.clientWidth) };
    });
    check(`${w}x${h}: 4 controles na mesma linha`, new Set(g.tops).size === 1, JSON.stringify(g.tops));
    check(`${w}x${h}: mesma altura (40px)`, g.alturas.every((v) => v === 40), JSON.stringify(g.alturas));
    check(`${w}x${h}: sem rolagem horizontal`, !g.scrollX && g.wraps.every((x) => !x), JSON.stringify(g));
    await page.screenshot({ path: `${OUT}/relatorios-${w}x${h}.png` });
  }
} catch (e) { falhas++; console.log("ERRO", e.message); }
finally { await browser.close(); await limpar(); await db.end(); }
console.log(`\n${ok} OK / ${falhas} FALHA`);
process.exit(falhas ? 1 : 0);
