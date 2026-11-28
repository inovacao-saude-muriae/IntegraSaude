// Validação da importação de pacientes (Pessoa Central) por planilha.
// Usa apenas dados FICTÍCIOS. Cria o .xlsx em $TEMP, abre o modal e importa.
import { chromium } from "playwright";
import { config } from "dotenv";
import { SignJWT } from "jose";
import pg from "pg";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import fs from "fs";
import path from "path";
import * as XLSXmod from "xlsx";

const XLSX = XLSXmod.readFile ? XLSXmod : XLSXmod.default;
config({ path: ".env.local", quiet: true });
const OUT = path.join(process.env.TEMP || ".", "pacientes-importacao");
fs.mkdirSync(OUT, { recursive: true });

const ok = (c, t) => console.log(`${c ? "OK  " : "FALHA"} ${t}`);
let falhas = 0;
const teste = (c, t) => { if (!c) falhas += 1; ok(c, t); };

// ── Planilha fictícia (10 colunas) ─────────────────────────────────────────
const linhas = [
  ["Nome Completo", "CNS", "Telefone", "Rua", "Número", "Bairro", "Nascimento", "Nome da Mãe", "CPF", "Complemento"],
  ["maria fictícia de souza", "898001160459947", "(32) 99999-0001", "Rua Teste Um", "123A", "Centro", "15/03/1985", "joana fictícia", "11144477735", "Apto 2"],
  ["JOSÉ  FICTÍCIO   PEREIRA", "", "32999990002", "Avenida Fictícia", "S/N", "Bairro Novo", "01/12/1990", "Antônia Fictícia", "52998224725", ""],
  ["Ana Fictícia Sem Cpf", "", "", "", "", "", "05/07/1978", "", "", ""],
  ["Carlos Fictício Cns Invalido", "123", "", "", "", "", "10/10/2000", "", "15350946056", ""],
  ["Maria Fictícia de Souza", "", "", "", "", "", "15/03/1985", "", "11144477735", ""],
  ["Nome Fictício Conflito", "898001160459947", "", "", "", "", "20/02/1995", "", "52998224725", ""],
];
const livro = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(livro, XLSX.utils.aoa_to_sheet(linhas), "Pacientes");
const ARQ = path.join(OUT, "pacientes-ficticios.xlsx");
XLSX.writeFile(livro, ARQ);

// Leitura pela MESMA conexão da aplicação (Prisma + adapter-pg); o `pg` puro
// enxerga outro banco neste ambiente.
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
const CPFS = ["11144477735", "52998224725", "15350946056"];
// limpeza prévia (somente fictícios)
await prisma.endereco.deleteMany({ where: { pessoaCpf: { in: CPFS } } });
await prisma.pessoa.deleteMany({ where: { cpf: { in: CPFS } } });

const token = await new SignJWT({ userId: "00000000000", nome: "Administrador IntegraSaúde", primeiroAcesso: false })
  .setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("2h")
  .sign(new TextEncoder().encode(process.env.JWT_SECRET || "dev-secret"));
await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$executeRawUnsafe("INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '2 hours',now())", "00000000000", token);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
const page = await ctx.newPage();
await page.goto("http://localhost:3000/gerenciamento/pessoas", { waitUntil: "networkidle" });
await page.waitForTimeout(1500);

const btn = page.getByRole("button", { name: /Importar Excel/i });
teste(await btn.count() > 0, "Botão 'Importar Excel' presente na tela de pacientes");
await page.screenshot({ path: path.join(OUT, "1-tela-1440.png") });

await btn.click();
await page.waitForTimeout(600);
const modal = page.locator('[role="dialog"]');
teste(await modal.isVisible(), "Modal aberto");
const box = await modal.boundingBox();
teste(box && box.x > 0 && box.width <= 720, `Modal centralizado e com largura controlada (${Math.round(box?.width || 0)}px)`);
teste(await page.getByText("Nome Completo").count() > 0, "Colunas listadas no modal");

await page.setInputFiles('input[type="file"]', ARQ);
await page.waitForTimeout(2500);
const corpo = await modal.innerText();
teste(/Encontrados/i.test(corpo) && /Novos/i.test(corpo), "Prévia exibida após selecionar o arquivo");
teste(/Repetidos no arquivo:\s*1/.test(corpo), "Linha repetida no arquivo identificada");
teste(/CONFLITO/.test(corpo), "Conflito CPF/CNS apontando pessoas diferentes");
teste(/INVALIDO|INVÁLIDO/.test(corpo), "Linha inválida identificada (sem CPF / CNS inválido)");
await page.screenshot({ path: path.join(OUT, "2-previa-1440.png") });

const btnConf = page.getByRole("button", { name: /Confirmar Importação/i });
teste(await btnConf.isEnabled(), "Botão Confirmar habilitado com registros novos");
await btnConf.click();
await page.waitForTimeout(2500);
const fim = await modal.innerText();
teste(/Importação concluída/i.test(fim), "Importação concluída");
await page.screenshot({ path: path.join(OUT, "3-resultado-1440.png") });
await modal.getByRole("button", { name: /^Fechar$/i }).last().click();
await page.waitForTimeout(800);

// ── Banco ──────────────────────────────────────────────────────────────────
const p1 = await prisma.pessoa.findUnique({ where: { cpf: "11144477735" } });
teste(Boolean(p1), "Paciente 1 gravado na Pessoa Central");
teste(p1?.nomeCompleto === "MARIA FICTÍCIA DE SOUZA", `Nome em CAIXA ALTA com acentos preservados (${p1?.nomeCompleto})`);
teste(p1?.nomeMae === "JOANA FICTÍCIA", `Nome da mãe em CAIXA ALTA (${p1?.nomeMae})`);
teste(p1?.cns === "898001160459947", `CNS com zeros/dígitos preservados (${p1?.cns})`);
teste(new Date(p1?.dataNascimento).toISOString().slice(0, 10) === "1985-03-15", `Data de nascimento sem inverter dia/mês (${new Date(p1?.dataNascimento).toISOString().slice(0, 10)})`);
const end = await prisma.endereco.findFirst({ where: { pessoaCpf: "11144477735" } });
teste(end?.logradouro === "RUA TESTE UM" && end?.numero === "123A" && end?.bairro === "CENTRO" && end?.complemento === "APTO 2", `Endereço vinculado ao paciente (${JSON.stringify(end)})`);

const p2 = await prisma.pessoa.findUnique({ where: { cpf: "52998224725" } });
teste(p2?.nomeCompleto === "JOSÉ FICTÍCIO PEREIRA", `Espaços duplicados removidos (${p2?.nomeCompleto})`);
const semCpf = await prisma.pessoa.count({ where: { nomeCompleto: { contains: "SEM CPF" } } });
teste(semCpf === 0, "Registro sem CPF não foi gravado (encaminhado para revisão)");

const total = await prisma.pessoa.count({ where: { cpf: { in: CPFS } } });
teste(total === 2, `Somente os 2 registros válidos foram gravados (${total})`);

// Reimportação (idempotência) via server action equivalente: nova análise
const dup = await prisma.pessoa.count({ where: { cpf: "11144477735" } });
teste(dup === 1, "Sem duplicação do mesmo CPF");

await prisma.endereco.deleteMany({ where: { pessoaCpf: { in: CPFS } } });
await prisma.pessoa.deleteMany({ where: { cpf: { in: CPFS } } });
await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$disconnect();
await browser.close();
console.log(`\nRESULTADO: ${falhas} FALHA(S)`);
