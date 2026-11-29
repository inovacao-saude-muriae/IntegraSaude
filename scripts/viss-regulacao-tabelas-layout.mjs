// Layout das tabelas Fila de Espera e Pacientes Liberados (sem Cancelar na fila,
// cota sem reticências, botão Editar dentro da tabela).
import { chromium } from "playwright";
import { config } from "dotenv";
import { SignJWT } from "jose";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import fs from "fs";
import path from "path";

config({ path: ".env.local", quiet: true });
const OUT = path.join(process.env.TEMP || ".", "regulacao-layout");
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

const limpar = async () =>
  prisma.$executeRawUnsafe(
    "DELETE FROM regula_pedidos_exames WHERE status='Aguardando' AND pessoa_cpf='12912453674' AND procedimento_id=148",
  );
const semear = async (n) =>
  prisma.$executeRawUnsafe(
    `INSERT INTO regula_pedidos_exames (pessoa_cpf, procedimento_id, status, tipo_cota, data_solicitacao, classificacao_risco)
     SELECT '12912453674', 148, 'Aguardando', 'SUS', now(), (ARRAY['Amarelo','Verde','Vermelho'])[1 + (g % 3)]
     FROM generate_series(1, ${n}) g`,
  );

await limpar();
await semear(4);

const browser = await chromium.launch();
const TELAS = [
  ["fila", "/regulacao?tab=LISTA_ESPERA"],
  ["liberados", "/regulacao?tab=LIBERADOS"],
];

for (const [w, h] of [[1280, 720], [1366, 768], [1440, 900], [1920, 1080]]) {
  for (const recolhido of [false, true]) {
    for (const [nome, rota] of TELAS) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h } });
      await ctx.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
      const page = await ctx.newPage();
      await page.goto("http://localhost:3000" + rota, { waitUntil: "networkidle" });
      await page.waitForTimeout(1800);
      if (recolhido) {
        const btn = page.locator("button", { hasText: "Recolher menu" });
        if (await btn.count()) { await btn.first().click(); await page.waitForTimeout(700); }
      }
      const r = await page.evaluate(() => {
        const t = document.querySelector("main table");
        if (!t) return { semTabela: true };
        const c = t.parentElement;
        const cr = c.getBoundingClientRect();
        const ths = [...t.querySelectorAll("thead th")].map((th) => th.innerText.trim());
        // cabeçalho estourando a própria coluna ou sobrepondo a vizinha
        const thEstouro = [...t.querySelectorAll("thead th")].filter((th) => {
          const td = th.getBoundingClientRect();
          const proximo = th.nextElementSibling ? th.nextElementSibling.getBoundingClientRect() : null;
          return th.scrollWidth > th.clientWidth + 1 || (proximo && td.right > proximo.left + 1);
        }).map((th) => th.innerText.trim());
        const celulas = [...t.querySelectorAll("tbody tr")].map((tr) =>
          [...tr.children].map((td) => {
            const b = td.getBoundingClientRect();
            return { w: Math.round(b.width), direita: Math.round(b.right) };
          }),
        );
        // conteúdo que estoura a própria célula
        const estouros = [];
        for (const tr of t.querySelectorAll("tbody tr")) {
          for (const el of tr.querySelectorAll("td *")) {
            if (["SVG", "PATH", "IMG"].includes(el.tagName)) continue;
            const b = el.getBoundingClientRect();
            const td = el.closest("td").getBoundingClientRect();
            const alvo = el.closest("button") || el;
            const ba = alvo.getBoundingClientRect();
            const tda = el.closest("td").getBoundingClientRect();
            if (ba.width && (ba.right > tda.right + 1 || ba.left < tda.left - 1)) {
              estouros.push(alvo.tagName + "." + String(alvo.className).split(" ")[0]);
            }
          }
        }
        const cota = [...t.querySelectorAll("tbody tr td:nth-child(5)")].map((td) => {
          const el = td.querySelector("span");
          if (!el) return null;
          const linhas = el.getClientRects().length;
          // quebra no meio de uma palavra: alguma palavra ocupa duas linhas
          return { texto: el.innerText.trim(), truncada: el.scrollWidth > el.clientWidth + 1, linhas };
        });
        const dataFat = [...t.querySelectorAll('tbody input[type="date"]')].map((i) => Math.round(i.getBoundingClientRect().width));
        // rolagem horizontal real: tabela maior que o container e acessível por scroll
        const rolavel = t.scrollWidth > c.clientWidth + 1;
        // "dentro": o botão não ultrapassa a própria célula nem a tabela.
        // (com rolagem interna a borda visível do container corta a coluna
        // até o usuário rolar — isso não é estouro).
        const tr1 = t.querySelector("tbody tr");
        const tdAcao = tr1 ? tr1.lastElementChild.getBoundingClientRect() : null;
        const tabelaRect = t.getBoundingClientRect();
        const botoes = [...t.querySelectorAll("tbody tr:first-child td:last-child button")].map((b) => {
          const bb = b.getBoundingClientRect();
          return {
            texto: b.innerText.trim(),
            dentro: bb.right <= tdAcao.right + 1 && bb.right <= tabelaRect.right + 1 && bb.left >= tdAcao.left - 1,
          };
        });
        return {
          ths,
          estouros: [...new Set(estouros)],
          cota,
          dataFatMin: dataFat.length ? Math.min(...dataFat) : null,
          botoes,
          tabela: Math.round(t.scrollWidth),
          container: Math.round(cr.width),
          overflowX: getComputedStyle(c).overflowX,
          rolagemPagina: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          rolavel,
          thEstouro,
          colunas: celulas[0] || [],
        };
      });
      const tag = `${nome} ${w}x${h}${recolhido ? " (recolhido)" : ""}`;
      console.log(`\n[${tag}]`);
      if (r.semTabela) { teste(false, "Tabela não encontrada"); await ctx.close(); continue; }
      teste(!r.ths.includes("Cód. Reg."), `Sem Cód. Reg. (${r.ths.filter(Boolean).join(" | ")})`);
      teste(r.rolagemPagina <= 2, `Sem rolagem na página (${r.rolagemPagina}px)`);
      teste(r.estouros.length === 0, `Nada estourando a célula ${r.estouros.length ? JSON.stringify(r.estouros) : ""}`);
      teste(r.thEstouro.length === 0, `Cabeçalhos sem sobreposição ${r.thEstouro.length ? JSON.stringify(r.thEstouro) : ""}`);
      if (nome === "liberados" && w >= 1280) {
        teste(
          !r.rolavel && r.tabela <= r.container + 2,
          `Tabela ${r.tabela}px / container ${r.container}px, sem rolagem horizontal`,
        );
      } else {
        teste(
          r.tabela <= r.container + 2 || (r.rolavel && ["auto", "scroll"].includes(r.overflowX)),
          `Tabela ${r.tabela}px / container ${r.container}px${r.rolavel ? " (rolagem interna)" : ""}`,
        );
      }
      if (nome === "fila") {
        const textos = r.botoes.map((b) => b.texto);
        teste(!textos.includes("Cancelar"), `Cancelar ausente da listagem (${textos.join(", ")})`);
        teste(textos.includes("Liberar") && textos.includes("Editar"), "Liberar e Editar presentes");
      }
      if (nome === "liberados") {
        teste(r.cota.every((c) => c && !c.truncada), `Cota sem reticências (${r.cota.map((c) => c && c.texto).join(" / ")})`);
        // nome da cota em uma única linha (sem quebra no meio da palavra)
        teste(r.cota.every((c) => c && c.linhas === 1), `Cota em linha única (${r.cota.map((c) => c && c.linhas).join(",")})`);
        teste(r.dataFatMin === null || r.dataFatMin >= 82, `Data Faturado visível (${r.dataFatMin}px)`);
        teste(r.botoes.every((b) => b.dentro), "Botão Editar dentro da tabela");
      }
      const tb = await page.evaluate(() => {
        const t = document.querySelector("main table");
        if (!t) return null;
        const b = t.getBoundingClientRect();
        return { x: 0, y: Math.max(0, Math.round(b.top + window.scrollY) - 60), width: 1920, height: Math.round(b.height) + 90 };
      });
      await page.screenshot({ path: path.join(OUT, `${nome}-${w}x${h}${recolhido ? "-recolhido" : ""}.png`), clip: tb, fullPage: true });
      if (nome === "liberados") {
        // visão com a rolagem interna levada ao fim (botão Editar visível)
        await page.evaluate(() => {
          const c = document.querySelector("main table").parentElement;
          c.scrollLeft = c.scrollWidth;
        });
        await page.waitForTimeout(400);
        await page.screenshot({ path: path.join(OUT, `liberados-${w}x${h}${recolhido ? "-recolhido" : ""}-rolado.png`), clip: tb, fullPage: true });
      }
      await ctx.close();
    }
  }
}

await limpar();
await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$disconnect();
await browser.close();
console.log(`\nRESULTADO: ${falhas} FALHA(S)`);
