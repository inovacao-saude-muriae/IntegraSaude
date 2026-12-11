// ═══════════════════════════════════════════════════════════════════════════
// Testes da CLASSIFICAÇÃO da importação de animais (CCZ › Animais).
//
// Testa `src/app/ccz/importacaoAnimaisPlanilha.js`, que é puro: a única
// dependência externa é `consultarExistentes`, passada pelo chamador. Não usa
// banco, mocks de módulo ESM, navegador nem Playwright.
//
// Uso: node scripts/testes/ccz-importacao-planilha.mjs
// ═══════════════════════════════════════════════════════════════════════════

import {
  ESPECIES_ANIMAIS,
  PORTES_ANIMAIS,
  semAcento,
  opcaoOficial,
  simNaoImportacao,
  dataDaPlanilha,
  classificarAnimaisImportacao,
} from "../../src/app/ccz/importacaoAnimaisPlanilha.js";

let ok = 0;
let falhas = 0;

function confere(rotulo, obtido, esperado) {
  const a = JSON.stringify(obtido);
  const b = JSON.stringify(esperado);
  if (a === b) {
    ok += 1;
    console.log(`  OK    ${rotulo}`);
  } else {
    falhas += 1;
    console.log(`  FALHA ${rotulo} — esperado ${b}, obtido ${a}`);
  }
}

function confereVerdade(rotulo, condicao) {
  confere(rotulo, Boolean(condicao), true);
}

// Consulta falsa: só devolve os IDs declarados como já cadastrados.
const existentesEm = (ids = []) => async (pedidos) =>
  pedidos.filter((id) => ids.includes(id)).map((id) => ({ id }));

const semExistentes = existentesEm([]);

const linha = (extra = {}) => ({
  linha: 2,
  id: "AN-TESTE-1",
  nome: "Rex",
  especie: "Canina",
  sexo: "Macho",
  porte: "Pequeno",
  ...extra,
});

// ═══════════════════════════════════════════════════════════════════════════
console.log("\nnormalização de valores");
// ═══════════════════════════════════════════════════════════════════════════
confere("semAcento remove acento e caixa", semAcento("  MÉDIO "), "medio");
confere("semAcento aceita nulo", semAcento(null), "");
confere("opcaoOficial casa ignorando acento/caixa", opcaoOficial("canina", ESPECIES_ANIMAIS), "Canina");
confere("opcaoOficial casa porte com acento", opcaoOficial("medio", PORTES_ANIMAIS), "Médio");
confere("opcaoOficial rejeita valor fora da lista", opcaoOficial("bovino", ESPECIES_ANIMAIS), "");
confere("opcaoOficial rejeita vazio", opcaoOficial("", ESPECIES_ANIMAIS), "");
confere("simNaoImportacao aceita Sim", simNaoImportacao("sim"), "Sim");
confere("simNaoImportacao aceita S", simNaoImportacao("S"), "Sim");
confere("simNaoImportacao vazio conta como Não", simNaoImportacao(""), "Não");
confere("simNaoImportacao rejeita Não", simNaoImportacao("Não"), "Não");

// ═══════════════════════════════════════════════════════════════════════════
console.log("\ndatas da planilha");
// ═══════════════════════════════════════════════════════════════════════════
confere("dd/mm/aaaa → dia de calendário", dataDaPlanilha("05/03/2024").toISOString(), "2024-03-05T00:00:00.000Z");
confere("d/m/aaaa com barra simples", dataDaPlanilha("5/3/2024").toISOString(), "2024-03-05T00:00:00.000Z");
confere("separador ponto", dataDaPlanilha("05.03.2024").toISOString(), "2024-03-05T00:00:00.000Z");
confere("ISO aaaa-mm-dd", dataDaPlanilha("2024-03-05").toISOString(), "2024-03-05T00:00:00.000Z");
confere("Date devolve a mesma data", dataDaPlanilha(new Date("2024-03-05T00:00:00.000Z")).toISOString(), "2024-03-05T00:00:00.000Z");
confere("serial do Excel", dataDaPlanilha(45356).toISOString(), "2024-03-05T00:00:00.000Z");
confere("três formatos caem no mesmo dia", [
  dataDaPlanilha("05/03/2024").toISOString(),
  dataDaPlanilha("2024-03-05").toISOString(),
  dataDaPlanilha(45356).toISOString(),
], ["2024-03-05T00:00:00.000Z", "2024-03-05T00:00:00.000Z", "2024-03-05T00:00:00.000Z"]);
confere("vazio → null", dataDaPlanilha(""), null);
confere("nulo → null", dataDaPlanilha(null), null);
confere("texto inválido → null", dataDaPlanilha("sem data"), null);
confere("Date inválida → null", dataDaPlanilha(new Date("x")), null);

// ═══════════════════════════════════════════════════════════════════════════
console.log("\nclassificação — planilha vazia e campos obrigatórios");
// ═══════════════════════════════════════════════════════════════════════════
{
  const r = await classificarAnimaisImportacao([], semExistentes);
  confere("planilha vazia → nenhum registro", r.registros, []);
  confere("planilha vazia → resumo zerado", r.resumo, {
    total: 0, novos: 0, existentes: 0, duplicados: 0, invalidos: 0, comFoto: 0,
  });
}
{
  const r = await classificarAnimaisImportacao([linha({ id: "" })], semExistentes);
  confere("sem ID → INVALIDO", r.registros[0].situacao, "INVALIDO");
  confere("sem ID → detalhe", r.registros[0].detalhe, "Sem ID do animal.");
}
{
  const r = await classificarAnimaisImportacao([linha({ especie: "" })], semExistentes);
  confere("sem espécie → INVALIDO", r.registros[0].situacao, "INVALIDO");
  confere("sem espécie → detalhe", r.registros[0].detalhe, "Espécie inválido(s) ou em branco.");
}
{
  const r = await classificarAnimaisImportacao(
    [linha({ especie: "", sexo: "", porte: "" })],
    semExistentes,
  );
  confere("três obrigatórios vazios → detalhe conjunto", r.registros[0].detalhe, "Espécie, Sexo, Porte inválido(s) ou em branco.");
}
{
  const r = await classificarAnimaisImportacao([linha({ sexo: "X" })], semExistentes);
  confere("sexo fora de F/M → INVALIDO", r.registros[0].situacao, "INVALIDO");
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\nclassificação — normalização dos registros");
// ═══════════════════════════════════════════════════════════════════════════
{
  const r = await classificarAnimaisImportacao(
    [linha({ id: " an-teste-9 ", nome: "  Rex  ", especie: "canina", sexo: "femea", porte: "medio" })],
    semExistentes,
  );
  const reg = r.registros[0];
  confere("ID em caixa alta e sem espaços", reg.id, "AN-TESTE-9");
  confere("nome sem espaços nas pontas", reg.nome, "Rex");
  confere("espécie normalizada", reg.especie, "Canina");
  confere("sexo normalizado", reg.sexo, "Fêmea");
  confere("porte normalizado", reg.porte, "Médio");
  confere("linha preservada", reg.linha, 2);
  confere("sem foto", reg.temFoto, false);
}
{
  const r = await classificarAnimaisImportacao(
    [linha({ sexo: "M", fotoUrl: "data:image/png;base64,AA" })],
    semExistentes,
  );
  confere("sexo M → Macho", r.registros[0].sexo, "Macho");
  confere("fotoUrl → temFoto", r.registros[0].temFoto, true);
  confere("resumo conta foto", r.resumo.comFoto, 1);
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\nclassificação — duplicidade e registro existente");
// ═══════════════════════════════════════════════════════════════════════════
{
  const r = await classificarAnimaisImportacao([linha(), linha({ linha: 3 })], semExistentes);
  confere("primeira ocorrência → NOVO", r.registros[0].situacao, "NOVO");
  confere("ID repetido no arquivo → DUPLICADO", r.registros[1].situacao, "DUPLICADO");
  confere("detalhe do duplicado", r.registros[1].detalhe, "ID repetido no próprio arquivo — vale só a primeira linha.");
  confere("resumo → duplicados 1", r.resumo.duplicados, 1);
  confere("resumo → novos 1", r.resumo.novos, 1);
}
{
  const r = await classificarAnimaisImportacao([linha()], existentesEm(["AN-TESTE-1"]));
  confere("ID já cadastrado → EXISTENTE", r.registros[0].situacao, "EXISTENTE");
  confere("detalhe do existente", r.registros[0].detalhe, "Este ID já está cadastrado — não será alterado.");
  confere("resumo → existentes 1", r.resumo.existentes, 1);
  confere("resumo → novos 0", r.resumo.novos, 0);
}
{
  const r = await classificarAnimaisImportacao(
    [linha({ id: "A1" }), linha({ id: "A1" }), linha({ id: "A2", linha: 4 })],
    existentesEm(["A2"]),
  );
  confere("mistura → situações", r.registros.map((x) => x.situacao), ["NOVO", "DUPLICADO", "EXISTENTE"]);
  confere("resumo consolidado", r.resumo, {
    total: 3, novos: 1, existentes: 1, duplicados: 1, invalidos: 0, comFoto: 0,
  });
}
{
  // A consulta só recebe os IDs válidos e apenas uma vez por lote.
  const chamadas = [];
  const consulta = async (ids) => {
    chamadas.push(ids);
    return [];
  };
  await classificarAnimaisImportacao([linha({ id: "A1" }), linha({ id: "" }), linha({ id: "A2" })], consulta);
  confere("consulta recebe só IDs válidos", chamadas, [["A1", "A2"]]);
}
{
  // Lotes de 200: 250 IDs válidos → 2 consultas (200 + 50).
  const linhas = Array.from({ length: 250 }, (_, i) => linha({ id: `L${i}`, linha: i + 2 }));
  const chamadas = [];
  await classificarAnimaisImportacao(linhas, async (ids) => {
    chamadas.push(ids.length);
    return [];
  });
  confere("consulta em lotes de 200", chamadas, [200, 50]);
}

console.log(`\n${ok} OK / ${falhas} FALHA\n`);
process.exit(falhas === 0 ? 0 : 1);
