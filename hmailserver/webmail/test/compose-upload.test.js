import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import { access, mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import { createComposeUpload, pruneStaleComposeUploads, uploadedAttachments } from '../compose-upload.js';
import { createRequestBodyAdmission } from '../request-body.js';

async function waitForGone(filename) {
  for (let attempt = 0; attempt < 40; attempt++) {
    try { await access(filename); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.fail(`Upload temp file remained: ${filename}`);
}

async function fixture() {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'kinode-compose-test-'));
  const app = express();
  let savedPath;
  app.post('/upload', createComposeUpload({ dataDir }), async (req, res, next) => {
    try {
      savedPath = req.files?.[0]?.path;
      const attachments = uploadedAttachments(req);
      const raw = await new MailComposer({ from: 'a@example.test', to: 'b@example.test', text: 'Hello',
        attachments, disableFileAccess: true, disableUrlAccess: true }).compile().build();
      res.json({ fileCount: attachments.length, buffered: Boolean(req.files?.[0]?.buffer),
        sourceContainsName: raw.includes(Buffer.from('sample.txt')) });
    } catch (error) { next(error); }
  });
  app.use((error, req, res, next) => res.status(error.status || 400).json({ error: error.message }));
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { dataDir, base, server, path: () => savedPath,
    async close() { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await rm(dataDir, { recursive: true, force: true }); } };
}

function payload({ subject = 'A short note', bytes = 1024 } = {}) {
  const form = new FormData();
  form.set('csrf', randomBytes(32).toString('base64url'));
  form.set('mailbox', 'a@example.test');
  form.set('subject', subject);
  form.set('bodyText', 'Hello');
  form.set('bodyHtml', '<p>Hello</p>');
  form.append('attachments', new Blob([Buffer.alloc(bytes, 65)], { type: 'text/plain' }), 'sample.txt');
  return form;
}

test('attachment bytes stream from a private temp file and are removed after response', async () => {
  const site = await fixture();
  try {
    const response = await fetch(`${site.base}/upload`, { method: 'POST', body: payload() });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { fileCount: 1, buffered: false, sourceContainsName: true });
    assert.ok(site.path().includes('upload-temp'));
    await waitForGone(site.path());
  } finally { await site.close(); }
});

test('bad field schema rejects and cleans an already-streamed attachment', async () => {
  const site = await fixture();
  try {
    const response = await fetch(`${site.base}/upload`, { method: 'POST', body: payload({ subject: 'x'.repeat(301) }) });
    assert.equal(response.status, 400);
    const tempRoot = path.join(site.dataDir, 'upload-temp');
    for (let attempt = 0; attempt < 40; attempt++) {
      if (!(await readdir(tempRoot)).length) break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.deepEqual(await readdir(tempRoot), []);
  } finally { await site.close(); }
});

test('an aborted multipart connection cleans its partial temp file', async () => {
  const site = await fixture();
  try {
    const boundary = 'test-boundary';
    const client = httpRequest(`${site.base}/upload`, { method: 'POST',
      headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` } });
    client.on('error', () => {});
    client.write(`--${boundary}\r\nContent-Disposition: form-data; name="attachments"; filename="partial.txt"\r\nContent-Type: text/plain\r\n\r\n`);
    client.write(Buffer.alloc(4096, 65));
    const root = path.join(site.dataDir, 'upload-temp');
    let created = false;
    for (let attempt = 0; attempt < 40; attempt++) {
      try { created = (await readdir(root)).length > 0; }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (created) break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal(created, true);
    const closed = new Promise(resolve => client.once('close', resolve));
    client.destroy();
    await closed;
    for (let attempt = 0; attempt < 40; attempt++) {
      if (!(await readdir(root)).length) break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.deepEqual(await readdir(root), []);
  } finally { await site.close(); }
});

test('compose admission stays held after parsing until handler work completes', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'kinode-compose-held-'));
  const csrf = randomBytes(32).toString('base64url');
  let entered, release;
  const handlerEntered = new Promise(resolve => { entered = resolve; });
  const handlerHeld = new Promise(resolve => { release = resolve; });
  const app = express();
  app.use((req, res, next) => { req.sessionId = 'mailbox-session'; req.session = { mail: { address: 'a@example.test' }, csrf }; next(); });
  app.use(createRequestBodyAdmission({ maxComposeActive: 1 }).admit);
  app.post('/mail/send', createComposeUpload({ dataDir }), async (req, res) => {
    entered();
    await handlerHeld;
    res.sendStatus(204);
  });
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const endpoint = `http://127.0.0.1:${server.address().port}/mail/send`;
  const firstBody = payload();
  firstBody.set('csrf', csrf);
  const first = fetch(endpoint, { method: 'POST', headers: { 'X-CSRF-Token': csrf }, body: firstBody });
  try {
    let timeout;
    try {
      await Promise.race([handlerEntered, new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Handler did not start')), 5000);
      })]);
    } finally { clearTimeout(timeout); }
    const second = await fetch(endpoint, { method: 'POST',
      headers: { 'Content-Type': 'multipart/form-data; boundary=empty', 'X-CSRF-Token': csrf }, body: '' });
    assert.equal(second.status, 429);
    release();
    assert.equal((await first).status, 204);
  } finally {
    release();
    await first.catch(() => {});
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('startup prune removes only old request directories under the private temp root', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'kinode-compose-prune-'));
  try {
    const root = path.join(dataDir, 'upload-temp');
    const old = path.join(root, 'request-old');
    const fresh = path.join(root, 'request-fresh');
    const unrelated = path.join(root, 'keep-me');
    for (const dir of [old, fresh, unrelated]) await mkdir(dir, { recursive: true });
    await writeFile(path.join(old, 'part.upload'), 'old');
    const then = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await utimes(old, then, then);
    assert.equal(await pruneStaleComposeUploads(dataDir), 1);
    await assert.rejects(access(old), { code: 'ENOENT' });
    assert.ok((await stat(fresh)).isDirectory());
    assert.ok((await stat(unrelated)).isDirectory());
  } finally { await rm(dataDir, { recursive: true, force: true }); }
});
