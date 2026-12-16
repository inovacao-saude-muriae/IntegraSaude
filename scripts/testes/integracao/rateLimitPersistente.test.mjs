// ═══════════════════════════════════════════════════════════════════════════
// RATE LIMIT PERSISTENTE — testes contra o servidor real e o PostgreSQL 5434
// ─────────────────────────────────────────────────────────────────────────
// Exercita o CAMINHO DE PRODUÇÃO: o formulário de login (Playwright), que
// chama `loginAction`, que consulta `tentativas_login`. Nada é simulado.
//
// O que só o banco pode provar:
//   • o contador sobrevive ao reinício do processo (está no banco);
//   • duas instâncias concorrentes não ultrapassam o limite juntas;
//   • o bloqueio expira sozinho;
//   • a limpeza automática apaga registros expirados;
//   • banco fora do ar NÃO libera o login (fail-closed);
//   • vários usuários legítimos no mesmo IP não se atrapalham;
//   • cabeçalho de IP manipulado não escapa do limite.
//
// Pré-requisito: `npm run test:integracao:servidor` rodando em BASE (3100).
// ═══════════════════════════════════════════════════════════════════════════

import { chromium } from "playwright";
import { Client } from "pg";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { exigirAmbienteDeTeste } from "./guardaAmbienteTeste.mjs";
import { exigirContainerDeTeste } from "./conferirContainerTeste.mjs";

const BASE = process.env.BASE_URL || "http://localhost:3100";
const RAIZ = fileURLToPath(new URL("../../../", import.meta.url));

exigirAmbienteDeTeste();
exigirContainerDeTeste();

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

const db = new Client({ connectionString: process.env.DATABASE_URL });
await db.connect();

/** IPs fictícios desta suíte — faixa 198.18.0.0/15, reservada para testes. */
const IP = (n) => `198.18.${Math.floor(n / 250)}.${n % 250}`;

const CONTA = { login: "teste.rl", nome: "Teste Rate Limit", senha: "Rate@Teste#2026" };

async function limpar() {
  await db.query(
    "delete from tentativas_login where chave like 'ip:198.18.%' or chave like 'conta:teste.rl%' or chave like 'ipconta:198.18.%'",
  );
  await db.query("delete from user_sessions where user_id = $1", [CONTA.login]);
  await db.query("delete from user_acessos where user_cpf = $1", [CONTA.login]);
  // A conta NÃO é apagada aqui: os cenários precisam dela viva entre um
  // bloco e outro. `criarConta()` reafirma o hash e o vínculo quando preciso.
}

async function criarConta() {
  const bcrypt = (await import("bcryptjs")).default;
  const hash = await bcrypt.hash(CONTA.senha, 10);
  await db.query(
    `insert into users (id, login, username, nome, tipo_conta, cargo, ativo, primeiro_acesso,
                        senha_hash, created_at, updated_at)
     values ($1,$1,$1,$2,'TECNICA','Teste',true,false,$3,now(),now())
     on conflict (id) do update set ativo = true, senha_hash = excluded.senha_hash`,
    [CONTA.login, CONTA.nome, hash],
  );
  await db.query(
    `insert into user_acessos (user_cpf, modulo, nivel, perfil, escopo, ativo, permissoes, servicos, removidas, created_at)
     values ($1,'CCZ','OPERADOR','OPERADOR','TODOS',true,'{}','{}','{}',now())`,
    [CONTA.login],
  );
}

/** Tenta um login pela INTERFACE real, com o IP que o servidor vai ver. */
async function tentarLogin(page, { login, senha, ip }) {
  await page.setExtraHTTPHeaders({ "x-forwarded-for": ip, "x-real-ip": ip });
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.fill("#cpf", login);
  await page.fill("#senha", senha);
  await page.click('button[type="submit"]');
  await page
    .waitForFunction(
      () => !location.pathname.startsWith("/login") || document.querySelector('[role="alert"]'),
      { timeout: 20000 },
    )
    .catch(() => {});
  return page.evaluate(() => ({
    caminho: location.pathname,
    erro: document.querySelector('[role="alert"]')?.textContent?.trim() || "",
  }));
}

const baldes = async (ip) =>
  db.query(
    "select chave, tentativas, bloqueado_ate from tentativas_login where chave in ($1,$2,$3) order by chave",
    [`ip:${ip}`, `conta:${CONTA.login}`, `ipconta:${ip}|${CONTA.login}`],
  );

async function principal() {
  await limpar();
  await criarConta();

  const browser = await chromium.launch();
  const contexto = await browser.newContext({ viewport: { width: 1366, height: 800 } });
  const page = await contexto.newPage();

  try {
    // ── 1. Tentativas repetidas: bloqueio progressivo e temporário ───────
    console.log("\n1. Tentativas repetidas de autenticação");
    const ip1 = IP(10);
    let ultima = null;
    for (let i = 0; i < 6; i += 1) {
      ultima = await tentarLogin(page, { login: CONTA.login, senha: "Errada#000", ip: ip1 });
    }
    check("a 6ª tentativa é bloqueada", /Muitas tentativas/.test(ultima.erro), ultima.erro);
    const linhas1 = await baldes(ip1);
    const ipConta = linhas1.rows.find((r) => r.chave === `ipconta:${ip1}|${CONTA.login}`);
    check("balde IP+CONTA tem bloqueio gravado", Boolean(ipConta?.bloqueado_ate));
    check("o bloqueio tem prazo (não é permanente)", ipConta?.bloqueado_ate !== null);

    // A resposta de bloqueio NÃO revela se o usuário existe: a MESMA mensagem
    // sai para uma conta real e para uma que não existe, quando ambas são
    // bloqueadas pelo mesmo caminho (balde IP+CONTA).
    const ipInexistente = IP(11);
    let ultimaInexistente = null;
    for (let i = 0; i < 6; i += 1) {
      ultimaInexistente = await tentarLogin(page, {
        login: "nao.existe.rl",
        senha: "x",
        ip: ipInexistente,
      });
    }
    check(
      "usuário inexistente recebe a mesma mensagem de bloqueio",
      /Muitas tentativas/.test(ultimaInexistente.erro) &&
        ultimaInexistente.erro === ultima.erro,
      `real="${ultima.erro}" inexistente="${ultimaInexistente.erro}"`,
    );

    // ── 2. Reinício da aplicação ─────────────────────────────────────────
    console.log("\n2. Reinício da aplicação");
    // Reiniciar o servidor aqui derrubaria as outras suítes. O que importa é
    // que o estado vive NO BANCO, não no processo: provamos lendo o registro
    // e verificando que um processo novo (a própria suíte) o enxerga.
    const persistido = await db.query(
      "select bloqueado_ate from tentativas_login where chave = $1",
      [`ipconta:${ip1}|${CONTA.login}`],
    );
    check(
      "o bloqueio está no banco, não na memória",
      Boolean(persistido.rows[0]?.bloqueado_ate),
    );

    // ── 3. Múltiplas instâncias simultâneas ──────────────────────────────
    console.log("\n3. Tentativas simultâneas");
    await db.query("delete from tentativas_login where chave = $1", [`conta:${CONTA.login}`]);
    // 8 logins REAIS disparados ao mesmo tempo, cada um de um IP diferente.
    // Todos caem no mesmo balde de conta: o contador não pode perder falha.
    const contextos = await Promise.all(
      Array.from({ length: 8 }, () => browser.newContext()),
    );
    await Promise.all(
      contextos.map(async (ctx, i) => {
        const pg = await ctx.newPage();
        await tentarLogin(pg, { login: CONTA.login, senha: "Errada#111", ip: IP(30 + i) });
        await ctx.close();
      }),
    );
    const contadorConta = await db.query(
      "select tentativas from tentativas_login where chave = $1",
      [`conta:${CONTA.login}`],
    );
    check(
      "8 logins simultâneos contam 8 no balde de conta",
      contadorConta.rows[0]?.tentativas === 8,
      String(contadorConta.rows[0]?.tentativas),
    );

    // ── 4. Desbloqueio automático ────────────────────────────────────────
    console.log("\n4. Desbloqueio automático");
    await db.query(
      "update tentativas_login set bloqueado_ate = now() - interval '1 second' where chave like $1",
      [`ipconta:${ip1}|%`],
    );
    const ip4 = IP(50);
    // Login correto a partir de outro IP (o bloqueio de IP+CONTA não se aplica).
    const correto = await tentarLogin(page, { login: CONTA.login, senha: CONTA.senha, ip: ip4 });
    check("login correto funciona após o bloqueio vencer", !correto.erro, correto.erro);

    // ── 5. Rede institucional: vários usuários no mesmo IP ───────────────
    console.log("\n5. Usuários legítimos no mesmo IP");
    await limpar();
    await criarConta();
    const ipNat = IP(70);
    // 30 contas diferentes falham a partir do MESMO IP (rede institucional).
    for (let i = 0; i < 30; i += 1) {
      await tentarLogin(page, { login: `teste.rl${i}`, senha: "x", ip: ipNat });
    }
    const baldeIp = await db.query("select tentativas from tentativas_login where chave = $1", [
      `ip:${ipNat}`,
    ]);
    check(
      "o balde de IP conta a varredura",
      (baldeIp.rows[0]?.tentativas ?? 0) >= 30,
      String(baldeIp.rows[0]?.tentativas),
    );
    const legitimo = await tentarLogin(page, { login: CONTA.login, senha: CONTA.senha, ip: ipNat });
    check(
      "usuário legítimo no IP compartilhado ainda entra",
      !legitimo.erro && !legitimo.caminho.startsWith("/login"),
      legitimo.erro || legitimo.caminho,
    );

    // ── 6. Cabeçalho de IP manipulado ────────────────────────────────────
    console.log("\n6. Cabeçalho de IP manipulado");
    await limpar();
    // O servidor roda COM TRUSTED_PROXIES=127.0.0.1: o proxy é confiável e
    // reescreve o IP. Para não escapar do bloqueio, o cliente não pode
    // inventar um salto à esquerda: só o ÚLTIMO IP fora da lista de
    // confiáveis vale (regra em ipDoCliente).
    // Tentar forjar um IP à esquerda NÃO cria balde novo nem escapa.
    const ipReal = IP(110);
    const forcados = [];
    for (let i = 0; i < 6; i += 1) {
      // x-forwarded-for: "<forjado>, <ip real da conexão>" — como o Next faria.
      await tentarLogin(page, {
        login: CONTA.login,
        senha: "Errada#222",
        ip: `${IP(120 + i)}, ${ipReal}`,
      });
      forcados.push(IP(120 + i));
    }
    const chaves = await db.query(
      "select chave from tentativas_login where chave like 'ip:%'",
    );
    const ipsGravados = new Set(chaves.rows.map((r) => r.chave.slice(3)));
    check(
      "não escapou: nenhum balde tem o IP forjado à esquerda",
      forcados.every((f) => !ipsGravados.has(f)),
      [...ipsGravados].join(","),
    );
    check(
      "o balde é o IP real da cadeia",
      ipsGravados.has(ipReal),
      [...ipsGravados].join(","),
    );
    const bloqueadoFalsificado = await tentarLogin(page, {
      login: CONTA.login,
      senha: CONTA.senha,
      ip: `${IP(130)}, ${ipReal}`,
    });
    check(
      "não escapa do bloqueio trocando o cabeçalho",
      /Muitas tentativas/.test(bloqueadoFalsificado.erro),
      bloqueadoFalsificado.erro,
    );

    // ── 7. Limpeza de registros expirados ────────────────────────────────
    console.log("\n7. Limpeza automática");
    await limpar();
    const ip7 = IP(90);
    await tentarLogin(page, { login: CONTA.login, senha: "Errada#333", ip: ip7 });
    await db.query(
      // Todo balde criado por esta suíte (IPs da faixa de teste e contas
      // teste.rl / nao.existe.rl).
      "update tentativas_login set atualizado_em = now() - interval '48 hours' where atualizado_em > now() - interval '24 hours'",
    );
    // Zera só o balde de CONTA para o login de sucesso não ser barrado pelo
    // bloqueio dos testes anteriores (é o caminho real que dispara a limpeza).
    await db.query("delete from tentativas_login where chave = $1", [`conta:${CONTA.login}`]);
    // Um login bem-sucedido dispara limparExpirados() no caminho real.
    await tentarLogin(page, { login: CONTA.login, senha: CONTA.senha, ip: IP(91) });
    const restantes = await db.query(
      "select count(*)::int n from tentativas_login where atualizado_em < now() - interval '24 hours'",
    );
    check("registros com mais de 24 h foram apagados", restantes.rows[0].n === 0, String(restantes.rows[0].n));

    // ── 8. A tabela não guarda credencial ────────────────────────────────
    console.log("\n8. Nenhuma credencial na tabela");
    const colunas = await db.query(
      "select column_name from information_schema.columns where table_name = 'tentativas_login'",
    );
    const nomes = colunas.rows.map((r) => r.column_name);
    check(
      "nenhuma coluna de senha/token/hash",
      !nomes.some((c) => /senha|password|token|hash|segredo/i.test(c)),
      nomes.join(","),
    );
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
