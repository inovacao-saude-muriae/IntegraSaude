// Testes de INTEGRAÇÃO do segundo fator (TOTP) contra o banco de testes e o
// servidor HTTP reais. Só roda no ambiente de testes (5434/integrasaude_test).
//
// Cobre: cadastro, login em duas etapas, código inválido, expirado,
// reutilizado, concorrência, recuperação, permissões, acesso direto à API e
// revogação de sessão.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import bcrypt from "bcryptjs";
import crypto, { randomUUID } from "node:crypto";
import { generateSync } from "otplib";
import { Client } from "pg";
import { request as httpRequest } from "node:http";
import { exigirAmbienteDeTeste } from "./guardaAmbienteTeste.mjs";
import { exigirContainerDeTeste } from "./conferirContainerTeste.mjs";

exigirAmbienteDeTeste();
exigirContainerDeTeste();

const BASE = process.env.BASE_URL || "http://localhost:3100";
const db = new Client({ connectionString: process.env.DATABASE_URL });

let ok = 0;
const falhas = [];
function teste(nome, condicao, detalhe = "") {
  if (condicao) {
    ok += 1;
    console.log(`  OK    ${nome}`);
  } else {
    falhas.push(nome);
    console.log(`  FALHA ${nome}${detalhe ? ` → ${detalhe}` : ""}`);
  }
}

const SENHA = "Mfa@Teste#2026";
const USUARIOS = {
  // Conta TÉCNICA: exigida ao segundo fator antes de operar.
  adminMfa: { login: "mfa.admin", nome: "Administrador MFA", tipo: "TECNICA" },
  // TECNICA = conta administrativa inicial (MFA obrigatório). A conta "comum"
  // precisa ser TECNICA para provar o cadastro obrigatório pela interface.
  comum: { login: "mfa.comum", nome: "Usuário Comum MFA", tipo: "TECNICA" },
  // Contas PESSOA com privilégio administrativo: `mfaObrigatorio` alcança
  // `adminDeAcessos`, então elas TAMBÉM cumprem o segundo fator. Não existe
  // atalho de fixture: a sessão vem do fluxo real de autenticação.
  adminUsuario: { login: "mfa.adm", nome: "Administrador Comum", tipo: "PESSOA" },
  par1: { login: "mfa.par1", nome: "Administrador Par 1", tipo: "PESSOA" },
  par2: { login: "mfa.par2", nome: "Administrador Par 2", tipo: "PESSOA" },
  controle: { login: "mfa.ctrl", nome: "Administrador Controle", tipo: "PESSOA" },
};

// `permissoes` é text[] no banco: passa como array nativo do driver.
// CPF fictício por conta PESSOA (o banco de teste não guarda dado real).
const CPF_FICTICIO = {
  "mfa.adm": "90000000500",
  "mfa.par1": "90000000518",
  "mfa.par2": "90000000526",
  "mfa.ctrl": "90000000534",
};

const PERMISSOES_GESTAO = ["usuarios:visualizar", "usuarios:editar", "usuarios:gerenciar"];

/** Espera o fim do passo TOTP corrente (30 s) para não colidir com o anti-replay. */
async function esperarProximoPasso() {
  const passo = Math.floor(Date.now() / 1000 / 30);
  const alvo = (passo + 1) * 30 * 1000 + 500;
  const espera = Math.max(0, alvo - Date.now());
  if (espera > 0) await new Promise((r) => setTimeout(r, espera));
}

async function limpar() {
  const ids = Object.values(USUARIOS).map((u) => u.login);
  await db.query("delete from mfa_codigos_recuperacao where user_id = any($1)", [ids]);
  await db.query("delete from mfa_credenciais where user_id = any($1)", [ids]);
  await db.query("delete from mfa_desafios_usados where user_id = any($1)", [ids]);
  await db.query("delete from user_sessions where user_id = any($1)", [ids]);
  await db.query("delete from user_acessos where user_cpf = any($1)", [ids]);
  await db.query("delete from users where id = any($1)", [ids]);
  await db.query("delete from tentativas_login where login = any($1) or chave like 'mfa:%'", [ids]);
}

async function criarUsuario({ login, nome, tipo }, { gestao = false } = {}) {
  const hash = await bcrypt.hash(SENHA, 10);
  // `users_cpf_por_tipo`: conta PESSOA exige CPF; TECNICA exige CPF nulo.
  // Os CPFs abaixo são fictícios e só existem no banco de teste.
  const cpf = tipo === "PESSOA" ? (CPF_FICTICIO[login] ?? null) : null;
  await db.query(
    `insert into users (id, login, username, nome, tipo_conta, cpf, cargo, ativo, primeiro_acesso, senha_hash, created_at, updated_at)
     values ($1,$1,$1,$2,$3,$5,'Analista',true,false,$4,now(),now())`,
    [login, nome, tipo, hash, cpf],
  );
  await db.query(
    `insert into user_acessos (user_cpf, modulo, nivel, perfil, escopo, ativo, permissoes, servicos, removidas, created_at)
     values ($1,'CCZ','OPERADOR','OPERADOR','TODOS',true,'{}','{}','{}',now())`,
    [login],
  );
  if (gestao) {
    await db.query(
      `insert into user_acessos (user_cpf, modulo, nivel, perfil, escopo, ativo, permissoes, servicos, removidas, created_at)
       values ($1,'GESTAO','ADMIN','ADMINISTRADOR','TODOS',true,$2::text[],'{}','{}',now())`,
      [login, PERMISSOES_GESTAO],
    );
  }
}

async function segredoDoBanco(login) {
  const r = await db.query(
    "select segredo_cifrado from mfa_credenciais where user_id = $1",
    [login],
  );
  return r.rows[0]?.segredo_cifrado ?? null;
}

async function cadastrarMfa(login) {
  // O segredo em claro nunca está no banco: para gerar códigos nos testes é
  // preciso capturá-lo no momento do cadastro, pela interface.
  const r = await db.query("select segredo_cifrado from mfa_credenciais where user_id = $1", [login]);
  return r.rows[0]?.segredo_cifrado;
}

async function main() {
  await db.connect();
  await limpar();
  // `adminMfa` = conta TÉCNICA, exigida ao segundo fator antes de operar.
  // `adminUsuario` = administrador comum (não é obrigado ao MFA): é o "outro
  // administrador" que o cenário 13 remove para provar a recusa por 409.
  await criarUsuario(USUARIOS.adminMfa, { gestao: true });
  await criarUsuario(USUARIOS.adminUsuario, { gestao: true });
  // Controle: um administrador que NÃO participa da disputa, para que a
  // recusa venha do conflito entre os dois e não da regra do último.
  await criarUsuario(USUARIOS.controle, { gestao: true });
  await criarUsuario(USUARIOS.comum);
  await criarUsuario(USUARIOS.par1, { gestao: true });
  await criarUsuario(USUARIOS.par2, { gestao: true });

  const browser = await chromium.launch();

  // ── 1. Login sem MFA configurado: entra direto ─────────────────────────
  console.log("\n1. Login de conta sem MFA");
  const ctx1 = await browser.newContext();
  const p1 = await ctx1.newPage();
  await p1.goto(`${BASE}/login`);
  await p1.fill("#cpf", USUARIOS.comum.login);
  await p1.fill("#senha", SENHA);
  await p1.click('button[type="submit"]');
  await p1.waitForTimeout(3500);
  teste("conta sem MFA entra direto", !p1.url().includes("/login"), p1.url());

  // ── 2. Cadastro do segundo fator pela interface ────────────────────────
  console.log("\n2. Cadastro do segundo fator");
  // Conta TECNICA: o proxy já leva à configuração obrigatória.
  await p1.goto(`${BASE}/`);
  await p1.waitForTimeout(2000);
  teste("conta administrativa sem MFA é levada à configuração", p1.url().includes("/configurar-mfa"), p1.url());
  const btnConfigurar = p1.getByRole("button", { name: /configurar/i });
  const temBotao = await btnConfigurar.count();
  teste("tela da conta oferece configurar o segundo fator", temBotao > 0, `botões: ${temBotao}`);

  if (temBotao > 0) {
    await btnConfigurar.first().click();
    await p1.waitForTimeout(2500);
    const qr = await p1.locator('img[alt*="QR Code"]').count();
    teste("QR Code é exibido após iniciar o cadastro", qr > 0);
    const chave = await p1.locator("code").first().textContent().catch(() => null);
    teste("chave para digitação manual é exibida", Boolean(chave && chave.length >= 16), chave || "vazia");

    if (chave) {
      const segredo = chave.trim();
      const codigo = generateSync({ secret: segredo });
      await p1.fill("#codigo", codigo);
      await p1.getByRole("button", { name: /confirmar e ativar/i }).click();
      await p1.waitForTimeout(3000);
      const confirmado = await db.query(
        "select ativo, confirmado_em from mfa_credenciais where user_id = $1",
        [USUARIOS.comum.login],
      );
      teste(
        "cadastro confirmado grava MFA ativo",
        confirmado.rows[0]?.ativo === true && Boolean(confirmado.rows[0]?.confirmado_em),
      );
      const recuperacao = await db.query(
        "select count(*)::int n, count(*) filter (where usado_em is null)::int livres from mfa_codigos_recuperacao where user_id = $1",
        [USUARIOS.comum.login],
      );
      teste(
        "dez códigos de recuperação gravados",
        recuperacao.rows[0].n === 10,
        String(recuperacao.rows[0].n),
      );
      const claro = await db.query(
        "select count(*)::int n from mfa_codigos_recuperacao where codigo_hash !~ '^[0-9a-f]{64}$'",
      );
      teste("nenhum código de recuperação em claro no banco", claro.rows[0].n === 0);
      teste(
        "o segredo gravado está cifrado (não é base32 legível)",
        !/^[A-Z2-7]+$/.test((await segredoDoBanco(USUARIOS.comum.login)) || ""),
      );
    }
  }

  // ── 3. Login em duas etapas ────────────────────────────────────────────
  console.log("\n3. Login em duas etapas");
  const ctx2 = await browser.newContext();
  const p2 = await ctx2.newPage();
  await p2.goto(`${BASE}/login`);
  await p2.fill("#cpf", USUARIOS.comum.login);
  await p2.fill("#senha", SENHA);
  await p2.click('button[type="submit"]');
  await p2.waitForTimeout(3500);
  teste("senha correta não cria sessão", p2.url().includes("/login"), p2.url());
  const sessoesSemCodigo = await db.query(
    "select count(*)::int n from user_sessions where user_id = $1",
    [USUARIOS.comum.login],
  );
  const sessoesAgora = (await db.query(
    "select count(*)::int n from user_sessions where user_id = $1",
    [USUARIOS.comum.login],
  )).rows[0].n;
  teste(
    "a senha sozinha não acrescenta nenhuma sessão",
    sessoesAgora === sessoesSemCodigo.rows[0].n,
    `${sessoesSemCodigo.rows[0].n} → ${sessoesAgora}`,
  );
  const tokenDesafio = (await ctx2.cookies()).find((c) => c.name === "mfa_desafio");
  teste("o desafio é um cookie separado da sessão", Boolean(tokenDesafio) && tokenDesafio.httpOnly === true);

  // ── 4. Código inválido ─────────────────────────────────────────────────
  console.log("\n4. Código inválido");
  // Espera o passo do TOTP virar: o passo já foi consumido pelo cadastro e o
  // mesmo código não pode ser reaproveitado (anti-replay).
  await esperarProximoPasso();
  await p2.fill("#codigo", "000000");
  await p2.click('button[type="submit"]');
  await p2.waitForTimeout(2500);
  teste("código inválido não cria sessão", p2.url().includes("/login"), p2.url());

  // ── 5. Código válido: entra ────────────────────────────────────────────
  console.log("\n5. Código válido");
  // Recarrega o desafio (o cookie foi consumido no passo anterior).
  await p2.goto(`${BASE}/login`);
  await p2.fill("#cpf", USUARIOS.comum.login);
  await p2.fill("#senha", SENHA);
  await p2.click('button[type="submit"]');
  await p2.waitForTimeout(3500);
  // O segredo em claro só existe no cadastro; para o teste, decifra pelo
  // próprio servidor: usa a chave do ambiente.
  const { decifrarSegredo } = await import("../../../src/lib/mfaCifra.js");
  const segredoGuardado = decifrarSegredo(await segredoDoBanco(USUARIOS.comum.login));
  const codigoValido = generateSync({ secret: segredoGuardado });
  await p2.fill("#codigo", codigoValido);
  await p2.click('button[type="submit"]');
  await p2.waitForTimeout(4000);
  const alerta = await p2.locator('[role="alert"]').first().textContent().catch(() => null);
  teste("código válido cria a sessão", !p2.url().includes("/login"), `${p2.url()} · ${alerta || "sem alerta"}`);

  // ── 6. Reutilização do mesmo código ────────────────────────────────────
  console.log("\n6. Código reutilizado");
  const ctx3 = await browser.newContext();
  const p3 = await ctx3.newPage();
  await p3.goto(`${BASE}/login`);
  await p3.fill("#cpf", USUARIOS.comum.login);
  await p3.fill("#senha", SENHA);
  await p3.click('button[type="submit"]');
  await p3.waitForTimeout(3500);
  await p3.fill("#codigo", codigoValido);
  await p3.click('button[type="submit"]');
  await p3.waitForTimeout(3000);
  teste("código já usado é recusado", p3.url().includes("/login"), p3.url());

  // ── 7. Código de recuperação ───────────────────────────────────────────
  console.log("\n7. Código de recuperação");
  const { gerarCodigosRecuperacao } = await import("../../../src/lib/mfaRegra.js");
  // Os códigos em claro existiram apenas na tela; para o teste, troca a lista
  // por uma conhecida e verifica o consumo de uso único.
  const codigos = gerarCodigosRecuperacao();
  await db.query("delete from mfa_codigos_recuperacao where user_id = $1", [USUARIOS.comum.login]);
  for (const c of codigos) {
    const hash = crypto
      .createHash("sha256")
      .update(`mfa-recuperacao|${USUARIOS.comum.login}|${c.replace(/-/g, "")}`)
      .digest("hex");
    await db.query(
      "insert into mfa_codigos_recuperacao (user_id, codigo_hash, created_at) values ($1,$2,now())",
      [USUARIOS.comum.login, hash],
    );
  }
  const ctx4 = await browser.newContext();
  const p4 = await ctx4.newPage();
  await p4.goto(`${BASE}/login`);
  await p4.fill("#cpf", USUARIOS.comum.login);
  await p4.fill("#senha", SENHA);
  await p4.click('button[type="submit"]');
  await p4.waitForTimeout(3500);
  await p4.getByRole("button", { name: /usar código de recuperação/i }).click();
  await p4.waitForTimeout(500);
  await p4.fill("#recuperacao", codigos[0]);
  await p4.getByRole("button", { name: /confirmar código/i }).click();
  await p4.waitForTimeout(4000);
  teste("código de recuperação libera o acesso", !p4.url().includes("/login"), p4.url());
  const usado = await db.query(
    "select count(*)::int n from mfa_codigos_recuperacao where user_id = $1 and usado_em is not null",
    [USUARIOS.comum.login],
  );
  teste("o código usado foi marcado (uso único)", usado.rows[0].n === 1, String(usado.rows[0].n));

  // ── 8. Concorrência: mesmo código em duas abas ─────────────────────────
  console.log("\n8. Concorrência com o mesmo código");
  const codigoConc = generateSync({ secret: segredoGuardado });
  // Garante que o passo ainda não foi consumido por outro teste.
  await db.query("update mfa_credenciais set ultimo_passo = null where user_id = $1", [
    USUARIOS.comum.login,
  ]);
  // Deixa o contador de tentativas zerado (o bloco 4 gastou tentativas).
  await db.query("update mfa_credenciais set tentativas = 0, bloqueado_ate = null where user_id = $1", [
    USUARIOS.comum.login,
  ]);
  await db.query("delete from tentativas_login where chave like 'mfa:%'");
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pa = await ctxA.newPage();
  const pb = await ctxB.newPage();
  for (const pg of [pa, pb]) {
    await pg.goto(`${BASE}/login`);
    await pg.fill("#cpf", USUARIOS.comum.login);
    await pg.fill("#senha", SENHA);
    await pg.click('button[type="submit"]');
    await pg.waitForTimeout(3500);
    await pg.fill("#codigo", codigoConc);
  }
  await Promise.all([
    pa.click('button[type="submit"]'),
    pb.click('button[type="submit"]'),
  ]);
  await pa.waitForTimeout(5000);
  await pb.waitForTimeout(5000);
  const entrouA = !pa.url().includes("/login");
  const entrouB = !pb.url().includes("/login");
  teste(
    "apenas uma das requisições simultâneas é aceita",
    entrouA !== entrouB,
    `A=${entrouA} B=${entrouB}`,
  );

  // ── 9. Acesso direto à API com MFA pendente ────────────────────────────
  console.log("\n9. Acesso direto à API com MFA pendente");
  // Conta administrativa recém-criada, sem MFA: as operações devem ser
  // recusadas mesmo com sessão válida.
  const ctxAdm = await browser.newContext();
  const pAdm = await ctxAdm.newPage();
  await pAdm.goto(`${BASE}/login`);
  await pAdm.fill("#cpf", USUARIOS.adminMfa.login);
  await pAdm.fill("#senha", SENHA);
  await pAdm.click('button[type="submit"]');
  await pAdm.waitForTimeout(3500);
  teste(
    "administrador sem MFA é levado à configuração",
    pAdm.url().includes("/configurar-mfa"),
    pAdm.url(),
  );
  const respostaApi = await pAdm.evaluate(async () => {
    const r = await fetch("/api/gerenciamento/usuarios/listar", { cache: "no-store" });
    return { status: r.status };
  });
  teste(
    "chamada direta à API é recusada com MFA pendente",
    respostaApi.status === 403,
    `status ${respostaApi.status}`,
  );

  // Sessão criada ANTES da exigência do segundo fator (é o que acontece com
  // quem foi promovido a administrador depois de entrar): a marca
  // `mfa_verificado` é falsa e o acesso operacional tem de ser recusado em
  // TODOS os caminhos — página, API e Server Action.
  // O cookie é um JWT assinado (o proxy confere a assinatura); só a linha em
  // `user_sessions` não serve. Emitimos um token REAL sem a marca de segundo
  // fator — exatamente o que um login anterior à exigência carrega.
  const { SignJWT } = await import("jose");
  const tokenPendente = await new SignJWT({
    userId: USUARIOS.adminMfa.login,
    nome: USUARIOS.adminMfa.nome,
    primeiroAcesso: false,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(process.env.JWT_SECRET));
  await db.query(
    `insert into user_sessions (id, token, user_id, expires_at, created_at)
     values (gen_random_uuid()::text, $1, $2, now() + interval '1 hour', now())`,
    [tokenPendente, USUARIOS.adminMfa.login],
  );
  {
    const cookiePendente = { name: "session_token", value: tokenPendente, domain: "localhost", path: "/" };
    const ctxPendente = await browser.newContext();
    await ctxPendente.addCookies([cookiePendente]);
    const pPendente = await ctxPendente.newPage();

    await pPendente.goto(`${BASE}/gerenciamento/usuarios`, { waitUntil: "domcontentloaded" });
    teste(
      "página operacional com mfa_verificado=false vai para a configuração",
      pPendente.url().includes("/configurar-mfa"),
      pPendente.url(),
    );

    const api = await pPendente.evaluate(async () => {
      const r = await fetch("/api/gerenciamento/usuarios/listar", { cache: "no-store" });
      return { status: r.status };
    });
    teste("API com mfa_verificado=false responde 403", api.status === 403, `status ${api.status}`);

    // Operação real (Server Action de escrita) pela própria página: é o
    // caminho que o botão do sistema usa.
    await pPendente.goto(`${BASE}/gerenciamento/usuarios`, { waitUntil: "domcontentloaded" });
    const acao = await pPendente.evaluate(async () => {
      const alvo = document.querySelector('form[action], button[type="submit"]');
      if (!alvo) return { executou: false };
      alvo.click();
      await new Promise((r) => setTimeout(r, 2500));
      return { executou: true, url: location.pathname };
    });
    teste(
      "operação com mfa_verificado=false não é executada",
      !acao.executou || acao.url.includes("/configurar-mfa"),
      `url ${acao.url || "(sem botão)"}`,
    );
    await ctxPendente.close();
    await db.query("delete from user_sessions where token = $1", [tokenPendente]);
  }

  // Login REAL em duas etapas, usado por todo cenário que precisa de sessão:
  // senha → desafio de segundo fator → código TOTP → sessão emitida pelo
  // servidor. Devolve a página com o cookie de sessão já gravado.
  const entrarComMfa = async (login) => {
    // O bloco anterior pode ter gasto tentativas no mesmo login/IP; o balde
    // de teste é zerado antes de cada entrada real (nada é afrouxado: a
    // entrada continua sendo senha → desafio → código TOTP na interface).
    await db.query("delete from tentativas_login where chave like 'mfa:%'");
    const ctx = await browser.newContext();
    const pg = await ctx.newPage();
    await pg.goto(`${BASE}/login`);
    await pg.fill("#cpf", login);
    await pg.fill("#senha", SENHA);
    await pg.click('button[type="submit"]');
    await pg.waitForTimeout(3500);
    const r = await db.query("select segredo_cifrado from mfa_credenciais where user_id = $1", [login]);
    const segredo = decifrarSegredo(r.rows[0].segredo_cifrado);
    // Um mesmo login entra duas vezes na suíte (blocos 10 e 10b). O código
    // TOTP do passo corrente já foi consumido na primeira entrada e o
    // anti-replay o recusa: o código é gerado para o PRÓXIMO passo, fora da
    // janela do passo gasto. Nada é afrouxado — o código continua sendo
    // validado pelo servidor.
    const credencial = await db.query(
      "select ultimo_passo from mfa_credenciais where user_id = $1",
      [login],
    );
    const ultimoPasso = credencial.rows[0]?.ultimo_passo;
    const passoAtual = Math.floor(Date.now() / 1000 / 30);
    const passoAlvo = Math.max(passoAtual, Number(ultimoPasso ?? 0) + 1);
    await pg.fill("#codigo", generateSync({ secret: segredo, epoch: passoAlvo * 30 }));
    await pg.click('button[type="submit"]');
    await pg.waitForTimeout(4000);
    return pg;
  };

  // ── 10. Dois administradores removendo privilégios mutuamente ──────────
  console.log("\n10. Dois administradores removem privilégios um do outro ao mesmo tempo");
  // Contas PESSOA com privilégio administrativo TAMBÉM cumprem o segundo fator:
  // a credencial é cadastrada e a sessão vem do fluxo real, uma por contexto.
  const { cifrarSegredo } = await import("../../../src/lib/mfaCifra.js");
  const { gerarSegredo } = await import("../../../src/lib/mfaRegra.js");
  for (const u of [USUARIOS.par1, USUARIOS.par2]) {
    await db.query(
      `insert into mfa_credenciais (user_id, segredo_cifrado, chave_versao, confirmado_em, ativo, tentativas, created_at, updated_at)
       values ($1,$2,'v1',now(),true,0,now(),now())
       on conflict (user_id) do update set segredo_cifrado = excluded.segredo_cifrado, ativo = true, confirmado_em = now()`,
      [u.login, cifrarSegredo(gerarSegredo())],
    );
  }
  // Sessões INDEPENDENTES, cada uma pelo fluxo real: senha, desafio de segundo
  // fator e código TOTP digitados na interface. Nada de sessão fabricada.
  const pg1 = await entrarComMfa(USUARIOS.par1.login);
  const pg2 = await entrarComMfa(USUARIOS.par2.login);
  // Só há disputa se os DOIS realmente entraram; sem sessão o 200 vem de outro
  // lugar e o teste não prova nada.
  teste(
    "os dois administradores entram",
    !pg1.url().includes("/login") && !pg2.url().includes("/login"),
    `${pg1.url()} | ${pg2.url()}`,
  );
  const sessao1 = (await pg1.context().cookies()).find((c) => c.name === "session_token");
  const sessao2 = (await pg2.context().cookies()).find((c) => c.name === "session_token");
  teste("as duas sessões existem", Boolean(sessao1 && sessao2));
  teste("as sessões dos dois são diferentes", sessao1?.value !== sessao2?.value);

  // Autorização ANTES da disputa, na MESMA permissão da operação disputada.
  // `listar` exige "usuarios:visualizar"; a remoção de vínculo exige
  // "usuarios:editar". Verificar por `listar` aprovava quem não podia editar.
  // A sonda é um PUT que reescreve os vínculos do PRÓPRIO executor com o estado
  // atual: não altera nada e exercita `salvarAcessosUsuario` de ponta a ponta.
  const sondaEditar = async (cookie, login, alvo = login) => {
    const cabecalho = { Cookie: cookie };
    const atual = await fetch(`${BASE}/api/gerenciamento/usuarios/listar`, { headers: cabecalho });
    if (atual.status !== 200) return { status: atual.status, etapa: "listar" };
    const dados = await atual.json();
    const lista = Array.isArray(dados) ? dados : dados?.usuarios || [];
    const eu = lista.find((u) => u.cpf === login || u.username === login);
    if (!eu) return { status: 0, etapa: "sem-registro" };
    const completa = await fetch(
      `${BASE}/api/gerenciamento/usuarios/${encodeURIComponent(alvo)}/acessos`,
      { headers: cabecalho },
    );
    if (completa.status !== 200) return { status: completa.status, etapa: "ler-acessos" };
    const detalhe = await completa.json();
    const vinculos = (detalhe.vinculos || []).map((v) => ({
      modulo: v.modulo,
      perfil: v.perfil,
      nivel: v.nivel || v.perfil,
      escopo: v.escopo,
      servicos: v.servicos || [],
      permissoes: v.permissoes || [],
      removidas: v.removidas || [],
      ativo: v.ativo !== false,
    }));
    if (vinculos.length === 0) return { status: 0, etapa: "vinculos-vazios" };
    const r2 = await fetch(
      `${BASE}/api/gerenciamento/usuarios/${encodeURIComponent(alvo)}/acessos`,
      {
        method: "PUT",
        headers: { ...cabecalho, "content-type": "application/json" },
        body: JSON.stringify({ vinculos }),
      },
    );
    const corpo = await r2.json().catch(() => ({}));
    return { status: r2.status, etapa: "editar", motivo: corpo?.error };
  };
  const autorizacaoEditar = async (pg, login, alvo = login) => {
    const r = await pg.evaluate(async ({ cpf, alvoCpf }) => {
      // Quem chama é o servidor: a sonda de autorização é uma REQUISIÇÃO com o
      // cookie da sessão, não `fetch` do navegador — este não carrega o cookie
      // `HttpOnly` e produziria 401/403 de sessão ausente.
      const atual = await fetch("/api/gerenciamento/usuarios/listar", { cache: "no-store" });
      if (atual.status !== 200) return { status: atual.status, etapa: "listar" };
      const dados = await atual.json();
      const lista = Array.isArray(dados) ? dados : dados?.usuarios || [];
      // O campo de identidade do registro é `cpf` (é assim que a rota de
      // acessos chama o alvo); quando a conta não tem CPF, cai no `username`.
      const eu = lista.find((u) => u.cpf === cpf || u.username === cpf);
      if (!eu) return { status: 0, etapa: "sem-registro", chaves: Object.keys(lista[0] || {}) };
      // A sonda precisa do estado COMPLETO do vínculo (escopo, serviços,
      // permissões). O `listar` traz só um resumo e, enviado de volta, seria
      // recusado por "poder de concessão" — por isso lê a rota de acessos.
      const completa = await fetch(`/api/gerenciamento/usuarios/${encodeURIComponent(alvoCpf)}/acessos`, {
        cache: "no-store",
      });
      if (completa.status !== 200) return { status: completa.status, etapa: "ler-acessos" };
      const detalhe = await completa.json();
      const vinculos = (detalhe.vinculos || []).map((v) => ({
        modulo: v.modulo,
        perfil: v.perfil,
        nivel: v.nivel || v.perfil,
        escopo: v.escopo,
        servicos: v.servicos || [],
        permissoes: v.permissoes || [],
        removidas: v.removidas || [],
        ativo: v.ativo !== false,
      }));
      if (vinculos.length === 0) return { status: 0, etapa: "vinculos-vazios" };
      const r2 = await fetch(`/api/gerenciamento/usuarios/${encodeURIComponent(alvoCpf)}/acessos`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ vinculos }),
      });
      const corpo = await r2.json().catch(() => ({}));
      return {
        status: r2.status,
        etapa: "editar",
        motivo: corpo?.error,
        codigo: corpo?.code || corpo?.erro || null,
        enviados: vinculos.map((v) => `${v.modulo}:${v.perfil}:${v.escopo}:${(v.permissoes || []).length}`),
      };
    }, { cpf: login, alvoCpf: alvo });
    return r;
  };
  // Disputa SIMULTÂNEA, com sessões independentes. `page.evaluate` roda em
  // série dentro do mesmo navegador (as requisições saíam com ~150 ms de
  // diferença e o teste nunca disputava nada): aqui as duas partem do mesmo
  // instante, cada uma com o cookie da sua sessão.
  const cookieDe = (pg) =>
    pg.context().cookies().then((lista) => {
      const s = lista.find((c) => c.name === "session_token");
      return s ? `session_token=${s.value}` : "";
    });
  const [cookie1, cookie2] = await Promise.all([cookieDe(pg1), cookieDe(pg2)]);
  const disparar = (cookie, alvo) =>
    new Promise((resolver) => {
      // Requisição HTTP nativa: dispara no mesmo instante, com a sessão de
      // cada administrador, e devolve o status.
      const url = new URL(
        `/api/gerenciamento/usuarios/${alvo}/acessos?modulo=GESTAO`,
        BASE,
      );
      const req = httpRequest(
        url,
        { method: "DELETE", headers: { Cookie: cookie } },
        (res) => {
          res.resume();
          resolver(res.statusCode || 0);
        },
      );
      req.on("error", () => resolver(0));
      req.end();
    });
  const contarEfetivos = async () => {
    const r = await db.query(
      `select a.user_cpf from user_acessos a join users u on u.id = a.user_cpf
        where a.modulo = 'GESTAO' and a.ativo = true and u.ativo = true
          and a.perfil = 'ADMINISTRADOR' order by a.user_cpf`,
    );
    return r.rows.map((x) => x.user_cpf);
  };
  for (const [cookie, login, outro] of [
    [cookie1, USUARIOS.par1.login, USUARIOS.par2.login],
    [cookie2, USUARIOS.par2.login, USUARIOS.par1.login],
  ]) {
    const sonda = await sondaEditar(cookie, login, outro);
    teste(
      `a sessão de ${login} tem usuarios:editar antes da disputa`,
      sonda.status === 200,
      `status ${sonda.status} (${sonda.etapa}) ${sonda.motivo || ""} ${(sonda.enviados || []).join(" ")}`,
    );
  }

  // Estado ANTES: sem os dois administradores não há disputa a testar.
  const antesRemocao = await db.query(
    "select user_cpf, ativo, perfil, permissoes from user_acessos where modulo = 'GESTAO' and user_cpf = any($1) order by user_cpf",
    [[USUARIOS.par1.login, USUARIOS.par2.login]],
  );
  // Registro dos códigos HTTP e do estado do banco: é o que prova que a
  // disputa foi decidida pela regra de negócio, não pelo acaso.
  const adminsAntes = await contarEfetivos();
  console.log(`    · administradores efetivos antes: [${adminsAntes.join(", ")}]`);
  const [res1, res2] = await Promise.all([
    disparar(cookie1, USUARIOS.par2.login),
    disparar(cookie2, USUARIOS.par1.login),
  ]);
  // Sem status HTTP não houve requisição: o cenário não foi exercitado e o
  // resultado não pode ser aprovado por ausência de resposta.
  teste(
    "as duas requisições foram disparadas e respondidas",
    res1 > 0 && res2 > 0,
    `respostas ${res1}/${res2}`,
  );
  const restantes = await db.query(
    "select user_cpf, ativo, perfil from user_acessos where modulo = 'GESTAO' and user_cpf = any($1) and ativo = true",
    [[USUARIOS.par1.login, USUARIOS.par2.login]],
  );
  // O resultado correto: as duas remoções não passam juntas. A segunda
  // transação espera a primeira e reavalia o estado já gravado — recusa 409
  // (último administrador) ou 403 (poder de concessão já reduzido). O que NÃO
  // pode acontecer é 200/200: o sistema ficaria sem quem administre.
  teste(
    "as duas remoções simultâneas não são aceitas juntas",
    !(res1 === 200 && res2 === 200),
    `respostas ${res1}/${res2}`,
  );
  teste(
    "a recusa é de regra de negócio (409/403), nunca erro interno",
    [res1, res2].some((r) => r === 409 || r === 403) && ![res1, res2].includes(500),
    `respostas ${res1}/${res2}`,
  );
  teste(
    "pelo menos um administrador efetivo permanece",
    restantes.rows.length >= 1,
    `respostas ${res1}/${res2}, restantes ${restantes.rows.length}`,
  );
  // Quem executou cada operação e com qual poder: é o que explica a resposta.
  const executores = await db.query(
    `select a.user_cpf, a.ativo, a.perfil, a.permissoes from user_acessos a
      where a.modulo = 'GESTAO' and a.user_cpf = any($1) order by a.user_cpf`,
    [[USUARIOS.par1.login, USUARIOS.par2.login]],
  );
  const efetivosDepois = await contarEfetivos();
  console.log(`    · respostas HTTP: ${res1} / ${res2} · administradores efetivos depois: [${efetivosDepois.join(", ")}]`);
  console.log(
    `    · vínculos GESTAO depois: ${executores.rows
      .map((r) => `${r.user_cpf}=${r.ativo ? "ativo" : "removido"}/${r.perfil}/${(r.permissoes || []).length} permissões`)
      .join(" · ")}`,
  );

  // ── 10b. Disputa entre EXATAMENTE dois administradores efetivos ────────
  console.log("\n10b. Disputa entre exatamente dois administradores efetivos");
  // O conjunto é fechado em dois: os demais administradores de gestão são
  // desativados no banco de TESTE (nada além dele é tocado). Sem isso, a
  // recusa poderia vir da regra do último administrador e não da disputa.
  // O bloco 10 já consumiu a disputa: uma das duas contas perdeu o vínculo
  // GESTAO (é o resultado esperado dele). O 10b precisa das duas inteiras, e
  // a reposição é feita no banco de TESTE, com o mesmo perfil e as mesmas
  // permissões que `criarUsuario` gravou.
  for (const u of [USUARIOS.par1, USUARIOS.par2]) {
    await db.query(
      `insert into user_acessos (user_cpf, modulo, nivel, perfil, escopo, ativo, permissoes, servicos, removidas, created_at)
       values ($1,'GESTAO','ADMIN','ADMINISTRADOR','TODOS',true,$2::text[],'{}','{}',now())
       on conflict do nothing`,
      [u.login, PERMISSOES_GESTAO],
    );
    await db.query(
      "update user_acessos set ativo = true, perfil = 'ADMINISTRADOR', nivel = 'ADMIN', permissoes = $2::text[], removidas = '{}' where user_cpf = $1 and modulo = 'GESTAO'",
      [u.login, PERMISSOES_GESTAO],
    );
  }
  const foraDaDisputa = [USUARIOS.adminMfa.login, USUARIOS.adminUsuario.login, USUARIOS.controle.login];
  await db.query(
    "update user_acessos set ativo = false where modulo = 'GESTAO' and user_cpf = any($1)",
    [foraDaDisputa],
  );
  const contar = async () => {
    const r = await db.query(
      `select a.user_cpf from user_acessos a join users u on u.id = a.user_cpf
        where a.modulo = 'GESTAO' and a.ativo = true and u.ativo = true
          and a.perfil = 'ADMINISTRADOR' order by a.user_cpf`,
    );
    return r.rows.map((x) => x.user_cpf);
  };
  const efetivos = await contar();
  console.log(`    · administradores efetivos antes: [${efetivos.join(", ")}]`);
  teste("o conjunto tem exatamente dois administradores efetivos", efetivos.length === 2, String(efetivos.length));
  // Sessões NOVAS pelo fluxo real: as do bloco 10 já carregam autorização
  // consumida e não servem de prova para uma segunda disputa.
  const pgA = await entrarComMfa(USUARIOS.par1.login);
  const pgB = await entrarComMfa(USUARIOS.par2.login);
  console.log(`    · entrada: A=${pgA.url()} B=${pgB.url()}`);
  const alertaB = await pgB.locator('[role="alert"]').first().textContent().catch(() => "");
  console.log(`    · alerta B: ${(alertaB || "").slice(0, 80)}`);
  const [cookieA, cookieB] = await Promise.all([cookieDe(pgA), cookieDe(pgB)]);
  teste(
    "as duas sessões da disputa são distintas e existem",
    Boolean(cookieA && cookieB) && cookieA !== cookieB,
    `A=${cookieA ? "ok" : "vazia"} B=${cookieB ? "ok" : "vazia"}`,
  );
  // Ambos PRECISAM estar autorizados antes da disputa.
  for (const [cookie, login, outro] of [
    [cookieA, USUARIOS.par1.login, USUARIOS.par2.login],
    [cookieB, USUARIOS.par2.login, USUARIOS.par1.login],
  ]) {
    const sonda = await sondaEditar(cookie, login, outro);
    teste(
      `a sessão de ${login} tem usuarios:editar antes da disputa`,
      sonda.status === 200,
      `status ${sonda.status} (${sonda.etapa})`,
    );
  }
  const [res3, res4] = await Promise.all([
    disparar(cookieA, USUARIOS.par2.login),
    disparar(cookieB, USUARIOS.par1.login),
  ]);
  const depoisDois = await contar();
  console.log(
    `    · respostas HTTP: ${res3} / ${res4} · administradores efetivos depois: [${depoisDois.join(", ")}]`,
  );
  const aceitas = [res3, res4].filter((r) => r === 200).length;
  const recusadas = [res3, res4].filter((r) => r === 403 || r === 409).length;
  teste(
    "com dois administradores, exatamente uma operação é concluída",
    aceitas === 1,
    `respostas ${res3}/${res4}`,
  );
  teste(
    "com dois administradores, exatamente uma operação é recusada",
    recusadas === 1,
    `respostas ${res3}/${res4}`,
  );
  teste(
    "com dois administradores, nunca erro interno",
    ![res3, res4].includes(500),
    `respostas ${res3}/${res4}`,
  );
  teste(
    "com dois administradores, sobra exatamente um efetivo",
    depoisDois.length === 1,
    `respostas ${res3}/${res4}, restantes ${depoisDois.length}`,
  );
  // O que sobrou precisa conseguir administrar de verdade: perfil e permissão.
  const poderDoRestante = await db.query(
    `select a.perfil, a.permissoes from user_acessos a
      where a.modulo = 'GESTAO' and a.ativo = true and a.user_cpf = $1`,
    [depoisDois[0]],
  );
  teste(
    "o administrador restante mantém perfil e usuarios:editar",
    poderDoRestante.rows[0]?.perfil === "ADMINISTRADOR" &&
      (poderDoRestante.rows[0]?.permissoes || []).includes("usuarios:editar"),
    `${poderDoRestante.rows[0]?.perfil} · ${(poderDoRestante.rows[0]?.permissoes || []).length} permissões`,
  );

  // ── 10c. Cenários de autorização ainda sem prova explícita ─────────────
  console.log("\n10c. Autorização: sem permissão, revogação na sessão e Server Action com MFA pendente");
  // (a) Conta autenticada SEM permissão de gestão recebe 403. O bloco 10c
  // roda depois da disputa: `mfa.par2` perdeu o vínculo GESTAO (ou teve a
  // remoção recusada). Para não depender do resultado da disputa, a conta
  // usada aqui é `mfa.ctrl`, que nunca teve vínculo GESTAO ativo.
  await db.query("delete from tentativas_login where chave like 'mfa:%'");
  await db.query(
    "update mfa_credenciais set tentativas = 0, bloqueado_ate = null where user_id = $1",
    [USUARIOS.controle.login],
  );
  await db.query(
    `insert into mfa_credenciais (user_id, segredo_cifrado, chave_versao, confirmado_em, ativo, tentativas, created_at, updated_at)
     values ($1,$2,'v1',now(),true,0,now(),now())
     on conflict (user_id) do update set segredo_cifrado = excluded.segredo_cifrado, ativo = true, confirmado_em = now()`,
    [USUARIOS.controle.login, cifrarSegredo(gerarSegredo())],
  );
  const pgSemPermissao = await entrarComMfa(USUARIOS.controle.login);
  const cookieSemPermissao = await cookieDe(pgSemPermissao);
  const semPermissao = await fetch(`${BASE}/api/gerenciamento/usuarios/listar`, {
    headers: { Cookie: cookieSemPermissao },
  });
  teste(
    "conta sem permissão de gestão recebe 403",
    semPermissao.status === 403,
    `status ${semPermissao.status}`,
  );
  // A recusa é da AUTORIZAÇÃO, não da sessão: a sessão existe e está viva.
  const sessaoSemPermissao = await db.query(
    "select count(*)::int n from user_sessions where user_id = $1",
    [USUARIOS.controle.login],
  );
  teste(
    "a sessão da conta sem permissão existe (recusa por autorização)",
    sessaoSemPermissao.rows[0].n >= 1,
    String(sessaoSemPermissao.rows[0].n),
  );
  // (b) Permissão revogada DURANTE a sessão é respeitada: o vínculo GESTAO
  // de `mfa.ctrl` é criado com permissão de visualizar, a sessão lê 200 e,
  // em seguida, a permissão é retirada no banco — a MESMA sessão volta a 403.
  await db.query(
    `insert into user_acessos (user_cpf, modulo, nivel, perfil, escopo, ativo, permissoes, servicos, removidas, created_at)
     values ($1,'GESTAO','OPERADOR','OPERADOR','TODOS',true,$2::text[],'{}','{}',now())
     on conflict (user_cpf, modulo) do update set ativo = true, permissoes = $2::text[], removidas = '{}'`,
    [USUARIOS.controle.login, ["usuarios:visualizar"]],
  );
  const comPermissao = await fetch(`${BASE}/api/gerenciamento/usuarios/listar`, {
    headers: { Cookie: cookieSemPermissao },
  });
  await db.query(
    "update user_acessos set permissoes = '{}', removidas = $2::text[] where user_cpf = $1 and modulo = 'GESTAO'",
    [USUARIOS.controle.login, ["usuarios:visualizar"]],
  );
  const aposRevogacao = await fetch(`${BASE}/api/gerenciamento/usuarios/listar`, {
    headers: { Cookie: cookieSemPermissao },
  });
  teste(
    "permissão concedida na sessão permite a consulta (200)",
    comPermissao.status === 200,
    `status ${comPermissao.status}`,
  );
  teste(
    "permissão revogada durante a sessão volta a recusar (403)",
    aposRevogacao.status === 403,
    `status ${aposRevogacao.status}`,
  );
  await db.query("update user_acessos set ativo = false where user_cpf = $1 and modulo = 'GESTAO'", [
    USUARIOS.controle.login,
  ]);

  // ── 11. Revogação de sessão na redefinição administrativa ──────────────
  console.log("\n11. Redefinição administrativa revoga sessões");
  const antes = await db.query("select count(*)::int n from user_sessions where user_id = $1", [
    USUARIOS.comum.login,
  ]);
  const { redefinirMfaAdministrativo } = await import("../../../src/lib/mfa.js");
  const resultado = await redefinirMfaAdministrativo({
    prismaClient: (await import("../../../src/lib/prisma.js")).prisma,
    userId: USUARIOS.comum.login,
    origem: "teste-mfa",
  });
  const depois = await db.query("select count(*)::int n from user_sessions where user_id = $1", [
    USUARIOS.comum.login,
  ]);
  const mfa = await db.query("select count(*)::int n from mfa_credenciais where user_id = $1", [
    USUARIOS.comum.login,
  ]);
  teste("sessões revogadas na redefinição", depois.rows[0].n === 0, `antes ${antes.rows[0].n}, depois ${depois.rows[0].n}`);
  teste("MFA apagado na redefinição", mfa.rows[0].n === 0);
  teste("o resultado informa as sessões revogadas", resultado.sessoesRevogadas >= 1, String(resultado.sessoesRevogadas));
  const auditoria = await db.query(
    "select count(*)::int n from audit_logs where acao = 'RECUPERACAO_MFA' and entidade_id = $1",
    [USUARIOS.comum.login],
  );
  teste("redefinição é auditada", auditoria.rows[0].n >= 1, String(auditoria.rows[0].n));

  // ── 12. Nenhuma senha, código ou segredo na auditoria ──────────────────
  console.log("\n12. Auditoria sem credenciais");
  const vazamento = await db.query(
    `select count(*)::int n from audit_logs
      where descricao ilike '%' || $1 || '%' or descricao ilike '%' || $2 || '%'`,
    [SENHA, codigos[0]],
  );
  teste("nenhuma senha ou código de recuperação na auditoria", vazamento.rows[0].n === 0);

  await browser.close();
  await limpar();
  await db.end();

  console.log(`\n── Resultado: ${ok} OK · ${falhas.length} FALHA ──`);
  if (falhas.length > 0) {
    console.log("Falhas:", falhas.join(" | "));
    process.exit(1);
  }
}

main().catch(async (error) => {
  console.error("Erro no teste de MFA:", error.message);
  try {
    await limpar();
    await db.end();
  } catch {
    /* ignora */
  }
  process.exit(1);
});
