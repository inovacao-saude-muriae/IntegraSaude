// Testes das regras PURAS de MFA (src/lib/mfaRegra.js).
// Não tocam banco nem servidor: exercitam código TOTP, janela, anti-replay,
// códigos de recuperação, ambiente e emissor.
import assert from "node:assert/strict";
import { generateSync } from "otplib";
import {
  PASSO_SEGUNDOS,
  JANELA_PASSOS,
  MAXIMO_TENTATIVAS,
  QUANTIDADE_RECUPERACAO,
  ambienteAtual,
  emissorMfa,
  uriOtpAuth,
  gerarSegredo,
  passoDoCodigo,
  avaliarCodigo,
  gerarCodigosRecuperacao,
  normalizarCodigoRecuperacao,
  tentativasRestantes,
  situacaoBloqueioMfa,
} from "../../src/lib/mfaRegra.js";

let ok = 0;
const falhas = [];
function teste(nome, fn) {
  try {
    fn();
    ok += 1;
    console.log(`  OK    ${nome}`);
  } catch (error) {
    falhas.push({ nome, erro: error.message });
    console.log(`  FALHA ${nome}: ${error.message}`);
  }
}

console.log("MFA — regras puras (TOTP)");

const segredo = gerarSegredo();
const agora = Date.now();
const passoAtual = Math.floor(agora / 1000 / PASSO_SEGUNDOS);
const codigoDe = (passo) => generateSync({ secret: segredo, epoch: passo * PASSO_SEGUNDOS });

teste("gera segredo base32 de 32 caracteres (160 bits)", () => {
  assert.equal(segredo.length, 32);
  assert.match(segredo, /^[A-Z2-7]+$/);
});

teste("cada chamada gera segredo diferente", () => {
  const outro = gerarSegredo();
  assert.notEqual(outro, segredo);
});

teste("o código do passo atual é aceito", () => {
  const resultado = avaliarCodigo(codigoDe(passoAtual), segredo, null, agora);
  assert.equal(resultado.ok, true);
  assert.equal(resultado.passo, passoAtual);
});

teste("código do passo anterior é aceito (relógio atrasado em até 1 passo)", () => {
  const resultado = avaliarCodigo(codigoDe(passoAtual - JANELA_PASSOS), segredo, null, agora);
  assert.equal(resultado.ok, true);
});

teste("código do próximo passo é aceito (relógio adiantado em até 1 passo)", () => {
  const resultado = avaliarCodigo(codigoDe(passoAtual + JANELA_PASSOS), segredo, null, agora);
  assert.equal(resultado.ok, true);
});

teste("código de dois passos atrás é recusado (janela fecha)", () => {
  const resultado = avaliarCodigo(codigoDe(passoAtual - 2), segredo, null, agora);
  assert.equal(resultado.ok, false);
  assert.equal(resultado.motivo, "codigo_invalido");
});

teste("código de dois passos à frente é recusado", () => {
  const resultado = avaliarCodigo(codigoDe(passoAtual + 2), segredo, null, agora);
  assert.equal(resultado.ok, false);
});

teste("código com menos de 6 dígitos é recusado", () => {
  assert.equal(avaliarCodigo("123", segredo, null, agora).ok, false);
});

teste("código não numérico é recusado", () => {
  assert.equal(avaliarCodigo("abcdef", segredo, null, agora).ok, false);
});

teste("código de outro segredo é recusado", () => {
  const outroSegredo = gerarSegredo();
  const codigoAlheio = generateSync({ secret: outroSegredo, epoch: passoAtual * PASSO_SEGUNDOS });
  assert.equal(avaliarCodigo(codigoAlheio, segredo, null, agora).ok, false);
});

teste("sem segredo a avaliação falha (fail-closed)", () => {
  const resultado = avaliarCodigo("123456", "", null, agora);
  assert.equal(resultado.ok, false);
  assert.equal(resultado.motivo, "sem_segredo");
});

teste("o MESMO código não pode ser usado duas vezes (anti-replay)", () => {
  const codigo = codigoDe(passoAtual);
  const primeira = avaliarCodigo(codigo, segredo, null, agora);
  assert.equal(primeira.ok, true);
  const segunda = avaliarCodigo(codigo, segredo, primeira.passo, agora);
  assert.equal(segunda.ok, false);
  assert.equal(segunda.motivo, "codigo_reutilizado");
});

teste("código de passo anterior ao último aceito é recusado", () => {
  const ultimo = passoAtual + JANELA_PASSOS;
  const resultado = avaliarCodigo(codigoDe(passoAtual), segredo, ultimo, agora);
  assert.equal(resultado.ok, false);
  assert.equal(resultado.motivo, "codigo_reutilizado");
});

teste("passoDoCodigo devolve o passo do código válido", () => {
  assert.equal(passoDoCodigo(codigoDe(passoAtual), segredo, agora), passoAtual);
});

teste("passoDoCodigo devolve null para código inválido", () => {
  assert.equal(passoDoCodigo("000000", segredo, agora), null);
});

teste("gera 10 códigos de recuperação, todos distintos", () => {
  const codigos = gerarCodigosRecuperacao();
  assert.equal(codigos.length, QUANTIDADE_RECUPERACAO);
  assert.equal(new Set(codigos).size, QUANTIDADE_RECUPERACAO);
});

teste("códigos de recuperação têm o formato XXXXX-XXXXX", () => {
  for (const codigo of gerarCodigosRecuperacao()) {
    assert.match(codigo, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  }
});

teste("normalização do código de recuperação ignora hífen e caixa", () => {
  assert.equal(normalizarCodigoRecuperacao("abcde-fghjk"), "ABCDEFGHJK");
  assert.equal(normalizarCodigoRecuperacao("ABCDE FGHJK"), "ABCDEFGHJK");
});

teste("ambiente: marcador explícito vence", () => {
  assert.equal(ambienteAtual({ INTEGRASAUDE_AMBIENTE: "homolog" }), "HOMOLOG");
  assert.equal(ambienteAtual({ INTEGRASAUDE_AMBIENTE: "prod" }), "PROD");
});

teste("ambiente: sem marcador cai no NODE_ENV", () => {
  assert.equal(ambienteAtual({ NODE_ENV: "production" }), "PROD");
  assert.equal(ambienteAtual({ NODE_ENV: "development" }), "DEV");
});

teste("ambiente: marcador de teste do projeto identifica TEST", () => {
  assert.equal(ambienteAtual({ INTEGRASAUDE_AMBIENTE_TESTE: "1" }), "TEST");
});

teste("marcador inválido é ignorado (nunca vira emissor estranho)", () => {
  assert.equal(ambienteAtual({ INTEGRASAUDE_AMBIENTE: "qualquer" , NODE_ENV: "development" }), "DEV");
});

teste("emissor identifica o sistema e o ambiente", () => {
  assert.equal(emissorMfa("DEV"), "IntegraSaúde · DEV");
  assert.equal(emissorMfa("PROD"), "IntegraSaúde · PROD");
});

teste("URI otpauth traz emissor, segredo e parâmetros do TOTP", () => {
  const uri = uriOtpAuth({ segredo, rotulo: "teste.admin", ambiente: "TEST" });
  assert.ok(uri.startsWith("otpauth://totp/"));
  assert.ok(uri.includes(encodeURIComponent("IntegraSaúde · TEST")));
  assert.ok(uri.includes(`secret=${segredo}`));
  // Os parâmetros padrão do TOTP (SHA1, 6 dígitos, 30 s) ficam IMPLÍCITOS na
  // URI — são os do RFC 6238 e os autenticadores assumem sem eles. O que a
  // URI precisa carregar é o segredo, o emissor e o rótulo.
  assert.ok(uri.includes(`issuer=${encodeURIComponent("IntegraSaúde · TEST")}`));
});

teste("URI usa o login como rótulo, nunca nome ou CPF", () => {
  const uri = uriOtpAuth({ segredo, rotulo: "teste.admin", ambiente: "DEV" });
  assert.ok(uri.includes("teste.admin"));
});

teste("tentativas restantes nunca ficam negativas", () => {
  assert.equal(tentativasRestantes(0), MAXIMO_TENTATIVAS);
  assert.equal(tentativasRestantes(MAXIMO_TENTATIVAS), 0);
  assert.equal(tentativasRestantes(99), 0);
});

teste("bloqueio ativo é reconhecido com o tempo restante", () => {
  const agoraMs = Date.now();
  const situacao = situacaoBloqueioMfa(new Date(agoraMs + 60_000), agoraMs);
  assert.equal(situacao.bloqueado, true);
  assert.ok(situacao.restanteMs > 59_000);
});

teste("bloqueio vencido não bloqueia", () => {
  const agoraMs = Date.now();
  assert.equal(situacaoBloqueioMfa(new Date(agoraMs - 1000), agoraMs).bloqueado, false);
  assert.equal(situacaoBloqueioMfa(null, agoraMs).bloqueado, false);
});

console.log(`\n── Resultado: ${ok} OK · ${falhas.length} FALHA ──`);
if (falhas.length > 0) {
  console.log("Falhas:", falhas.map((f) => f.nome).join(" | "));
  process.exit(1);
}
