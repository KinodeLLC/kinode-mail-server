import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { link, lstat, mkdir, readFile, realpath, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./single-instance.ps1', import.meta.url));
let instance;

async function lockKey(directory) {
  const file = path.join(directory, '.single-instance-key');
  const temporary = path.join(directory, `.single-instance-key.${randomBytes(16).toString('hex')}.tmp`);
  try {
    await writeFile(temporary, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
    // Publishing a complete file with an exclusive hard link lets concurrent
    // starters select the same key. A crash before the link leaves no bad key.
    try { await link(temporary, file); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  } finally {
    await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
  const state = await lstat(file);
  if (!state.isFile() || state.isSymbolicLink()) throw new Error('Kinode Mail data directory lock key must be a regular file.');
  const key = await readFile(file, 'utf8');
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('Kinode Mail data directory lock key is invalid.');
  return key;
}

export async function acquireSingleInstance(directory, { platform = process.platform, launch = spawn,
  onLost = error => { console.error(error.message); process.exit(1); } } = {}) {
  if (platform !== 'win32') return { async release() {} };
  await mkdir(directory, { recursive: true });
  const physicalPath = await realpath(directory);
  const systemRoot = process.env.SystemRoot || process.env.WINDIR;
  if (!systemRoot || !path.isAbsolute(systemRoot)) throw new Error('Cannot locate Windows PowerShell.');
  const powershell = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const check = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script,
    '-Directory', physicalPath, '-CheckDirectory'], { windowsHide: true, encoding: 'utf8', timeout: 10000 });
  if (check.error || check.status !== 0) throw new Error('Kinode Mail data directory is not private: ' +
    (check.stderr?.trim() || check.error?.message || 'ACL check failed.'));
  const key = await lockKey(physicalPath);
  const child = launch(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let ready = false, stopping = false, closed = false, lost = false;
  let output = '', errors = '';
  const closedPromise = new Promise(resolve => child.once('close', () => { closed = true; resolve(); }));
  const release = async () => {
    if (!stopping) { stopping = true; child.stdin.end(); }
    if (!closed) {
      const killTimer = setTimeout(() => child.kill(), 1000);
      let stopTimer;
      await Promise.race([closedPromise, new Promise(resolve => { stopTimer = setTimeout(resolve, 3000); })]);
      clearTimeout(killTimer);
      clearTimeout(stopTimer);
    }
  };
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => fail(new Error('Kinode Mail could not acquire its data directory lock.')), 10000);
    function fail(error) {
      if (ready || stopping) return;
      stopping = true;
      clearTimeout(timer);
      child.kill();
      reject(error);
    }
    function reportLost(error) {
      if (stopping || lost) return;
      lost = true;
      onLost(error);
    }
    child.stdout.on('data', chunk => {
      output += chunk.toString();
      if (output.length > 1024) return fail(new Error('Kinode Mail data directory lock returned too much output.'));
      if (/(?:^|\n)BUSY\r?(?:\n|$)/.test(output)) return fail(new Error('Kinode Mail is already running for this data directory.'));
      if (/(?:^|\n)READY\r?(?:\n|$)/.test(output)) {
        if (ready || stopping) return;
        ready = true;
        clearTimeout(timer);
        child.unref();
        child.stdin.unref?.();
        child.stdout.unref?.();
        child.stderr.unref?.();
        resolve({ release });
      }
    });
    child.stderr.on('data', chunk => { errors = (errors + chunk.toString()).slice(-2048); });
    child.on('error', error => ready ? reportLost(error) : fail(error));
    child.on('close', code => {
      if (ready) reportLost(new Error(`Kinode Mail data directory lock was lost (exit ${code}).`));
      else fail(new Error(errors.trim() || `Kinode Mail data directory lock failed (exit ${code}).`));
    });
    child.stdin.on('error', error => ready ? reportLost(error) : fail(error));
    try { child.stdin.write(`${key}\n`); }
    catch (error) { fail(error); }
  });
}

export function ensureSingleInstance(directory) {
  instance ||= acquireSingleInstance(directory).catch(error => { instance = undefined; throw error; });
  return instance;
}
