/**
 * The page's Content-Security-Policy (step 6): every page gets a fresh nonce, Next.js puts it on
 * its own scripts, pages still work, and script the page did not ship is refused.
 */
import { loadRootEnvFile } from '@itp/config';
import { messages } from '@itp/i18n';
import { expect, type Page, test } from '@playwright/test';

loadRootEnvFile();
const storageOrigin = new URL(process.env.S3_PUBLIC_ENDPOINT || process.env.S3_ENDPOINT!).origin;

/** Records the browser's CSP violation reports for the page, from before any page script. */
async function watchViolations(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __csp: string[] }).__csp = seen;
    document.addEventListener('securitypolicyviolation', (event) =>
      seen.push(`${event.violatedDirective} ${event.blockedURI}`),
    );
  });
  return () => page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);
}

function directives(policy: string): Map<string, string[]> {
  return new Map(
    policy
      .split(';')
      .map((part) => part.trim().split(/\s+/))
      .filter((words) => words[0])
      .map(([name, ...values]) => [name!, values]),
  );
}

test('pages carry a strict, per-request script policy and run without violations', async ({
  page,
}) => {
  const violations = await watchViolations(page);
  const nonces: string[] = [];

  for (const path of ['/', '/apps', '/questions', '/search?q=docker', '/login']) {
    const res = await page.goto(path);
    const policy = res!.headers()['content-security-policy'];
    expect(policy, path).toBeTruthy();
    const csp = directives(policy!);
    const script = csp.get('script-src')!;
    const nonce = script.find((v) => v.startsWith("'nonce-"))!.slice(7, -1);
    expect(nonce.length).toBeGreaterThanOrEqual(16);
    nonces.push(nonce);
    expect(script).toContain("'strict-dynamic'");
    expect(script).not.toContain("'unsafe-inline'");
    expect(script).not.toContain("'unsafe-eval'");
    expect(csp.get('object-src')).toEqual(["'none'"]);
    expect(csp.get('frame-ancestors')).toEqual(["'none'"]);
    // Browsers upload straight to the file store, so the page may connect there and nowhere else.
    expect(csp.get('connect-src')).toEqual(["'self'", storageOrigin]);

    // Every script on the page is one Next.js marked with this request's nonce.
    const scriptNonces = await page.evaluate(() => Array.from(document.scripts, (s) => s.nonce));
    expect(scriptNonces.length).toBeGreaterThan(0);
    for (const value of scriptNonces) expect(value).toBe(nonce);
  }

  expect(new Set(nonces).size).toBe(nonces.length);
  // The pages hydrated: client-side navigation works.
  await page.goto('/');
  await page
    .getByRole('navigation', { name: messages.nav.mainMenu })
    .locator('visible=true')
    .getByRole('link', { name: messages.nav.apps })
    .click();
  await expect(page).toHaveURL(/\/apps$/);
  expect(await violations()).toEqual([]);
});

test('an injected event handler does not run', async ({ page }) => {
  const violations = await watchViolations(page);
  await page.goto('/');
  // The classic stored-XSS shape: markup with an inline handler slipped into the page.
  await page.evaluate(() =>
    document.body.insertAdjacentHTML(
      'beforeend',
      '<img src="/missing-image.png" onerror="window.__xss = 1" alt="">',
    ),
  );
  await expect.poll(violations).toContainEqual(expect.stringMatching(/^script-src/));
  expect(
    await page.evaluate(() => (window as unknown as { __xss?: number }).__xss),
  ).toBeUndefined();
});
