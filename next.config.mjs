/** @type {import('next').NextConfig} */
const nextConfig = {
  // `next build` e `next dev` NÃO podem compartilhar o mesmo diretório de
  // saída: o build apaga/regenera `.next` enquanto o dev server o mantém
  // aberto, e o dev passa a servir chunks antigos (a página "volta" ao visual
  // anterior). Em produção o build usa `.next-build`; o dev continua em `.next`.
  distDir: process.env.NODE_ENV === "production" ? ".next-build" : ".next",
  experimental: {
    serverActions: {
      bodySizeLimit: "8mb",
    },
  },
  allowedDevOrigins: [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://192.168.0.226:3000",
    "http://0.0.0.0:3000",
  ],
  turbopack: {
    root: process.cwd(),
  },
};

export default nextConfig;
