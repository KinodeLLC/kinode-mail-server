import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(new URL('../bundled-start.js', import.meta.url)));
const original = 'https://github.com/KinodeLLC/kinode-mail';
const combined = 'https://github.com/ExposingTheBadge/kinode-mail-server';

async function freePort() {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function checkBundledSource(sourceUrl, expected) {
  const directory = await mkdtemp(path.join(tmpdir(), 'kinode-source-'));
  const port = await freePort();
  const configPath = path.join(directory, 'config.json');
  await writeFile(configPath, JSON.stringify({ mode: 'bundled-hmail', sourceUrl,
    bind: '127.0.0.1', port, origin: `http://localhost:${port}`,
    imapHost: '127.0.0.1', imapPort: 143, imapMode: 'plain',
    smtpHost: '127.0.0.1', smtpPort: 25, smtpMode: 'plain',
    name: 'Kinode Mail', theme: 'charcoal', accent: '#ff7a00',
    encryptionKey: Buffer.alloc(32, 1).toString('base64') }));
  const child = spawn(process.execPath, ['bundled-start.js'], {
    cwd: root,
    env: { ...process.env, MAIL_DATA_DIR: directory, KINODE_MAIL_BUNDLED_HMAIL: '1' },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  try {
    const deadline = Date.now() + 10000;
    while (!output.includes('Webmail listening') && child.exitCode === null && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
    assert.match(output, /Webmail listening/, output);
    const response = await fetch(`http://127.0.0.1:${port}/source`, { redirect: 'manual' });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), expected);
    const stored = JSON.parse(await readFile(configPath, 'utf8'));
    assert.equal(stored.sourceUrl, expected);
  } finally {
    child.kill();
    await rm(directory, { recursive: true, force: true });
  }
}

test('bundled upgrade migrates the old default source link', async () => {
  await checkBundledSource(original, combined);
});

test('bundled upgrade preserves a custom source link', async () => {
  await checkBundledSource('https://example.org/custom-source', 'https://example.org/custom-source');
});
