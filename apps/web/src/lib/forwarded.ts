import 'server-only';
import { isIP } from 'node:net';
import { headers } from 'next/headers';

/**
 * Headers that pass the visitor's address on to the API when the web server asks it on the
 * visitor's behalf (server rendering). Without them every visitor would share the web server's
 * address, and one busy minute of searches would use up the per-address limit for everybody.
 *
 * The reverse proxy in front of the web server replaces any X-Forwarded-For a client sends with
 * the address it sees (deploy/Caddyfile), so the last entry is the visitor. The API believes the
 * header only behind TRUST_PROXY_HOPS proxies (Z18); locally (0) it is ignored.
 */
export async function forwardedFor(): Promise<Record<string, string>> {
  const value = (await headers()).get('x-forwarded-for');
  const visitor = value?.split(',').pop()?.trim();
  return visitor && isIP(visitor) ? { 'X-Forwarded-For': visitor } : {};
}
