import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(new URL('../bundled-start.js', import.meta.url)));

test('the installer ships both single-instance guard files', async () => {
  const files = JSON.parse(await readFile(path.join(root, 'install-files.json'), 'utf8'));
  assert.ok(files.includes('single-instance.js'));
  assert.ok(files.includes('single-instance.ps1'));
});

async function freePort() {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

function start(entry, directory, port) {
  const child = spawn(process.execPath, [entry], {
    cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, MAIL_DATA_DIR: directory, KINODE_MAIL_BUNDLED_HMAIL: '1', KINODE_MAIL_SETUP_PORT: String(port) }
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  return { child, output: () => output, exited: new Promise(resolve => child.once('exit', resolve)) };
}

async function ready(process, expected) {
  const deadline = Date.now() + 10000;
  while (!process.output().includes(expected) && process.child.exitCode === null && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
  assert.match(process.output(), new RegExp(expected), process.output());
}

async function exitCode(process) {
  let timer;
  try {
    return await Promise.race([process.exited, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Process did not exit: ${process.output()}`)), 10000);
    })]);
  } finally { clearTimeout(timer); }
}

test('one Windows process owns each physical mail data directory across entrypoints and crashes', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kinode-one-process-'));
  const otherDirectory = await mkdtemp(path.join(tmpdir(), 'kinode-other-process-'));
  const firstPort = await freePort(), secondPort = await freePort();
  const first = start('bundled-start.js', directory, firstPort);
  let other, third;
  try {
    await ready(first, 'setup listening');
    other = start('bundled-start.js', otherDirectory, secondPort);
    await ready(other, 'setup listening');
    other.child.kill();
    await other.exited;
    const alias = directory.toUpperCase();
    const second = start('bundled-start.js', alias, secondPort);
    assert.notEqual(await exitCode(second), 0);
    assert.match(second.output(), /already running for this data directory/);
    const direct = start('server.js', directory, secondPort);
    assert.notEqual(await exitCode(direct), 0);
    assert.match(direct.output(), /already running for this data directory/);
    first.child.kill();
    await first.exited;
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      third = start('bundled-start.js', directory, secondPort);
      try { await ready(third, 'setup listening'); break; }
      catch (error) {
        await third.exited;
        if (!third.output().includes('already running for this data directory')) throw error;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
    assert.ok(third && third.output().includes('setup listening'), 'the OS mutex should release after process death');
  } finally {
    first.child.kill();
    other?.child.kill();
    third?.child.kill();
    await Promise.all([first.exited, other?.exited, third?.exited]);
    await rm(directory, { recursive: true, force: true });
    await rm(otherDirectory, { recursive: true, force: true });
  }
});

test('a failed direct startup releases the Windows data directory guard', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kinode-start-fail-'));
  const port = await freePort();
  const failed = start('server.js', directory, port);
  let recovered;
  try {
    assert.notEqual(await exitCode(failed), 0);
    assert.match(failed.output(), /Run npm run setup/);
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      recovered = start('bundled-start.js', directory, port);
      try { await ready(recovered, 'setup listening'); break; }
      catch (error) {
        await exitCode(recovered);
        if (!recovered.output().includes('already running for this data directory')) throw error;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
    assert.ok(recovered && recovered.output().includes('setup listening'));
  } finally {
    failed.child.kill();
    recovered?.child.kill();
    await Promise.all([failed.exited, recovered?.exited]);
    await rm(directory, { recursive: true, force: true });
  }
});
