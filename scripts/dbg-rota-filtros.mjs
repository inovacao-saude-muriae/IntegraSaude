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
await p.goto("http://localhost:3000/camara-tecnica/processos-administrativos/rota", { waitUntil: "networkidle" });
await p.waitForTimeout(2000);
console.log("URL:", p.url());
console.log("abas:", JSON.stringify(await p.evaluate(() => [...document.querySelectorAll("button")].map(b=>b.innerText.trim()).slice(0,12))));
await p.getByRole("button", { name: "Consultar Registros", exact: true }).click();
await p.waitForTimeout(1500);
console.log("h4s:", JSON.stringify(await p.evaluate(() => [...document.querySelectorAll("h4")].map(h=>h.innerText.trim()))));
await p.screenshot({ path: `${process.env.TEMP}/dbg-rota.png` });
await b.close(); await prisma.$disconnect();
