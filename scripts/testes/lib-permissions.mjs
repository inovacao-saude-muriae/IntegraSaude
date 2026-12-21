// Testes da COMPATIBILIDADE de contexto de autorização.
//
// `obterContextoEfetivo` devolve `{ modulos: { MODULO: { perfis, escopo,
// servicos, permissoes } } }`; as funções puras (`temPermissaoPura` e
// companhia) recebem `{ acessos: [...] }`. Este teste garante que a MESMA
// pergunta recebe a MESMA resposta nas duas formas — sem segunda lógica.
import assert from "node:assert/strict";
import { register } from "node:module";

// `src/lib/permissions.js` importa `server-only` (marcador do bundle) e usa o
// alias `@/`. Aqui os dois são resolvidos por um loader local, só para o
// teste: nada do projeto muda.
// `src/lib/prisma.js` valida o ambiente ao carregar; valores fictícios só
// para o teste (não há conexão).
process.env.DATABASE_URL ||= "postgresql://teste:teste@127.0.0.1:5434/integrasaude_test";
process.env.JWT_SECRET ||= "teste-de-compatibilidade-de-contexto-0000000000";

const loader = `
import { pathToFileURL } from "node:url";
const base = pathToFileURL(process.cwd() + "/src/");
export async function resolve(spec, ctx, next) {
  if (spec === "server-only")
    return { url: "data:text/javascript,export default {};", shortCircuit: true };
  if (spec === "next/headers" || spec === "next/headers.js")
    return { url: "data:text/javascript,export const cookies=async()=>({get:()=>undefined,getAll:()=>[],set:()=>{},delete:()=>{}});export const headers=async()=>new Headers();", shortCircuit: true };
  if (spec.startsWith("@/")) {
    let p = spec.slice(2);
    if (!p.endsWith(".js")) p += ".js";
    return { url: new URL(p, base).href, shortCircuit: true };
  }
  return next(spec, ctx);
}`;
register("data:text/javascript," + encodeURIComponent(loader));

const { _puras } = await import("../../src/lib/permissions.js");

let ok = 0;
const falhas = [];
function teste(nome, fn) {
  try {
    fn();
    ok += 1;
    console.log(`  OK    ${nome}`);
  } catch (error) {
    falhas.push({ nome, mensagem: error.message });
    console.log(`  FALHA ${nome} → ${error.message}`);
  }
}

// Contexto no formato de `obterContextoEfetivo` (forma real de produção).
const contextoEfetivo = (permissoes) => ({
  modulos: {
    GESTAO: {
      modulo: "GESTAO",
      perfis: ["ADMINISTRADOR"],
      escopo: "TODOS",
      servicos: [],
      permissoes,
    },
  },
});
// Mesmo vínculo em forma crua (sessão / banco).
const contextoCru = (permissoes, removidas = []) => ({
  acessos: [
    {
      modulo: "GESTAO",
      perfil: "ADMINISTRADOR",
      ativo: true,
      escopo: "TODOS",
      servicos: [],
      permissoes,
      removidas,
    },
  ],
});

const TODAS = [
  "usuarios:visualizar",
  "usuarios:criar",
  "usuarios:editar",
  "usuarios:gerenciar",
  "usuarios:resetar_senha",
];

teste("contexto efetivo reconhece permissão concedida", () => {
  const ctx = contextoEfetivo(TODAS);
  assert.equal(_puras.temPermissaoPura(ctx, "GESTAO", "usuarios", "editar"), true);
});

teste("contexto cru e contexto efetivo respondem igual para concedida", () => {
  assert.equal(
    _puras.temPermissaoPura(contextoEfetivo(TODAS), "GESTAO", "usuarios", "editar"),
    _puras.temPermissaoPura(contextoCru(TODAS), "GESTAO", "usuarios", "editar"),
  );
});

teste("contexto efetivo nega permissão que não existe na funcionalidade", () => {
  const ctx = contextoEfetivo(TODAS);
  assert.equal(_puras.temPermissaoPura(ctx, "GESTAO", "usuarios", "excluir"), false);
});

teste("contexto efetivo nega módulo ausente", () => {
  const ctx = contextoEfetivo(TODAS);
  assert.equal(_puras.temPermissaoPura(ctx, "REGULACAO", "usuarios", "editar"), false);
});

teste("permissão revogada no contexto efetivo é negada", () => {
  const revogadas = TODAS.filter((p) => p !== "usuarios:editar");
  assert.equal(
    _puras.temPermissaoPura(contextoEfetivo(revogadas), "GESTAO", "usuarios", "editar"),
    false,
  );
});

teste("permissão revogada na forma crua (removidas) também é negada", () => {
  const ctx = contextoCru(TODAS, ["usuarios:editar"]);
  assert.equal(_puras.temPermissaoPura(ctx, "GESTAO", "usuarios", "editar"), false);
});

teste("contexto efetivo não recompõe o pacote do perfil", () => {
  // Se `permissoesDoVinculo` reaplicasse o pacote do perfil, a revogação
  // acima voltaria a conceder. Aqui o contexto traz só UMA permissão.
  const ctx = contextoEfetivo(["usuarios:visualizar"]);
  assert.equal(_puras.temPermissaoPura(ctx, "GESTAO", "usuarios", "visualizar"), true);
  assert.equal(_puras.temPermissaoPura(ctx, "GESTAO", "usuarios", "editar"), false);
  assert.equal(_puras.temPermissaoPura(ctx, "GESTAO", "usuarios", "gerenciar"), false);
});

teste("contexto efetivo vazio nega tudo", () => {
  const ctx = { modulos: {} };
  assert.equal(_puras.temPermissaoPura(ctx, "GESTAO", "usuarios", "visualizar"), false);
});

teste("contexto nulo ou indefinido nega tudo (fail-closed)", () => {
  assert.equal(_puras.temPermissaoPura(null, "GESTAO", "usuarios", "editar"), false);
  assert.equal(_puras.temPermissaoPura(undefined, "GESTAO", "usuarios", "editar"), false);
});

teste("vínculo inativo na forma crua continua fora", () => {
  const ctx = { acessos: [{ ...contextoCru(TODAS).acessos[0], ativo: false }] };
  assert.equal(_puras.temPermissaoPura(ctx, "GESTAO", "usuarios", "editar"), false);
});

teste("escopo ESPECÍFICOS do contexto efetivo alcança o serviço pedido", () => {
  const ctx = {
    modulos: {
      JUNTA: {
        modulo: "JUNTA",
        perfis: ["OPERADOR"],
        escopo: "ESPECIFICOS",
        servicos: ["7"],
        permissoes: ["agendas:visualizar"],
      },
    },
  };
  assert.equal(
    _puras.temPermissaoPura(ctx, "JUNTA", "agendas", "visualizar", "7"),
    true,
  );
  assert.equal(
    _puras.temPermissaoPura(ctx, "JUNTA", "agendas", "visualizar", "99"),
    false,
  );
});

console.log(`\n── Resultado: ${ok} OK · ${falhas.length} FALHA ──`);
if (falhas.length > 0) {
  console.log("Falhas: " + falhas.map((f) => f.nome).join(" | "));
  process.exit(1);
}
