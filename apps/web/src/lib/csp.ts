/** Origin of an address from configuration, or null when it is missing or not a URL. */
function originOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

/**
 * The page's Content-Security-Policy. Scripts and styles run only with this request's nonce
 * (Next.js adds it to its own tags), so an injected <script> does nothing even if it slipped
 * past the Markdown sanitizer (K2). Browsers send uploads straight to the file store and show
 * post images from it, so its public address is the only other place the page may use.
 */
export function contentSecurityPolicy(nonce: string, env: NodeJS.ProcessEnv = process.env): string {
  const isDev = env.NODE_ENV === 'development';
  const storage = originOf(env.S3_PUBLIC_ENDPOINT || env.S3_ENDPOINT);
  const secure = originOf(env.WEB_ORIGIN)?.startsWith('https:') ?? false;
  const directives = [
    "default-src 'self'",
    // 'unsafe-eval' only in development: React uses eval there for its error overlay.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''}`,
    // Development only: the Next.js dev tools (error overlay, the corner badge) set inline styles
    // without the nonce, and a nonce in the list would make browsers ignore 'unsafe-inline'.
    // Production keeps the nonce: the e2e security test fails on any violation there.
    isDev ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
    // Markdown images are shown as links (K2); data: is the 2FA QR code, blob: the editor's
    // previews. Post images come from the file store through short-lived signed links (Z1).
    `img-src 'self' data: blob:${storage ? ` ${storage}` : ''}`,
    "font-src 'self'",
    `connect-src 'self'${storage ? ` ${storage}` : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(secure ? ['upgrade-insecure-requests'] : []),
  ];
  return directives.join('; ');
}
