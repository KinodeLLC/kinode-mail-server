import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createAuthLimiter } from '../auth-limiter.js';
import { createTrustedBrowserStore } from '../trusted-browser.js';

const response = () => ({ cookies: [], append(name, value) { assert.equal(name, 'Set-Cookie'); this.cookies.push(value); } });
const request = (id, secure = true) => ({ headers: { cookie: id ? `${secure ? '__Host-kmsknown' : 'kmsknown'}=${id}` : '' } });

test('only a successful issuance binds a secure host cookie to its principal', async () => {
  let time = 0;
  const id = 'a'.repeat(43);
  const store = createTrustedBrowserStore({ secure: () => true, ttlMs: 1000,
    now: () => time, randomId: () => id });
  const reply = response();
  const newBrowser = { headers: { cookie: '' } };
  assert.equal(store.claim(newBrowser, 'admin', 'administrator'), undefined);
  assert.equal(await store.issue(newBrowser, reply, 'admin', 'administrator'), true);
  assert.match(reply.cookies[0], /^__Host-kmsknown=a{43}; HttpOnly; SameSite=Strict; Path=\/; Max-Age=1; Secure$/);
  const knownBrowser = { headers: { cookie: `__Host-kmsknown=${id}` } };
  assert.equal(store.claim(knownBrowser, 'admin', 'administrator'), id);
  assert.equal(store.claim(knownBrowser, 'mail', 'administrator'), undefined);
  assert.equal(store.claim(knownBrowser, 'admin', 'other'), undefined);
  assert.equal(store.claim({ headers: { cookie: '__Host-kmsknown=' + 'b'.repeat(43) } }, 'admin', 'administrator'), undefined);
  assert.equal(store.claim({ headers: { cookie: `__Host-kmsknown=${id}; __Host-kmsknown=${id}` } }, 'admin', 'administrator'), undefined);
  time = 1001;
  assert.equal(store.claim(knownBrowser, 'admin', 'administrator'), undefined);
});

test('mailbox reset revokes only its binding in a known browser', async () => {
  const ids = ['a'.repeat(43), 'b'.repeat(43)];
  const store = createTrustedBrowserStore({ secure: () => true, randomId: () => ids.shift() });
  const response = { cookies: [], append(_name, value) { this.cookies.push(value); } };
  await store.issue({ headers: { cookie: '' } }, response, 'mail', 'first@example.org', ['passkey-auth']);
  const browser = { headers: { cookie: '__Host-kmsknown=' + 'a'.repeat(43) } };
  assert.equal(store.claim(browser, 'passkey-auth', 'first@example.org'), 'a'.repeat(43));
  await store.issue(browser, response, 'mail', 'second@example.org');
  await store.revoke('mail', 'first@example.org');
  await store.revoke('passkey-auth', 'first@example.org');
  assert.equal(store.claim(browser, 'mail', 'first@example.org'), undefined);
  assert.equal(store.claim(browser, 'passkey-auth', 'first@example.org'), undefined);
  assert.equal(store.claim(browser, 'mail', 'second@example.org'), 'a'.repeat(43));
});

test('known browser records are capped and expire', async () => {
  let time = 0;
  const ids = ['a'.repeat(43), 'b'.repeat(43)];
  const store = createTrustedBrowserStore({ secure: () => true, maxBrowsers: 1, ttlMs: 1000,
    now: () => time, randomId: () => ids.shift() });
  const response = { append() {} };
  const browser = { headers: { cookie: '' } };
  assert.equal(await store.issue(browser, response, 'mail', 'first@example.org'), true);
  assert.equal(await store.issue(browser, response, 'mail', 'second@example.org'), false);
  time = 1001;
  assert.equal(await store.issue(browser, response, 'mail', 'second@example.org'), true);
});

test('trusted browser survives restart without storing the raw cookie', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'known-browser-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const id = 'c'.repeat(43);
  const first = createTrustedBrowserStore({ directory, secure: () => true, randomId: () => id });
  await first.ready;
  const reply = response();
  assert.equal(await first.issue(request(), reply, 'mail', 'a@example.org', ['passkey-auth']), true);
  assert.equal((await readdir(directory)).length, 1);
  const name = createHash('sha256').update(id).digest('base64url') + '.json';
  const contents = await readFile(path.join(directory, name), 'utf8');
  assert.ok(!contents.includes(id));
  assert.ok(!name.includes(id));
  const second = createTrustedBrowserStore({ directory, secure: () => true });
  await second.ready;
  assert.equal(second.claim(request(id), 'mail', 'a@example.org'), id);
  assert.equal(second.claim(request(id), 'passkey-auth', 'a@example.org'), id);
  assert.equal(second.claim(request(id), 'admin', 'a@example.org'), undefined);
  assert.equal(second.claim(request('d'.repeat(43)), 'mail', 'a@example.org'), undefined);
  assert.equal(second.claim({ headers: { cookie: `__Host-kmsknown=${id}; __Host-kmsknown=${id}` } }, 'mail', 'a@example.org'), undefined);
});

test('revoke and expiry survive restart', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'known-browser-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let time = 1000;
  const id = 'e'.repeat(43);
  const options = { directory, secure: () => true, ttlMs: 1000, now: () => time };
  const first = createTrustedBrowserStore({ ...options, randomId: () => id });
  await first.ready;
  await first.issue(request(), response(), 'mail', 'a@example.org', ['passkey-auth']);
  await first.issue(request(id), response(), 'mail', 'b@example.org');
  await first.revoke('mail', 'a@example.org');
  await first.revoke('passkey-auth', 'a@example.org');
  const second = createTrustedBrowserStore(options);
  await second.ready;
  assert.equal(second.claim(request(id), 'mail', 'a@example.org'), undefined);
  assert.equal(second.claim(request(id), 'passkey-auth', 'a@example.org'), undefined);
  assert.equal(second.claim(request(id), 'mail', 'b@example.org'), id);
  await second.revoke('mail', 'b@example.org');
  const revoked = createTrustedBrowserStore(options);
  await revoked.ready;
  assert.equal(revoked.claim(request(id), 'mail', 'b@example.org'), undefined);
  assert.deepEqual(await readdir(directory), []);
  const expiringReply = response();
  await revoked.issue(request(), expiringReply, 'mail', 'c@example.org');
  const expiringId = expiringReply.cookies[0].match(/^__Host-kmsknown=([^;]+)/)[1];
  assert.equal(revoked.claim(request(expiringId), 'mail', 'c@example.org'), expiringId);
  time = 2001;
  const third = createTrustedBrowserStore(options);
  await third.ready;
  assert.equal(third.claim(request(expiringId), 'mail', 'c@example.org'), undefined);
  assert.deepEqual(await readdir(directory), []);
});

test('failed durable write emits no trusted cookie or claim', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'known-browser-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const id = 'f'.repeat(43);
  const store = createTrustedBrowserStore({ directory, secure: () => true, randomId: () => id });
  await store.ready;
  await rm(directory, { recursive: true });
  await writeFile(directory, 'blocked');
  const reply = response();
  await assert.rejects(store.issue(request(), reply, 'mail', 'a@example.org'));
  assert.deepEqual(reply.cookies, []);
  assert.equal(store.claim(request(id), 'mail', 'a@example.org'), undefined);
});

test('startup bounds record count, file scan, and record bytes', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'known-browser-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const valid = JSON.stringify({ version: 1, expires: Date.now() + 10000, principals: ['["mail","a@example.org"]'] });
  for (const char of ['a', 'b', 'c']) await writeFile(path.join(directory, char.repeat(43) + '.json'), valid);
  await assert.rejects(createTrustedBrowserStore({ directory, maxBrowsers: 2 }).ready, /Too many trusted browser records/);
  await rm(directory, { recursive: true });
  const secondDirectory = await mkdtemp(path.join(os.tmpdir(), 'known-browser-'));
  t.after(() => rm(secondDirectory, { recursive: true, force: true }));
  await writeFile(path.join(secondDirectory, 'a'.repeat(43) + '.json'), 'x'.repeat(4097));
  await assert.rejects(createTrustedBrowserStore({ directory: secondDirectory }).ready, /too large/);
  await rm(secondDirectory, { recursive: true });
  const thirdDirectory = await mkdtemp(path.join(os.tmpdir(), 'known-browser-'));
  t.after(() => rm(thirdDirectory, { recursive: true, force: true }));
  for (let i = 0; i < 66; i++) await writeFile(path.join(thirdDirectory, `junk-${i}`), 'x');
  await assert.rejects(createTrustedBrowserStore({ directory: thirdDirectory, maxBrowsers: 1 }).ready, /Too many trusted browser files/);
});

test('restarted trusted browser can enter despite exhausted IP budget', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'known-browser-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const id = 'g'.repeat(43);
  const first = createTrustedBrowserStore({ directory, secure: () => true, randomId: () => id });
  await first.ready;
  await first.issue(request(), response(), 'mail', 'a@example.org');
  const restarted = createTrustedBrowserStore({ directory, secure: () => true });
  await restarted.ready;
  const limiter = createAuthLimiter({ maxIpAttempts: 1, maxFailures: 1 });
  const failed = limiter.enter('192.0.2.1', 'mail', 'a@example.org');
  assert.equal(failed.allowed, true);
  limiter.fail(failed);
  limiter.release(failed);
  assert.equal(limiter.enter('192.0.2.1', 'mail', 'a@example.org').allowed, false);
  const newSource = limiter.enter('192.0.2.2', 'mail', 'a@example.org');
  assert.equal(newSource.allowed, true);
  limiter.release(newSource);
  const trustedKey = restarted.claim(request(id), 'mail', 'a@example.org');
  assert.equal(trustedKey, id);
  const trusted = limiter.enter('192.0.2.1', 'mail', 'a@example.org', { trustedKey });
  assert.equal(trusted.allowed, true);
  limiter.release(trusted);
});
