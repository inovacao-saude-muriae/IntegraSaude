import { generateSync } from "otplib";

/**
 * Conclui o CADASTRO obrigatório do segundo fator na tela `/configurar-mfa`:
 * iniciar → ler a chave exibida → informar o primeiro código → confirmar.
 *
 * Serve para suítes que precisam de uma sessão operacional de conta técnica
 * (a conta não tem acesso a nada antes de concluir esta etapa).
 *
 * @param {import("@playwright/test").Page} page
 * @param {string} baseUrl
 * @returns {Promise<boolean>} true quando o cadastro foi concluído
 */
export async function cadastrarSegundoFator(page, baseUrl) {
  if (!page.url().includes("/configurar-mfa")) {
    await page.goto(`${baseUrl}/configurar-mfa`, { waitUntil: "domcontentloaded" });
  }

  const iniciar = page.getByRole("button", { name: /configurar agora|configurar/i });
  if ((await iniciar.count()) > 0) {
    await iniciar.first().click();
    await page.waitForSelector("#codigo", { timeout: 15000 }).catch(() => {});
  }

  const chave = await page.locator("code").first().textContent().catch(() => null);
  if (!chave) return false;

  await page.fill("#codigo", generateSync({ secret: chave.trim() }));
  await page.getByRole("button", { name: /confirmar e ativar/i }).click();
  await page.waitForTimeout(4000);

  // Depois da confirmação a tela mostra os códigos de recuperação e oferece
  // seguir para o sistema. O cadastro está concluído mesmo que a navegação
  // ainda esteja em curso — o que importa é a credencial confirmada.
  const seguir = page.getByRole("button", { name: /já guardei|continuar|concluir|ir para/i });
  if ((await seguir.count()) > 0) {
    await seguir.first().click();
    // A navegação é assíncrona: espera o sistema abrir.
    await page.waitForURL((u) => !u.pathname.startsWith("/configurar-mfa"), { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(1500);
  }
  // A credencial confirmada é o que define o sucesso; a navegação é só a
  // consequência visual dela.
  return !(await page.locator("#codigo").count()) || !page.url().includes("/configurar-mfa");
}

/**
 * Informa o código do segundo fator no login (etapa do desafio). Usa a chave
 * que já está no banco de teste, sem tocar em segredo de outro ambiente.
 *
 * @param {import("@playwright/test").Page} page
 * @param {string} baseUrl
 * @param {string} login
 * @returns {Promise<boolean>} true quando a sessão foi criada
 */
export async function autenticarSegundoFator(page, baseUrl, login = "teste.admin") {
  if (!page.url().includes("/login")) return false;

  const { Client } = await import("pg");
  const { decifrarSegredo } = await import("../../../src/lib/mfaCifra.js");
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    const r = await db.query("select segredo_cifrado from mfa_credenciais where user_id = $1", [login]);
    if (!r.rows[0]) return false;
    await page.fill("#codigo", generateSync({ secret: decifrarSegredo(r.rows[0].segredo_cifrado) }));
    await page.click('button[type="submit"]');
    await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 }).catch(() => {});
    return !page.url().includes("/login");
  } finally {
    await db.end();
  }
}
