import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./bundled-hmail.ps1', import.meta.url));

export class HmailBusyError extends Error {
  constructor() { super('hMailServer is busy. Try again shortly.'); }
}

export function createHmail({ launch = spawn, platform = process.platform, maxActive = 4, timeoutMs = 20000 } = {}) {
  let active = 0;
  return function hmail(action, password, values = {}) {
    if (platform !== 'win32') return Promise.reject(new Error('Bundled hMailServer administration requires Windows.'));
    if (typeof password !== 'string' || (action !== 'probe' && !password) || password.length > 1024) return Promise.reject(new Error('Enter the hMailServer Administrator password.'));
    if (active >= maxActive) return Promise.reject(new HmailBusyError());
    active++;
    return new Promise((resolve, reject) => {
      let child;
      try { child = launch('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); }
      catch (error) { active--; reject(error); return; }
      let stdout = '', stderr = '', settled = false;
      let released = false;
      const release = () => { if (!released) { released = true; active--; } };
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve(value);
      };
      const timer = setTimeout(() => { child.kill(); finish(new Error('hMailServer did not respond in time.')); }, timeoutMs);
      child.stdout.on('data', chunk => { stdout += chunk; if (stdout.length > 1000000) child.kill(); });
      child.stderr.on('data', chunk => { stderr += chunk; if (stderr.length > 100000) child.kill(); });
      child.on('error', error => { release(); finish(error); });
      child.on('close', () => {
        release();
        try {
          const result = JSON.parse(stdout.trim());
          if (result.ok) finish(null, result.data);
          else finish(new Error(result.error || 'hMailServer rejected the request.'));
        } catch { finish(new Error(stderr.trim().slice(0, 250) || 'hMailServer did not respond.')); }
      });
      child.stdin.on('error', error => { child.kill(); finish(error); });
      child.stdin.end(JSON.stringify({ ...values, action, password }));
    });
  };
}

export const hmail = createHmail();
