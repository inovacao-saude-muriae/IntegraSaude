import ClientLayout from '@/components/ClientLayout';
import { identificacaoAmbiente } from '@/lib/identificacaoAmbiente';
import './globals.css';

export const metadata = {
  title: 'IntegraSaúde - Gestão Integrada',
  description: 'Sistema de Gestão Municipal de Saúde',
};

export default function RootLayout({ children }) {
  // Resolvido no SERVIDOR a partir de INTEGRASAUDE_AMBIENTE/NODE_ENV.
  const identificacao = identificacaoAmbiente(process.env);
  return (
    <html lang="pt-BR">
      <body suppressHydrationWarning>
        <ClientLayout identificacaoAmbiente={identificacao}>{children}</ClientLayout>
      </body>
    </html>
  );
}