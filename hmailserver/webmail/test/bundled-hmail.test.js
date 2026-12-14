import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createHmail, HmailBusyError } from '../bundled-hmail.js';

function fakeProcess() {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = () => { child.killed = true; return true; };
  child.complete = data => {
    child.stdout.write(JSON.stringify({ ok: true, data }));
    child.emit('close');
  };
  return child;
}

test('bundled COM calls reserve a global child-process slot before spawning', async () => {
  const children = [];
  const run = createHmail({ platform: 'win32', maxActive: 2, launch: () => {
    const child = fakeProcess();
    children.push(child);
    return child;
  } });
  const first = run('ping', 'test-password');
  const second = run('list', 'test-password');
  await assert.rejects(run('ping', 'test-password'), HmailBusyError);
  assert.equal(children.length, 2);
  children[0].complete({ one: true });
  assert.deepEqual(await first, { one: true });
  const third = run('ping', 'test-password');
  assert.equal(children.length, 3);
  children[1].complete({ two: true });
  children[2].complete({ three: true });
  await Promise.all([second, third]);
});

test('spawn errors release slots, while timed-out children hold them until close', async () => {
  let attempts = 0;
  let child;
  const run = createHmail({ platform: 'win32', maxActive: 1, timeoutMs: 10, launch: () => {
    if (!attempts++) throw new Error('spawn failed');
    child = fakeProcess();
    return child;
  } });
  await assert.rejects(run('ping', 'test-password'), /spawn failed/);
  const timedOut = run('ping', 'test-password');
  await assert.rejects(timedOut, /did not respond in time/);
  assert.equal(child.killed, true);
  await assert.rejects(run('ping', 'test-password'), HmailBusyError);
  child.emit('close');
  const next = run('ping', 'test-password');
  child.complete({ ok: true });
  assert.deepEqual(await next, { ok: true });
});
