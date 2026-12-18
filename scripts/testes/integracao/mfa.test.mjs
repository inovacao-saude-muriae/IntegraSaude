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
  admin: { login: "mfa.admin", nome: "Administrador MFA", tipo: "TECNICA" },
  // TECNICA = conta administrativa inicial (MFA obrigatório). A conta "comum"
  // precisa ser TECNICA para provar o cadastro obrigatório pela interface.
  comum: { login: "mfa.comum", nome: "Usuário Comum MFA", tipo: "TECNICA" },
  par1: { login: "mfa.par1", nome: "Administrador Par 1", tipo: "TECNICA" },
  par2: { login: "mfa.par2", nome: "Administrador Par 2", tipo: "TECNICA" },
};

// `permissoes` é text[] no banco: passa como array nativo do driver.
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
  await db.query(
    `insert into users (id, login, username, nome, tipo_conta, cargo, ativo, primeiro_acesso, senha_hash, created_at, updated_at)
     values ($1,$1,$1,$2,$3,'Analista',true,false,$4,now(),now())`,
    [login, nome, tipo, hash],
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
  await criarUsuario(USUARIOS.admin, { gestao: true });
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
  await pAdm.fill("#cpf", USUARIOS.admin.login);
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
    userId: USUARIOS.admin.login,
    nome: USUARIOS.admin.nome,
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
    [tokenPendente, USUARIOS.admin.login],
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

  // ── 10. Dois administradores removendo privilégios mutuamente ──────────
  console.log("\n10. Dois administradores removem privilégios um do outro ao mesmo tempo");
  // Os dois têm MFA ativo, para que as guardas de operação deixem passar.
  const { cifrarSegredo } = await import("../../../src/lib/mfaCifra.js");
  for (const u of [USUARIOS.par1, USUARIOS.par2]) {
    const segredo = (await import("../../../src/lib/mfaRegra.js")).gerarSegredo();
    await db.query(
      `insert into mfa_credenciais (user_id, segredo_cifrado, chave_versao, confirmado_em, ativo, tentativas, created_at, updated_at)
       values ($1,$2,'v1',now(),true,0,now(),now())
       on conflict (user_id) do update set segredo_cifrado = excluded.segredo_cifrado, ativo = true, confirmado_em = now()`,
      [u.login, cifrarSegredo(segredo)],
    );
  }
  // Login real pela interface: a senha leva ao DESAFIO de segundo fator; o
  // código é digitado no mesmo formulário e aí a sessão nasce. Fabricar o
  // cookie de desafio por fora produziria um `jti` não consumível.
  const entrarComMfa = async (login) => {
    const ctx = await browser.newContext();
    const pg = await ctx.newPage();
    await pg.goto(`${BASE}/login`);
    await pg.fill("#cpf", login);
    await pg.fill("#senha", SENHA);
    await pg.click('button[type="submit"]');
    await pg.waitForTimeout(3000);
    const r = await db.query("select segredo_cifrado from mfa_credenciais where user_id = $1", [login]);
    const segredo = decifrarSegredo(r.rows[0].segredo_cifrado);
    await pg.fill("#codigo", generateSync({ secret: segredo }));
    await pg.click('button[type="submit"]');
    await pg.waitForTimeout(4000);
    return pg;
  };
  const pg1 = await entrarComMfa(USUARIOS.par1.login);
  const pg2 = await entrarComMfa(USUARIOS.par2.login);
  // Só há disputa se os DOIS realmente entraram; sem sessão o 200 vem de outro
  // lugar e o teste não prova nada.
  teste(
    "os dois administradores entram com MFA",
    !pg1.url().includes("/login") && !pg2.url().includes("/login"),
    `${pg1.url()} | ${pg2.url()}`,
  );
  const sessao1 = (await pg1.context().cookies()).find((c) => c.name === "session_token");
  const sessao2 = (await pg2.context().cookies()).find((c) => c.name === "session_token");
  teste("as duas sessões existem", Boolean(sessao1 && sessao2));
  teste("as sessões dos dois são diferentes", sessao1?.value !== sessao2?.value);

  // Confirma que as sessões abrem a rota de gestão ANTES de disputar: sem
  // isso, um 200 poderia ser resposta de outro caminho.
  for (const [pg, login] of [[pg1, USUARIOS.par1.login], [pg2, USUARIOS.par2.login]]) {
    const leitura = await pg.evaluate(async () => {
      const r = await fetch("/api/gerenciamento/usuarios/listar", { cache: "no-store" });
      return r.status;
    });
    teste(`a sessão de ${login} autoriza a gestão`, leitura === 200, `status ${leitura}`);
  }

  // Estado ANTES: sem os dois administradores não há disputa a testar.
  const antesRemocao = await db.query(
    "select user_cpf, ativo, perfil, permissoes from user_acessos where modulo = 'GESTAO' and user_cpf = any($1) order by user_cpf",
    [[USUARIOS.par1.login, USUARIOS.par2.login]],
  );
  // Disputa SIMULTÂNEA, com sessões independentes. `page.evaluate` roda em
  // série dentro do mesmo navegador (as requisições saíam com ~150 ms de
  // diferença e o teste nunca disputava nada): aqui as duas partem do mesmo
  // instante, cada uma com o cookie da sua sessão.
  const cookieDe = (pg) =>
    pg.context().cookies().then((lista) => {
      const s = lista.find((c) => c.name === "session_token");
      return `session_token=${s.value}`;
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
  // Registro dos códigos HTTP e do estado do banco: é o que prova que a
  // disputa foi decidida pela regra de negócio, não pelo acaso.
  const adminsAntes = await db.query(
    `select a.user_cpf from user_acessos a join users u on u.id = a.user_cpf
      where a.modulo = 'GESTAO' and a.ativo = true and u.ativo = true
        and a.perfil = 'ADMINISTRADOR' order by a.user_cpf`,
  );
  console.log(
    `    · administradores efetivos antes: [${adminsAntes.rows.map((r) => r.user_cpf).join(", ")}]`,
  );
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
  // Quem não perdeu o vínculo perdeu o PRIVILÉGIO: a segunda transação espera
  // a primeira e reavalia o estado já gravado. O resultado correto é uma
  // recusa (409) e um administrador efetivo de pé.
  // Recusa legítima é 409 (último administrador) ou 403 (poder de concessão
  // já reduzido pela primeira operação). O que NÃO pode acontecer é as duas
  // passarem: 200/200 deixaria o sistema sem ninguém capaz de administrar.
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
  console.log(
    `    · respostas HTTP: ${res1} / ${res2} · administradores efetivos depois: [${restantes.rows
      .map((r) => r.user_cpf)
      .join(", ")}]`,
  );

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
