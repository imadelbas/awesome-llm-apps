import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'AiPrice — Cockpit unifié V1 + V2',
  description: 'Pilotage e-commerce : BI exécutive, exécution par agents IA et gouvernance, sur PostgreSQL.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <body>{children}</body>
    </html>
  );
}
