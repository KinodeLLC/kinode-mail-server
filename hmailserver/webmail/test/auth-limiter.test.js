import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuthLimiter } from '../auth-limiter.js';

test('async authentication work is bounded per source and globally', () => {
  const limiter = createAuthLimiter({ maxTotalInFlight: 2 });
  const first = limiter.enter('192.0.2.1', 'mail', 'one@example.org');
  assert.equal(first.allowed, true);
  assert.deepEqual(limiter.enter('192.0.2.1', 'mail', 'one@example.org'), { allowed: false, reason: 'busy' });
  const second = limiter.enter('192.0.2.2', 'mail', 'one@example.org');
  assert.equal(second.allowed, true);
  assert.deepEqual(limiter.enter('192.0.2.3', 'mail', 'one@example.org'), { allowed: false, reason: 'busy' });
  limiter.release(first);
  limiter.release(first);
  const third = limiter.enter('192.0.2.3', 'mail', 'one@example.org');
  assert.equal(third.allowed, true);
  limiter.release(second);
  limiter.release(third);
});

test('rotating sources cannot lock a correct new-browser login out by principal', () => {
  const limiter = createAuthLimiter({ maxFailures: 2, maxIpAttempts: 3 });
  for (let index = 1; index <= 40; index++) {
    const attempt = limiter.enter(`192.0.2.${index}`, 'admin', 'administrator');
    assert.equal(attempt.allowed, true);
    limiter.fail(attempt);
    limiter.release(attempt);
  }
  const valid = limiter.enter('198.51.100.4', 'admin', 'administrator');
  assert.equal(valid.allowed, true);
  limiter.succeed(valid);
  limiter.release(valid);
  const mailbox = limiter.enter('198.51.100.5', 'mail', 'victim@example.org');
  assert.equal(mailbox.allowed, true);
  limiter.release(mailbox);
});

test('repeated guesses remain blocked at their own IP and principal', () => {
  const limiter = createAuthLimiter({ maxFailures: 2, maxIpAttempts: 4 });
  for (let index = 0; index < 2; index++) {
    const guess = limiter.enter('192.0.2.1', 'mail', 'victim@example.org');
    assert.equal(guess.allowed, true);
    limiter.fail(guess);
    limiter.release(guess);
  }
  assert.deepEqual(limiter.enter('192.0.2.1', 'mail', 'victim@example.org'), { allowed: false, reason: 'limit' });
  const another = limiter.enter('192.0.2.1', 'mail', 'other@example.org');
  assert.equal(another.allowed, true);
  limiter.succeed(another);
  limiter.release(another);
  assert.deepEqual(limiter.enter('192.0.2.1', 'mail', 'victim@example.org'), { allowed: false, reason: 'limit' });
  assert.equal(limiter.enter('192.0.2.2', 'mail', 'victim@example.org').allowed, true);
});

test('known browsers keep a separate capped recovery lane', () => {
  const ip = '192.0.2.10', address = 'victim@example.org';
  const limiter = createAuthLimiter({ maxIpAttempts: 2, maxFailures: 1,
    maxIpInFlight: 1, maxPrincipalInFlight: 1, maxTotalInFlight: 1,
    maxTrustedFailures: 2, maxTrustedInFlight: 1, maxTrustedTotalInFlight: 1 });
  const wrong = limiter.enter(ip, 'mail', address);
  limiter.fail(wrong);
  limiter.release(wrong);
  assert.deepEqual(limiter.enter(ip, 'mail', address), { allowed: false, reason: 'limit' });
  const other = limiter.enter(ip, 'mail', 'other@example.org');
  assert.equal(other.allowed, true);
  const known = () => limiter.enter(ip, 'mail', address, { trustedKey: 'issued-cookie' });
  const trusted = known();
  assert.equal(trusted.allowed, true);
  assert.equal(trusted.usedTrusted, true);
  assert.deepEqual(known(), { allowed: false, reason: 'busy' });
  limiter.fail(trusted);
  limiter.release(trusted);
  limiter.release(other);
  const last = known();
  assert.equal(last.allowed, true);
  limiter.fail(last);
  limiter.release(last);
  assert.deepEqual(known(), { allowed: false, reason: 'limit' });
  assert.deepEqual(limiter.enter(ip, 'mail', address), { allowed: false, reason: 'limit' });
});

test('an ordinary success does not clear other source budgets', () => {
  const limiter = createAuthLimiter({ maxFailures: 1 });
  const wrong = limiter.enter('192.0.2.1', 'mail', 'victim@example.org');
  limiter.fail(wrong);
  limiter.release(wrong);
  const correct = limiter.enter('192.0.2.2', 'mail', 'victim@example.org');
  limiter.succeed(correct);
  limiter.release(correct);
  assert.deepEqual(limiter.enter('192.0.2.1', 'mail', 'victim@example.org'), { allowed: false, reason: 'limit' });
});

test('a full idle tracking map admits a new source without growing', () => {
  const limiter = createAuthLimiter({ maxTrackedIps: 2, maxTrackedPrincipals: 2, maxFailures: 1 });
  for (const ip of ['192.0.2.1', '192.0.2.2']) {
    const guess = limiter.enter(ip, 'mail', 'victim@example.org');
    limiter.fail(guess);
    limiter.release(guess);
  }
  const newcomer = limiter.enter('192.0.2.3', 'mail', 'victim@example.org');
  assert.equal(newcomer.allowed, true);
  limiter.release(newcomer);
  const next = limiter.enter('192.0.2.4', 'mail', 'victim@example.org');
  assert.equal(next.allowed, true);
  limiter.release(next);
});

test('global IP attempt ceiling survives successes and principal changes', () => {
  let time = 0;
  const limiter = createAuthLimiter({ maxIpAttempts: 3, windowMs: 1000, now: () => time });
  for (let attempt = 0; attempt < 3; attempt++) {
    const token = limiter.enter('192.0.2.1', 'mail', `name${attempt}@example.org`);
    assert.equal(token.allowed, true);
    limiter.succeed(token);
    limiter.release(token);
  }
  assert.deepEqual(limiter.enter('192.0.2.1', 'admin', 'administrator'), { allowed: false, reason: 'limit' });
  assert.equal(limiter.enter('192.0.2.2', 'admin', 'administrator').allowed, true);
  time = 1001;
  assert.equal(limiter.enter('192.0.2.1', 'admin', 'administrator').allowed, true);
});
