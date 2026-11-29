import { chromium } from "playwright";
import { config } from "dotenv";
import { SignJWT } from "jose";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
config({ path: ".env.local", quiet: true });
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const token = await new SignJWT({ userId: "00000000000", nome: "Admin", primeiroAcesso: false })
  .setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("2h")
  .sign(new TextEncoder().encode(process.env.JWT_SECRET || "dev-secret"));
await prisma.$executeRawUnsafe("DELETE FROM user_sessions WHERE token=$1", token);
await prisma.$executeRawUnsafe("INSERT INTO user_sessions (id,user_id,token,expires_at,created_at) VALUES (gen_random_uuid(),$1,$2,now()+interval '2 hours',now())", "00000000000", token);
const b = await chromium.launch();
const c = await b.newContext({ viewport: { width: 1440, height: 900 } });
await c.addCookies([{ name: "session_token", value: token, domain: "localhost", path: "/" }]);
const p = await c.newPage();
await p.goto("http://localhost:3000/camara-tecnica/processos/dashboard", { waitUntil: "networkidle" });
await p.waitForTimeout(1500);
const nav = p.locator("nav");
await nav.locator('button:has-text("Câmara Técnica")').first().click(); await p.waitForTimeout(500);
await nav.locator('button:has-text("Processos Judiciais")').first().click(); await p.waitForTimeout(700);
const info = await p.evaluate(() => {
  const links = [...document.querySelectorAll("nav a")].filter(a => /Dashboard|Novo Processo|Realizar Bloqueio/.test(a.innerText));
  return links.map(a => ({ t: a.innerText.trim(), cls: a.className, href: a.getAttribute("href"), bg: getComputedStyle(a).backgroundColor, border: getComputedStyle(a).borderColor, color: getComputedStyle(a).color }));
});
console.log(JSON.stringify(info, null, 1));
await b.close(); await prisma.$disconnect();
