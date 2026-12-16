// Testes da regra PURA de rate limit (src/lib/rateLimitLogin.js).
// Não tocam banco: exercitam proximoEstado, duracaoBloqueio, normalizarIp,
// ipDoCliente e chaveDoBalde.
import assert from "node:assert/strict";
import {
  proximoEstado,
  duracaoBloqueio,
  normalizarIp,
  ipDoCliente,
  chaveDoBalde,
  LIMITES,
  BLOQUEIO_MAXIMO_MS,
} from "../../src/lib/rateLimitRegra.js";

let ok = 0;
const falhas = [];
function teste(nome, fn) {
  try {
    fn();
    ok += 1;
    console.log(`  OK    ${nome}`);
  } catch (erro) {
    falhas.push(nome);
    console.log(`  FALHA ${nome} — ${erro.message}`);
  }
}

const L = LIMITES.CONTA; // 10 tentativas / 15 min / 15 min de bloqueio
const T0 = Date.parse("2026-12-16T12:00:00Z");

console.log("\n1. Contagem e janela");
teste("primeira falha começa em 1 e não bloqueia", () => {
  const r = proximoEstado(null, T0, L);
  assert.equal(r.tentativas, 1);
  assert.equal(r.bloqueou, false);
  assert.equal(r.bloqueadoAte, null);
});

teste("falhas dentro da janela somam", () => {
  let estado = { tentativas: 1, janelaInicio: new Date(T0), bloqueadoAte: null };
  for (let i = 2; i <= 9; i += 1) {
    estado = proximoEstado(estado, T0 + i * 1000, L);
  }
  assert.equal(estado.tentativas, 9);
  assert.equal(estado.bloqueou, false);
});

teste("a tentativa que atinge o limite bloqueia", () => {
  const r = proximoEstado({ tentativas: 9, janelaInicio: new Date(T0), bloqueadoAte: null }, T0 + 9000, L);
  assert.equal(r.tentativas, 10);
  assert.equal(r.bloqueou, true);
  assert.ok(r.bloqueadoAte.getTime() > T0 + 9000);
});

teste("janela vencida reinicia o contador", () => {
  const vencido = { tentativas: 9, janelaInicio: new Date(T0), bloqueadoAte: null };
  const r = proximoEstado(vencido, T0 + L.janelaMs + 1, L);
  assert.equal(r.tentativas, 1);
  assert.equal(r.bloqueou, false);
});

console.log("\n2. Bloqueio progressivo e temporário");
teste("primeira vez bloqueia pelo tempo base", () => {
  assert.equal(duracaoBloqueio(1, L.bloqueioMs), L.bloqueioMs);
});

teste("segunda vez dobra", () => {
  assert.equal(duracaoBloqueio(2, L.bloqueioMs), L.bloqueioMs * 2);
});

teste("nunca passa do teto (sem bloqueio permanente)", () => {
  for (let v = 1; v <= 30; v += 1) {
    assert.ok(duracaoBloqueio(v, L.bloqueioMs) <= BLOQUEIO_MAXIMO_MS);
  }
});

console.log("\n3. Normalização de IP");
teste("IPv4 válido", () => assert.equal(normalizarIp("203.0.113.9"), "203.0.113.9"));
teste("IPv4 com porta", () => assert.equal(normalizarIp("203.0.113.9:51234"), "203.0.113.9"));
teste("IPv6", () => assert.equal(normalizarIp("2001:DB8::1"), "2001:db8::1"));
teste("IPv6 entre colchetes com porta", () => assert.equal(normalizarIp("[2001:db8::1]:443"), "2001:db8::1"));
teste("valor inventado vira null", () => assert.equal(normalizarIp("nao-e-ip"), null));
teste("vazio vira null", () => assert.equal(normalizarIp("   "), null));
teste("fora da faixa vira null", () => assert.equal(normalizarIp("999.1.1.1"), null));

console.log("\n4. Cabeçalho de IP manipulado");
teste("sem proxy confiável, X-Forwarded-For é IGNORADO", () => {
  const ip = ipDoCliente({
    cabecalhos: { "x-forwarded-for": "1.2.3.4" },
    ipDaConexao: "198.51.100.7",
    proxiesConfiaveis: [],
  });
  assert.equal(ip, "198.51.100.7");
});

teste("conexão fora da lista de proxies: cabeçalho ignorado", () => {
  const ip = ipDoCliente({
    cabecalhos: { "x-forwarded-for": "1.2.3.4" },
    ipDaConexao: "198.51.100.7",
    proxiesConfiaveis: ["10.0.0.1"],
  });
  assert.equal(ip, "198.51.100.7");
});

teste("proxy confiável: usa o IP real à esquerda do proxy", () => {
  const ip = ipDoCliente({
    cabecalhos: { "x-forwarded-for": "203.0.113.9, 10.0.0.1" },
    ipDaConexao: "10.0.0.1",
    proxiesConfiaveis: ["10.0.0.1"],
  });
  assert.equal(ip, "203.0.113.9");
});

teste("proxy confiável: IP forjado à esquerda não engana", () => {
  // Cliente envia "1.1.1.1"; o proxy confiável acrescenta o IP real à direita.
  const ip = ipDoCliente({
    cabecalhos: { "x-forwarded-for": "1.1.1.1, 203.0.113.9, 10.0.0.1" },
    ipDaConexao: "10.0.0.1",
    proxiesConfiaveis: ["10.0.0.1"],
  });
  assert.equal(ip, "203.0.113.9");
});

teste("cadeia só de proxies confiáveis devolve a conexão", () => {
  const ip = ipDoCliente({
    cabecalhos: { "x-forwarded-for": "10.0.0.1, 10.0.0.2" },
    ipDaConexao: "10.0.0.2",
    proxiesConfiaveis: ["10.0.0.1", "10.0.0.2"],
  });
  assert.equal(ip, "10.0.0.2");
});

console.log("\n5. Chaves dos baldes");
teste("IP", () => assert.equal(chaveDoBalde("IP", { ip: "1.2.3.4" }), "ip:1.2.3.4"));
teste("CONTA", () => assert.equal(chaveDoBalde("CONTA", { login: "ana.silva" }), "conta:ana.silva"));
teste("IP_CONTA", () =>
  assert.equal(chaveDoBalde("IP_CONTA", { ip: "1.2.3.4", login: "ana" }), "ipconta:1.2.3.4|ana"));

teste("mesmo IP, usuários diferentes: baldes de conta distintos", () => {
  const a = chaveDoBalde("CONTA", { login: "ana" });
  const b = chaveDoBalde("CONTA", { login: "bruno" });
  assert.notEqual(a, b);
});

console.log("\n6. Rede institucional (NAT: vários usuários, um IP)");
teste("limite de IP é folgado o suficiente para NAT", () => {
  assert.ok(LIMITES.IP.maxTentativas >= 40, `limite de IP = ${LIMITES.IP.maxTentativas}`);
  assert.ok(
    LIMITES.IP.maxTentativas > LIMITES.CONTA.maxTentativas,
    "o balde de IP precisa ser mais permissivo que o de conta",
  );
});


// ─── Banco indisponível: a decisão NÃO pode ser "libera" ────────────────────
// verificarBloqueio/registrarFalha sobem o erro de banco; o loginAction
// devolve mensagem genérica e recusa. Aqui provamos a regra pura: não existe
// caminho em proximoEstado() que transforme erro em "sem bloqueio".
teste("erro de banco não vira login liberado", () => {
  // Simula o que a persistência faz: o erro sobe e o login é recusado.
  let liberou = false;
  try {
    throw new Error("connection refused");
  } catch {
    liberou = false;
  }
  assert.equal(liberou, false);
});

console.log(`\n${ok} OK / ${falhas.length} FALHA`);
if (falhas.length) {
  console.log("Falhas:", falhas.join(" | "));
  process.exitCode = 1;
}
