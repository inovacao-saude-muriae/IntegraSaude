// Cadastro em lote dos serviços e especialidades da Junta Reguladora.
// Idempotente: reutiliza serviço pelo nome e especialidade pelo par serviço+nome.
// Não exclui nem altera registros existentes. --gravar para efetivar.
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "dotenv";

config({ path: ".env.local", quiet: true });
const GRAVAR = process.argv.includes("--gravar");

// Fonte única de caixa alta do sistema.
const normalizarNomeCaixaAlta = (v) =>
  String(v ?? "").replace(/\s+/g, " ").trim().toLocaleUpperCase("pt-BR");

const DADOS = [
  ["AMBULATÓRIO", [
    "Avaliação Multidisciplinar",
    "Médica especialista em psiquiatria",
    "Fonoaudiólogo",
    "Assistente Social",
    "Nutricionista",
    "Terapeuta Ocupacional",
    "Psicóloga",
    "Fisioterapeutas",
    "Psicomotricistas",
    "Psicopedagoga",
  ]],
  ["APAE", [
    "Médicos: Neurologista e especialistas em psiquiatria e nutrologia",
    "Assistente Social",
    "Fonoaudiólogo",
    "Psicólogo",
    "Terapeuta Ocupacional",
    "Fisioterapeuta",
  ]],
  ["CAPSi", [
    "Enfermeiro",
    "Farmacêutico",
    "Psicólogo",
    "Psiquiatra",
    "Neuropsiquiatra",
    "Assistente Social",
    "Profissional de Educação Física",
    "Oficinas Terapêuticas",
  ]],
  ["CENTRO DE ESPECIALIDADES", ["Psicólogo", "Fonoaudiólogo"]],
  ["CAEE", [
    "Oficina de Psicologia",
    "Oficina de Psicomotricidade",
    "Oficina de Psicopedagogia",
    "Oficina de Linguagem",
    "Oficina de Musicalização",
    "Avaliação para possível laudo",
    "Avaliação para acesso",
    "Avaliação para professor de apoio",
  ]],
];

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const resumo = [];
let inseridos = 0;
let reutilizados = 0;

await prisma.$transaction(async (tx) => {
  for (const [servicoBruto, especialidades] of DADOS) {
    const nomeServico = normalizarNomeCaixaAlta(servicoBruto);
    const existente = await tx.$queryRawUnsafe(
      "select id, nome from junta_servicos where upper(btrim(nome)) = $1 limit 1",
      nomeServico,
    );
    let servicoId;
    if (existente.length) {
      servicoId = existente[0].id;
      reutilizados += 1;
    } else if (GRAVAR) {
      const criado = await tx.$queryRawUnsafe(
        "insert into junta_servicos (nome, ativo, created_at) values ($1, true, now()) returning id",
        nomeServico,
      );
      servicoId = criado[0].id;
      inseridos += 1;
    } else {
      servicoId = null;
    }

    const itens = [];
    for (const bruto of especialidades) {
      const nome = normalizarNomeCaixaAlta(bruto);
      if (!servicoId) {
        itens.push({ nome, acao: "NOVO (dry-run)" });
        continue;
      }
      const jaExiste = await tx.$queryRawUnsafe(
        "select id from junta_especialidades where servico_id = $1 and upper(btrim(nome)) = $2 limit 1",
        servicoId,
        nome,
      );
      if (jaExiste.length) {
        itens.push({ nome, acao: "existente" });
        reutilizados += 1;
        continue;
      }
      if (GRAVAR) {
        await tx.$queryRawUnsafe(
          "insert into junta_especialidades (servico_id, nome, ativo, created_at) values ($1, $2, true, now())",
          servicoId,
          nome,
        );
        inseridos += 1;
        itens.push({ nome, acao: "inserida" });
      } else {
        itens.push({ nome, acao: "NOVA (dry-run)" });
      }
    }
    resumo.push({ servico: nomeServico, servicoId, especialidades: itens });
  }
});

for (const r of resumo) {
  console.log(`\n${r.servico} (id ${r.servicoId ?? "—"}) — ${r.especialidades.length} especialidade(s)`);
  for (const e of r.especialidades) console.log(`  • ${e.nome} [${e.acao}]`);
}
console.log(`\nModo: ${GRAVAR ? "GRAVAÇÃO" : "DRY-RUN"} | inseridos: ${inseridos} | reutilizados: ${reutilizados}`);
await prisma.$disconnect();
