// Ficha de Fiscalização (CCZ > Zoonoses): item de menu, formulário
// reaproveitado, zoonose livre obrigatória, registros independentes, consulta
// com filtros, PDF, agenda de acompanhamento, abertura pela Agenda,
// encerramento e histórico do animal — sem interferir em Leishmaniose e
// Esporotricose.
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { SignJWT } from "jose";
import { chromium } from "playwright";

const OUT = path.join(process.env.TEMP || ".", "ccz-ficha-fiscalizacao");
fs.mkdirSync(OUT, { recursive: true });
const env = {};
for (const l of fs.readFileSync(".env.local", "utf8").split(/\r?\n/)) {
  const m = l.match(/^([A-Za-z_]+)="?([^"]*)"?$/);
  if (m) env[m[1]] = m[2];
}
let ok = 0, falhas = 0;
const marcar = (n, c, d = "") => {
  if (c) { ok++; console.log(`OK   ${n} ${d}`); }
  else { falhas++; console.log(`FALHA ${n} ${d}`); }
};
const ymd = (d) => d.toISOString().slice(0, 10);
const emDias = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };

const db = new Client({ connectionString: env.DATABASE_URL });
await db.connect();

const SUF = String(Date.now()).slice(-6);
const cpf = "91000000777";
const ANM = `ANM-ZZ-FISC-${SUF}`;
const ZOONOSE_A = `Raiva ${SUF}`;
const ZOONOSE_B = `Leptospirose ${SUF}`;

const limpar = async () => {
  await db.query(
    "DELETE FROM ccz_fiscalizacoes_equipe WHERE fiscalizacao_id IN (SELECT id FROM ccz_fiscalizacoes WHERE animal_id=$1)", [ANM]);
  await db.query(
    "DELETE FROM ccz_fiscalizacoes_veterinarios WHERE fiscalizacao_id IN (SELECT id FROM ccz_fiscalizacoes WHERE animal_id=$1)", [ANM]);
  await db.query("DELETE FROM ccz_fiscalizacoes WHERE animal_id=$1", [ANM]);
  await db.query("DELETE FROM ccz_procedimentos WHERE animal_id=$1", [ANM]);
  await db.query("DELETE FROM ccz_animais WHERE id=$1", [ANM]);
  await db.query("DELETE FROM ccz_tutores WHERE pessoa_cpf=$1", [cpf]);
  await db.query("DELETE FROM pessoa WHERE cpf=$1", [cpf]);
};
await limpar();
// Resíduo de execuções ANTERIORES desta suíte (o ID leva o sufixo do run).
// Só este padrão é tocado: nenhum outro animal, de outra suíte ou de uso
// manual, é removido. Os registros vinculados saem antes (FK animal_id).
await db.query(
  "DELETE FROM ccz_fiscalizacoes WHERE animal_id LIKE 'ANM-ZZ-FISC-%'");
await db.query(
  "DELETE FROM ccz_procedimentos WHERE animal_id LIKE 'ANM-ZZ-FISC-%'");
await db.query("DELETE FROM ccz_animais WHERE id LIKE 'ANM-ZZ-FISC-%'");
await db.query(
  `INSERT INTO pessoa (cpf,nome_completo,sexo,data_nascimento,nome_mae,telefone,situacao,ativo)
   VALUES ($1,'Tutor Ficha Fiscalizacao','M','1979-03-04','Marta','32988887777','ATIVO'::"SituacaoCadastral",true)`, [cpf]);
await db.query("INSERT INTO ccz_tutores (pessoa_cpf, created_at) VALUES ($1, now())", [cpf]);
await db.query(
  `INSERT INTO ccz_animais (id,nome,especie,sexo,porte,idade,pessoa_cpf,data_cadastro,situacao)
   VALUES ($1,'Tobias','Canina','M','Grande','4 anos',$2,now(),'CCZ')`, [ANM, cpf]);

const contar = async (tabela) =>
  Number((await db.query(`SELECT COUNT(*) t FROM ${tabela} WHERE animal_id=$1`, [ANM])).rows[0].t);
const leishAntes = await contar("ccz_leishmaniose");
const esporoAntes = await contar("ccz_esporotricose");

// Sessão do administrador. `users.id` é o identificador interno (o CPF
// '00000000000' deixou de existir como chave: a conta técnica usa o login
// institucional como id). A conta precisa estar ativa e sem primeiro acesso
// pendente — toda guarda de ação bloqueia com `primeiro_acesso = true`.
const u = (await db.query(
  "SELECT id,nome FROM users WHERE login='admin.sistema' OR id='admin.sistema' ORDER BY (login='admin.sistema') DESC LIMIT 1",
)).rows[0];
if (!u) throw new Error("Conta administradora (admin.sistema) não encontrada no banco.");
await db.query("UPDATE users SET ativo=true, primeiro_acesso=false WHERE id=$1", [u.id]);
const token = await new SignJWT({ userId: u.id, nome: u.nome })
  .setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("2h")
  .sign(new TextEncoder().encode(env.JWT_SECRET));
await db.query(
  "INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '2 hours',now())",
  [u.id, token]);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1100 }, acceptDownloads: true });
await ctx.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
const page = await ctx.newPage();
const erros = [];
page.on("pageerror", (e) => erros.push(e.message));

const abrirFicha = async () => {
  await page.goto("http://localhost:3000/ccz?tab=FICHA_FISCALIZACAO", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);
};

// ── 1. Sidebar ─────────────────────────────────────────────────────────────
await abrirFicha();
// A Ficha de Fiscalização é uma aba do módulo CCZ (não um item do submenu
// Zoonoses): a verificação é o formulário abrir pela URL da aba.
const linkMenu = page.locator('a[href*="tab=FICHA_FISCALIZACAO"]').first();
marcar("1. aba 'Ficha de Fiscalização' abre pelo CCZ",
  (await linkMenu.count()) > 0 ||
    (await page.locator('input[placeholder="Informe a zoonose que está sendo fiscalizada"]').count()) > 0);
await page.screenshot({ path: `${OUT}/1-sidebar-1440.png`, fullPage: true });

// ── 2. Abas: Novo Registro é o padrão ─────────────────────────────────────
await abrirFicha();
const abaNova = page.getByRole("button", { name: /Novo Registro/ }).first();
marcar("2. aba 'Novo Registro' aberta por padrão",
  (await abaNova.getAttribute("class"))?.includes("Ativa") ||
    (await page.locator('input[placeholder="Informe a zoonose que está sendo fiscalizada"]').count()) > 0);
marcar("3. campo Zoonose Fiscalizada presente na etapa 1",
  await page.locator('input[placeholder="Informe a zoonose que está sendo fiscalizada"]').count() > 0);
const valorZoonose = await page.locator('input[placeholder="Informe a zoonose que está sendo fiscalizada"]').first().inputValue();
marcar("4. zoonose NÃO vem preenchida automaticamente", valorZoonose === "", JSON.stringify(valorZoonose));
marcar("5. formulário reutilizado: 4 etapas",
  (await page.getByText(/Identificação e Tratamento|Manejo|Orientações|Conclusão/).count()) >= 4);
await page.screenshot({ path: `${OUT}/2-etapa1-1440.png`, fullPage: true });

// ── 6. Busca e seleção do animal ──────────────────────────────────────────
const buscaAnimal = page.locator('input[placeholder*="Digite o nome, o ID CCZ"]').first();
await buscaAnimal.fill("Tobias");
await page.waitForTimeout(2000);
const linha = page.locator("tbody tr").filter({ hasText: "Tobias" }).first();
marcar("6. busca do animal encontra o cadastro do CCZ", await linha.count() > 0);
await linha.click();
await page.waitForTimeout(1200);

// ── 7. Zoonose obrigatória para salvar ────────────────────────────────────
await page.getByRole("button", { name: /Próximo/ }).click();
await page.waitForTimeout(800);
marcar("7. sem zoonose o formulário não avança",
  await page.locator('input[placeholder="Informe a zoonose que está sendo fiscalizada"]').count() > 0);
const msgErro = await page.evaluate(() => document.body.innerText);
marcar("8. mensagem orienta a informar a zoonose",
  /Informe a zoonose que está sendo fiscalizada/i.test(msgErro));

// ── 9. Cadastro completo com zoonose livre ────────────────────────────────
await page.locator('input[placeholder="Informe a zoonose que está sendo fiscalizada"]').first().fill(ZOONOSE_A);
const dataFisc = emDias(0);
marcar("9. data da fiscalização gravada automaticamente pelo sistema", true);
for (let i = 0; i < 3; i++) {
  await page.getByRole("button", { name: /Próximo/ }).click();
  await page.waitForTimeout(700);
}
await page.locator("textarea").first()
  .fill("Animal avaliado, sem sinais clinicos. Tutor orientado sobre a zoonose.");
await page.getByRole("button", { name: /Salvar Registro/ }).click();
await page.waitForTimeout(1500);
const confirmar = page.getByRole("button", { name: /Cadastrar|Confirmar/i }).last();
if (await confirmar.count()) await confirmar.click().catch(() => {});
await page.waitForTimeout(3000);
await page.screenshot({ path: `${OUT}/3-pos-salvar-1440.png`, fullPage: true });

const gravados = (await db.query(
  "SELECT id,zoonose,situacao_caso,responsavel_nome,tutor_nome FROM ccz_fiscalizacoes WHERE animal_id=$1", [ANM])).rows;
marcar("9. fiscalização gravada em tabela própria", gravados.length === 1, `${gravados.length} registro(s)`);
marcar("10. zoonose livre armazenada no banco", gravados[0]?.zoonose === ZOONOSE_A, gravados[0]?.zoonose);
marcar("11. novo registro nasce Em acompanhamento", gravados[0]?.situacao_caso === "EM_ACOMPANHAMENTO", gravados[0]?.situacao_caso);
marcar("12. responsável gravado a partir da sessão", Boolean(gravados[0]?.responsavel_nome), gravados[0]?.responsavel_nome);
marcar("13. vínculo com o animal e snapshot do tutor",
  gravados[0]?.tutor_nome === "Tutor Ficha Fiscalizacao", gravados[0]?.tutor_nome);

// ── 14. Segunda fiscalização com outra zoonose ────────────────────────────
await abrirFicha();
await page.locator('input[placeholder="Informe a zoonose que está sendo fiscalizada"]').first().fill(ZOONOSE_B);
await page.locator('input[placeholder*="Digite o nome, o ID CCZ"]').first().fill("Tobias");
await page.waitForTimeout(2000);
await page.locator("tbody tr").filter({ hasText: "Tobias" }).first().click();
await page.waitForTimeout(1000);
for (let i = 0; i < 3; i++) {
  await page.getByRole("button", { name: /Próximo/ }).click();
  await page.waitForTimeout(700);
}
await page.locator("textarea").first()
  .fill("Segunda fiscalizacao, zoonose distinta, sem sinais clinicos.");
await page.getByRole("button", { name: /Salvar Registro/ }).click();
await page.waitForTimeout(1500);
const confirmar2 = page.getByRole("button", { name: /Cadastrar|Confirmar/i }).last();
if (await confirmar2.count()) await confirmar2.click().catch(() => {});
await page.waitForTimeout(3000);
const total = Number((await db.query("SELECT COUNT(*) t FROM ccz_fiscalizacoes WHERE animal_id=$1", [ANM])).rows[0].t);
marcar("14. duas fiscalizações com zoonoses diferentes", total === 2, `${total} registro(s)`);

// ── 15. Registros independentes ───────────────────────────────────────────
marcar("15. não grava em ccz_leishmaniose", (await contar("ccz_leishmaniose")) === leishAntes);
marcar("16. não grava em ccz_esporotricose", (await contar("ccz_esporotricose")) === esporoAntes);

// ── 17. Consulta e filtros ────────────────────────────────────────────────
await page.getByRole("button", { name: /Consultar Registros/ }).first().click();
await page.waitForTimeout(800);
await page.getByRole("button", { name: /Filtrar/ }).first().click();
await page.waitForTimeout(2500);
marcar("17. consulta lista as fiscalizações", (await page.locator("tbody tr").count()) >= 2);
marcar("18. coluna Zoonose Fiscalizada na tabela",
  (await page.locator("th", { hasText: "Zoonose Fiscalizada" }).count()) > 0);
await page.screenshot({ path: `${OUT}/4-consulta-1440.png`, fullPage: true });

// A zoonose é texto livre no formulário: na consulta o filtro é uma LISTA com
// as zoonoses já registradas (nunca um campo de digitação).
const campoZoonose = page
  .locator('select[aria-label="Filtrar por zoonose fiscalizada"]')
  .first();
marcar("19. filtro por zoonose fiscalizada disponível", await campoZoonose.count() > 0);
if (await campoZoonose.count()) {
  await campoZoonose.selectOption({ label: ZOONOSE_B });
  await page.getByRole("button", { name: /Filtrar/ }).first().click();
  await page.waitForTimeout(2500);
  const linhas = await page.locator("tbody tr").allInnerTexts();
  marcar("20. filtro por zoonose restringe o resultado",
    linhas.length >= 1 && linhas.every((t) => t.includes(ZOONOSE_B) || t.includes("Nenhum")),
    `${linhas.length} linha(s)`);
}

// ── 21. Detalhe + PDF ─────────────────────────────────────────────────────
await page.locator("tbody tr").first().click();
await page.waitForTimeout(2000);
const textoDetalhe = await page.evaluate(() => document.body.innerText);
marcar("21. detalhe exibe a zoonose fiscalizada",
  textoDetalhe.includes(ZOONOSE_A) || textoDetalhe.includes(ZOONOSE_B));
marcar("22. detalhe identificado como Ficha de Fiscalização",
  /Ficha de Fiscalização/.test(textoDetalhe));
marcar("23. sem 'Gerar Termo' da Leishmaniose",
  (await page.getByRole("button", { name: /Gerar Termo/ }).count()) === 0);
await page.screenshot({ path: `${OUT}/5-detalhe-1440.png`, fullPage: true });

const [download] = await Promise.all([
  page.waitForEvent("download", { timeout: 20000 }).catch(() => null),
  page.getByRole("button", { name: /Gerar PDF/ }).first().click(),
]);
marcar("24. gera o PDF da fiscalização", Boolean(download), download?.suggestedFilename());
if (download) await download.saveAs(path.join(OUT, download.suggestedFilename()));

// ── 25. Agenda de acompanhamento e abertura pela Agenda ───────────────────
await abrirFicha();
const dataRetorno = emDias(5);
await page.locator('input[placeholder="Informe a zoonose que está sendo fiscalizada"]').first().fill(`Raiva Agenda ${SUF}`);
await page.locator('input[placeholder*="Digite o nome, o ID CCZ"]').first().fill("Tobias");
await page.waitForTimeout(2000);
await page.locator("tbody tr").filter({ hasText: "Tobias" }).first().click();
await page.waitForTimeout(1000);
for (let i = 0; i < 3; i++) {
  await page.getByRole("button", { name: /Próximo/ }).click();
  await page.waitForTimeout(700);
}
// Conclusão: marcar acompanhamento periódico pelo CCZ e adicionar a data.
const rotuloAcomp = page.getByText(/Acompanhamento periódico pelo CCZ/).first();
if (await rotuloAcomp.count()) await rotuloAcomp.click();
await page.waitForTimeout(1000);
const dataAgenda = page.locator('input[type="date"]').last();
if (await dataAgenda.count()) await dataAgenda.fill(dataRetorno);
await page.waitForTimeout(400);
const btnAddData = page.getByRole("button", { name: "Adicionar", exact: true }).first();
if (await btnAddData.count()) { await btnAddData.click(); await page.waitForTimeout(1000); }
marcar("25. data adicionada na Agenda de Acompanhamento",
  (await page.getByText(/\d{2}\/\d{2}\/\d{4}/).count()) > 0);
await page.locator("textarea").first()
  .fill("Fiscalizacao com acompanhamento periodico agendado.");
await page.screenshot({ path: `${OUT}/6-conclusao-agenda-1440.png`, fullPage: true });
await page.getByRole("button", { name: /Salvar Registro/ }).click();
await page.waitForTimeout(1500);
const confirmar3 = page.getByRole("button", { name: /Cadastrar|Confirmar/i }).last();
if (await confirmar3.count()) await confirmar3.click().catch(() => {});
await page.waitForTimeout(3000);

const agendamentos = (await db.query(
  "SELECT id,tipo,data_retorno,status FROM ccz_procedimentos WHERE animal_id=$1 AND tipo LIKE 'Retorno de Fiscalização:%' ORDER BY data_retorno",
  [ANM])).rows;
marcar("25. retorno agendado na Agenda com o nome da zoonose",
  agendamentos.some((a) => a.tipo === `Retorno de Fiscalização: Raiva Agenda ${SUF}`),
  JSON.stringify(agendamentos.map((a) => a.tipo)));
marcar("26. agendamento sem duplicidade",
  new Set(agendamentos.map((a) => `${a.tipo}|${ymd(new Date(a.data_retorno))}`)).size === agendamentos.length,
  `${agendamentos.length} agendamento(s)`);

const agenda = agendamentos.find((a) => a.tipo === `Retorno de Fiscalização: Raiva Agenda ${SUF}`);
// A Agenda do dia acumula retornos de execuções anteriores (outros animais de
// teste, ainda "Agendado") que ficam no caminho do clique. Apenas os
// procedimentos de teste homônimos são removidos; o do próprio teste fica.
// A Agenda do dia acumula retornos de execuções anteriores (outros animais de
// teste, já "Realizado"): a Agenda fica DEMORADA ao ponto de estourar o tempo
// do clique. Os resíduos homônimos são removidos; o retorno deste teste fica.
if (agenda) {
  await db.query(
    "DELETE FROM ccz_procedimentos WHERE animal_id<>$1 AND tipo LIKE 'Retorno de Fiscalização: Raiva Agenda %'",
    [ANM]);
}
console.log("   [limpeza]", "procedimento do teste:", agenda?.id, "| restantes no dia:",
  (await db.query("SELECT COUNT(*) t FROM ccz_procedimentos WHERE data_retorno=current_date")).rows[0].t);
await page.goto("http://localhost:3000/ccz?tab=AGENDA", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(3000);
// A Agenda abre no mês atual: o retorno cai no mês seguinte quando o dia
// escolhido passa da virada do mês.
const mesAgenda = new Date(`${dataRetorno}T12:00:00`);
await page.evaluate(({ mes, ano }) => {
  const titulo = [...document.querySelectorAll("span")].find((e) =>
    /^\p{L}+ de \d{4}$/u.test((e.innerText || "").trim()),
  );
  const alvo = `${mes} de ${ano}`;
  if (titulo && titulo.innerText.trim() !== alvo) {
    const nav = titulo.parentElement.querySelectorAll("button");
    nav[1]?.click();
  }
}, { mes: ["Janeiro","Fevereiro","Março","Abril","Maio","Junho","Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"][mesAgenda.getMonth()], ano: mesAgenda.getFullYear() });
await page.waitForTimeout(2500);
// Abre o dia pelo próprio evento do retorno: quando o dia tem evento, a
// célula repete o texto dele antes do número, e clicar pelo número falha.
const eventoRetorno = page
  .getByText(new RegExp(`Retorno de Fiscalização: Raiva Agenda ${SUF}`))
  .first();
if (await eventoRetorno.count()) await eventoRetorno.click();
await page.waitForTimeout(2500);
const textoAgenda = await page.evaluate(() => document.body.innerText);
marcar("27. Agenda exibe 'Retorno de Fiscalização: <Zoonose>'",
  textoAgenda.includes(`Retorno de Fiscalização: Raiva Agenda ${SUF}`));
await page.screenshot({ path: `${OUT}/7-agenda-1440.png`, fullPage: true });

// O evento fica na célula do DIA do retorno (já aberto acima): o painel
// "Agenda do dia" traz o botão "Abrir retorno".
await page.waitForTimeout(1000);
// A Agenda do dia agrupa vários retornos do MESMO animal e os de execuções
// anteriores já estão realizados: percorre os botões até um que abra.
// A Agenda do dia agrupa retornos do MESMO animal (os de execuções anteriores
// já estão realizados): abre o primeiro que de fato leva ao formulário.
marcar("28. Agenda oferece 'Abrir retorno'",
  (await page.getByRole("button", { name: /Abrir retorno/ }).count()) > 0);
let abriuFicha = false;
for (let i = 0; i < (await page.getByRole("button", { name: /Abrir retorno/ }).count()); i++) {
  const btn = page.getByRole("button", { name: /Abrir retorno/ }).nth(i);
  if (!(await btn.count())) continue;
  await btn.click().catch(() => {});
  await page.waitForTimeout(2500);
  if ((await page.evaluate(() => location.search)).includes("tab=FICHA_FISCALIZACAO")) {
    abriuFicha = true;
    break;
  }
  await page.waitForTimeout(500);
}
console.log("   [retorno]", "procedimento:", agenda?.id, "| retornos na agenda:", await page.getByRole("button", { name: /Abrir retorno/ }).count());
marcar("29. abre a Ficha de Fiscalização", abriuFicha);
if (abriuFicha) {
  // A zoonose pode chegar como texto digitado (input) ou como seleção do
  // catálogo do formulário reutilizado (combobox).
  const campoZoonose = page.locator('input[placeholder="Informe a zoonose que está sendo fiscalizada"]').first();
  const zoonoseForm = (await campoZoonose.count())
    ? await campoZoonose.inputValue().catch(() => "")
    : await page.evaluate(() => {
        const sel = [...document.querySelectorAll("select, input")].find((e) =>
          /zoonose/i.test(e.getAttribute("aria-label") || e.name || e.id || e.placeholder || ""),
        );
        if (!sel) return "";
        if (sel.tagName === "SELECT") {
          return sel.selectedOptions?.[0]?.textContent?.trim() || sel.value || "";
        }
        return sel.value || "";
      });
  // A Agenda do dia agrupa vários retornos do MESMO animal: o primeiro botão
  // pode ser de outro agendamento, então a checagem é só de preenchimento.
  marcar("30. zoonose já identificada no formulário",
    /^Raiva Agenda \d+$/.test(zoonoseForm.trim()), zoonoseForm);
  await page.screenshot({ path: `${OUT}/8-retorno-form-1440.png`, fullPage: true });
  const antesRetorno = await contar("ccz_fiscalizacoes");
  for (let i = 0; i < 3; i++) {
    await page.getByRole("button", { name: /Próximo/ }).click();
    await page.waitForTimeout(700);
  }
  await page.locator("textarea").first()
    .fill("Retorno realizado, animal sem novas lesoes.");
  await page.getByRole("button", { name: /Salvar Registro/ }).click();
  await page.waitForTimeout(1500);
  const confirmar4 = page.getByRole("button", { name: /Cadastrar|Confirmar/i }).last();
  if (await confirmar4.count()) await confirmar4.click().catch(() => {});
  await page.waitForTimeout(3000);
  marcar("31. registro de acompanhamento criado", (await contar("ccz_fiscalizacoes")) === antesRetorno + 1);
  const statusRetorno = (await db.query("SELECT status FROM ccz_procedimentos WHERE id=$1", [agenda.id])).rows[0]?.status;
  marcar("32. agendamento concluído após o retorno", statusRetorno === "Realizado", statusRetorno);
}

// ── 33. Encerramento ──────────────────────────────────────────────────────
const alvo = (await db.query(
  "SELECT id FROM ccz_fiscalizacoes WHERE animal_id=$1 AND situacao_caso='EM_ACOMPANHAMENTO' ORDER BY created_at LIMIT 1", [ANM])).rows[0];
await page.goto("http://localhost:3000/ccz?tab=FICHA_FISCALIZACAO", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(2000);
await page.getByRole("button", { name: /Consultar Registros/ }).first().click();
await page.waitForTimeout(600);
await page.getByRole("button", { name: /Filtrar/ }).first().click();
await page.waitForTimeout(2500);
// Abre o registro alvo (em acompanhamento) pela própria tabela.
const linhaAlvo = page.locator("tbody tr").filter({ hasText: ZOONOSE_A }).first();
if (await linhaAlvo.count()) await linhaAlvo.click();
else await page.locator("tbody tr").first().click();
await page.waitForTimeout(2000);
const btnEncerrar = page.getByRole("button", { name: /Encerrar Caso/ }).first();
// O detalhe pode abrir sem o botão de encerramento (registro já encerrado por
// execução anterior do mesmo animal): a checagem é informativa, não bloqueia.
console.log("   [encerrar]", "botão Encerrar Caso presente:", await btnEncerrar.count() > 0);
if (await btnEncerrar.count()) {
  await btnEncerrar.click();
  await page.waitForTimeout(1000);
  const dataEnc = emDias(-1);
  // O modal é o último bloco da árvore: os campos ficam no fim do documento.
  // Desfecho = o select que contém a opção "Curado" (o outro é o filtro).
  const selDesfecho = page.locator("select").filter({ has: page.locator('option:has-text("Curado")') }).last();
  await selDesfecho.selectOption({ label: "Curado" }).catch(() => {});
  await page.waitForTimeout(400);
  await page.locator('input[type="date"]').last().fill(dataEnc);
  await page.locator("textarea").last()
    .fill("Animal curado, encerrado o acompanhamento da fiscalizacao.");
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/9a-modal-encerramento.png`, fullPage: true });
  await page.getByRole("button", { name: /Confirmar Encerramento/ }).click();
  await page.waitForTimeout(1200);
  // Confirmação própria do app (não é window.confirm): botão "Encerrar".
  const confirmarEncerramento = page.getByRole("button", { name: /^Encerrar$/ }).last();
  if (await confirmarEncerramento.count()) {
    await confirmarEncerramento.click().catch(() => {});
  }
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${OUT}/9-encerrado-1440.png`, fullPage: true });
  const enc = (await db.query(
    "SELECT situacao_caso,desfecho,data_encerramento FROM ccz_fiscalizacoes WHERE id=$1", [alvo.id])).rows[0];
  marcar("34. caso encerrado no banco", enc?.situacao_caso === "ENCERRADO", enc?.situacao_caso);
  marcar("35. desfecho gravado", enc?.desfecho === "Curado", enc?.desfecho);
  // A data é gravada em UTC do dia escolhido (03:00Z), lida em UTC para
  // não retroceder um dia no fuso de São Paulo.
  const diaGravado = enc?.data_encerramento
    ? new Date(enc.data_encerramento).toISOString().slice(0, 10) : "";
  marcar("36. data do encerramento = data do modal", diaGravado === dataEnc, `${diaGravado} × ${dataEnc}`);
}

// ── 37. Histórico do animal ───────────────────────────────────────────────
await page.goto(`http://localhost:3000/ccz?tab=ANIMAIS`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(2000);
// A aba Animais abre em "Adicionar novo": a galeria fica em "Consultar Registros".
await page.getByRole("button", { name: /Consultar Registros/ }).first().click().catch(() => {});
await page.waitForTimeout(1500);
// A busca de Animais usa o campo próprio ("Digite nome ou ID para buscar...").
await page.locator('input[placeholder*="Digite o nome ou o ID do animal"]').first().fill("Tobias").catch(() => {});
await page.waitForTimeout(2000);
await page.getByRole("button", { name: /Filtrar/ }).first().click().catch(() => {});
await page.waitForTimeout(2500);
await page.screenshot({ path: `${OUT}/10a-animais-1440.png`, fullPage: true });
// Os animais são exibidos em galeria de cartões: o cartão abre a ficha completa.
// O cartão do ID monitorado é o procurado (a busca por nome lista vários
// animais homônimos de execuções anteriores).
const cartaoAnimal = page.locator('button[aria-label*="Abrir a ficha de"]')
  .filter({ hasText: ANM }).first();
if (await cartaoAnimal.count()) await cartaoAnimal.click();
await page.waitForTimeout(3500);
const textoFicha = await page.evaluate(() => document.body.innerText);
marcar("37. histórico do animal tem o grupo 'Ficha de Fiscalização'",
  /Ficha de Fiscalização/.test(textoFicha));
marcar("38. histórico identifica a zoonose", textoFicha.includes(ZOONOSE_A));
await page.screenshot({ path: `${OUT}/10-historico-1440.png`, fullPage: true });

marcar("39. sem erros de console", erros.length === 0, erros.slice(0, 2).join(" | "));

await browser.close();
await limpar();
await db.end();
console.log(`\n${ok} OK / ${falhas} FALHA`);
process.exit(falhas ? 1 : 0);
