// ═══════════════════════════════════════════════════════════════════════════
// ROTA — VALIDAÇÃO VISUAL DO DIÁLOGO DE TROCA DE TITULAR (ROT-4)
// ═══════════════════════════════════════════════════════════════════════════
// Roteiro Playwright contra o servidor de INTEGRAÇÃO (3100, NODE_ENV=production)
// e o PostgreSQL de TESTES (5434). Login REAL (formulário + senha) — nenhuma
// sessão é forjada. Conta fictícia criada e removida aqui.
//
// Pré-requisito: `npm run test:integracao:servidor` rodando.
// Uso: node --env-file=.env.test scripts/testes/integracao/rota-dialogo-troca.mjs
// ═══════════════════════════════════════════════════════════════════════════

import { chromium } from "playwright";
import { Client } from "pg";
import fs from "node:fs";
import path from "node:path";
import { exigirAmbienteDeTeste } from "./guardaAmbienteTeste.mjs";
import { exigirContainerDeTeste } from "./conferirContainerTeste.mjs";

const BASE = process.env.BASE_URL || "http://localhost:3100";
const OUT = path.join(process.env.TEMP || ".", "rota-dialogo");
fs.mkdirSync(OUT, { recursive: true });

const LOGIN = "teste.rota.dialogo";
const SENHA = "Rota@Teste#1";
const P1 = "92000020054";
const P2 = "92000021026";
const PREFIXO = "TST-ROTA-DLG";
const PASTA1 = `${PREFIXO}-PASTA-01`;
const PASTA2 = `${PREFIXO}-PASTA-02`;
const NUM = `${PREFIXO}-PROC-01`;

let ok = 0;
const falhas = [];
function check(nome, condicao, detalhe = "") {
  if (condicao) {
    ok += 1;
    console.log(`  OK    ${nome}`);
  } else {
    falhas.push(nome);
    console.log(`  FALHA ${nome} ${detalhe}`);
  }
}

exigirAmbienteDeTeste();
exigirContainerDeTeste();

const db = new Client({ connectionString: process.env.DATABASE_URL });
await db.connect();

async function limpar() {
  await db.query(
    `delete from rota_insumos where rota_id in (
       select id from rota_processos where numero_processo like $1 or pessoa_cpf = any($2))`,
    [`${PREFIXO}%`, [P1, P2]],
  );
  await db.query("delete from rota_processos where numero_processo like $1 or pessoa_cpf = any($2)", [
    `${PREFIXO}%`,
    [P1, P2],
  ]);
  await db.query("delete from rota_pastas where numero like $1", [`${PREFIXO}%`]);
  await db.query("delete from pessoa_endereco where pessoa_cpf = any($1)", [[P1, P2]]);
  await db.query("delete from pessoa where cpf = any($1)", [[P1, P2]]);
  await db.query("delete from user_sessions where user_id = $1", [LOGIN]);
  await db.query("delete from user_acessos where user_cpf = $1", [LOGIN]);
  await db.query("delete from users where id = $1", [LOGIN]);
  await db.query("delete from tentativas_login where chave like $1", [`%${LOGIN}%`]);
}

/** Fixtures mínimas: duas pessoas ativas e uma conta ADMINISTRADOR da Rota. */
async function preparar() {
  const bcrypt = (await import("bcryptjs")).default;
  const hash = await bcrypt.hash(SENHA, 10);

  for (const [cpf, nome] of [
    [P1, "PACIENTE UM TESTE ROTA"],
    [P2, "PACIENTE DOIS TESTE ROTA"],
  ]) {
    await db.query(
      `insert into pessoa (cpf, nome_completo, nome_mae, data_nascimento, sexo, situacao)
       values ($1,$2,'MAE TESTE','1990-01-01','FEMININO','ATIVO')
       on conflict (cpf) do nothing`,
      [cpf, nome],
    );
    await db.query(
      `insert into pessoa_endereco (pessoa_cpf, logradouro, numero, bairro, cidade, uf, endereco_atual)
       values ($1,'Rua do Teste','10','Centro','Muriaé','MG',true)`,
      [cpf],
    );
  }

  await db.query(
    `insert into users (id, login, username, nome, tipo_conta, cpf, cargo, ativo, primeiro_acesso,
                        senha_hash, created_at, updated_at)
     values ($1,$1,$1,'Teste Rota Dialogo','PESSOA',$2,'Teste',true,false,$3,now(),now())
     on conflict (id) do update set ativo = true, senha_hash = excluded.senha_hash,
       primeiro_acesso = false, updated_at = now()`,
    [LOGIN, P1, hash],
  );
  await db.query(
    `insert into user_acessos (user_cpf, modulo, nivel, perfil, escopo, ativo, permissoes, servicos, removidas, created_at)
     values ($1,'PROCESSOS','ADMIN','ADMINISTRADOR','TODOS',true,
             array['rota:criar','rota:editar','rota:exportar','rota:visualizar'], '{}','{}', now())
     on conflict (user_cpf, modulo) do update set ativo = true, permissoes = excluded.permissoes`,
    [LOGIN],
  );

  await db.query(
    `insert into rota_pastas (numero, pessoa_cpf) values ($1,$2), ($3,$4)`,
    [PASTA1, P1, PASTA2, P2],
  );
  const pasta1 = (await db.query("select id from rota_pastas where numero = $1", [PASTA1])).rows[0].id;
  const reg = await db.query(
    `insert into rota_processos
       (pessoa_cpf, numero_processo, numero_pasta, pasta_id, demanda, diagnostico, entrega_dias, rota, bairro)
     values ($1,$2,$3,$4,'ADMINISTRATIVO','Diagnostico visual','5','A','Centro') returning id`,
    [P1, NUM, PASTA1, pasta1],
  );
  await db.query("insert into rota_insumos (rota_id, nome, quantidade) values ($1,$2,2)", [
    reg.rows[0].id,
    `${PREFIXO}-INSUMO-A`,
  ]);
}

async function entrar(page) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.fill("#cpf", LOGIN);
  await page.fill("#senha", SENHA);
  await page.click('button[type="submit"]');
  await page
    .waitForFunction(
      () => !location.pathname.startsWith("/login") || document.querySelector('[role="alert"]'),
      { timeout: 20000 },
    )
    .catch(() => {});
  return page.evaluate(() => location.pathname);
}

async function main() {
  await limpar();
  await preparar();

  const browser = await chromium.launch();
  const contexto = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await contexto.newPage();
  const erros = [];
  page.on("pageerror", (e) => erros.push(String(e)));

  const caminho = await entrar(page);
  check("login real da conta fictícia (formulário + senha)", !caminho.startsWith("/login"), caminho);

  await page.goto(`${BASE}/camara-tecnica/processos-administrativos/rota`, {
    waitUntil: "networkidle",
  });
  const abas = await page.locator("text=Consultar Registros").count();
  check("página da Rota abre com as abas", abas > 0);
  await page.screenshot({ path: path.join(OUT, "1-novo.png"), fullPage: true });

  // Aba "Consultar Registros" → Filtrar (sem filtro, devolve todos) → linha → Editar
  await page.locator('button:has-text("Consultar Registros")').first().click();
  await page.waitForTimeout(1200);
  await page.locator('button:has-text("Filtrar")').first().click();
  await page.waitForTimeout(2500);
  const linha = page.locator(`table tbody tr:has-text("${NUM}")`).first();
  check("registro do teste aparece na consulta", (await linha.count()) > 0);
  if (await linha.count()) {
    await linha.click();
    await page.waitForTimeout(1500);
    const botaoEditar = page.locator('button:has-text("Editar")').last();
    if (await botaoEditar.count()) await botaoEditar.click();
    await page.waitForTimeout(1800);
  }
  await page.screenshot({ path: path.join(OUT, "2-edicao.png"), fullPage: true });

  // Troca o paciente: limpa a busca e seleciona P2
  const busca = page.getByPlaceholder(/Digite o nome ou CPF/);
  await busca.click();
  await busca.fill("PACIENTE DOIS TESTE ROTA");
  await page.waitForTimeout(1500);
  const linhaP2 = page.locator('table tbody tr:has-text("PACIENTE DOIS TESTE ROTA")').first();
  if (await linhaP2.count()) {
    await linhaP2.click();
    await page.waitForTimeout(1000);
  }
  await page.screenshot({ path: path.join(OUT, "3-paciente-trocado.png"), fullPage: true });

  // Salvar → o diálogo de confirmação deve aparecer
  await page.locator('button:has-text("Salvar Registro")').first().click();
  await page.waitForTimeout(1500);
  const titulo = page.locator("text=Trocar o paciente vinculado");
  const dialogoAberto = (await titulo.count()) > 0;
  await page.screenshot({ path: path.join(OUT, "4-dialogo.png"), fullPage: true });
  check("diálogo 'Trocar o paciente vinculado' aparece ao salvar", dialogoAberto);
  const mensagem = dialogoAberto
    ? await page.locator("text=Você está mudando o paciente titular").first().isVisible()
    : false;
  check("diálogo explica a troca do titular", mensagem);

  // Cancelar: nada muda
  if (dialogoAberto) {
    const cancelar = page.locator('button:has-text("Cancelar")').last();
    if (await cancelar.count()) await cancelar.click();
    await page.waitForTimeout(1200);
    const titular = (
      await db.query("select pessoa_cpf from rota_processos where numero_processo = $1", [NUM])
    ).rows[0]?.pessoa_cpf;
    check("cancelar o diálogo mantém o titular original", titular === P1, titular);
    await page.screenshot({ path: path.join(OUT, "5-cancelado.png"), fullPage: true });
  }

  await browser.close();
  await limpar();
  await db.end();

  console.log(`\nRESULTADO: ${ok} OK · ${falhas.length} FALHA`);
  if (erros.length) console.log(`Erros de página: ${erros.slice(0, 3).join(" | ")}`);
  if (falhas.length) process.exitCode = 1;
}

main().catch(async (erro) => {
  console.error(erro);
  await limpar().catch(() => {});
  await db.end().catch(() => {});
  process.exitCode = 1;
});
