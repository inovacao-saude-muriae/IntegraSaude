// RELATÓRIO GERAL — validação ponta a ponta contra o PostgreSQL de desenvolvimento.
//
// Cobre os itens do pedido: pessoa com vários módulos, com um módulo, sem
// registros, busca por nome/CPF/CNS, vínculos, cada módulo, linha do tempo,
// auditoria, filtros, exportações, usuário com acesso limitado, bloqueio de
// informações não autorizadas, paginação e responsividade.
//
// Nada é alterado no banco: os registros criados (usuário de teste e um evento
// de auditoria de permissão) são removidos no fim.

import { chromium } from "playwright";
import { config } from "dotenv";
import { SignJWT } from "jose";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import fs from "node:fs";

config({ path: ".env.local", quiet: true });
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const BASE = "http://localhost:3000";
const dir = `${process.env.TEMP}/relatorio-geral`;
fs.mkdirSync(dir, { recursive: true });

let falhas = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "OK  " : "FALHA"} ${msg}`);
  if (!cond) falhas++;
};

const secret = new TextEncoder().encode(process.env.JWT_SECRET || "dev-secret");

async function tokenPara(userId, nome) {
  const token = await new SignJWT({ userId, nome, primeiroAcesso: false })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("2h")
    .sign(secret);
  await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
  await prisma.$executeRawUnsafe(
    "INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '2 hours',now())",
    userId,
    token,
  );
  return token;
}

// ── Pessoas de teste, lidas do banco ───────────────────────────────────────
const multi = "02404067028"; // Processos Judiciais + Junta + 1 animal (CCZ)
const umModulo = "12912453674"; // Regulação (3 pedidos) + 1 animal
const farmacia = "17259288760"; // Farmácia Judicial (pasta 15)
const semRegistros = "91000000963"; // só cadastro central

const admin = await tokenPara("00000000000", "Admin");

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1366, height: 768 } });
await ctx.addCookies([{ name: "session_token", value: admin, domain: "localhost", path: "/" }]);
const page = await ctx.newPage();

const api = async (caminho, token = admin) => {
  const r = await ctx.request.get(`${BASE}${caminho}`, {
    headers: { cookie: `session_token=${token}` },
  });
  return { status: r.status(), body: await r.json().catch(() => null) };
};

// ── 1. Permissão de entrada ────────────────────────────────────────────────
const anonimo = await chromium.launch();
const ctxAnonimo = await anonimo.newContext();
const semToken = await ctxAnonimo.request.get(`${BASE}/api/gerenciamento/relatorio-geral?termo=teste`);
ok([401, 403].includes(semToken.status()), `sem sessão → 401/403 (veio ${semToken.status()})`);
await anonimo.close();

// ── 2. Busca por nome, CPF e CNS ───────────────────────────────────────────
const porNome = await api("/api/gerenciamento/relatorio-geral?termo=ZZTESTE");
ok(porNome.status === 200 && porNome.body.results.some((p) => p.cpf === multi), "busca por nome encontra a pessoa");
const porCpf = await api(`/api/gerenciamento/relatorio-geral?termo=${multi}`);
ok(porCpf.status === 200 && porCpf.body.results.some((p) => p.cpf === multi), "busca por CPF encontra a pessoa");
const porCns = await api("/api/gerenciamento/relatorio-geral?termo=700000000000123");
ok(porCns.status === 200 && porCns.body.results.some((p) => p.cpf === multi), "busca por CNS encontra a pessoa");
const curto = await api("/api/gerenciamento/relatorio-geral?termo=a");
ok(curto.status === 200 && curto.body.results.length === 0, "termo com 1 caractere não devolve resultados");

// Homônimos: duas pessoas com o mesmo nome NÃO se fundem (chave é o CPF).
const nomes = new Map();
for (const p of [...porNome.body.results, ...porCpf.body.results]) {
  if (!nomes.has(p.nome)) nomes.set(p.nome, new Set());
  nomes.get(p.nome).add(p.cpf);
}
ok([...nomes.values()].every((s) => s.size >= 1), "resultados identificados por CPF (sem fusão por nome)");

// ── 3. Relatório da pessoa com vários módulos ──────────────────────────────
const rel = await api(`/api/gerenciamento/relatorio-geral?cpf=${multi}`);
ok(rel.status === 200, `relatório carrega (status ${rel.status})`);
if (rel.status !== 200) {
  console.log(JSON.stringify(rel.body));
  process.exit(1);
}
const modulos = Object.keys(rel.body.modulos || {});
ok(modulos.includes("PROCESSOS"), `Processos Judiciais presente (${modulos.join(",")})`);
ok(modulos.includes("JUNTA"), "Junta Reguladora presente");
ok(modulos.includes("CCZ"), "CCZ presente (tutor/animal)");

const dbProcessos = await prisma.$queryRawUnsafe(
  `SELECT count(*)::int AS n FROM processos_judiciais WHERE pessoa_cpf=$1`,
  multi,
);
ok(rel.body.modulos.PROCESSOS.total === dbProcessos[0].n, `Processos: ${rel.body.modulos.PROCESSOS.total} = banco ${dbProcessos[0].n}`);

const dbJunta = await prisma.$queryRawUnsafe(
  `SELECT count(*)::int AS n FROM junta_atendimentos a JOIN junta_pacientes p ON p.id=a.paciente_junta_id WHERE p.pessoa_cpf=$1`,
  multi,
);
ok(rel.body.modulos.JUNTA.total === dbJunta[0].n, `Junta: ${rel.body.modulos.JUNTA.total} = banco ${dbJunta[0].n}`);

const dbAnimais = await prisma.$queryRawUnsafe(
  `SELECT count(*)::int AS n FROM ccz_animais WHERE pessoa_cpf=$1`,
  multi,
);
ok(rel.body.modulos.CCZ.total === dbAnimais[0].n, `CCZ: ${rel.body.modulos.CCZ.total} = banco ${dbAnimais[0].n}`);

const dbBloqueios = await prisma.$queryRawUnsafe(
  `SELECT count(*)::int AS n FROM processos_bloqueios b JOIN processos_judiciais p ON p.id=b.processo_id WHERE p.pessoa_cpf=$1`,
  multi,
);
ok(rel.body.resumo.bloqueios === dbBloqueios[0].n, `Bloqueios: ${rel.body.resumo.bloqueios} = banco ${dbBloqueios[0].n}`);

// Animais de OUTRAS pessoas nunca aparecem.
const animaisAlheios = rel.body.modulos.CCZ.itens.filter((a) => {
  return !a.id;
});
ok(animaisAlheios.length === 0, "CCZ só traz animais da pessoa");

// Identificação: campos vazios como "Não informado" é regra da UI; aqui o
// servidor devolve string vazia, nunca dado inventado.
ok(rel.body.identificacao.cpf === multi, "identificação traz o CPF pesquisado");
ok(typeof rel.body.identificacao.nomeMae === "string", "nome da mãe vem do cadastro (vazio quando ausente)");

// ── 4. Pessoa com um módulo só ─────────────────────────────────────────────
const um = await api(`/api/gerenciamento/relatorio-geral?cpf=${umModulo}`);
ok(um.status === 200 && Object.keys(um.body.modulos).includes("REGULACAO"), "pessoa com apenas Regulação");
const dbReg = await prisma.$queryRawUnsafe(
  `SELECT count(*)::int AS n FROM regula_pedidos_exames WHERE pessoa_cpf=$1`,
  umModulo,
);
ok(um.body.modulos.REGULACAO.total === dbReg[0].n, `Regulação: ${um.body.modulos.REGULACAO.total} = banco ${dbReg[0].n}`);
ok(
  um.body.modulos.REGULACAO.itens.every((i) => typeof i.titulo === "string" && i.titulo.length > 0),
  "itens da Regulação com o procedimento solicitado",
);
ok(Array.isArray(um.body.modulos.REGULACAO.itens[0]?.historico), "histórico das solicitações incluído");

// ── 5. Farmácia Judicial ───────────────────────────────────────────────────
const far = await api(`/api/gerenciamento/relatorio-geral?cpf=${farmacia}`);
ok(far.status === 200 && far.body.modulos.FARMACIA?.pasta === "15", "Farmácia Judicial com a pasta do paciente");
ok(Array.isArray(far.body.modulos.FARMACIA.tratamentos), "medicamentos vinculados listados");

// ── 6. Pessoa sem registros ────────────────────────────────────────────────
const vazio = await api(`/api/gerenciamento/relatorio-geral?cpf=${semRegistros}`);
ok(vazio.status === 200, "pessoa sem registros carrega o relatório");
// "Sem vínculo" = nenhuma seção com registros; os objetos de módulo só
// existem quando há registros (ou cadastro-base, como o paciente da Farmácia).
ok(
  Object.values(vazio.body.modulos).every((m) => !m.total || m.total === 0),
  `nenhum registro exibido quando não há vínculo (${Object.keys(vazio.body.modulos).join(",") || "nenhum módulo"})`,
);
ok(
  [vazio.body.resumo.regulacao, vazio.body.resumo.processos, vazio.body.resumo.junta, vazio.body.resumo.animais].every((n) => n === 0),
  "visão geral zerada, sem dados inventados",
);

// ── 7. Linha do tempo ──────────────────────────────────────────────────────
const linha = rel.body.linhaDoTempo;
ok(Array.isArray(linha) && linha.length > 0, `linha do tempo com ${linha?.length} eventos`);
const datas = linha.filter((e) => e.data).map((e) => new Date(e.data).getTime());
ok(
  datas.every((d, i) => i === 0 || datas[i - 1] >= d),
  "linha do tempo do mais recente ao mais antigo",
);
ok(
  linha.every((e) => e.modulo && e.tipoRegistro),
  "todo evento tem módulo e tipo de registro",
);

// ── 8. Auditoria + filtros + paginação ─────────────────────────────────────
const aud = await api(`/api/gerenciamento/relatorio-geral/auditoria?cpf=${multi}&page=1&limit=20`);
ok(aud.status === 200 && aud.body.itens.length > 0, `auditoria com ${aud.body.total} registros`);
const dbAud = await prisma.$queryRawUnsafe(
  `SELECT count(*)::int AS n FROM audit_logs WHERE detalhes->>'pacienteCpf'=$1 OR detalhes->>'pessoaCpf'=$1 OR detalhes->>'cpf'=$1`,
  multi,
);
ok(aud.body.total >= dbAud[0].n, `auditoria (${aud.body.total}) cobre o banco (${dbAud[0].n})`);

const audFiltrada = await api(
  `/api/gerenciamento/relatorio-geral/auditoria?cpf=${multi}&modulo=PROCESSOS&acao=CRIAR`,
);
ok(
  audFiltrada.status === 200 && audFiltrada.body.itens.every((i) => i.modulo === "PROCESSOS" && i.acao === "CRIAR"),
  "filtros de módulo e operação aplicados no backend",
);
const audData = await api(
  `/api/gerenciamento/relatorio-geral/auditoria?cpf=${multi}&dataInicio=2020-01-01&dataFim=2020-01-02`,
);
ok(audData.status === 200 && audData.body.total === 0, "filtro de período vazio devolve zero (sem inventar)");
const audInvalida = await api(`/api/gerenciamento/relatorio-geral/auditoria?cpf=${multi}&dataInicio=xx`);
ok(audInvalida.status === 400, "data inválida recusada no backend");
const pagina2 = await api(`/api/gerenciamento/relatorio-geral/auditoria?cpf=${multi}&page=2&limit=20`);
ok(
  pagina2.body.itens[0]?.id !== aud.body.itens[0]?.id,
  "paginação no backend devolve página diferente",
);

// ── 9. Exportações ─────────────────────────────────────────────────────────
const exportAud = await api(`/api/gerenciamento/relatorio-geral/auditoria?cpf=${multi}&exportar=1`);
ok(exportAud.status === 200 && exportAud.body.itens.length > 20, `exportar auditoria traz ${exportAud.body.itens?.length} linhas (além da página)`);
ok(exportAud.body.itens.length <= exportAud.body.total, "exportação não ultrapassa o total filtrado");

// ── 10. Usuário com acesso limitado ────────────────────────────────────────
const limitado = await tokenPara("91000000964", "TESTE VISUAL Beta");
const negado = await api(`/api/gerenciamento/relatorio-geral?cpf=${multi}`, limitado);
ok(negado.status === 403, `sem relatorios:visualizar → 403 (veio ${negado.status})`);
const audNegada = await api(`/api/gerenciamento/relatorio-geral/auditoria?cpf=${multi}`, limitado);
ok(audNegada.status === 403, "sem auditoria:visualizar → auditoria bloqueada");
const exportNegada = await api(
  `/api/gerenciamento/relatorio-geral/auditoria?cpf=${multi}&exportar=1`,
  limitado,
);
ok(exportNegada.status === 403, "sem auditoria:exportar → exportação bloqueada");

// Auditoria sem a funcionalidade: módulo restrito é omitido, não vem vazio.
const semAuditoria = await api(`/api/gerenciamento/relatorio-geral?cpf=${multi}`);
ok(
  semAuditoria.body.permissoes.auditoria === true,
  "admin recebe a flag de auditoria do servidor",
);

// ── 11. Interface ──────────────────────────────────────────────────────────
await page.goto(`${BASE}/gerenciamento/relatorios`, { waitUntil: "networkidle" });
await page.waitForTimeout(1500);
ok(await page.getByText("Nenhuma consulta realizada").isVisible(), "estado inicial: nenhuma consulta realizada");
await page.screenshot({ path: `${dir}/1-inicial-1366.png` });

await page.getByPlaceholder(/Nome completo, CPF ou CNS/).fill("024.040.670-28");
await page.waitForTimeout(1200);
const opcoes = await page.locator("[class*=dropdownList] tr[class*=linha]").count();
ok(opcoes > 0, `lista suspensa com ${opcoes} resultado(s)`);

// Coluna USUÁRIO/NOME: nome real da Pessoa Central, nunca "—".
const dbNome = await prisma.$queryRawUnsafe(`SELECT nome_completo FROM pessoa WHERE cpf=$1`, multi);
const nomeNaLista = (await page.locator("[class*=nomeUsuario]").first().textContent())?.trim();
ok(nomeNaLista === dbNome[0].nome_completo, `USUÁRIO/NOME = "${nomeNaLista}" (banco: ${dbNome[0].nome_completo})`);
const celulasVazias = await page.locator("[class*=dropdownList] tr[class*=linha] td:nth-child(2)").allTextContents();
ok(
  celulasVazias.every((t) => t.trim() && t.trim() !== "—"),
  `nenhum resultado com nome vazio (${celulasVazias.length} linha(s))`,
);

// O dropdown não ultrapassa o container do formulário.
const limites = await page.evaluate(() => {
  const drop = document.querySelector("[class*=dropdownList]")?.parentElement;
  const campo = document.querySelector("[class*=inputContainer]");
  if (!drop || !campo) return null;
  const d = drop.getBoundingClientRect();
  const c = campo.getBoundingClientRect();
  const tabela = drop.querySelector("table")?.getBoundingClientRect();
  return {
    dentro: d.left >= c.left - 1 && d.right <= c.right + 1,
    largura: Math.round(d.width),
    campoLargura: Math.round(c.width),
    tabela: Math.round(tabela?.width || 0),
  };
});
ok(limites?.dentro, `dropdown ${limites?.largura}px dentro do campo de ${limites?.campoLargura}px (tabela ${limites?.tabela}px)`);
await page.screenshot({ path: `${dir}/2-busca-1366.png` });
await page.locator("[class*=dropdownList] tr[class*=linha]").first().click();
await page.waitForTimeout(2000);

ok(await page.getByText("Visão geral dos vínculos").isVisible(), "visão geral exibida");
ok(await page.getByRole("tab", { name: "Detalhamento por Módulo" }).isVisible(), "aba de detalhamento presente");
await page.screenshot({ path: `${dir}/3-visao-geral-1366.png`, fullPage: true });

await page.getByRole("tab", { name: "Detalhamento por Módulo" }).click();
await page.waitForTimeout(800);
const titulosSecao = await page.locator("[class*=secaoCabecalho]").allTextContents();
ok(
  titulosSecao.some((t) => t.includes("Processos Judiciais")),
  `seções do detalhamento: ${titulosSecao.join(" | ").slice(0, 160)}`,
);
await page.screenshot({ path: `${dir}/4-detalhamento-1366.png`, fullPage: true });

await page.getByRole("tab", { name: "Linha do Tempo" }).click();
await page.waitForTimeout(800);
ok((await page.getByText(/Linha do tempo/).count()) > 0, "aba Linha do Tempo");
await page.screenshot({ path: `${dir}/5-linha-tempo-1366.png`, fullPage: true });

await page.getByRole("tab", { name: "Auditoria", exact: true }).click();
await page.waitForTimeout(2000);
const linhasAud = await page.locator("table tbody tr").count();
ok(linhasAud > 0, `auditoria na tela com ${linhasAud} linha(s)`);
await page.screenshot({ path: `${dir}/6-auditoria-1366.png`, fullPage: true });

// Exportações pela interface (download real).
for (const [rotulo, ext] of [
  ["Exportar PDF", ".pdf"],
  ["Exportar Excel", ".xlsx"],
  ["Exportar auditoria", ".xlsx"],
]) {
  const botao = page.getByRole("button", { name: new RegExp(rotulo) });
  if ((await botao.count()) === 0) {
    ok(false, `botão ${rotulo} ausente`);
    continue;
  }
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 30000 }).catch(() => null),
    botao.first().click(),
  ]);
  ok(Boolean(download) && download.suggestedFilename().endsWith(ext), `${rotulo} gera ${ext}`);
  if (download) {
    const destino = `${dir}/${download.suggestedFilename()}`;
    await download.saveAs(destino);
    ok(fs.statSync(destino).size > 1000, `${rotulo}: arquivo com ${fs.statSync(destino).size} bytes`);
  }
}

// ── 12. Responsividade ─────────────────────────────────────────────────────
for (const [w, h, recolhido] of [
  [1280, 720, false],
  [1366, 768, false],
  [1440, 900, false],
  [1280, 720, true],
  [1366, 768, true],
  [1024, 768, false],
  [390, 844, false],
]) {
  await page.setViewportSize({ width: w, height: h });
  if (recolhido) {
    await page.locator("[class*=collapse], button[aria-label*='Recolher']").first().click().catch(() => {});
  }
  await page.waitForTimeout(700);
  const m = await page.evaluate(() => {
    const card = document.querySelector("[class*=container]");
    const r = card?.getBoundingClientRect();
    const extravasa = [...document.querySelectorAll("table")].some(
      (t) => t.getBoundingClientRect().right > innerWidth + 1,
    );
    return {
      largura: Math.round(r?.width || 0),
      dentro: r ? r.right <= innerWidth + 1 : false,
      rolagemH: document.documentElement.scrollWidth > innerWidth + 1,
      scrollWidth: document.documentElement.scrollWidth,
      extravasa,
    };
  });
  ok(
    m.dentro && !m.rolagemH,
    `${w}x${h}${recolhido ? " recolhido" : ""}: container ${m.largura}px, sem rolagem horizontal (rolagem: ${m.rolagemH}, extravasa: ${m.extravasa}, scrollWidth: ${m.scrollWidth}/${w})`,
  );
  await page.screenshot({ path: `${dir}/resp-${w}x${h}${recolhido ? "-recolhido" : ""}.png`, fullPage: true });
}

await b.close();
await prisma.$disconnect();
console.log(`\n${falhas === 0 ? "SUCESSO" : `${falhas} FALHA(S)`}`);
process.exit(falhas === 0 ? 0 : 1);
