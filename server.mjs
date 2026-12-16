// Servidor HTTP do IntegraSaúde.
//
// Existe por UM motivo: o Next preenche `x-forwarded-for` com o endereço do
// socket SÓ quando o cliente não manda esse cabeçalho (`??=` em
// next/dist/server/base-server.js). Um cliente que envia o próprio
// `x-forwarded-for` escolheria o próprio IP, e o rate limit por IP seria
// decorativo.
//
// Aqui, na única camada que vê o socket, o cabeçalho do cliente é DESCARTADO e
// substituído pelo endereço real da conexão — ou, quando existe um proxy
// reverso declarado em TRUSTED_PROXIES, pela cadeia que ele encaminhou (o
// proxy reescreve o cabeçalho; ver docs/SEGURANCA.md).
import { createServer } from "node:http";
import next from "next";

const port = Number(process.env.PORT || 3000);
const hostname = process.env.HOSTNAME || "0.0.0.0";
const app = next({ dev: process.env.NODE_ENV !== "production", hostname, port });
const handle = app.getRequestHandler();

const confiaveis = String(process.env.TRUSTED_PROXIES || "")
  .split(",")
  .map((p) => p.trim().toLowerCase())
  .filter(Boolean);

/** Endereço do socket, normalizado (IPv6 mapeado vira IPv4). */
function ipDaConexao(req) {
  const bruto = req.socket?.remoteAddress || "";
  return bruto.startsWith("::ffff:") ? bruto.slice(7) : bruto;
}

await app.prepare();

createServer((req, res) => {
  const conexao = ipDaConexao(req);

  // Sem proxy declarado, ou conexão que NÃO vem do proxy: o cabeçalho do
  // cliente não vale nada e é substituído pelo socket.
  const doProxy = confiaveis.length > 0 && confiaveis.includes(conexao);
  if (doProxy) {
    // Veio do proxy reverso: a cadeia que ele encaminhou é a única fonte
    // possível. O endereço do socket (o próprio proxy) é ANEXADO ao final para
    // que `ipDoCliente` descarte esse salto — e não o aceite como cliente.
    const encaminhado = String(req.headers["x-forwarded-for"] || "").trim();
    req.headers["x-forwarded-for"] = encaminhado
      ? `${encaminhado}, ${conexao}`
      : conexao;
  } else {
    // Cliente direto (ou proxy não declarado): o cabeçalho dele não vale nada.
    req.headers["x-forwarded-for"] = conexao;
  }
  // `x-real-ip` e o cabeçalho interno nunca vêm do cliente.
  delete req.headers["x-real-ip"];
  delete req.headers["x-ip-resolvido"];

  handle(req, res);
}).listen(port, hostname, () => {
  console.log(`IntegraSaúde pronto em http://${hostname}:${port}`);
});
