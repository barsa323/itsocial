#!/usr/bin/env node
// API response times under load (B: 95% of API requests under 200 ms).
//
// Start the API from its production build against itp_perf first (docs/PERFORMANCE.md):
//   DATABASE_URL=<itp_perf URL> TRUST_PROXY_HOPS=1 node apps/api/dist/main.js
// then:
//   node tools/perf/api-load.mjs [--seconds 20] [--connections 20] [--json out.json]
//
// Each scenario keeps `connections` requests in flight for `seconds` and records every
// response time. Requests carry a different X-Forwarded-For each time (the API trusts one proxy
// hop, as behind Caddy), so per-address limits count many visitors, as on the real site.
import { writeFileSync } from 'node:fs';
import { loadRootEnvFile } from '@itp/config';
import pg from 'pg';
import { median, PERF_PASSWORD, perfDatabaseUrl, percentile } from './common.mjs';

loadRootEnvFile();
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
};
const seconds = Number(option('--seconds', '20'));
const connections = Number(option('--connections', '20'));
const jsonOut = option('--json', undefined);
const base = option('--api', process.env.PERF_API_URL ?? 'http://localhost:4000').replace(
  /\/$/,
  '',
);

const pick = (list) => list[Math.floor(Math.random() * list.length)];
let ipCounter = 0;
const visitorIp = () => {
  ipCounter += 1;
  return `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
};

// ------------------------------------------------------------------ sample real ids
// Only what visitors may see: content of suspended accounts is hidden and would answer 404.
const db = new pg.Client({ connectionString: perfDatabaseUrl(process.env.DATABASE_URL) });
await db.connect();
const rows = async (sql) => (await db.query(sql)).rows;
const posts = (
  await rows(
    `SELECT p.id FROM posts p JOIN users u ON u.id = p.author_id WHERE p.status = 'published' AND u.status = 'active' ORDER BY random() LIMIT 300`,
  )
).map((r) => r.id);
const questions = (
  await rows(
    `SELECT p.id FROM posts p JOIN users u ON u.id = p.author_id WHERE p.status = 'published' AND u.status = 'active' AND p.type = 'question' AND p.answer_count > 0 ORDER BY random() LIMIT 300`,
  )
).map((r) => r.id);
const tags = (await rows(`SELECT name FROM tags ORDER BY random() LIMIT 100`)).map((r) => r.name);
const apps = (
  await rows(
    `SELECT a.slug FROM apps a JOIN users u ON u.id = a.owner_id WHERE a.status = 'published' AND u.status = 'active' ORDER BY random() LIMIT 200`,
  )
).map((r) => r.slug);
const people = await rows(
  `SELECT u.username, u.email FROM users u WHERE u.status = 'active' AND u.username LIKE 'perf_user_%' ORDER BY random() LIMIT 300`,
);
await db.end();
const searchWords = [
  'докер',
  'докерийг',
  'сервер',
  'postgres',
  'алдаа шийдэл',
  'react хурд',
  'тохиргоо',
];
const categories = ['developer-tools', 'productivity', 'security', 'utilities'];

// ------------------------------------------------------------------ signed-in members
async function signIn(person) {
  const res = await fetch(`${base}/api/v1/auth/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-auth-mode': 'bearer',
      'x-forwarded-for': visitorIp(),
    },
    body: JSON.stringify({ email: person.email, password: PERF_PASSWORD }),
  });
  if (!res.ok) throw new Error(`login failed: ${res.status} ${await res.text()}`);
  return (await res.json()).tokens.accessToken;
}
const tokens = [];
for (const person of people.slice(0, 40)) tokens.push(await signIn(person));

// ------------------------------------------------------------------ scenarios
const scenarios = [
  ['GET /feed (visitor)', () => '/api/v1/feed?tab=latest'],
  ['GET /feed?tab=following (member)', () => '/api/v1/feed?tab=following', true],
  ['GET /posts?type=question', () => '/api/v1/posts?type=question'],
  ['GET /posts?tag=', () => `/api/v1/posts?tag=${encodeURIComponent(pick(tags))}`],
  ['GET /posts/{id}', () => `/api/v1/posts/${pick(posts)}`],
  ['GET /posts/{id}/answers', () => `/api/v1/posts/${pick(questions)}/answers`],
  ['GET /posts/{id}/comments', () => `/api/v1/posts/${pick(posts)}/comments`],
  ['GET /tags', () => '/api/v1/tags'],
  ['GET /apps', () => '/api/v1/apps'],
  ['GET /apps?sort=popular', () => `/api/v1/apps?sort=popular&category=${pick(categories)}`],
  ['GET /apps/{slug}', () => `/api/v1/apps/${pick(apps)}`],
  ['GET /users/{username}', () => `/api/v1/users/${pick(people).username}`],
  ['GET /search?q= (all)', () => `/api/v1/search?q=${encodeURIComponent(pick(searchWords))}`],
  [
    'GET /search?type=questions',
    () => `/api/v1/search?type=questions&q=${encodeURIComponent(pick(searchWords))}`,
  ],
  ['GET /me (member)', () => '/api/v1/me', true],
  ['GET /notifications (member)', () => '/api/v1/notifications', true],
];

async function runScenario([name, path, signedIn]) {
  const latencies = [];
  const statuses = new Map();
  const until = performance.now() + seconds * 1000;
  async function loop() {
    while (performance.now() < until) {
      const headers = { 'x-forwarded-for': visitorIp() };
      if (signedIn) headers.authorization = `Bearer ${pick(tokens)}`;
      const started = performance.now();
      const res = await fetch(`${base}${path()}`, { headers });
      await res.arrayBuffer();
      latencies.push(performance.now() - started);
      statuses.set(res.status, (statuses.get(res.status) ?? 0) + 1);
    }
  }
  await Promise.all(Array.from({ length: connections }, loop));
  const round = (n) => Math.round(n * 10) / 10;
  return {
    name,
    requests: latencies.length,
    perSecond: Math.round(latencies.length / seconds),
    p50: round(median(latencies)),
    p95: round(percentile(latencies, 95)),
    p99: round(percentile(latencies, 99)),
    max: round(Math.max(...latencies)),
    statuses: Object.fromEntries(statuses),
  };
}

// Warm-up: connections, query plans, caches.
for (const scenario of scenarios) {
  await fetch(`${base}${scenario[1]()}`, {
    headers: scenario[2] ? { authorization: `Bearer ${tokens[0]}` } : {},
  }).then((r) => r.arrayBuffer());
}

const results = [];
for (const scenario of scenarios) {
  const result = await runScenario(scenario);
  results.push(result);
  const ok = result.p95 < 200 ? 'OK ' : 'SLOW';
  console.log(
    `${ok} ${result.name.padEnd(34)} p50 ${String(result.p50).padStart(6)} ms  p95 ${String(result.p95).padStart(6)} ms  p99 ${String(result.p99).padStart(6)} ms  ${String(result.perSecond).padStart(5)} req/s  ${JSON.stringify(result.statuses)}`,
  );
}
const all = { seconds, connections, api: base, at: new Date().toISOString(), results };
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(all, null, 2));
const failed = results.filter(
  (r) => r.p95 >= 200 || Object.keys(r.statuses).some((s) => s !== '200'),
);
console.log(
  failed.length === 0
    ? 'Every scenario: p95 < 200 ms, all 200.'
    : `${failed.length} scenario(s) slow or not all 200.`,
);
process.exit(failed.length === 0 ? 0 : 1);
