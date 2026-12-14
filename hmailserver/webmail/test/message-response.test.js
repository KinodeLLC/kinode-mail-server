import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Writable } from 'node:stream';
import test from 'node:test';
import { createMessageResponseAdmission, sendMessageBuffer } from '../message-response.js';

function request(mailbox = 'one@example.test', sessionId = mailbox, ip = '192.0.2.1') {
  const req = Object.assign(new EventEmitter(), { session: { mail: { address: mailbox } }, sessionId, ip });
  const res = Object.assign(new EventEmitter(), {
    headers: {}, setHeader(name, value) { this.headers[name] = value; },
    end() { this.emit('finish'); this.emit('close'); },
    destroy() { this.destroyed = true; this.emit('close'); }
  });
  return { req, res };
}

test('response slots stay held after fetch until finish or close', () => {
  const admission = createMessageResponseAdmission({ maxActive: 2 });
  const first = request();
  admission.admit(first.req, first.res, () => {});
  const sameMailbox = request('one@example.test', 'other-session');
  admission.admit(sameMailbox.req, sameMailbox.res, () => assert.fail('same mailbox was admitted'));
  assert.equal(sameMailbox.res.statusCode, 429);
  const otherMailbox = request('two@example.test', 'two-session');
  let otherAdmitted = false;
  admission.admit(otherMailbox.req, otherMailbox.res, () => { otherAdmitted = true; });
  assert.equal(otherAdmitted, true);
  const third = request('three@example.test', 'three-session', '192.0.2.2');
  admission.admit(third.req, third.res, () => assert.fail('global lane was exceeded'));
  assert.equal(third.res.statusCode, 503);
  first.res.end();
  first.res.emit('close');
  const retry = request();
  admission.admit(retry.req, retry.res, () => {});
  assert.equal(retry.res.statusCode, undefined);
  retry.res.destroy();
  otherMailbox.res.destroy();
});

test('aborted and timed-out responses release their slots', async () => {
  const admission = createMessageResponseAdmission({ maxActive: 1, timeoutMs: 15 });
  const aborted = request();
  admission.admit(aborted.req, aborted.res, () => {});
  aborted.req.emit('aborted');
  assert.equal(aborted.res.destroyed, true);
  const stalled = request();
  admission.admit(stalled.req, stalled.res, () => {});
  await new Promise(resolve => setTimeout(resolve, 35));
  assert.equal(stalled.res.destroyed, true);
  const retry = request();
  admission.admit(retry.req, retry.res, () => {});
  assert.equal(retry.res.statusCode, undefined);
  retry.res.destroy();
});

test('large bodies use bounded chunks and respect the response byte limit', async () => {
  class Response extends Writable {
    constructor() { super({ highWaterMark: 1024 }); this.headers = {}; this.chunks = []; }
    setHeader(name, value) { this.headers[name] = value; }
    _write(chunk, encoding, callback) { this.chunks.push(Buffer.from(chunk)); setImmediate(callback); }
  }
  const res = new Response();
  const body = Buffer.alloc(200000, 0x61);
  await sendMessageBuffer(res, body);
  assert.equal(res.headers['Content-Length'], body.length);
  assert.ok(res.chunks.length > 1);
  assert.ok(res.chunks.every(chunk => chunk.length <= 64 * 1024));
  assert.deepEqual(Buffer.concat(res.chunks), body);
  await assert.rejects(sendMessageBuffer(new Response(), body, { maxBytes: 1000 }), { status: 413 });
});
