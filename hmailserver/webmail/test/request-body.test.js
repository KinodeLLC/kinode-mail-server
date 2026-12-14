import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { createRequestBodyAdmission } from '../request-body.js';

const csrf = randomBytes(32).toString('base64url');
function request({ sessionId = 'one', ip = '192.0.2.1', token = csrf, length, path = '/mail/send',
  type = 'multipart/form-data; boundary=demo' } = {}) {
  const req = new EventEmitter();
  Object.assign(req, { method: 'POST', path, ip, sessionId, session: { mail: { address: 'a@example.test' }, csrf },
    headers: { 'content-type': type, ...(token === null ? {} : { 'x-csrf-token': token }),
      ...(length === undefined ? {} : { 'content-length': String(length) }) }, complete: false,
    pause() { this.paused = true; }, unpipe() { this.unpiped = true; }, destroy() { this.destroyed = true; } });
  const res = new EventEmitter();
  Object.assign(res, { statusCode: 200, headersSent: false, headers: {}, status(code) { this.statusCode = code; return this; },
    setHeader(name, value) { this.headers[name] = value; }, end() { this.headersSent = true; this.emit('finish'); this.emit('close'); } });
  return { req, res };
}

test('forged and malformed CSRF headers are rejected before body listeners or slots', () => {
  const admission = createRequestBodyAdmission({ maxActive: 1 });
  for (const token of [null, 'wrong', 'é'.repeat(43)]) {
    const { req, res } = request({ token });
    admission.admit(req, res, () => assert.fail('forged request passed'));
    assert.equal(res.statusCode, 403);
    assert.equal(req.listenerCount('data'), 0);
    assert.equal(res.headers.Connection, 'close');
    assert.equal(req.destroyed, true);
  }
  const valid = request();
  let admitted = 0;
  admission.admit(valid.req, valid.res, () => admitted++);
  assert.equal(admitted, 1);
  admission.release(valid.req);
  valid.res.end();
});

test('global, per-session, per-IP and compose slots release after parsing or response', () => {
  const admission = createRequestBodyAdmission({ maxActive: 3, maxPerSession: 1, maxPerIp: 2,
    maxComposeActive: 2, maxComposePerSession: 1 });
  const first = request(), same = request(), other = request({ sessionId: 'two' });
  const third = request({ sessionId: 'three' });
  admission.admit(first.req, first.res, () => {});
  admission.admit(same.req, same.res, () => assert.fail('same session passed'));
  assert.equal(same.res.statusCode, 429);
  admission.admit(other.req, other.res, () => {});
  admission.admit(third.req, third.res, () => assert.fail('same IP passed'));
  assert.equal(third.res.statusCode, 429);
  admission.release(first.req);
  first.req.complete = true;
  first.res.end();
  const retry = request({ sessionId: 'three' });
  admission.admit(retry.req, retry.res, () => {});
  assert.equal(retry.res.statusCode, 200);
  other.req.complete = true; other.res.end();
  retry.req.complete = true; retry.res.end();
});

test('slow anonymous bodies cannot consume the reserved compose lane', () => {
  const admission = createRequestBodyAdmission({ maxActive: 1, maxComposeActive: 1,
    maxPerSession: 1, maxPerIp: 1, maxComposePerIp: 1 });
  const ordinary = request({ path: '/admin/login', type: 'application/x-www-form-urlencoded', sessionId: 'anonymous' });
  ordinary.req.session = { csrf };
  admission.admit(ordinary.req, ordinary.res, () => {});
  const anotherOrdinary = request({ path: '/admin/login', type: 'application/x-www-form-urlencoded',
    sessionId: 'other-anonymous', ip: '192.0.2.2' });
  admission.admit(anotherOrdinary.req, anotherOrdinary.res, () => assert.fail('ordinary body exceeded its lane'));
  assert.equal(anotherOrdinary.res.statusCode, 429);
  const compose = request({ sessionId: 'anonymous', ip: '192.0.2.1' });
  let admitted = false;
  admission.admit(compose.req, compose.res, () => { admitted = true; });
  assert.equal(admitted, true);
  const nextCompose = request({ sessionId: 'another-mailbox', ip: '192.0.2.4' });
  admission.admit(nextCompose.req, nextCompose.res, () => assert.fail('compose exceeded its lane'));
  assert.equal(nextCompose.res.statusCode, 429);
  ordinary.req.complete = true; ordinary.res.end();
  compose.req.complete = true; compose.res.end();
});

test('declared and streamed aggregate limits reject before large buffers accumulate', () => {
  const admission = createRequestBodyAdmission({ maxComposeBytes: 10 });
  const declared = request({ length: 11 });
  admission.admit(declared.req, declared.res, () => assert.fail('oversized request passed'));
  assert.equal(declared.res.statusCode, 413);
  assert.equal(declared.req.listenerCount('data'), 0);
  const streamed = request();
  admission.admit(streamed.req, streamed.res, () => {});
  streamed.req.emit('data', Buffer.alloc(11));
  assert.equal(streamed.res.statusCode, 413);
  assert.equal(streamed.req.destroyed, true);
  assert.equal(streamed.req.unpiped, true);
});

test('an incomplete body times out and closes its connection', async () => {
  const admission = createRequestBodyAdmission({ timeoutMs: 15 });
  const { req, res } = request();
  admission.admit(req, res, () => {});
  await new Promise(resolve => setTimeout(resolve, 35));
  assert.equal(res.statusCode, 408);
  assert.equal(req.destroyed, true);
});
