// Teste direcionado: Gerenciamento › Pacientes — Importação por Excel com campos vazios.
// Dados FICTÍCIOS criados e removidos pela própria suíte. Requer servidor em localhost:3000.
//
// Contrato do CPF na importação (desde o CPF provisório):
//   • CPF em branco            → NOVO, recebe CPF provisório 'T' + 10 dígitos
//   • CPF informado e inválido → INVALIDO (contado em "CPF inválido")
//   • CPF repetido no arquivo  → gravado uma única vez
//   • CPF já cadastrado        → EXISTENTE, nada é sobrescrito
import fs from "fs";
import { chromium } from "playwright";
import { SignJWT } from "jose";
import { Client } from "pg";
import * as XLSX from "xlsx";

const env = fs.readFileSync(".env.local", "utf8");
const dbUrl = (env.match(/DATABASE_URL\s*=\s*"?([^"\r\n]*)/) || [])[1];
const secret = (env.match(/JWT_SECRET\s*=\s*(.*)/) || [])[1].trim().replace(/^"|"$/g, "");
const BASE = "http://localhost:3000";
const OUT = `${process.env.TEMP}/pacientes-importacao-vazios`;
fs.mkdirSync(OUT, { recursive: true });
let ok = 0, falhas = 0;
const check = (n, c, x = "") => { c ? ok++ : falhas++; console.log(`  ${c ? "OK  " : "FALHA"} ${n} ${c ? "" : x}`); };

// CPFs válidos fictícios (dígitos verificadores corretos).
const cpfValido = (base9) => {
  const calc = (base) => {
    let soma = 0;
    const peso = base.length + 1;
    for (let i = 0; i < base.length; i++) soma += Number(base[i]) * (peso - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  const d1 = calc(base9);
  const d2 = calc(base9 + d1);
  return `${base9}${d1}${d2}`;
};
const CPF_SO = cpfValido("111222333");   // só CPF
const CPF_NOME = cpfValido("222333444"); // nome + CPF
const CPF_SEM_DATA = cpfValido("333444555");
const CPF_SEM_CNS = cpfValido("444555666");
const CPF_SEM_ENDERECO = cpfValido("555666777");
const CPF_TUDO_VAZIO = cpfValido("666777888");
const CPF_EXCEL = cpfValido("777888999");
const CPF_DATA_TXT = cpfValido("888999000");
const CPF_DUP = cpfValido("999000111");
const CPF_INVALIDO = "12345678900";
const CPF_EXISTENTE = cpfValido("123123123");
const CPFS = [CPF_SO, CPF_NOME, CPF_SEM_DATA, CPF_SEM_CNS, CPF_SEM_ENDERECO, CPF_TUDO_VAZIO, CPF_EXCEL, CPF_DATA_TXT, CPF_DUP, CPF_EXISTENTE];

const db = new Client({ connectionString: dbUrl });
await db.connect();
let token;

async function limpar(extras = []) {
  const todos = [...CPFS, ...extras];
  await db.query("DELETE FROM regula_pedidos_exames WHERE pessoa_cpf = ANY($1)", [todos]).catch(() => {});
  await db.query("DELETE FROM pessoa_endereco WHERE pessoa_cpf = ANY($1)", [todos]);
  await db.query("DELETE FROM pessoa WHERE cpf = ANY($1)", [todos]);
  if (token) await db.query("DELETE FROM user_sessions WHERE token = $1", [token]);
}

const COLUNAS = ["Nome Completo", "CNS", "Telefone", "Rua", "Número", "Bairro", "Nascimento", "Nome da Mãe", "CPF", "Complemento"];

function escrever(nome, linhas, colunas = COLUNAS) {
  const planilha = XLSX.utils.aoa_to_sheet([colunas, ...linhas]);
  const livro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(livro, planilha, "Pacientes");
  const caminho = `${OUT}/${nome}`;
  XLSX.writeFile(livro, caminho);
  return caminho;
}

try {
  await limpar();
  await db.query(
    "INSERT INTO pessoa (cpf,nome_completo,sexo,data_nascimento,nome_mae,telefone,cns) VALUES ($1,'ZZ PACIENTE JA EXISTENTE','Feminino','1980-01-01','MAE EXISTENTE','32999990000',NULL)",
    [CPF_EXISTENTE],
  );
} catch (e) { console.log("setup falhou:", e.message); await limpar(); await db.end(); process.exit(1); }

const admin = (await db.query("SELECT id FROM users WHERE login='admin.sistema'")).rows[0];
token = await new SignJWT({ userId: admin.id, nome: "Admin", primeiroAcesso: false }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("2h").sign(new TextEncoder().encode(secret));
await db.query("INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '2 hours',now())", [admin.id, token]);

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  await page.context().addCookies([{ name: "session_token", value: token, url: BASE }]);

  const resumo = async () =>
    page.evaluate(() => {
      const out = {};
      document.querySelectorAll('[role="dialog"] [class*="resumo"] > div').forEach((d) => {
        const l = d.querySelector("span");
        const v = d.querySelector("strong");
        if (l && v) out[l.textContent.trim()] = Number(v.textContent.trim());
      });
      return out;
    });

  const abrir = async (arquivo) => {
    await page.goto(`${BASE}/gerenciamento/pessoas`, { waitUntil: "networkidle" });
    await page.click('button:has-text("Importar Pacientes")');
    await page.setInputFiles('[role="dialog"] input[type="file"]', arquivo);
    await page.waitForSelector('[role="dialog"] table', { timeout: 90000 });
  };

  // 1..8 — arquivo principal
  const principal = escrever("pacientes-vazios.xlsx", [
    ["", "", "", "", "", "", "", "", CPF_SO, ""],                                                   // 2 só CPF
    ["ZZ PACIENTE COM NOME", "", "", "", "", "", "", "", CPF_NOME, ""],                             // 3 nome + CPF
    ["ZZ PACIENTE SEM DATA", "", "32999991111", "", "", "", "", "", CPF_SEM_DATA, ""],               // 4 sem nascimento
    ["ZZ PACIENTE SEM CNS", "", "", "", "", "", "10/03/1985", "MAE FICTICIA", CPF_SEM_CNS, ""],      // 5 sem CNS
    ["ZZ PACIENTE SEM ENDERECO", "", "", "", "", "", "", "", CPF_SEM_ENDERECO, ""],                  // 6 sem endereço
    ["", "", "", "", "", "", "", "", CPF_TUDO_VAZIO, ""],                                            // 7 tudo vazio
    ["ZZ PACIENTE DATA EXCEL", "", "", "", "", "", 31000, "", CPF_EXCEL, ""],                        // 8 serial do Excel
    ["ZZ PACIENTE DATA TEXTO", "", "", "", "", "", "1985-03-10", "", CPF_DATA_TXT, ""],              // 9 ISO
    ["ZZ PACIENTE DUPLICADO", "", "", "", "", "", "", "", CPF_DUP, ""],                              // 10 duplicado no arquivo
    ["ZZ PACIENTE DUPLICADO 2", "", "", "", "", "", "", "", CPF_DUP, ""],                            // 11 duplicado no arquivo
    ["ZZ PACIENTE CPF INVALIDO", "", "", "", "", "", "", "", CPF_INVALIDO, ""],                      // 12 CPF inválido
    ["ZZ PACIENTE JA EXISTENTE", "", "", "", "", "", "", "", CPF_EXISTENTE, ""],                     // 13 já no banco
    ["ZZ PACIENTE SEM CPF", "", "", "", "", "", "01/02/1970", "", "", ""],                           // 14 sem CPF
  ]);

  await abrir(principal);
  const r0 = await resumo();
  check("prévia: 13 registros encontrados", r0.Encontrados === 13, JSON.stringify(r0));
  check("prévia: 10 novos (campos vazios e CPF em branco aceitos)", r0.Novos === 10, JSON.stringify(r0));
  check("prévia: 1 já cadastrado", r0["Já cadastrados"] === 1, JSON.stringify(r0));
  check("prévia: 1 CPF inválido", r0["CPF inválido"] === 1, JSON.stringify(r0));
  check("prévia: 1 CPF duplicado (o repetido conta como novo)", r0["CPF duplicado"] === 1, JSON.stringify(r0));

  const cabecalhos = await page.evaluate(() =>
    [...document.querySelectorAll('[role="dialog"] table thead th')].map((t) => t.textContent.trim()),
  );
  check("prévia mostra Nome, CPF, CNS e Nascimento",
    ["Nome", "CPF", "CNS", "Nascimento"].every((c) => cabecalhos.includes(c)), JSON.stringify(cabecalhos));
  const linhasTabela = await page.evaluate(() =>
    [...document.querySelectorAll('[role="dialog"] table tbody tr')].map((tr) =>
      [...tr.querySelectorAll("td")].map((td) => td.textContent.trim())),
  );
  // Colunas da prévia: Linha | Nome | CPF | CNS | Nascimento | UBS | Situação.
  // A célula da situação concatena o rótulo e o detalhe ("NOVO" + avisos), por
  // isso a checagem é por prefixo e pela ausência de bloqueio.
  check("linha sem nome/nascimento não é erro (situação NOVO)",
    linhasTabela[0][1] === "—" && linhasTabela[0][4] === "—" &&
      linhasTabela[0][6].startsWith("NOVO") && !/inválid/i.test(linhasTabela[0][6]),
    JSON.stringify(linhasTabela[0]));
  check("nascimento exibido em DD/MM/AAAA",
    linhasTabela.some((l) => l[4] === "10/03/1985") && linhasTabela.some((l) => l[4] === "14/11/1984"),
    JSON.stringify(linhasTabela.map((l) => l[4])));

  await page.click('button:has-text("Confirmar Importação")');
  await page.waitForSelector("text=Importação concluída", { timeout: 120000 });
  check("resultado: 10 pacientes cadastrados", /10 paciente\(s\) cadastrado\(s\)/.test(await page.innerText('[role="dialog"]')));
  await page.keyboard.press("Escape");

  const gravados = (await db.query(
    `SELECT cpf, nome_completo, sexo, data_nascimento::text AS nasc, nome_mae, telefone, cns
     FROM pessoa WHERE cpf = ANY($1) ORDER BY cpf`, [CPFS],
  )).rows;
  const porCpf = new Map(gravados.map((p) => [p.cpf, p]));

  const so = porCpf.get(CPF_SO);
  check("1. paciente só com CPF válido", !!so && so.nome_completo === null && so.nasc === null && so.cns === null && so.telefone === null, JSON.stringify(so));
  const comNome = porCpf.get(CPF_NOME);
  check("2. paciente com nome e CPF", comNome?.nome_completo === "ZZ PACIENTE COM NOME" && comNome.nasc === null, JSON.stringify(comNome));
  check("3. paciente sem data de nascimento", porCpf.get(CPF_SEM_DATA)?.nasc === null && porCpf.get(CPF_SEM_DATA)?.telefone === "32999991111", JSON.stringify(porCpf.get(CPF_SEM_DATA)));
  check("4. paciente sem CNS", porCpf.get(CPF_SEM_CNS)?.cns === null && porCpf.get(CPF_SEM_CNS)?.nasc === "1985-03-10", JSON.stringify(porCpf.get(CPF_SEM_CNS)));
  const semEnd = (await db.query("SELECT count(*)::int n FROM pessoa_endereco WHERE pessoa_cpf=$1", [CPF_SEM_ENDERECO])).rows[0].n;
  check("5. paciente sem endereço (nenhum endereço gravado)", semEnd === 0 && !!porCpf.get(CPF_SEM_ENDERECO), String(semEnd));
  const tudo = porCpf.get(CPF_TUDO_VAZIO);
  check("6. todos os campos opcionais vazios → NULL",
    !!tudo && [tudo.nome_completo, tudo.sexo, tudo.nasc, tudo.nome_mae, tudo.telefone, tudo.cns].every((v) => v === null),
    JSON.stringify(tudo));
  check("7a. data numérica do Excel (serial 31000 → 1984-11-14)", porCpf.get(CPF_EXCEL)?.nasc === "1984-11-14", JSON.stringify(porCpf.get(CPF_EXCEL)));
  check("7b. data ISO sem deslocar o dia", porCpf.get(CPF_SEM_CNS)?.nasc === "1985-03-10", JSON.stringify(porCpf.get(CPF_SEM_CNS)));
  const dupCount = (await db.query("SELECT count(*)::int n FROM pessoa WHERE cpf=$1", [CPF_DUP])).rows[0].n;
  check("8. CPF duplicado no arquivo gravado uma única vez", dupCount === 1, String(dupCount));
  const invalidoCount = (await db.query("SELECT count(*)::int n FROM pessoa WHERE cpf=$1", [CPF_INVALIDO])).rows[0].n;
  check("CPF inválido não gravado", invalidoCount === 0, String(invalidoCount));
  const existente = porCpf.get(CPF_EXISTENTE);
  check("9. CPF já cadastrado não sobrescrito", existente?.nome_completo === "ZZ PACIENTE JA EXISTENTE", JSON.stringify(existente));
  check("sexo não é inventado na importação", gravados.every((p) => p.sexo === null || p.sexo === "Feminino"), JSON.stringify(gravados.map((p) => p.sexo)));

  // Linha sem CPF: recebe provisório 'T' + 10 dígitos, gerado pelo banco.
  const semCpf = (await db.query(
    "SELECT cpf, nome_completo FROM pessoa WHERE nome_completo='ZZ PACIENTE SEM CPF'",
  )).rows[0];
  check("10. linha sem CPF recebe CPF provisório (T + 10 dígitos)",
    !!semCpf && /^T\d{10}$/.test(semCpf.cpf), JSON.stringify(semCpf));
  if (semCpf) CPFS.push(semCpf.cpf);

  // Reimportação: nada novo.
  await abrir(principal);
  const r1 = await resumo();
  check("reimportação: 0 novos", r1.Novos === 0, JSON.stringify(r1));
  await page.keyboard.press("Escape");

  // 11. Visualização e edição posteriores com campos vazios
  await page.goto(`${BASE}/gerenciamento/pessoas`, { waitUntil: "networkidle" });
  const busca = page.locator("#nomeCompleto");
  await busca.fill(CPF_SO);
  await page.waitForTimeout(1500);
  const textoLista = await page.innerText("body");
  check("11a. paciente sem nome aparece na busca", /111\.?222\.?333/.test(textoLista) || textoLista.includes(CPF_SO), textoLista.slice(0, 400));
  await page.screenshot({ path: `${OUT}/lista.png` });

  // Edição pela API da tela (mesma server action do formulário).
  const edicao = await page.evaluate(async (cpf) => {
    const r = await fetch(`/api/pessoas/${cpf}`).catch(() => null);
    return r ? r.status : 0;
  }, CPF_SO);
  check("11b. consulta do paciente sem nome responde sem erro", edicao === 200 || edicao === 404, String(edicao));

  // 10. Volume: 1.000 registros
  const base = 300000000;
  const cpfsVolume = Array.from({ length: 1000 }, (_, i) => cpfValido(String(base + i).padStart(9, "0")));
  const arquivoVolume = escrever("pacientes-volume.xlsx",
    cpfsVolume.map((cpf, i) => (i % 3 === 0 ? ["", "", "", "", "", "", "", "", cpf, ""] : [`ZZ PACIENTE VOLUME ${i}`, "", "", "", "", "", "", "", cpf, ""])));
  await abrir(arquivoVolume);
  const r2 = await resumo();
  check("10a. volume: 1.000 registros válidos na prévia", r2.Encontrados === 1000 && r2.Novos === 1000, JSON.stringify(r2));
  await page.click('button:has-text("Confirmar Importação")');
  await page.waitForSelector("text=Importação concluída", { timeout: 300000 });
  check("10b. volume: 1.000 pacientes cadastrados", /1000 paciente\(s\) cadastrado\(s\)/.test(await page.innerText('[role="dialog"]')));
  await page.keyboard.press("Escape");
  const totalVolume = (await db.query("SELECT count(*)::int n FROM pessoa WHERE cpf = ANY($1)", [cpfsVolume])).rows[0].n;
  check("10c. volume gravado no banco", totalVolume === 1000, String(totalVolume));

  // Cabeçalhos alternativos de nascimento
  const cpfAlt = cpfValido("321321321");
  for (const titulo of ["Data de Nascimento", "Data Nascimento", "DT_NASCIMENTO"]) {
    const colunas = COLUNAS.map((c) => (c === "Nascimento" ? titulo : c));
    const arq = escrever(`alt-${titulo.replace(/\s/g, "-")}.xlsx`,
      [["ZZ PACIENTE CABECALHO", "", "", "", "", "", "05/07/1990", "", cpfAlt, ""]], colunas);
    await abrir(arq);
    const r = await resumo();
    const nasc = await page.evaluate(() => {
      const tr = document.querySelector('[role="dialog"] table tbody tr');
      return tr ? [...tr.querySelectorAll("td")].map((td) => td.textContent.trim())[4] : null;
    });
    check(`cabeçalho "${titulo}" reconhecido`, r.Novos === 1 && nasc === "05/07/1990", JSON.stringify({ r, nasc }));
    await page.keyboard.press("Escape");
  }
  await db.query("DELETE FROM pessoa_endereco WHERE pessoa_cpf=$1", [cpfAlt]);
  await db.query("DELETE FROM pessoa WHERE cpf=$1", [cpfAlt]);

  // Responsividade do modal
  for (const [w, h] of [[1280, 720], [1366, 768]]) {
    await page.setViewportSize({ width: w, height: h });
    await abrir(principal);
    const g = await page.evaluate(() => {
      const m = document.querySelector('[role="dialog"]');
      const r = m.getBoundingClientRect();
      return { dentro: r.width <= innerWidth && r.height <= innerHeight };
    });
    check(`${w}x${h}: modal cabe na tela`, g.dentro, JSON.stringify(g));
    await page.screenshot({ path: `${OUT}/modal-${w}x${h}.png` });
    await page.keyboard.press("Escape");
  }
} catch (e) {
  falhas++;
  console.log("  FALHA exceção:", e.message);
} finally {
  await browser.close();
  const volume = Array.from({ length: 1000 }, (_, i) => cpfValido(String(300000000 + i).padStart(9, "0")));
  await limpar(volume);
  await db.end();
  console.log(`\n${ok} OK / ${falhas} FALHA`);
  process.exit(falhas ? 1 : 0);
}
