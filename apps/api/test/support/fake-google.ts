/**
 * A stand-in for Google's sign-in, for tests only: the API accepts it only when APP_ENV is local or
 * test (GOOGLE_TEST_SERVER_URL). It checks what Google checks (client, redirect address, PKCE, one
 * use per code) and signs ID tokens with its own key.
 *
 * API tests start it in-process and call `approve`. The e2e tests run this file with Node, which
 * shows a page to type the email in.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

export interface FakeAccount {
  email: string;
  /** Google's account number. By default it follows from the email. */
  sub?: string;
  /** Extra or replaced claims, e.g. { email_verified: false } or { nonce: 'other' }. */
  claims?: Record<string, unknown>;
}

export interface FakeGoogle {
  url: string;
  /** Plays the person choosing `account` on Google's page; returns where Google sends them. */
  approve(authorizeUrl: string, account: FakeAccount): string;
  close(): Promise<void>;
}

export async function startFakeGoogle(options: {
  clientId: string;
  clientSecret: string;
  port?: number;
}): Promise<FakeGoogle> {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'fake', alg: 'RS256', use: 'sig' };
  const codes = new Map<string, { params: URLSearchParams; account: FakeAccount }>();
  let url = '';

  function approve(authorizeUrl: string, account: FakeAccount): string {
    const params = new URL(authorizeUrl).searchParams;
    const problems = [
      params.get('client_id') !== options.clientId && 'client_id',
      params.get('response_type') !== 'code' && 'response_type',
      params.get('scope') !== 'openid email' && 'scope',
      params.get('code_challenge_method') !== 'S256' && 'code_challenge_method',
      !/^[\w-]{43}$/.test(params.get('code_challenge') ?? '') && 'code_challenge',
      !params.get('state') && 'state',
      !params.get('nonce') && 'nonce',
    ].filter(Boolean);
    if (problems.length > 0) throw new Error(`Bad authorization request: ${problems.join(', ')}`);
    const code = randomUUID();
    codes.set(code, { params, account });
    const back = new URL(params.get('redirect_uri')!);
    back.searchParams.set('code', code);
    back.searchParams.set('state', params.get('state')!);
    return back.toString();
  }

  async function token(body: URLSearchParams): Promise<Record<string, unknown> | null> {
    const code = body.get('code') ?? '';
    const issued = codes.get(code);
    codes.delete(code);
    const challenge = createHash('sha256')
      .update(body.get('code_verifier') ?? '')
      .digest('base64url');
    if (
      !issued ||
      body.get('grant_type') !== 'authorization_code' ||
      body.get('client_id') !== options.clientId ||
      body.get('client_secret') !== options.clientSecret ||
      body.get('redirect_uri') !== issued.params.get('redirect_uri') ||
      challenge !== issued.params.get('code_challenge')
    ) {
      return null;
    }
    const { email, sub, claims } = issued.account;
    const now = Math.floor(Date.now() / 1000);
    const idToken = await new SignJWT({
      iss: url,
      aud: options.clientId,
      sub: sub ?? createHash('sha256').update(email.toLowerCase()).digest('hex').slice(0, 21),
      email,
      email_verified: true,
      nonce: issued.params.get('nonce'),
      iat: now,
      exp: now + 3600,
      ...claims,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'fake' })
      .sign(privateKey);
    return { access_token: 'unused', token_type: 'Bearer', expires_in: 3600, id_token: idToken };
  }

  const server = createServer((req, res) => {
    void (async () => {
      const target = new URL(req.url ?? '/', url);
      const json = (status: number, value: unknown) =>
        res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
      if (target.pathname === '/jwks') return json(200, { keys: [jwk] });
      if (target.pathname === '/token' && req.method === 'POST') {
        let body = '';
        for await (const chunk of req) body += String(chunk);
        const answer = await token(new URLSearchParams(body));
        return answer ? json(200, answer) : json(400, { error: 'invalid_grant' });
      }
      if (target.pathname === '/authorize') {
        const email = target.searchParams.get('email');
        if (email) {
          target.searchParams.delete('email');
          return res.writeHead(302, { Location: approve(target.toString(), { email }) }).end();
        }
        const cancel = new URL(target.searchParams.get('redirect_uri')!);
        cancel.searchParams.set('error', 'access_denied');
        cancel.searchParams.set('state', target.searchParams.get('state') ?? '');
        const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
        const hidden = [...target.searchParams]
          .map(([k, v]) => `<input type="hidden" name="${escape(k)}" value="${escape(v)}">`)
          .join('');
        return res
          .writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
          .end(
            `<!doctype html><title>Fake Google (tests)</title><h1>Fake Google (tests)</h1>` +
              `<form action="/authorize">${hidden}<label>Email <input name="email"></label>` +
              `<button>Continue</button></form><a href="${escape(cancel.toString())}">Cancel</a>`,
          );
      }
      return json(404, {});
    })().catch((error: Error) => res.writeHead(500).end(error.message));
  });
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, resolve));
  url = `http://localhost:${(server.address() as AddressInfo).port}`;
  return {
    url,
    approve,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

if (process.argv[1]?.endsWith('fake-google.ts')) {
  void startFakeGoogle({
    clientId: process.env.GOOGLE_CLIENT_ID!,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
    port: Number(process.env.PORT),
  }).then((google) => console.log(`fake Google on ${google.url}`));
}
