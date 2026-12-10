import type { NextConfig } from 'next';

const config: NextConfig = {
  serverExternalPackages: ['@electric-sql/pglite', 'pg'],
  experimental: { serverActions: { bodySizeLimit: '1mb' } },
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        // L'aperçu Arena s'affiche dans une iframe : on autorise le cadrage uniquement
        // par l'hôte d'aperçu et le domaine courant (X-Frame-Options est trop absolu).
        {
          key: 'Content-Security-Policy',
          value: "frame-ancestors 'self' https://*.e2b.app https://e2b.app",
        },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      ],
    }];
  },
};
export default config;
