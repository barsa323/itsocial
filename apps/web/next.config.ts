import { findWorkspaceRoot, loadRootEnvFile } from '@itp/config';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

// APP_NAME, API_URL зэргийг repository-ийн root .env-ээс уншина.
loadRootEnvFile();

const apiUrl = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/$/, '');

/**
 * Headers for every response. The Content-Security-Policy needs a fresh nonce per page, so
 * src/proxy.ts sets it (src/lib/csp.ts).
 */
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The Docker image (Dockerfile, target "web") runs the self-contained server Next.js traces
  // for it, workspace packages included. `next start` keeps working without the variable.
  ...(process.env.NEXT_OUTPUT === 'standalone'
    ? { output: 'standalone' as const, outputFileTracingRoot: findWorkspaceRoot(__dirname) }
    : {}),
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      // Pages that receive one-time tokens in the URL never pass them on as a referrer.
      {
        source: '/(verify-email|reset-password)',
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
    ];
  },
  // The browser talks to the API on the web app's own origin, so the auth cookies are
  // first-party. In production the reverse proxy does the same routing (step 6).
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${apiUrl}/api/v1/:path*` }];
  },
};

export default createNextIntlPlugin('./src/i18n/request.ts')(nextConfig);
