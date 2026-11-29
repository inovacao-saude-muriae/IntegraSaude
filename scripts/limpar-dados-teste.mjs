// Remove do banco de desenvolvimento todos os registros criados pelos testes.
// Roda em UMA transação, grava backup JSON antes e só apaga a lista aprovada.
// Uso: node scripts/limpar-dados-teste.mjs [--gravar]

import { config } from "dotenv";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import fs from "node:fs";

config({ path: ".env.local", quiet: true });
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const GRAVAR = process.argv.includes("--gravar");
const dir = `${process.env.TEMP}/limpeza-testes`;
fs.mkdirSync(dir, { recursive: true });

const CPF_TESTE = `(cpf LIKE '910000%' OR cpf LIKE '999%')`;
const pessoas = await prisma.$queryRawUnsafe(
  `SELECT cpf, nome_completo FROM pessoa WHERE ${CPF_TESTE} OR nome_completo ~* '(TESTE|ZZTESTE|FICTIC)' ORDER BY cpf`,
);
const cpfs = pessoas.map((p) => p.cpf);
const L = cpfs.map((c) => `'${c}'`).join(",");
const IN = (col) => `${col} IN (${L})`;

// Filhos antes dos pais (FKs RESTRICT).
const PASSOS = [
  ["regula_pedidos_historico", `pedido_id IN (SELECT id FROM regula_pedidos_exames WHERE ${IN("pessoa_cpf")})`],
  ["regula_pedidos_exames", IN("pessoa_cpf")],
  ["farmacia_dispensacoes_medicamentos", `paciente_pasta IN (SELECT numero_pasta FROM farmacia_pacientes WHERE ${IN("pessoa_cpf")})`],
  ["farmacia_tratamentos_pacientes", `paciente_pasta IN (SELECT numero_pasta FROM farmacia_pacientes WHERE ${IN("pessoa_cpf")})`],
  ["farmacia_pacientes", IN("pessoa_cpf")],
  ["processos_bloqueios", `processo_id IN (SELECT id FROM processos_judiciais WHERE ${IN("pessoa_cpf")})`],
  ["processos_judiciais", IN("pessoa_cpf")],
  ["rota_insumos", `rota_id IN (SELECT id FROM rota_processos WHERE ${IN("pessoa_cpf")})`],
  ["rota_processos", IN("pessoa_cpf")],
  ["junta_agendamentos", `paciente_junta_id IN (SELECT id FROM junta_pacientes WHERE ${IN("pessoa_cpf")})`],
  ["junta_atendimentos", `paciente_junta_id IN (SELECT id FROM junta_pacientes WHERE ${IN("pessoa_cpf")})`],
  ["junta_paciente_servicos", `paciente_junta_id IN (SELECT id FROM junta_pacientes WHERE ${IN("pessoa_cpf")})`],
  ["junta_pacientes", IN("pessoa_cpf")],
  ["ccz_procedimentos", `animal_id IN (SELECT id FROM ccz_animais WHERE ${IN("pessoa_cpf")})`],
  ["ccz_leishmaniose", `animal_id IN (SELECT id FROM ccz_animais WHERE ${IN("pessoa_cpf")})`],
  ["ccz_fiscalizacoes", `animal_id IN (SELECT id FROM ccz_animais WHERE ${IN("pessoa_cpf")})`],
  ["ccz_esporotricose", `animal_id IN (SELECT id FROM ccz_animais WHERE ${IN("pessoa_cpf")})`],
  ["ccz_fichas_grs", `animal_id IN (SELECT id FROM ccz_animais WHERE ${IN("pessoa_cpf")})`],
  ["ccz_denuncias", `animal_id IN (SELECT id FROM ccz_animais WHERE ${IN("pessoa_cpf")})`],
  ["ccz_termos_internacao", `animal_id IN (SELECT id FROM ccz_animais WHERE ${IN("pessoa_cpf")})`],
  ["ccz_animais", IN("pessoa_cpf")],
  ["ccz_tutores", IN("pessoa_cpf")],
  ["pessoa_endereco", `pessoa_cpf IN (${L})`],
  ["pessoa", `cpf IN (${L})`],
  ["user_acessos", `user_cpf IN (${L})`],
  ["user_sessions", `user_id IN (${L})`],
  ["users", `cpf IN (${L})`],
  ["audit_logs", `user_cpf IN (${L})`],
  ["audit_logs", `entidade LIKE '%relatorio_geral%'`],
];

// Backup antes de qualquer escrita.
const backup = {};
for (const [tabela, cond] of PASSOS) {
  const chave = `${tabela}::${cond.includes("relatorio_geral") ? "relatorio" : "pessoa"}`;
  backup[chave] = await prisma.$queryRawUnsafe(`SELECT * FROM ${tabela} WHERE ${cond}`);
}
const arquivo = `${dir}/backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
fs.writeFileSync(arquivo, JSON.stringify(backup, (k, v) => (typeof v === "bigint" ? Number(v) : v), 1));
console.log(`Backup: ${arquivo} (${fs.statSync(arquivo).size} bytes)`);

if (!GRAVAR) {
  console.log("Simulação — nada foi apagado. Rode com --gravar para aplicar.");
  await prisma.$disconnect();
  process.exit(0);
}

const apagados = {};
let total = 0;
try {
  await prisma.$transaction(async (tx) => {
    for (const [tabela, cond] of PASSOS) {
      const n = await tx.$executeRawUnsafe(`DELETE FROM ${tabela} WHERE ${cond}`);
      if (n > 0) {
        apagados[tabela] = (apagados[tabela] || 0) + n;
        total += n;
      }
    }
  }, { timeout: 120000 });
  console.log(`Transação confirmada: ${total} linha(s) removida(s).`);
} catch (e) {
  console.error(`ROLLBACK — nada foi apagado: ${e.message.split("\n")[0]}`);
  await prisma.$disconnect();
  process.exit(1);
}

console.log(JSON.stringify(apagados, null, 1));
await prisma.$disconnect();
