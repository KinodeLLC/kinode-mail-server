import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquireSingleInstance } from '../single-instance.js';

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

test('a pre-created legacy Global mutex cannot deny the private Windows lock', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kinode-private-lock-'));
  const physicalPath = (await realpath(directory)).replace(/[\\/]+$/, '').toLowerCase();
  const oldKey = createHash('sha256').update(physicalPath).digest('hex');
  const powershell = path.join(process.env.SystemRoot || process.env.WINDIR, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const holderChild = spawn(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'single-instance.ps1')],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let holderOutput = '';
  holderChild.stdout.on('data', chunk => { holderOutput += chunk; });
  holderChild.stderr.on('data', chunk => { holderOutput += chunk; });
  const holder = { child: holderChild, output: () => holderOutput, exited: new Promise(resolve => holderChild.once('exit', resolve)) };
  holderChild.stdin.write(`${oldKey}\n`);
  let first, recovered, lockArguments;
  try {
    await ready(holder, 'READY');
    first = await acquireSingleInstance(directory, { launch(file, args, options) {
      lockArguments = args;
      return spawn(file, args, options);
    } });
    const key = await readFile(path.join(directory, '.single-instance-key'), 'utf8');
    assert.match(key, /^[a-f0-9]{64}$/);
    assert.notEqual(key, oldKey);
    assert.ok(!lockArguments.includes('-Key') && !lockArguments.some(arg => arg.includes(key)), 'mutex key must stay off the child command line');
    await assert.rejects(acquireSingleInstance(directory), /already running for this data directory/);
    await first.release();
    first = undefined;
    recovered = await acquireSingleInstance(directory);
    assert.equal(await readFile(path.join(directory, '.single-instance-key'), 'utf8'), key);
  } finally {
    await first?.release();
    await recovered?.release();
    holderChild.stdin.end();
    holderChild.kill();
    await holder.exited;
    await rm(directory, { recursive: true, force: true });
  }
});

test('a shared Windows data directory is rejected before a lock key is written', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kinode-shared-lock-'));
  const powershell = path.join(process.env.SystemRoot || process.env.WINDIR, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const grantRead = String.raw`
$acl = [IO.Directory]::GetAccessControl($env:KINODE_TEST_DIR)
$users = [Security.Principal.SecurityIdentifier]::new('S-1-5-32-545')
$inherit = [Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
$rule = [Security.AccessControl.FileSystemAccessRule]::new($users, 'ReadAndExecute', $inherit, 'None', 'Allow')
$acl.AddAccessRule($rule)
[IO.Directory]::SetAccessControl($env:KINODE_TEST_DIR, $acl)`;
  try {
    const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', grantRead], {
      windowsHide: true, encoding: 'utf8', env: { ...process.env, KINODE_TEST_DIR: directory }
    });
    assert.equal(result.status, 0, result.stderr);
    await assert.rejects(acquireSingleInstance(directory), /data directory is not private/);
    await assert.rejects(readFile(path.join(directory, '.single-instance-key')), { code: 'ENOENT' });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('a broadly readable existing Windows lock key is rejected', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kinode-readable-lock-'));
  const keyFile = path.join(directory, '.single-instance-key');
  const key = randomBytes(32).toString('hex');
  const powershell = path.join(process.env.SystemRoot || process.env.WINDIR, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const grantRead = String.raw`
$acl = [IO.File]::GetAccessControl($env:KINODE_TEST_KEY)
$users = [Security.Principal.SecurityIdentifier]::new('S-1-5-32-545')
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($users, 'Read', 'Allow'))
[IO.File]::SetAccessControl($env:KINODE_TEST_KEY, $acl)`;
  try {
    await writeFile(keyFile, key);
    const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', grantRead], {
      windowsHide: true, encoding: 'utf8', env: { ...process.env, KINODE_TEST_KEY: keyFile }
    });
    assert.equal(result.status, 0, result.stderr);
    await assert.rejects(acquireSingleInstance(directory), /data directory is not private/);
    assert.equal(await readFile(keyFile, 'utf8'), key);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('one Windows process owns each physical mail data directory across entrypoints and crashes', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kinode-one-process-'));
  const otherDirectory = await mkdtemp(path.join(tmpdir(), 'kinode-other-process-'));
  const firstPort = await freePort(), secondPort = await freePort();
  const first = start('bundled-start.js', directory, firstPort);
  let other, third;
  try {
    await ready(first, 'setup listening');
    const keyBeforeCrash = await readFile(path.join(directory, '.single-instance-key'), 'utf8');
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
    assert.equal(await readFile(path.join(directory, '.single-instance-key'), 'utf8'), keyBeforeCrash);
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
