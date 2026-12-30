#!/usr/bin/env node
// Page load: Largest Contentful Paint (B: main content in under 2.5 s).
//
// Start the API and the web server from their production builds against itp_perf first
// (docs/PERFORMANCE.md), then:
//   node tools/perf/page-load.mjs [--runs 5] [--web http://localhost:3000] [--json out.json]
//
// Every run opens the page in a fresh browser context (nothing cached), like a first visit,
// under three network profiles. "Phone, 4G" is Lighthouse's mobile profile; "Phone, far server"
// adds the round trip from Mongolia to a server in Europe without a CDN.
import { writeFileSync } from 'node:fs';
import { loadRootEnvFile } from '@itp/config';
import { chromium, devices } from '@playwright/test';
import pg from 'pg';
import { median, perfDatabaseUrl } from './common.mjs';

loadRootEnvFile();
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
};
const runs = Number(option('--runs', '5'));
const web = option('--web', 'http://localhost:3000').replace(/\/$/, '');
const jsonOut = option('--json', undefined);

const db = new pg.Client({ connectionString: perfDatabaseUrl(process.env.DATABASE_URL) });
await db.connect();
const one = async (sql) => Object.values((await db.query(sql)).rows[0])[0];
const question = await one(
  `SELECT p.id FROM posts p JOIN users u ON u.id = p.author_id WHERE p.status = 'published' AND u.status = 'active' AND p.type = 'question' ORDER BY p.answer_count DESC, p.comment_count DESC LIMIT 1`,
);
const app = await one(
  `SELECT a.slug FROM apps a JOIN users u ON u.id = a.owner_id WHERE a.status = 'published' AND u.status = 'active' ORDER BY random() LIMIT 1`,
);
const person = await one(
  `SELECT u.username FROM users u JOIN posts p ON p.author_id = u.id WHERE u.status = 'active' GROUP BY u.username ORDER BY count(*) DESC LIMIT 1`,
);
const tag = await one(
  `SELECT t.name FROM tags t JOIN taggings g ON g.tag_id = t.id GROUP BY t.name ORDER BY count(*) DESC LIMIT 1`,
);
await db.end();

const pages = [
  ['Нүүр (мэдээний урсгал)', '/'],
  ['Асуултууд', '/questions'],
  ['Асуулт + хариултууд', `/posts/${question}`],
  ['Программууд', '/apps'],
  ['Программын хуудас', `/apps/${app}`],
  ['Профайл', `/u/${person}`],
  ['Шошго', `/tags/${tag}`],
  ['Хайлт', `/search?q=${encodeURIComponent('докер')}`],
];

const KBIT = 1024 / 8; // bytes per second in one kilobit per second
const profiles = [
  {
    name: 'Phone, 4G (150 ms)',
    device: devices['Pixel 7'],
    latency: 150,
    down: 1638.4 * KBIT,
    up: 750 * KBIT,
    cpu: 4,
  },
  {
    name: 'Phone, far server (300 ms)',
    device: devices['Pixel 7'],
    latency: 300,
    down: 1638.4 * KBIT,
    up: 750 * KBIT,
    cpu: 4,
  },
  {
    name: 'Desktop, 10 Mbit/s (40 ms)',
    device: devices['Desktop Chrome'],
    latency: 40,
    down: 10240 * KBIT,
    up: 5120 * KBIT,
    cpu: 1,
  },
];

async function measure(browser, profile, path) {
  const context = await browser.newContext({ ...profile.device });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: profile.latency,
    downloadThroughput: profile.down,
    uploadThroughput: profile.up,
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpu });
  const response = await page.goto(`${web}${path}`, { waitUntil: 'load', timeout: 60_000 });
  if (!response || response.status() !== 200)
    throw new Error(`${path}: HTTP ${response?.status()}`);
  // LCP is final once the page is loaded and idle for a moment.
  await page.waitForTimeout(1500);
  const timing = await page.evaluate(
    () =>
      new Promise((resolve) => {
        new PerformanceObserver((list) => {
          const entries = list.getEntries();
          const nav = performance.getEntriesByType('navigation')[0];
          const fcp = performance.getEntriesByName('first-contentful-paint')[0];
          resolve({
            lcp: entries.at(-1)?.startTime ?? null,
            fcp: fcp?.startTime ?? null,
            ttfb: nav.responseStart,
            bytes: performance
              .getEntriesByType('resource')
              .reduce((sum, r) => sum + (r.transferSize || 0), nav.transferSize || 0),
          });
        }).observe({ type: 'largest-contentful-paint', buffered: true });
      }),
  );
  await context.close();
  return timing;
}

const browser = await chromium.launch();
// Warm the server (first render of each route compiles nothing in production, but fills pools).
{
  const context = await browser.newContext();
  const page = await context.newPage();
  for (const [, path] of pages) await page.goto(`${web}${path}`);
  await context.close();
}

const results = [];
for (const profile of profiles) {
  console.log(`\n${profile.name}`);
  for (const [name, path] of pages) {
    const samples = [];
    for (let i = 0; i < runs; i += 1) samples.push(await measure(browser, profile, path));
    const lcps = samples.map((s) => s.lcp);
    const row = {
      profile: profile.name,
      page: name,
      lcpMedianMs: Math.round(median(lcps)),
      lcpMaxMs: Math.round(Math.max(...lcps)),
      fcpMedianMs: Math.round(median(samples.map((s) => s.fcp))),
      ttfbMedianMs: Math.round(median(samples.map((s) => s.ttfb))),
      kilobytes: Math.round(median(samples.map((s) => s.bytes)) / 1024),
    };
    results.push(row);
    const ok = row.lcpMedianMs < 2500 ? 'OK ' : 'SLOW';
    console.log(
      `${ok} ${name.padEnd(24)} LCP median ${String(row.lcpMedianMs).padStart(5)} ms (max ${String(row.lcpMaxMs).padStart(5)})  FCP ${String(row.fcpMedianMs).padStart(5)}  TTFB ${String(row.ttfbMedianMs).padStart(4)}  ${row.kilobytes} KB`,
    );
  }
}
await browser.close();
if (jsonOut)
  writeFileSync(
    jsonOut,
    JSON.stringify({ runs, web, at: new Date().toISOString(), results }, null, 2),
  );
