// ═══════════════════════════════════════════════════════════════════════════
// SUÍTE DE AUTENTICAÇÃO — NAVEGADOR REAL (Playwright)
// ─────────────────────────────────────────────────────────────────────────
// Exercita a INTERFACE de verdade: preenche o formulário de login, clica em
// entrar, navega pelas páginas protegidas e clica em sair. Nenhuma sessão é
// forjada por JWT — só o que o usuário faria.
//
// Ambiente: servidor de integração em BASE (3100) com NODE_ENV=production e o
// PostgreSQL de testes (5434). Dados FICTÍCIOS, criados e removidos aqui.
//
// Pré-requisito: `npm run test:integracao:servidor` rodando.
// Uso: node --env-file=.env.test scripts/testes/integracao/autenticacao-navegador.mjs
// ═══════════════════════════════════════════════════════════════════════════

import { chromium } from "playwright";
import { Client } from "pg";
import { exigirAmbienteDeTeste } from "./guardaAmbienteTeste.mjs";
import { exigirContainerDeTeste } from "./conferirContainerTeste.mjs";

const BASE = process.env.BASE_URL || "http://localhost:3100";

// Contas fictícias desta suíte. Nenhuma existe em banco permanente.
import { autenticarSegundoFator, cadastrarSegundoFator } from "./lib-mfa-navegador.mjs";

const ADMIN = { login: "teste.admin", nome: "Teste Administrador", senha: "Inicial@Teste#1" };
const COMUM = { login: "teste.comum", nome: "Teste Comum", senha: "Comum@Teste#1" };
const NOVA_SENHA = "Trocada@Teste#2";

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

/** Remove tudo o que esta suíte cria (ordem respeitando as FKs). */
async function limpar() {
  const logins = [ADMIN.login, COMUM.login];
  // Credencial de segundo fator criada pelo cenário 3 (a conta é técnica e o
  // sistema exige o cadastro antes de liberar qualquer acesso).
  await db.query("delete from mfa_desafios_usados where user_id = any($1)", [logins]).catch(() => {});
  await db.query("delete from mfa_codigos_recuperacao where user_id = any($1)", [logins]).catch(() => {});
  await db.query("delete from mfa_credenciais where user_id = any($1)", [logins]).catch(() => {});
  await db.query("delete from user_sessions where user_id = any($1)", [logins]);
  await db.query("delete from user_acessos where user_cpf = any($1)", [logins]);
  await db.query("delete from users where id = any($1)", [logins]);
  // Baldes do rate limit persistente: esta suíte faz 20+ logins de propósito
  // (cada cenário é um acesso legítimo ou negado). Sem zerar, o balde de
  // CONTA (10 falhas/15 min) barraria os cenários seguintes.
  await db.query(
    "delete from tentativas_login where chave like 'conta:%' or chave like 'ip:10.9.%' or chave like 'ipconta:10.9.%' or chave like '%|teste.admin' or chave like '%|teste.comum'",
  );
}

/**
 * Cria a conta direto no banco, com hash bcrypt e vínculo de módulo.
 * (O hash é gerado pelo próprio Prisma/bcryptjs do projeto.)
 */
async function criarConta({ login, nome, senha, primeiroAcesso, modulos, tipoConta = "TECNICA" }) {
  const bcrypt = (await import("bcryptjs")).default;
  const hash = await bcrypt.hash(senha, 10);
  // A conta PESSOA exige CPF (CHECK users_cpf_por_tipo); a TECNICA exige cpf NULL.
  const cpfFixture = tipoConta === "PESSOA" ? "11144477735" : null;
  await db.query(
    `insert into users (id, login, username, nome, tipo_conta, cpf, cargo, ativo, primeiro_acesso,
                        senha_hash, created_at, updated_at)
     values ($1,$1,$1,$2,$5,$6,'Teste',true,$3,$4,now(),now())
     on conflict (id) do update set ativo = true, senha_hash = excluded.senha_hash,
       primeiro_acesso = excluded.primeiro_acesso, updated_at = now()`,
    [login, nome, primeiroAcesso, hash, tipoConta, cpfFixture],
  );
  for (const modulo of modulos) {
    await db.query(
      // Reativa no conflito: o cenário 6 desativa o vínculo de CCZ de propósito
      // e o estado não pode vazar para a próxima execução da suíte.
      `insert into user_acessos (user_cpf, modulo, nivel, perfil, escopo, ativo, permissoes, servicos, removidas, created_at)
       values ($1, $2, 'OPERADOR', 'OPERADOR', 'TODOS', true, '{}', '{}', '{}', now())
       on conflict (user_cpf, modulo) do update set ativo = true, atualizado_em = now()`,
      [login, modulo],
    );
  }
}

/** Preenche e envia o formulário de login da página real. */
async function entrar(page, login, senha) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.fill("#cpf", login);
  await page.fill("#senha", senha);
  await page.click('button[type="submit"]');
  // A action é assíncrona: espera a navegação ou a mensagem de erro.
  await page
    .waitForFunction(
      () => !location.pathname.startsWith("/login") || document.querySelector('[role="alert"]'),
      { timeout: 15000 },
    )
    .catch(() => {});
  return page.evaluate(() => location.pathname);
}

/**
 * Zera os baldes de rate limit das contas da suíte antes de um login
 * legítimo. Os cenários desta suíte são acessos de usuário real em sequência;
 * o balde de CONTA (10 falhas/15 min) acumularia entre eles e barraria um
 * login correto, o que não é o que se quer provar aqui.
 */
async function zerarBaldes(login) {
  // O servidor descarta o `x-forwarded-for` do cliente e carimba o IP do
  // socket (server.mjs), então os baldes de IP desta suíte são do próprio
  // host de teste. Limpa os baldes da conta e os de IP do loopback.
  await db.query(
    `delete from tentativas_login
      where chave = $1 or chave like $2 or chave = 'ip:127.0.0.1' or chave like 'ipconta:127.0.0.1|%'`,
    [`conta:${login}`, `ipconta:%|${login}`],
  );
}

/** Mensagem de erro exibida no login, se houver. */
async function erroDeLogin(page) {
  return page.evaluate(() => document.querySelector('[role="alert"]')?.textContent?.trim() || "");
}

async function principal() {
  await limpar();
  // O login real tem rate limit de 5 tentativas por minuto por IP
  // (src/app/actions/auth.js) e esta suíte faz mais que isso em sequência.
  // O limite é por IP, então cada cenário usa o seu próprio X-Forwarded-For.
  let ipAtual = 10;
  const novoIp = () => `10.9.${Math.floor(ipAtual / 250)}.${ipAtual++ % 250}`;

  // Admin com troca de senha PENDENTE (primeiro acesso) e um usuário comum.
  await criarConta({ ...ADMIN, primeiroAcesso: true, modulos: ["GESTAO", "CCZ"] });
  // Usuário comum é PESSOA: conta TECNICA é obrigada ao segundo fator e a
  // suíte testaria outra coisa.
  await criarConta({ ...COMUM, primeiroAcesso: false, modulos: ["CCZ"], tipoConta: "PESSOA" });

  const browser = await chromium.launch();
  const contexto = await browser.newContext({ viewport: { width: 1366, height: 800 } });
  const page = await contexto.newPage();
  let caminho = "";

  try {
    // ── 1. Login com credenciais INCORRETAS ──────────────────────────────
    console.log("\n1. Login com credenciais incorretas");
    await contexto.setExtraHTTPHeaders({ "x-forwarded-for": novoIp() });
    caminho = await entrar(page, ADMIN.login, "SenhaErrada#9");
    check("senha errada não autentica", caminho.startsWith("/login"), caminho);
    check("mostra mensagem de erro", (await erroDeLogin(page)).length > 0);

    await contexto.setExtraHTTPHeaders({ "x-forwarded-for": novoIp() });
    caminho = await entrar(page, "usuario.inexistente", "Qualquer@Teste#1");
    check("usuário inexistente não autentica", caminho.startsWith("/login"), caminho);

    // ── 2. Login VÁLIDO com troca de senha pendente ──────────────────────
    console.log("\n2. Primeiro acesso: troca obrigatória de senha");
    await zerarBaldes(ADMIN.login);
    await contexto.setExtraHTTPHeaders({ "x-forwarded-for": novoIp() });
    caminho = await entrar(page, ADMIN.login, ADMIN.senha);
    check("login válido autentica", !caminho.startsWith("/login"), caminho);
    check("redireciona para /trocar-senha", caminho === "/trocar-senha", caminho);

    // Página protegida enquanto pendente → volta para a troca
    await page.goto(`${BASE}/ccz`, { waitUntil: "domcontentloaded" });
    check(
      "página protegida bloqueada com troca pendente",
      page.url().includes("/trocar-senha"),
      page.url(),
    );

    // Troca de senha pela interface real
    await page.goto(`${BASE}/trocar-senha`, { waitUntil: "domcontentloaded" });
    await page.fill("#senhaAtual", ADMIN.senha);
    await page.fill("#novaSenha", NOVA_SENHA);
    await page.fill("#confirmarSenha", NOVA_SENHA);
    await page.click('button[type="submit"]');
    await page.waitForTimeout(3000);
    const trocou = await db.query("select primeiro_acesso from users where id = $1", [ADMIN.login]);
    check("troca de senha concluída no banco", trocou.rows[0]?.primeiro_acesso === false);

    // ── 3. Acesso a página protegida após a troca ────────────────────────
    // A conta de teste é técnica: depois de trocar a senha o sistema exige o
    // CADASTRO do segundo fator (não há acesso operacional antes de concluí-lo).
    console.log("\n3. Acesso a página protegida");
    await page.goto(`${BASE}/ccz`, { waitUntil: "domcontentloaded" });
    check(
      "sem segundo fator, o acesso é bloqueado",
      page.url().includes("/login") || page.url().includes("/configurar-mfa"),
      page.url(),
    );
    // Conclui o cadastro obrigatório para o restante da suíte (logout etc.).
    const ok = await cadastrarSegundoFator(page, BASE);
    check("cadastro do segundo fator concluído", ok, page.url());
    await page.goto(`${BASE}/ccz`, { waitUntil: "domcontentloaded" });
    check("CCZ acessível após o segundo fator", !page.url().includes("/login"), page.url());

    // ── 4. Logout real e reutilização do cookie revogado ─────────────────
    console.log("\n4. Logout e sessão revogada");
    const cookiesAntes = await contexto.cookies();
    const cookieSessao = cookiesAntes.find((c) => c.name === "session_token");
    check("cookie de sessão presente", Boolean(cookieSessao));

    await page.click('button[aria-label="Sair do sistema"]');
    // O logout é uma Server Action assíncrona seguida de router.replace.
    await page.waitForURL(/\/login/, { timeout: 15000 }).catch(() => {});
    check("logout leva ao login", page.url().includes("/login"), page.url());

    const sessoes = await db.query("select count(*)::int n from user_sessions where user_id = $1", [
      ADMIN.login,
    ]);
    check("sessão apagada do banco", sessoes.rows[0].n === 0, String(sessoes.rows[0].n));

    // Reutilizar o cookie capturado antes do logout
    if (cookieSessao) {
      await contexto.addCookies([cookieSessao]);
      await page.goto(`${BASE}/ccz`, { waitUntil: "domcontentloaded" });
      check("cookie reutilizado após logout é recusado", page.url().includes("/login"), page.url());
    }

    // ── 5. Usuário desativado ────────────────────────────────────────────
    console.log("\n5. Usuário desativado");
    await contexto.clearCookies();
    await contexto.setExtraHTTPHeaders({ "x-forwarded-for": novoIp() });
    await zerarBaldes(COMUM.login);
    caminho = await entrar(page, COMUM.login, COMUM.senha);
    check("usuário comum autentica", !caminho.startsWith("/login"), caminho);

    await db.query("update users set ativo = false, updated_at = now() where id = $1", [COMUM.login]);
    await page.goto(`${BASE}/ccz`, { waitUntil: "domcontentloaded" });
    check("usuário desativado é expulso na requisição seguinte", page.url().includes("/login"), page.url());

    await db.query("update users set ativo = true, updated_at = now() where id = $1", [COMUM.login]);
    // O contexto guardou o cookie do usuário desativado: limpar antes do próximo login.
    await contexto.clearCookies();

    // ── 6. Permissão alterada durante a sessão ativa ─────────────────────
    console.log("\n6. Alteração de permissões durante a sessão");
    await contexto.clearCookies();
    await contexto.setExtraHTTPHeaders({ "x-forwarded-for": novoIp() });
    await zerarBaldes(COMUM.login);
    const ondeParou = await entrar(page, COMUM.login, COMUM.senha);
    const msgErro = await erroDeLogin(page);
    await page.goto(`${BASE}/ccz`, { waitUntil: "domcontentloaded" });
    check(
      "acesso ao CCZ com vínculo",
      !page.url().includes("/login"),
      `${page.url()} | parou em ${ondeParou} | erro: ${msgErro || "(nenhum)"}`,
    );

    // Remove o vínculo com CCZ (equivale a retirar a permissão)
    await db.query("update user_acessos set ativo = false, atualizado_em = now() where user_cpf = $1", [
      COMUM.login,
    ]);
    // Requisição real do navegador, sem o cache do cliente: é o servidor que decide.
    const statusCcz = await page.evaluate(async () => {
      const r = await fetch("/ccz", { redirect: "follow", cache: "no-store" });
      return { status: r.status, url: r.url, texto: (await r.text()).slice(0, 4000) };
    });
    check(
      "sem vínculo ativo o CCZ é negado pelo servidor",
      statusCcz.status === 403 || statusCcz.url.includes("/acesso-negado"),
      `${statusCcz.status} ${statusCcz.url}`,
    );

    // ── 7. Acesso indevido a módulo sem vínculo ──────────────────────────
    console.log("\n7. Acesso indevido a módulo sem vínculo");
    const statusRegulacao = await page.evaluate(async () => {
      const r = await fetch("/regulacao", { redirect: "follow", cache: "no-store" });
      return { status: r.status, url: r.url };
    });
    check(
      "Regulação negada pelo servidor sem vínculo",
      statusRegulacao.status === 403 || statusRegulacao.url.includes("/acesso-negado"),
      `${statusRegulacao.status} ${statusRegulacao.url}`,
    );

    // ── 8. Proteção do último administrador ──────────────────────────────
    console.log("\n8. Proteção do último administrador");
    // Exercita a API REAL de desativação com a sessão do administrador:
    // ele tenta desativar a SI MESMO, que é o último com acessos:editar.
    await contexto.clearCookies();
    await contexto.setExtraHTTPHeaders({ "x-forwarded-for": novoIp() });
    await entrar(page, ADMIN.login, NOVA_SENHA);
    // A conta é técnica: a sessão nova exige o segundo fator antes de operar.
    await autenticarSegundoFator(page, BASE, ADMIN.login);
    await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
    check("admin entra após a troca de senha", !page.url().includes("/login"), page.url());

    const resposta = await page.evaluate(async (cpf) => {
      const r = await fetch("/api/gerenciamento/usuarios/desativar", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cpf }),
      });
      return { status: r.status, corpo: await r.text() };
    }, ADMIN.login);
    check(
      "API recusa desativar o último administrador",
      resposta.status === 403 || resposta.status === 400,
      `${resposta.status} ${resposta.corpo.slice(0, 80)}`,
    );
    const aindaAtivo = await db.query("select ativo from users where id = $1", [ADMIN.login]);
    check("conta continua ativa no banco", aindaAtivo.rows[0]?.ativo === true);

    // ── 9. Redefinição de senha invalida as OUTRAS sessões ───────────────
    console.log("\n9. Redefinição de senha e sessões anteriores");
    // Uma segunda sessão do mesmo usuário (outro contexto = outro dispositivo).
    const outroContexto = await browser.newContext();
    // Outro dispositivo também tem IP próprio (senão cai no mesmo balde).
    await outroContexto.setExtraHTTPHeaders({ "x-forwarded-for": novoIp() });
    const outraPagina = await outroContexto.newPage();
    await zerarBaldes(ADMIN.login);
    await entrar(outraPagina, ADMIN.login, NOVA_SENHA);
    // A conta é técnica: sem o segundo fator não há sessão operacional.
    await autenticarSegundoFator(outraPagina, BASE, ADMIN.login);
    const cookieOutro = (await outroContexto.cookies()).find((c) => c.name === "session_token");
    const sessoesAntes = await db.query(
      "select count(*)::int n from user_sessions where user_id = $1",
      [ADMIN.login],
    );
    check("duas sessões ativas antes da troca", sessoesAntes.rows[0].n >= 2, String(sessoesAntes.rows[0].n));

    const TROCA_FINAL = "Final@Teste#3";
    await page.goto(`${BASE}/trocar-senha`, { waitUntil: "domcontentloaded" });
    await page.fill("#senhaAtual", NOVA_SENHA);
    await page.fill("#novaSenha", TROCA_FINAL);
    await page.fill("#confirmarSenha", TROCA_FINAL);
    await page.click('button[type="submit"]');
    await page.waitForTimeout(4000);

    const sessoesDepois = await db.query(
      "select count(*)::int n from user_sessions where user_id = $1",
      [ADMIN.login],
    );
    check("as outras sessões foram revogadas", sessoesDepois.rows[0].n === 1, String(sessoesDepois.rows[0].n));

    check("o outro dispositivo tinha sessão própria", Boolean(cookieOutro));
    // Diagnóstico: a sessão do outro ainda existe no banco neste ponto?
    const sessaoOutro = await db.query(
      "select count(*)::int n from user_sessions where user_id = $1 and token = $2",
      [ADMIN.login, cookieOutro?.value],
    );
    check("a sessão do outro dispositivo não existe mais", sessaoOutro.rows[0].n === 0, String(sessaoOutro.rows[0].n));
    // Requisição do próprio dispositivo, sem cache do cliente.
    const statusOutro = await outraPagina.evaluate(async () => {
      const r = await fetch("/ccz", { redirect: "follow", cache: "no-store" });
      return { status: r.status, url: r.url };
    });
    check(
      "o outro dispositivo perdeu o acesso",
      statusOutro.status === 307 || statusOutro.status === 403 || statusOutro.url.includes("/login"),
      `${statusOutro.status} ${statusOutro.url}`,
    );
    await outroContexto.close();
  } finally {
    await contexto.close();
    await browser.close();
    await limpar();
    await db.end();
  }

  console.log(`\n${ok} OK / ${falhas.length} FALHA`);
  if (falhas.length) {
    console.log("Falhas:", falhas.join(" | "));
    process.exitCode = 1;
  }
}

principal().catch(async (erro) => {
  console.error(`\n⛔ ${erro.message || erro}\n`);
  await db.end().catch(() => {});
  process.exitCode = 1;
});
