import { createHash, createHmac } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ServerEnv } from '@itp/config';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { SERVER_ENV } from '../infra/infra.module';
import { API_PREFIX } from '../common/paths';

/** What we use of Google's answer. Name, picture and Google's tokens are never kept. */
export interface GoogleAccount {
  /** Google's permanent account number ("sub"). The email can change, this does not. */
  subject: string;
  email: string;
  /**
   * Google itself runs this mailbox (Gmail or Google Workspace), so whoever signs in owns the
   * address now. For any other address Google only checked it once, long ago perhaps.
   */
  ownsMailbox: boolean;
}

/** One sign-in attempt. All three values come from a secret only the browser's cookie holds. */
export function attemptValues(secret: string) {
  const derive = (label: string) => createHmac('sha256', secret).update(label).digest('base64url');
  return { state: derive('state'), nonce: derive('nonce'), verifier: derive('verifier') };
}

/**
 * OpenID Connect with Google: authorization code flow with PKCE, from the server. The browser only
 * follows redirects, so no Google script runs on our pages.
 */
@Injectable()
export class GoogleClient {
  private readonly endpoints: { authorize: string; token: string; issuers: string[] };
  private readonly keys: ReturnType<typeof createRemoteJWKSet>;

  constructor(@Inject(SERVER_ENV) private readonly env: ServerEnv) {
    const test = env.GOOGLE_TEST_SERVER_URL?.replace(/\/$/, '');
    this.endpoints = test
      ? { authorize: `${test}/authorize`, token: `${test}/token`, issuers: [test] }
      : {
          authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
          token: 'https://oauth2.googleapis.com/token',
          issuers: ['https://accounts.google.com', 'accounts.google.com'],
        };
    this.keys = createRemoteJWKSet(
      new URL(test ? `${test}/jwks` : 'https://www.googleapis.com/oauth2/v3/certs'),
    );
  }

  get enabled(): boolean {
    return Boolean(this.env.GOOGLE_CLIENT_ID && this.env.GOOGLE_CLIENT_SECRET);
  }

  /** Must be listed, letter for letter, in Google Cloud Console. */
  private get redirectUri(): string {
    return `${new URL(this.env.WEB_ORIGIN).origin}/${API_PREFIX}/auth/google/callback`;
  }

  authorizationUrl(secret: string): string {
    const { state, nonce, verifier } = attemptValues(secret);
    const url = new URL(this.endpoints.authorize);
    url.search = new URLSearchParams({
      client_id: this.env.GOOGLE_CLIENT_ID!,
      redirect_uri: this.redirectUri,
      response_type: 'code',
      // Only the address: neither name nor picture ("profile") is asked for.
      scope: 'openid email',
      state,
      nonce,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    }).toString();
    return url.toString();
  }

  /** Exchanges the code and checks Google's signed answer. Throws when anything is off. */
  async exchange(code: string, secret: string): Promise<GoogleAccount> {
    const { nonce, verifier } = attemptValues(secret);
    const res = await fetch(this.endpoints.token, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: this.env.GOOGLE_CLIENT_ID!,
        client_secret: this.env.GOOGLE_CLIENT_SECRET!,
        redirect_uri: this.redirectUri,
        code_verifier: verifier,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    // Only the status: the body may repeat the code.
    if (!res.ok) throw new Error(`Google refused the code (HTTP ${res.status})`);
    const { id_token: idToken } = (await res.json()) as { id_token?: unknown };
    if (typeof idToken !== 'string') throw new Error('Google sent no ID token');

    const { payload } = await jwtVerify(idToken, this.keys, {
      issuer: this.endpoints.issuers,
      audience: this.env.GOOGLE_CLIENT_ID!,
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'sub'],
    });
    if (payload.nonce !== nonce) throw new Error('ID token is for another sign-in attempt');
    const { sub, email, email_verified: verified, hd } = payload;
    if (!sub || sub.length > 255 || typeof email !== 'string' || email.length > 254) {
      throw new Error('ID token lacks an account or an email');
    }
    const address = email.trim().toLowerCase();
    const gmail = /@(gmail|googlemail)\.com$/.test(address);
    return {
      subject: sub,
      email: address,
      ownsMailbox: verified === true && (gmail || (typeof hd === 'string' && hd !== '')),
    };
  }
}
