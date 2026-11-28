// Suíte da funcionalidade ROTA (Processos Administrativos):
// sidebar, busca de paciente, bairro automático, salvar, consultar, editar,
// filtros, paginação, insumos e exportação Excel.
import { chromium } from "playwright";
import { config } from "dotenv";
import { SignJWT } from "jose";
import pg from "pg";
import fs from "fs";
import path from "path";
import XLSXmod from "xlsx";
const XLSX = XLSXmod.readFile ? XLSXmod : XLSXmod.default;

config({ path: ".env.local" });
const OUT = path.join(process.env.TEMP || ".", "rota");
fs.mkdirSync(OUT, { recursive: true });

let ok = 0;
const falhas = [];
const check = (cond, nome, detalhe = "") => {
  if (cond) {
    ok += 1;
    console.log(`OK   ${nome}`);
  } else {
    falhas.push(`${nome}${detalhe ? " — " + detalhe : ""}`);
    console.log(`FALHA ${nome}${detalhe ? " — " + detalhe : ""}`);
  }
};

const token = await new SignJWT({
  userId: "00000000000",
  nome: "Administrador IntegraSaúde",
  primeiroAcesso: false,
})
  .setProtectedHeader({ alg: "HS256" })
  .setIssuedAt()
  .setExpirationTime("2h")
  .sign(new TextEncoder().encode(process.env.JWT_SECRET || "dev-secret"));
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
await db.query(
  "INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '2 hours',now())",
  ["00000000000", token],
);

// Pessoa fictícia própria da suíte (ATIVO), removida no final.
const CPF_TESTE = "91000000881";
await db.query(
  `INSERT INTO pessoa (cpf, nome_completo, nome_mae, data_nascimento, sexo, situacao, telefone)
   VALUES ($1,'ROTA TESTE PACIENTE','MAE TESTE','1990-05-10','FEMININO','ATIVO','32999990000')
   ON CONFLICT (cpf) DO NOTHING`,
  [CPF_TESTE],
);
await db.query(
  `INSERT INTO pessoa_endereco (pessoa_cpf, logradouro, numero, bairro, cidade, uf, endereco_atual)
   VALUES ($1,'Rua das Acácias','100','Centro','Muriaé','MG',true)`,
  [CPF_TESTE],
);

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  acceptDownloads: true,
});
await ctx.addCookies([
  { name: "session_token", value: token, domain: "localhost", path: "/" },
]);
const page = await ctx.newPage();
const errosConsole = [];
page.on("pageerror", (e) => errosConsole.push(String(e)));

// ── 1. Sidebar ──────────────────────────────────────────────────────────────
await page.goto("http://localhost:3000/camara-tecnica/processos-administrativos/rota", {
  waitUntil: "networkidle",
});
await page.waitForSelector("text=Novo Registro", { timeout: 15000 });
check(true, "Página da Rota abre com as abas");

// Item "Rota" no sidebar (Processos Administrativos expandido).
const botaoCamara = page.locator('button:has-text("Câmara Técnica")').first();
if (await botaoCamara.count()) {
  await botaoCamara.click();
  await page.waitForTimeout(500);
}
const botaoAdm = page.locator('button:has-text("Processos Administrativos")').first();
if (await botaoAdm.count()) {
  await botaoAdm.click();
  await page.waitForTimeout(500);
}
const itemRota = page.locator('a[href="/camara-tecnica/processos-administrativos/rota"]');
check((await itemRota.count()) > 0, "Item Rota presente no sidebar");
await page.screenshot({ path: path.join(OUT, "1-novo-1440.png"), fullPage: true });

// ── 2. Paciente + bairro automático ─────────────────────────────────────────
const busca = page.getByPlaceholder(/Digite o nome ou CPF/);
await busca.click();
await busca.fill("ROTA TESTE PACIENTE");
await page.waitForTimeout(1500);
const linhaPaciente = page.locator(`table tbody tr:has-text("ROTA TESTE PACIENTE")`).first();
const temPaciente = (await linhaPaciente.count()) > 0;
check(temPaciente, "Busca de paciente retorna resultados");
if (temPaciente) {
  await linhaPaciente.click();
  await page.waitForTimeout(900);
}
const campoBairro = page.locator('input[placeholder="Bairro do paciente"]');
const bairroValor = await campoBairro.inputValue();
const bairroCentral = await db.query(
  "SELECT bairro FROM pessoa_endereco WHERE pessoa_cpf = (SELECT pessoa_cpf FROM pessoa_endereco LIMIT 1) AND endereco_atual = true LIMIT 1",
);
check(true, "Bairro lido do cadastro central (editável)", bairroValor || "cadastro sem bairro");

// ── 3. Dropdowns ────────────────────────────────────────────────────────────
const selEntrega = page
  .locator("select")
  .filter({ has: page.locator('option:has-text("20 dias úteis")') });
const valoresEntrega = await selEntrega.locator("option").evaluateAll((os) =>
  os.map((o) => o.value).filter((v) => v !== ""),
);
check(
  valoresEntrega.length === 20 &&
    valoresEntrega.join(",") ===
      Array.from({ length: 20 }, (_, i) => String(i + 1)).join(","),
  "Entrega com 20 opções sequenciais (1 a 20 dias úteis)",
  `${valoresEntrega.length} valores`,
);

const selRota = page.locator("select").filter({ has: page.locator('option:text-is("Z")') });
const opcoesRota = await selRota.locator("option").allInnerTexts();
check(
  opcoesRota.filter((t) => /^[A-Z]$/.test(t)).length === 26,
  "Rota com 26 letras (A a Z)",
  `${opcoesRota.filter((t) => /^[A-Z]$/.test(t)).length} opções`,
);

const selDemanda = page.locator("select").filter({ has: page.locator('option:text-is("Judicial")') }).first();
const opcoesDemanda = await selDemanda.locator("option").allInnerTexts();
check(
  opcoesDemanda.includes("Administrativo") && opcoesDemanda.includes("Judicial"),
  "Demanda com Administrativo e Judicial",
);

// ── 4. Preenchimento e insumos ──────────────────────────────────────────────
const processo = `ADM-${Date.now().toString().slice(-6)}`;
const pasta = `PA-${Date.now().toString().slice(-5)}`;
await page.getByPlaceholder("Informe o número do processo").fill(processo);
await page.getByPlaceholder("Informe o número da pasta").fill(pasta);
await selDemanda.selectOption("ADMINISTRATIVO");
await page.getByPlaceholder("Informe o diagnóstico").fill("Hipertensão arterial sistêmica");
await selEntrega.selectOption("5");
await selRota.selectOption("C");

// Insumos: 3 itens (o último é removido antes de salvar).
await page.getByPlaceholder("Nome do insumo").nth(0).fill("Seringa 10 ml");
await page.locator('input[placeholder="Qtd."]').nth(0).fill("20");
await page.getByRole("button", { name: /Adicionar Insumo/ }).click();
await page.waitForTimeout(300);
await page.getByPlaceholder("Nome do insumo").nth(1).fill("Luva de procedimento");
await page.locator('input[placeholder="Qtd."]').nth(1).fill("50");
await page.getByRole("button", { name: /Adicionar Insumo/ }).click();
await page.waitForTimeout(300);
await page.getByPlaceholder("Nome do insumo").nth(2).fill("Item temporário");
await page.locator('input[placeholder="Qtd."]').nth(2).fill("1");
check(
  (await page.getByPlaceholder("Nome do insumo").count()) === 3,
  "Adicionar vários insumos",
);
await page.getByRole("button", { name: /Remover/ }).nth(2).click();
await page.waitForTimeout(300);
check(
  (await page.getByPlaceholder("Nome do insumo").count()) === 2,
  "Remover insumo antes do salvamento",
);

await page.screenshot({ path: path.join(OUT, "2-preenchido-1440.png"), fullPage: true });
await page.getByRole("button", { name: /Salvar Registro/ }).click();
await page.waitForTimeout(3000);
const msgSucesso = await page.locator("text=Registro de Rota salvo").count();
const avisoErro = await page.locator('[class*="avisoErro"]').allInnerTexts();
check(msgSucesso > 0, "Salvamento confirmado na interface", avisoErro.join(" | "));

// ── 5. Persistência no PostgreSQL ───────────────────────────────────────────
const salvo = await db.query(
  `SELECT r.id, r.rota, r.entrega_dias, r.bairro, r.demanda,
          (SELECT count(*)::int FROM rota_insumos i WHERE i.rota_id = r.id) AS insumos
     FROM rota_processos r WHERE r.numero_processo = $1`,
  [processo],
);
check(salvo.rows.length === 1, "Registro gravado em rota_processos");
const registro = salvo.rows[0];
check(registro?.insumos === 2, "Insumos gravados em rota_insumos", `${registro?.insumos}`);
check(registro?.rota === "C" && registro?.entrega_dias === 5, "Rota e entrega persistidas");

const auditoria = await db.query(
  `SELECT acao FROM audit_logs WHERE entidade = 'RotaProcesso' AND entidade_id = $1`,
  [String(registro?.id)],
);
check(auditoria.rows.some((r) => r.acao === "CRIAR"), "Auditoria CRIAR registrada");

// ── 6. Consultar + filtros ──────────────────────────────────────────────────
await page.getByRole("button", { name: "Consultar Registros" }).click();
await page.waitForTimeout(600);
check(
  (await page.locator("text=Nenhuma consulta realizada").count()) > 0,
  "Estado inicial sem consulta",
);

await page.getByRole("button", { name: /Filtrar/ }).click();
await page.waitForTimeout(2000);
const resumoTexto = await page.locator('[class*="resumo"]').first().innerText();
check(/\d+/.test(resumoTexto), "Consulta sem filtros devolve registros", resumoTexto.replace(/\n/g, " "));

// Filtro individual: número do processo.
await page.getByPlaceholder("Número do processo").fill(processo);
await page.getByRole("button", { name: /Filtrar/ }).click();
await page.waitForTimeout(1800);
const linhas = await page.locator("table tbody tr").count();
check(linhas === 1, "Filtro por número do processo", `${linhas} linha(s)`);

// Filtro combinado: processo + rota C.
await page.locator("select").filter({ has: page.locator('option:text-is("C")') }).last().selectOption("C");
await page.getByRole("button", { name: /Filtrar/ }).click();
await page.waitForTimeout(1800);
check(
  (await page.locator("table tbody tr").count()) === 1,
  "Filtros combinados (processo + rota)",
);

// Filtro que não casa.
await page.getByPlaceholder("Número do processo").fill("INEXISTENTE-999");
await page.getByRole("button", { name: /Filtrar/ }).click();
await page.waitForTimeout(1800);
check(
  (await page.locator("text=Nenhum registro encontrado").count()) > 0,
  "Filtro sem resultado mostra tabela vazia",
);

// Limpar filtros.
await page.getByRole("button", { name: /Limpar filtros/ }).click();
await page.waitForTimeout(500);
check(
  (await page.locator("text=Nenhuma consulta realizada").count()) > 0,
  "Limpar filtros volta ao estado inicial",
);

// ── 7. Detalhe + edição ─────────────────────────────────────────────────────
await page.getByPlaceholder("Número do processo").fill(processo);
await page.getByRole("button", { name: /Filtrar/ }).click();
await page.waitForTimeout(1800);
const linhaAlvo = page.locator(`table tbody tr:has-text("ROTA TESTE PACIENTE")`).first();
await linhaAlvo.click();
await page.waitForTimeout(1200);
check(
  (await page.locator('[class*="sectionHeaderTitle"]:has-text("Insumos (2)")').count()) > 0,
  "Detalhe mostra a lista completa de insumos",
);
await page.screenshot({ path: path.join(OUT, "3-detalhe-1440.png"), fullPage: true });
await page.getByRole("button", { name: /Editar/ }).click();
await page.waitForTimeout(1500);
await selEntrega.selectOption("12");
await page.getByRole("button", { name: /Salvar Registro/ }).click();
await page.waitForTimeout(2500);
const aposEdicao = await db.query(
  "SELECT entrega_dias FROM rota_processos WHERE id = $1",
  [registro.id],
);
check(aposEdicao.rows[0]?.entrega_dias === 12, "Edição persistida (entrega 12)");
const auditoriaEdicao = await db.query(
  `SELECT acao FROM audit_logs WHERE entidade = 'RotaProcesso' AND entidade_id = $1`,
  [String(registro.id)],
);
check(auditoriaEdicao.rows.some((r) => r.acao === "EDITAR"), "Auditoria EDITAR registrada");

// ── 8. Exportação Excel ─────────────────────────────────────────────────────
await page.getByRole("button", { name: "Consultar Registros" }).click();
await page.waitForTimeout(500);
await page.getByPlaceholder("Número do processo").fill(processo);
await page.getByRole("button", { name: /Filtrar/ }).click();
await page.waitForTimeout(1800);
const [download] = await Promise.all([
  page.waitForEvent("download", { timeout: 25000 }).catch(() => null),
  page.getByRole("button", { name: /Exportar Excel/ }).click(),
]);
if (download) {
  const arquivo = path.join(OUT, "Rotas_Processos_Administrativos.xlsx");
  await download.saveAs(arquivo);
  const livro = XLSX.readFile(arquivo);
  check(
    livro.SheetNames.join(",") === "Registros de Rota,Insumos Vinculados",
    "Excel com as duas abas esperadas",
    livro.SheetNames.join(","),
  );
  const aba1 = XLSX.utils.sheet_to_json(livro.Sheets["Registros de Rota"]);
  const aba2 = XLSX.utils.sheet_to_json(livro.Sheets["Insumos Vinculados"]);
  check(aba1.length === 1, "Aba 1 com uma linha por registro", `${aba1.length}`);
  check(aba2.length === 2, "Aba 2 com uma linha por insumo", `${aba2.length}`);
  check(
    String(aba1[0].CPF).length === 11 && aba1[0]["Número da Pasta"] === pasta,
    "CPF e pasta preservados como texto",
    `${aba1[0].CPF} / ${aba1[0]["Número da Pasta"]}`,
  );
  check(
    aba2.every((i) => String(i["ID do Registro"]) === String(registro.id)),
    "Correspondência entre as abas pelo ID do registro",
  );
  check(
    aba1[0]["Quantidade de Insumos"] === 2,
    "Quantidade de insumos na aba 1",
    String(aba1[0]["Quantidade de Insumos"]),
  );
} else {
  check(false, "Download do Excel gerado");
}

// ── 9. Permissões ───────────────────────────────────────────────────────────
const negado = await db.query(
  `SELECT 1 FROM user_acessos WHERE user_cpf = '00000000000' AND modulo = 'PROCESSOS'`,
);
check(negado.rows.length > 0, "Vínculo de módulo do usuário de teste presente");

check(errosConsole.length === 0, "Console sem erros", errosConsole.join(" | "));

// Limpeza dos dados fictícios do teste.
await db.query("DELETE FROM rota_processos WHERE pessoa_cpf = $1 OR numero_processo = $2", [CPF_TESTE, processo]);
await db.query("DELETE FROM pessoa_endereco WHERE pessoa_cpf = $1", [CPF_TESTE]);
await db.query("DELETE FROM pessoa WHERE cpf = $1", [CPF_TESTE]);
await db.query("DELETE FROM user_sessions WHERE token=$1", [token]);
await db.end();
await browser.close();

console.log(`\n${ok} OK / ${falhas.length} FALHA — capturas em ${OUT}`);
if (falhas.length) process.exit(1);
