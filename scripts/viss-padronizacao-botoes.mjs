// Teste direcionado: padronização global dos botões de Importação (azul/branco)
// e de Novo Cadastro (verde). Verifica estilo computado, comportamento do clique
// e responsividade. Fixtures fictícias criadas e removidas pela própria suíte.
// Requer servidor em localhost:3000.
import fs from "node:fs";
import { chromium } from "playwright";
import { SignJWT } from "jose";
import bcrypt from "bcryptjs";
import { Client } from "pg";

const env = {};
for (const l of fs.readFileSync(".env.local", "utf8").split(/\r?\n/)) {
  const m = l.match(/^([A-Za-z_]+)="?([^"]*)"?$/);
  if (m) env[m[1]] = m[2];
}
const BASE = process.env.BASE_URL || "http://localhost:3000";
const OUT = `${process.env.TEMP}/padronizacao-botoes`;
const GESTOR = "91000000770";
fs.mkdirSync(OUT, { recursive: true });

let ok = 0;
let falhas = 0;
const check = (nome, cond, extra = "") => {
  cond ? ok++ : falhas++;
  console.log(`  ${cond ? "OK  " : "FALHA"} ${nome} ${cond ? "" : extra}`);
};

const db = new Client({ connectionString: env.DATABASE_URL });
await db.connect();
let token = null;

async function limpar() {
  if (token) await db.query("DELETE FROM user_sessions WHERE token = $1", [token]);
  await db.query("DELETE FROM user_acessos WHERE user_cpf = $1", [GESTOR]);
  await db.query("DELETE FROM users WHERE id = $1", [GESTOR]);
}

await limpar();
const hash = await bcrypt.hash("Fixture@2026", 10);
await db.query(
  `INSERT INTO users (id, login, nome, senha_hash, ativo, primeiro_acesso, tipo_conta, updated_at)
   VALUES ($1,$1,'BOTOES',$2,true,false,'TECNICA',now())`,
  [GESTOR, hash],
);
for (const m of ["GESTAO", "REGULACAO", "JUNTA", "PROCESSOS", "CCZ", "FARMACIA"]) {
  await db.query(
    `INSERT INTO user_acessos (user_cpf,modulo,perfil,nivel,escopo,servicos,permissoes,removidas,ativo)
     VALUES ($1,$2,'ADMINISTRADOR','ADMIN','TODOS','{}','{}','{}',true)`,
    [GESTOR, m],
  );
}
const seg = new TextEncoder().encode(env.JWT_SECRET);
token = await new SignJWT({ userId: GESTOR })
  .setProtectedHeader({ alg: "HS256" })
  .setIssuedAt()
  .setExpirationTime("2h")
  .sign(seg);
await db.query(
  `INSERT INTO user_sessions (id,user_id,token,expires_at,created_at)
   VALUES (gen_random_uuid(),$1,$2,now()+interval '2 hours',now())`,
  [GESTOR, token],
);

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
const p = await ctx.newPage();

const estilo = (el) =>
  el.evaluate((n) => {
    const s = getComputedStyle(n);
    return {
      bg: s.backgroundColor,
      cor: s.color,
      borda: s.borderTopColor,
      bordaPx: s.borderTopWidth,
      raio: s.borderTopLeftRadius,
      altura: Math.round(n.getBoundingClientRect().height),
      peso: s.fontWeight,
    };
  });

const abrir = async (rota) => {
  await p.goto(BASE + rota, { waitUntil: "domcontentloaded" });
  await p.waitForTimeout(2500);
};

const IMPORT = { bg: "rgb(255, 255, 255)", cor: "rgb(37, 99, 235)" };
const CREATE = { bg: "rgb(5, 150, 105)", cor: "rgb(255, 255, 255)" };
// Botão de criação dos módulos com a cor padrão do sistema (#4a6fa5).
const MODULO = { bg: "rgb(74, 111, 165)", cor: "rgb(255, 255, 255)" };

async function conferir(rotulo, texto, esperado, arquivo) {
  const esc = texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const botao = p.getByRole("button", { name: new RegExp(`^\\s*${esc}\\s*$`, "i") }).first();
  const existe = (await botao.count()) > 0;
  check(`${rotulo} › botão "${texto}" presente`, existe);
  if (!existe) return null;
  const s = await estilo(botao);
  check(`${rotulo} › fundo ${esperado.bg}`, s.bg === esperado.bg, s.bg);
  check(`${rotulo} › texto ${esperado.cor}`, s.cor === esperado.cor, s.cor);
  check(`${rotulo} › altura 36–44px`, s.altura >= 36 && s.altura <= 44, `${s.altura}px`);
  check(`${rotulo} › peso semibold`, s.peso === "600", s.peso);
  check(`${rotulo} › cantos arredondados`, parseFloat(s.raio) >= 6, s.raio);
  if (esperado === IMPORT) {
    check(`${rotulo} › borda azul clara`, s.borda === "rgb(191, 219, 254)", s.borda);
    const icone = await botao.locator("svg").count();
    check(`${rotulo} › ícone de upload à esquerda`, icone > 0, `${icone} svg`);
  }
  if (arquivo) await p.screenshot({ path: `${OUT}/${arquivo}`, fullPage: true });
  return botao;
}

try {
  // ── Gerenciamento › Pacientes (referência da importação) ────────────────
  await abrir("/gerenciamento/pessoas");
  await conferir("Pacientes", "Importar Excel", IMPORT, "pacientes-1440.png");
  const novoPaciente = await conferir("Pacientes", "Adicionar novo", MODULO);
  if (novoPaciente) {
    await novoPaciente.click();
    await p.waitForTimeout(900);
    check(
      "Pacientes › Adicionar novo abre o formulário",
      (await p.locator("#nomeCompleto").count()) > 0,
    );
  }

  // ── Gerenciamento › Médicos ─────────────────────────────────────────────
  await abrir("/gerenciamento/medicos");
  await conferir("Médicos", "Importar Excel", IMPORT, "medicos-1440.png");
  const novoMedico = await conferir("Médicos", "Adicionar novo", MODULO);
  if (novoMedico) {
    await novoMedico.click();
    await p.waitForTimeout(900);
    check(
      "Médicos › Adicionar novo abre o formulário",
      (await p.getByText(/CRM/i).count()) > 0,
    );
  }

  // ── Gerenciamento › UBS ─────────────────────────────────────────────────
  await abrir("/gerenciamento/ubs");
  await conferir("UBS", "Importar Excel", IMPORT, "ubs-1440.png");
  const novaUbs = await conferir("UBS", "Adicionar novo", MODULO);
  if (novaUbs) {
    await novaUbs.click();
    await p.waitForTimeout(900);
    check(
      "UBS › Adicionar novo abre o formulário",
      (await p.getByText(/Nova unidade|Nova UBS|Unidade/i).count()) > 0,
    );
  }

  // ── Gerenciamento › Medicamentos ────────────────────────────────────────
  await abrir("/gerenciamento/medicamentos");
  await conferir("Medicamentos", "Importar Excel", IMPORT, "medicamentos-1440.png");
  const novoMedicamento = await conferir(
    "Medicamentos",
    "Adicionar novo",
    MODULO,
  );
  if (novoMedicamento) {
    await novoMedicamento.click();
    await p.waitForTimeout(900);
    check(
      "Medicamentos › Adicionar novo abre o formulário",
      (await p.getByText(/Novo medicamento/i).count()) > 0,
    );
  }

  // ── Regulação › Exames e Procedimentos ──────────────────────────────────
  await abrir("/gerenciamento/exames-procedimentos");
  await conferir("Regulação/Procedimentos", "Importar Excel", IMPORT, "regulacao-1440.png");
  await conferir("Regulação/Procedimentos", "Adicionar novo", MODULO);

  // ── Regulação › Pedidos (importação) ────────────────────────────────────
  await abrir("/regulacao?tab=LISTA_ESPERA");
  await conferir("Regulação/Pedidos", "Importar Excel", IMPORT, "regulacao-pedidos-1440.png");

  // ── Gerenciamento › Especialidades e Procedimentos ──────────────────────
  await abrir("/gerenciamento/especialidades-procedimentos");
  await conferir("Especialidades e Procedimentos", "Adicionar novo", MODULO, "processos-1440.png");

  // ── Gerenciamento › Serviços e Especialidades ───────────────────────────
  await abrir("/gerenciamento/servicos-especialidades");
  await conferir("Serviços e Especialidades", "Adicionar novo", MODULO, "junta-1440.png");

  // ── Gerenciamento › Usuários ────────────────────────────────────────────
  await abrir("/gerenciamento/usuarios");
  const novoUsuario = await conferir("Usuários", "Novo Usuário", CREATE, "usuarios-1440.png");
  if (novoUsuario) {
    await novoUsuario.click();
    await p.waitForTimeout(900);
    check(
      "Usuários › Novo Usuário abre o formulário",
      (await p.getByText(/Cadastrar Novo Usuário/i).count()) > 0,
    );
  }

  // ── CCZ › Animais ───────────────────────────────────────────────────────
  await abrir("/ccz?tab=ANIMAIS");
  // No CCZ o acesso a novo cadastro é a aba "Adicionar novo" (navegação, não
  // botão de criação) — conferimos que ela continua levando ao formulário.
  const novoRegistroCcz = p.getByRole("button", { name: /^\s*Adicionar novo\s*$/i }).first();
  check("CCZ/Animais › aba Adicionar novo presente", (await novoRegistroCcz.count()) > 0);
  if (await novoRegistroCcz.count()) {
    await novoRegistroCcz.click();
    await p.waitForTimeout(1500);
    check(
      "CCZ/Animais › Adicionar novo abre o cadastro de animal",
      (await p.getByText(/Nome do Animal/i).count()) > 0,
    );
    await p.screenshot({ path: `${OUT}/ccz-1440.png`, fullPage: true });
  }

  // ── Responsividade ──────────────────────────────────────────────────────
  for (const [w, h] of [[1280, 720], [1366, 768], [1440, 900], [390, 844]]) {
    await p.setViewportSize({ width: w, height: h });
    await abrir("/gerenciamento/pessoas");
    const botao = p.getByRole("button", { name: /^\s*Adicionar novo\s*$/i }).first();
    const caixa = await botao.boundingBox();
    check(
      `Responsivo ${w}×${h} › botão visível e dentro da tela`,
      Boolean(caixa) && caixa.width > 0 && caixa.x + caixa.width <= w + 1,
      JSON.stringify(caixa),
    );
    await p.screenshot({ path: `${OUT}/pacientes-${w}x${h}.png`, fullPage: true });
  }
} finally {
  await b.close();
  await limpar();
  await db.end();
}

console.log(`\n${ok} OK / ${falhas} FALHA — capturas em ${OUT}`);
process.exit(falhas === 0 ? 0 : 1);
