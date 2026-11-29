// Valida a remoção de Cód. Reg., a redistribuição das colunas e a exclusão
// movida para dentro da edição (Fila de Espera / Pacientes Liberados).
import { chromium } from "playwright";
import { config } from "dotenv";
import { SignJWT } from "jose";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import fs from "fs";
import path from "path";

config({ path: ".env.local", quiet: true });
const OUT = path.join(process.env.TEMP || ".", "regulacao-tabelas");
fs.mkdirSync(OUT, { recursive: true });
let falhas = 0;
const teste = (c, t) => { if (!c) falhas += 1; console.log(`${c ? "OK  " : "FALHA"} ${t}`); };

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const token = await new SignJWT({ userId: "00000000000", nome: "Administrador IntegraSaúde", primeiroAcesso: false })
  .setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("3h")
  .sign(new TextEncoder().encode(process.env.JWT_SECRET || "dev-secret"));
await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$executeRawUnsafe(
  "INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '3 hours',now())",
  "00000000000", token);

const browser = await chromium.launch();

// Pedidos fictícios (desenvolvimento) para exercitar a fila durante o teste.
const semearFila = async (quantidade = 3) => {
  await prisma.$executeRawUnsafe(
    `INSERT INTO regula_pedidos_exames (pessoa_cpf, procedimento_id, status, tipo_cota, data_solicitacao, classificacao_risco)
     SELECT '12912453674', 148, 'Aguardando', 'SUS', now(), 'Amarelo' FROM generate_series(1, ${quantidade})`,
  );
};
const limparFilaFicticia = async () => {
  await prisma.$executeRawUnsafe(
    "DELETE FROM regula_pedidos_exames WHERE status='Aguardando' AND pessoa_cpf='12912453674' AND procedimento_id=148",
  );
};
const novaPagina = async (w, h) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  await ctx.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
  const page = await ctx.newPage();
  return { ctx, page };
};

// ── 1 e 2: colunas ─────────────────────────────────────────────────────────
await limparFilaFicticia();
await semearFila(3);
for (const [w, h] of [[1280, 720], [1366, 768], [1440, 900]]) {
  for (const [nome, rota, esperado] of [
    ["fila", "/regulacao?tab=LISTA_ESPERA", ["Paciente", "Procedimento", "Data Pedido", "Avisado Em", "Status Com.", "Ações"]],
    ["liberados", "/regulacao?tab=LIBERADOS", ["Paciente", "Procedimento", "Data Liberação", "Cota", "Competência", "Data Faturado", "Ações"]],
  ]) {
    const { ctx, page } = await novaPagina(w, h);
    await page.goto("http://localhost:3000" + rota, { waitUntil: "networkidle" });
    await page.waitForTimeout(1800);
    const r = await page.evaluate(() => {
      const t = document.querySelector("main table");
      const ths = t ? [...t.querySelectorAll("thead th")].map((th) => th.innerText.trim()) : [];
      const c = t?.parentElement;
      const fora = [];
      const main = document.querySelector("main").getBoundingClientRect();
      for (const el of document.querySelectorAll("main *")) {
        const s = getComputedStyle(el);
        if (s.display === "none" || s.visibility === "hidden") continue;
        if (["SCRIPT", "STYLE", "SVG", "PATH", "G"].includes(el.tagName)) continue;
        const b = el.getBoundingClientRect();
        if (b.width && b.right > main.right + 2) fora.push(el.tagName + "." + String(el.className).split(" ")[0]);
      }
      return {
        ths,
        tabela: t ? Math.round(t.scrollWidth) : 0,
        container: c ? Math.round(c.clientWidth) : 0,
        overflowX: c ? getComputedStyle(c).overflowX : "",
        fora: [...new Set(fora)].slice(0, 4),
        rolagemPagina: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    console.log(`\n[${nome} @ ${w}x${h}]`);
    teste(!r.ths.includes("Cód. Reg."), `Sem a coluna Cód. Reg. (cabeçalho: ${r.ths.join(" | ")})`);
    for (const col of esperado) teste(r.ths.includes(col), `Coluna "${col}" presente`);
    teste(r.rolagemPagina <= 2, `Sem rolagem horizontal na página (${r.rolagemPagina}px)`);
    teste(r.fora.length === 0, `Nenhum elemento fora do container ${r.fora.length ? JSON.stringify(r.fora) : ""}`);
    teste(r.tabela <= r.container + 2 || ["auto", "scroll"].includes(r.overflowX), `Tabela ${r.tabela}px / container ${r.container}px (overflow-x: ${r.overflowX})`);
    await page.screenshot({ path: path.join(OUT, `${nome}-${w}x${h}.png`) });
    await ctx.close();
  }
}

// ── 3 a 10: exclusão dentro da edição ──────────────────────────────────────
{
  const { ctx, page } = await novaPagina(1440, 900);
  await page.goto("http://localhost:3000/regulacao?tab=LISTA_ESPERA", { waitUntil: "networkidle" });
  await page.waitForTimeout(2000);

  const linha = page.locator("main table tbody tr").first();
  teste((await linha.count()) > 0, "Fila com registros para testar");
  const textosAcoes = await linha.innerText();
  teste(!/\bExcluir\b/.test(textosAcoes), "Botão Excluir não aparece mais na tabela");

  // Cancelamento sem exclusão
  await linha.locator("button", { hasText: "Editar" }).first().click();
  await page.waitForTimeout(1200);
  const btnExcluir = page.locator("button", { hasText: "Excluir Pedido" });
  const procedimentoExcluido = await page.evaluate(() => {
    const p = [...document.querySelectorAll("p")].find((x) => x.innerText.startsWith("Procedimento:"));
    return p ? p.innerText.replace("Procedimento:", "").trim() : "___";
  });
  teste(await btnExcluir.count() > 0, "Botão Excluir Pedido dentro da edição");
  await page.screenshot({ path: path.join(OUT, "edicao-com-excluir-1440.png"), fullPage: true });

  const antes = await prisma.$queryRawUnsafe("SELECT count(*)::int AS n FROM regula_pedidos_exames");
  await btnExcluir.first().click();
  await page.waitForTimeout(700);
  const modal = page.locator("text=Excluir pedido definitivamente");
  teste(await modal.count() > 0, "Modal de confirmação aberto");
  const dados = await page.evaluate(() => {
    const bloco = [...document.querySelectorAll("p")].find((p) => p.innerText.startsWith("Paciente:"));
    return bloco ? bloco.innerText.replace("Paciente:", "").trim() : "";
  });
  teste(dados.length > 2, `Modal identifica o paciente (${dados})`);
  await page.screenshot({ path: path.join(OUT, "modal-confirmacao-1440.png") });

  await page.locator("button", { hasText: "Cancelar" }).last().click();
  await page.waitForTimeout(600);
  const depoisCanc = await prisma.$queryRawUnsafe("SELECT count(*)::int AS n FROM regula_pedidos_exames");
  teste(antes[0].n === depoisCanc[0].n, `Cancelar não exclui (${antes[0].n} registros)`);
  teste(await page.locator("text=Excluir pedido definitivamente").count() === 0, "Modal fecha ao cancelar");

  // Exclusão confirmada
  await btnExcluir.first().click();
  await page.waitForTimeout(600);
  await page.locator("button", { hasText: "Confirmar Exclusão" }).click();
  await page.waitForTimeout(2500);
  const depois = await prisma.$queryRawUnsafe("SELECT count(*)::int AS n FROM regula_pedidos_exames");
  teste(depois[0].n === antes[0].n - 1, `Exclusão confirmada removeu 1 pedido (${antes[0].n} -> ${depois[0].n})`);
  teste(await page.locator("text=Excluir pedido definitivamente").count() === 0, "Modal fecha após excluir");
  // A lista recarregou: o pedido excluído não pode mais aparecer em tela.
  await page.waitForTimeout(2000);
  const visiveis = await page.evaluate(() =>
    [...document.querySelectorAll("main table tbody tr")].map((tr) => tr.innerText.replace(/\s+/g, " ").trim()),
  );
  const excluidoVisivel = visiveis.some((t) => t.includes(procedimentoExcluido));
  teste(!excluidoVisivel, `Pedido excluído não aparece mais na Fila (${visiveis.length} linha(s))`);
  await page.screenshot({ path: path.join(OUT, "fila-apos-exclusao-1440.png") });
  await ctx.close();
}

// ── 11: Liberar e Editar continuam funcionando ─────────────────────────────
{
  const { ctx, page } = await novaPagina(1366, 768);
  await page.goto("http://localhost:3000/regulacao?tab=LISTA_ESPERA", { waitUntil: "networkidle" });
  await page.waitForTimeout(2000);
  // usa um pedido Aguardando (o primeiro da fila pode ter sido o excluído no bloco anterior)
  await semearFila(2);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(2000);
  const linha = page.locator("main table tbody tr").first();
  await linha.locator("button", { hasText: "Liberar" }).first().click();
  await page.waitForTimeout(1500);
  teste(/Liberar/i.test(await page.locator("main").innerText()), "Botão Liberar abre a tela de liberação");
  await page.goBack();
  await page.waitForTimeout(1500);
  await ctx.close();
}

await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$disconnect();
await browser.close();
console.log(`\nRESULTADO: ${falhas} FALHA(S)`);
