#!/usr/bin/env node
// Makes three verified test accounts on the test server (.devcontainer/start.sh) through the
// normal sign-up, and prints them. The passwords are random and stay on that server: the
// repository is public. Nothing else is filled in: no made-up posts, apps or counts (A8).
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const store = path.join(here, '.env.demo-accounts.json');
const api = 'http://localhost:8080/api/v1';
const mail = 'http://localhost:8025/api/v1';

async function post(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${url}: ${response.status} ${await response.text()}`);
}

async function verificationToken(email) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const found = await (
      await fetch(`${mail}/search?query=${encodeURIComponent(`to:"${email}"`)}`)
    ).json();
    if (found.messages.length > 0) {
      const message = await (await fetch(`${mail}/message/${found.messages[0].ID}`)).json();
      const token = /verify-email\?token=([\w-]+)/.exec(message.Text)?.[1];
      if (token) return token;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`No verification email for ${email}`);
}

const accounts = existsSync(store) ? JSON.parse(readFileSync(store, 'utf8')) : [];
for (let n = accounts.length + 1; n <= 3; n += 1) {
  const account = {
    email: `turshilt${n}@example.com`,
    username: `turshilt${n}`,
    password: randomBytes(9).toString('base64url'),
  };
  await post(`${api}/auth/register`, account);
  await post(`${api}/auth/verify-email`, { token: await verificationToken(account.email) });
  accounts.push(account);
  writeFileSync(store, JSON.stringify(accounts, null, 2), { mode: 0o600 });
}

console.log('\nТуршилтын бүртгэл:');
for (const { email, password } of accounts) console.log(`  ${email}   ${password}`);
