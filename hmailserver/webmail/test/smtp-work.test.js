import assert from 'node:assert/strict';
import test from 'node:test';
import { createSmtpAdmission, sendSmtpWithDeadline, SMTP_TIMEOUTS, SmtpBusyError, SmtpTimeoutError } from '../smtp-work.js';

function held() {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return { promise, release };
}

test('SMTP admission bounds concurrent compilation and sending before work starts', async () => {
  const admission = createSmtpAdmission({ maxActive: 2, maxPerMailbox: 1 });
  const first = held(), second = held();
  const a = admission.run('A@example.test', () => first.promise);
  let started = false;
  await assert.rejects(admission.run('a@example.test', async () => { started = true; }), SmtpBusyError);
  assert.equal(started, false);
  const b = admission.run('b@example.test', () => second.promise);
  await assert.rejects(admission.run('c@example.test', async () => { started = true; }), SmtpBusyError);
  assert.equal(started, false);
  first.release('sent');
  assert.equal(await a, 'sent');
  assert.equal(await admission.run('a@example.test', async () => 'next'), 'next');
  second.release('sent');
  assert.equal(await b, 'sent');
});

test('SMTP admission releases a mailbox slot after compilation or send failure', async () => {
  const admission = createSmtpAdmission({ maxActive: 1, maxPerMailbox: 1 });
  await assert.rejects(admission.run('a@example.test', async () => { throw new Error('compile failed'); }), /compile failed/);
  const failedTransport = { close() {}, async sendMail() { throw new Error('send failed'); } };
  await assert.rejects(admission.run('a@example.test', () => sendSmtpWithDeadline(failedTransport, {})), /send failed/);
  assert.equal(await admission.run('a@example.test', async () => 'retry'), 'retry');
});

test('SMTP mailbox count stays correct when jobs finish out of order', async () => {
  const admission = createSmtpAdmission({ maxActive: 3, maxPerMailbox: 2 });
  const first = held(), second = held();
  const a = admission.run('a@example.test', () => first.promise);
  const b = admission.run('a@example.test', () => second.promise);
  await assert.rejects(admission.run('a@example.test', async () => 0), SmtpBusyError);
  first.release(1);
  assert.equal(await a, 1);
  const c = admission.run('a@example.test', async () => 3);
  await assert.rejects(admission.run('a@example.test', async () => 0), SmtpBusyError);
  second.release(2);
  assert.equal(await b, 2);
  assert.equal(await c, 3);
});

test('SMTP send has explicit phase limits and a total abort deadline', async () => {
  assert.deepEqual(SMTP_TIMEOUTS, { connectionTimeout: 10000, greetingTimeout: 10000,
    socketTimeout: 30000, dnsTimeout: 10000 });
  let closed = 0;
  const transport = {
    close() { closed++; },
    sendMail(message) {
      assert.equal(message.envelope.from, 'a@example.test');
      return new Promise((_resolve, reject) => {
        message.signal.addEventListener('abort', () => reject(message.signal.reason), { once: true });
      });
    }
  };
  await assert.rejects(sendSmtpWithDeadline(transport, { envelope: { from: 'a@example.test' } }, 5), SmtpTimeoutError);
  assert.equal(closed, 1);
  const successful = { close() { closed++; }, async sendMail(message) { assert.ok(message.signal); return { accepted: 1 }; } };
  assert.deepEqual(await sendSmtpWithDeadline(successful, {}, 100), { accepted: 1 });
  assert.equal(closed, 2);
});
