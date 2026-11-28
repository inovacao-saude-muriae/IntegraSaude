// Importação histórica de ENTRADAS de medicamentos → farmacia_lotes_medicamentos.
// - Só grava com --gravar; sem a flag, executa apenas a validação (dry-run).
// - Vínculo ao cadastro por nome + concentração, exigindo correspondência INEQUÍVOCA.
// - Idempotente: chave da ocorrência = medicamento + qtd + valor unitário +
//   fornecedor + data de entrada + data de registro + lote + validade.
import pg from "pg";
import fs from "fs";
import path from "path";
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });

const ARQUIVO = process.argv[2] || path.join(process.env.TEMP, "entradas.txt");
const GRAVAR = process.argv.includes("--gravar");

const semAcento = (v) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const normNome = (v) => semAcento(v).toUpperCase().replace(/\s+/g, " ").trim();
const normDos = (v) => semAcento(v).toUpperCase().replace(/\s+/g, "").replace(/,/g, ".");

// "1.320" → 1320 ; "600" → 600
const qtd = (v) => Number(String(v ?? "").replace(/\./g, "").replace(/\D/g, "") || 0);
// "4,15" → "4.15"
const moeda = (v) => String(v ?? "").trim().replace(/\./g, "").replace(",", ".") || "0";
// "24/08/2026 17:15:01" | "24/08/2026" → { data: 'YYYY-MM-DD', timestamp }
function dataBr(v) {
  const t = String(v ?? "").trim();
  const m = t.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!m) return null;
  const [, d, mes, a, h = "00", mi = "00", s = "00"] = m;
  return { data: `${a}-${mes}-${d}`, timestamp: `${a}-${mes}-${d} ${h}:${mi}:${s}` };
}

const linhas = fs.readFileSync(ARQUIVO, "utf8").replace(/^\uFEFF/, "")
  .split(/\r?\n/).filter((l) => l.trim() !== "");

const itens = linhas.map((l, i) => {
  const c = l.split("\t");
  const nomeOriginal = (c[0] ?? "").trim();
  const entrada = dataBr(c[4]);
  const registro = dataBr(c[6]);
  return {
    linha: i + 1,
    nomeOriginal,
    nomeNorm: normNome(nomeOriginal),
    tipo: (c[1] ?? "").trim(),
    quantidade: qtd(c[2]),
    valorUnitario: moeda(c[3]),
    dataEntrada: entrada?.data ?? null,
    fornecedor: (c[5] ?? "").trim(),
    dataRegistro: registro?.timestamp ?? null,
    valorTotal: moeda(c[7]),
    lote: (c[8] ?? "").trim(),
    validade: dataBr(c[9])?.data ?? null,
  };
});

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();

// ── 1. Catálogo e vínculo inequívoco ──────────────────────────────────────
const catalogo = (await db.query("SELECT id, nome, dosagem FROM farmacia_medicamentos")).rows;
const candidatos = (item) => {
  // Remove o tipo de apresentação quando vier colado ao nome.
  const semTipo = item.nomeNorm.replace(/\s+(COMPRIMIDO|CMP|FRASCO|CAPSULA|SACHE)$/i, "").trim();
  const m = semTipo.match(
    /^(.*?)\s*(\d[\d.,]*(?:\s*\/\s*\d[\d.,]*)?\s*(?:MG\/ML|MG\/G|MCG\/DOSE|MG|ML|G)?)\s*(\(.*\))?$/i,
  );
  if (!m) {
    // Medicamento sem concentração na planilha (ex.: HYLOGEL, OPTIVE):
    // só vincula se o catálogo tiver exatamente um registro com esse nome.
    const exatos = catalogo.filter((med) => normNome(med.nome) === semTipo);
    return exatos.length === 1 ? exatos : [];
  }
  const baseNorm = m[1].replace(/\s+/g, " ").trim();
  const doseNorm = normDos(m[2]);
  const par = m[3] ? normNome(m[3].slice(1, -1)).replace(/\s+/g, " ").trim() : "";

  return catalogo.filter((med) => {
    const nomeCatalogo = normNome(med.nome);
    if (normDos(med.dosagem) !== doseNorm) return false;
    if (nomeCatalogo === baseNorm) return true;
    // Nome comercial entre parênteses: o cadastro é "BASE (COMERCIAL[, COMERCIAL2])".
    if (par) return nomeCatalogo === `${baseNorm} (${par})`;
    return false;
  });
};

// ── 2. Classificação ──────────────────────────────────────────────────────
const existentes = (await db.query(
  `SELECT medicamento_id, numero_lote, fornecedor, qtd_inicial, valor_unitario,
          to_char(data_entrada,'YYYY-MM-DD') AS data_entrada,
          to_char(data_validade,'YYYY-MM-DD') AS data_validade
     FROM farmacia_lotes_medicamentos`,
)).rows;
const chaveExistente = (r) =>
  [r.medicamento_id, r.qtd_inicial, Number(r.valor_unitario).toFixed(2),
   (r.fornecedor || "").toUpperCase().trim(), r.data_entrada, r.data_validade,
   (r.numero_lote || "").toUpperCase().trim()].join("|");
const mapaExistentes = new Map(existentes.map((r) => [chaveExistente(r), r]));

const classificados = [];
for (const item of itens) {
  const achados = candidatos(item);
  const motivos = [];
  let medicamentoId = null;
  if (item.nomeNorm.toLowerCase().startsWith("teste")) {
    motivos.push("Registro de teste — sem correspondência no catálogo.");
  } else if (achados.length === 1) {
    medicamentoId = achados[0].id;
  } else if (achados.length === 0) {
    motivos.push("Medicamento não encontrado no cadastro.");
  } else {
    motivos.push(`Vínculo ambíguo (${achados.length} candidatos: ${achados.map((a) => `#${a.id}`).join(", ")}).`);
  }
  if (!item.dataEntrada) motivos.push("Data de entrada inválida.");
  if (!(item.quantidade > 0)) motivos.push("Quantidade inválida.");

  // Divergência financeira (sinalizada, sem correção)
  const calculado = (Number(item.quantidade) * Number(item.valorUnitario));
  const divergencia = Math.abs(calculado - Number(item.valorTotal)) > 0.01;

  // Conferência de lote/validade
  const alertas = [];
  if (!item.lote) alertas.push("Lote vazio.");
  if (!item.validade) alertas.push("Validade vazia.");
  if (item.dataEntrada && item.validade && item.validade < item.dataEntrada) alertas.push("Validade anterior à entrada.");

  let situacao = motivos.length ? "REVISAO" : "NOVA";
  let chave = null;
  if (medicamentoId) {
    chave = [medicamentoId, item.quantidade, Number(item.valorUnitario).toFixed(2),
      item.fornecedor.toUpperCase(), item.dataEntrada, item.validade,
      item.lote.toUpperCase()].join("|");
    if (mapaExistentes.has(chave)) situacao = "JA_EXISTE";
  }
  classificados.push({ ...item, medicamentoId, motivos, alertas, divergencia, calculado, situacao, chave });
}

// Mesmo lote com validades diferentes (alerta, sem substituição)
const porLote = new Map();
for (const c of classificados) {
  if (!c.medicamentoId || !c.lote) continue;
  const k = `${c.medicamentoId}|${c.lote.toUpperCase()}`;
  if (!porLote.has(k)) porLote.set(k, new Set());
  porLote.get(k).add(c.validade);
}
for (const c of classificados) {
  if (!c.medicamentoId || !c.lote) continue;
  const set = porLote.get(`${c.medicamentoId}|${c.lote.toUpperCase()}`);
  if (set.size > 1) c.alertas.push(`Lote com validades divergentes (${[...set].join(" / ")}).`);
}

const novas = classificados.filter((c) => c.situacao === "NOVA");
const jaExistem = classificados.filter((c) => c.situacao === "JA_EXISTE");
const revisao = classificados.filter((c) => c.situacao === "REVISAO");

// ── 3. Gravação ───────────────────────────────────────────────────────────
const hoje = (await db.query("SELECT CURRENT_DATE AS hoje")).rows[0].hoje;
let inseridas = 0;
if (GRAVAR && novas.length) {
  await db.query("BEGIN");
  try {
    for (const n of novas) {
      // numero_lote e data_validade são NOT NULL na tabela: usa "NAO INFORMADO"
      // e a data de entrada como sentinela, registrando a ausência nos alertas.
      await db.query(
        `INSERT INTO farmacia_lotes_medicamentos
           (medicamento_id, numero_lote, fornecedor, qtd_inicial, valor_unitario, data_entrada, data_validade)
         VALUES ($1,$2,$3,$4,$5::numeric,$6::date,$7::date)`,
        [n.medicamentoId, n.lote || "NAO INFORMADO", n.fornecedor,
         n.quantidade, n.valorUnitario, n.dataEntrada, n.validade || n.dataEntrada],
      );
      inseridas += 1;
    }
    await db.query(
      `INSERT INTO audit_logs (user_cpf, user_nome, acao, modulo, entidade, entidade_id, descricao, detalhes, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb, now())`,
      ["00000000000", "Importação em lote (administrador)", "CRIAR", "FARMACIA_JUDICIAL",
       "LoteMedicamento", "importacao",
       `Importação histórica de entradas: ${inseridas} lote(s) de ${classificados.length} linha(s)`,
       JSON.stringify({ origem: "importacao_historica_entradas", total: classificados.length,
         inseridas, ja_existentes: jaExistem.length, revisao: revisao.length,
         divergencias_financeiras: classificados.filter((c) => c.divergencia).length })],
    );
    await db.query("COMMIT");
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  }
}

// ── 4. Relatório ──────────────────────────────────────────────────────────
const resumo = {
  totalLinhas: classificados.length,
  medicamentosIdentificados: new Set(classificados.filter((c) => c.medicamentoId).map((c) => c.medicamentoId)).size,
  naoEncontrados: revisao.length,
  jaCadastradas: jaExistem.length,
  aptas: novas.length,
  inseridas,
  divergenciasFinanceiras: classificados.filter((c) => c.divergencia).length,
  loteVazio: classificados.filter((c) => !c.lote).length,
  validadeVazia: classificados.filter((c) => !c.validade).length,
  loteValidadeDivergente: classificados.filter((c) => c.alertas.some((a) => a.startsWith("Lote com validades"))).length,
  vencidosNaImportacao: classificados.filter((c) => c.validade && c.validade < hoje.toISOString().slice(0, 10)).length,
};
console.log(JSON.stringify(resumo, null, 2));
console.log("\n--- REVISÃO ---");
revisao.forEach((r) => console.log(`linha ${r.linha} | ${r.nomeOriginal} | ${r.motivos.join(" ")}`));
console.log("\n--- DIVERGÊNCIAS FINANCEIRAS ---");
classificados.filter((c) => c.divergencia).forEach((c) =>
  console.log(`linha ${c.linha} | ${c.nomeOriginal} | qtd ${c.quantidade} x ${c.valorUnitario} = ${c.calculado.toFixed(2)} | informado ${c.valorTotal}`));
console.log("\n--- ALERTAS LOTE/VALIDADE ---");
classificados.filter((c) => c.alertas.length).forEach((c) =>
  console.log(`linha ${c.linha} | ${c.nomeOriginal} | lote ${c.lote || "-"} | val ${c.validade || "-"} | ${c.alertas.join(" ")}`));
await db.end();
