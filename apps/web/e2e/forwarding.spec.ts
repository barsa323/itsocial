import { expect, test } from '@playwright/test';
import { resetRateLimits } from './support';

/**
 * Server-rendered pages ask the API on the visitor's behalf. The visitor's address must reach the
 * API with them (lib/forwarded.ts), or all visitors would share the web server's address and one
 * busy minute of searches would lock everybody out of search (60 a minute per address).
 *
 * The test plays the reverse proxy: it sends X-Forwarded-For itself, as Caddy does. Against a
 * deployment the proxy replaces that header, so there it is checked by hand (deploy/README.md).
 */
test.skip(!!process.env.E2E_BEHIND_PROXY, 'the reverse proxy replaces X-Forwarded-For');

test('server-rendered search counts each visitor on their own address', async ({
  request,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'no browser involved: one run is enough');
  test.setTimeout(120_000);
  await resetRateLimits();
  const run = Date.now().toString(36);
  const answered = async (ip: string, n: number) => {
    const q = `fwd${run}n${n}`;
    const res = await request.get(`/search?q=${q}`, { headers: { 'X-Forwarded-For': ip } });
    expect(res.status()).toBe(200);
    // «q» appears only in the "nothing found" answer, never when the API refused.
    return (await res.text()).includes(`«${q}»`);
  };

  try {
    // 61 visitors searching once each: more than one address's limit in total, all answered.
    for (let n = 0; n < 61; n += 1) {
      expect(await answered(`198.51.100.${n + 1}`, n), `visitor ${n + 1}`).toBe(true);
    }
    // One visitor searching 61 times: the limit applies to that address alone.
    for (let n = 0; n < 60; n += 1) {
      expect(await answered('203.0.113.7', 100 + n), `search ${n + 1}`).toBe(true);
    }
    expect(await answered('203.0.113.7', 200), 'search 61').toBe(false);
    expect(await answered('203.0.113.8', 201), 'another visitor meanwhile').toBe(true);
  } finally {
    await resetRateLimits();
  }
});
