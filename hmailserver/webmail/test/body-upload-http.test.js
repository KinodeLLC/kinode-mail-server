import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const webmail = path.dirname(fileURLToPath(new URL('../server.js', import.meta.url)));
const fakeImap = `import { EventEmitter } from 'node:events';
export class ImapFlow extends EventEmitter {
  constructor(options) { super(); this.options = options; this.mailbox = { exists: 0 }; }
  async connect() { if (this.options.auth.user !== 'mara@example.test' || this.options.auth.pass !== 'fictional-password') throw new Error('Invalid mailbox'); }
  async logout() {}
  async list() { return ['INBOX','Sent','Drafts','Archive','Junk','Trash'].map(path => ({ path, flags: new Set(), specialUse: null })); }
  async status() { return { unseen: 0 }; }
  async getMailboxLock() { this.mailbox = { exists: 0 }; return { release() {} }; }
  async append() { return { uid: 1, uidValidity: 1 }; }
}`;
const fakeSmtp = `export class SmtpBusyError extends Error {}
export class SmtpTimeoutError extends Error {}
export const SMTP_TIMEOUTS = {};
export const smtpAdmission = { run: async (address, task) => task() };
export async function sendSmtpWithDeadline() {}`;
const fakeGuard = 'export async function ensureSingleInstance() {}';

async function freePort() {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

function composeForm(csrf, { file = false } = {}) {
  const body = new FormData();
  for (const [name, value] of Object.entries({ csrf, mailbox: 'mara@example.test', draftUid: '',
    forwardFolder: '', forwardUid: '', to: 'iris@example.test', cc: '', bcc: '',
    subject: 'Fictional note', bodyText: 'Hello Iris', bodyHtml: '<p>Hello Iris</p>' })) body.set(name, value);
  if (file) body.append('attachments', new Blob(['example file'], { type: 'text/plain' }), 'example.txt');
  return body;
}

test('send and autosave require a session CSRF header before buffering uploads', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kinode-body-http-'));
  const port = await freePort();
  process.env.MAIL_DATA_DIR = directory;
  const { defaults, initialize } = await import('../config.js');
  await initialize({ ...defaults, bind: '127.0.0.1', port, origin: `http://localhost:${port}`,
    imapHost: '127.0.0.1', smtpHost: '127.0.0.1' }, 'demo-admin', 'fictional-admin-password');
  const bootstrap = path.join(directory, 'bootstrap.mjs');
  const mockUrl = code => 'data:text/javascript,' + encodeURIComponent(code);
  await writeFile(bootstrap, `import { registerHooks } from 'node:module';
const mocks = new Map([['imapflow', ${JSON.stringify(mockUrl(fakeImap))}],
  ['./single-instance.js', ${JSON.stringify(mockUrl(fakeGuard))}],
  ['./smtp-work.js', ${JSON.stringify(mockUrl(fakeSmtp))}]]);
registerHooks({ resolve(specifier, context, nextResolve) {
  if (mocks.has(specifier)) return { url: mocks.get(specifier), shortCircuit: true };
  return nextResolve(specifier, context);
} });
await import(${JSON.stringify(new URL('../server.js', import.meta.url).href)});
`);
  const child = spawn(process.execPath, [bootstrap], { cwd: webmail,
    env: { ...process.env, MAIL_DATA_DIR: directory }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const closed = new Promise(resolve => child.once('close', resolve));
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  try {
    const deadline = Date.now() + 5000;
    while (!output.includes('Webmail listening') && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
    assert.match(output, /Webmail listening/);
    const base = `http://127.0.0.1:${port}`;
    const login = await fetch(`${base}/mail/login`);
    const firstCookie = login.headers.getSetCookie().find(value => value.startsWith('kmsmail='))?.split(';')[0];
    const firstCsrf = (await login.text()).match(/name="csrf" value="([^"]+)"/)?.[1];
    assert.ok(firstCookie && firstCsrf);
    const signed = await fetch(`${base}/mail/login`, { method: 'POST', redirect: 'manual',
      headers: { cookie: firstCookie, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ csrf: firstCsrf, address: 'mara@example.test', password: 'fictional-password' }) });
    assert.equal(signed.status, 302);
    const cookie = signed.headers.getSetCookie().find(value => value.startsWith('kmsmail='))?.split(';')[0];
    const compose = await fetch(`${base}/mail/compose`, { headers: { cookie } });
    assert.equal(compose.status, 200);
    const csrf = (await compose.text()).match(/name="csrf" value="([^"]+)"/)?.[1];
    assert.ok(csrf);
    const forged = await fetch(`${base}/mail/send`, { method: 'POST', redirect: 'manual', headers: { cookie },
      body: composeForm(csrf, { file: true }) }).catch(error => error);
    if (forged instanceof Response) assert.equal(forged.status, 403);
    else assert.match(String(forged), /fetch failed/); // Connection may close before the upload finishes.
    const tempRoot = path.join(directory, 'upload-temp');
    const tempEntries = await readdir(tempRoot).catch(error => error.code === 'ENOENT' ? [] : Promise.reject(error));
    assert.deepEqual(tempEntries, []);
    const sent = await fetch(`${base}/mail/send`, { method: 'POST', redirect: 'manual',
      headers: { cookie, 'X-CSRF-Token': csrf }, body: composeForm(csrf, { file: true }) });
    assert.equal(sent.status, 302, output);
    assert.match(sent.headers.get('location'), /^\/mail\?message=/);
    const saved = await fetch(`${base}/mail/draft/autosave`, { method: 'POST',
      headers: { cookie, 'X-CSRF-Token': csrf, Accept: 'application/json' }, body: composeForm(csrf) });
    assert.equal(saved.status, 200, output);
    assert.deepEqual(await saved.json(), { uid: 1 });
  } finally {
    child.kill();
    await closed;
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
