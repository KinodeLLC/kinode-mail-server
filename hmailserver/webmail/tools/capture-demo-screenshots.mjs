// Render the real webmail templates and CSS against a fictional, in-memory IMAP mailbox.
// Run from hmailserver/webmail with: node tools/capture-demo-screenshots.mjs --capture
// This fixture binds only to loopback and writes its config under the OS temp directory.
import { registerHooks } from 'node:module';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const here = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const fixture = await mkdtemp(join(tmpdir(), 'kinode-demo-'));
process.env.MAIL_DATA_DIR = fixture;
const freePort = () => new Promise((ok, fail) => {
  const server = createServer();
  server.once('error', fail);
  server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => ok(port)); });
});
const appPort = await freePort();
const capturePort = await freePort();
const { defaults, initialize } = await import('../config.js');
await initialize({ ...defaults, bind: '127.0.0.1', port: appPort, origin: `http://localhost:${appPort}`,
  imapHost: '127.0.0.1', smtpHost: '127.0.0.1' }, 'demo-admin', 'fictional-admin-password');
const mockUrl = new URL('./demo-imap.mjs', import.meta.url).href;
registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier === 'imapflow') return { url: mockUrl, shortCircuit: true };
  return nextResolve(specifier, context);
} });
const { themes, themeCss } = await import('../themes.js');
await import('../server.js');

const appBase = `http://127.0.0.1:${appPort}`;
const waitForApp = async () => {
  for (let n = 0; n < 50; n++) {
    try { const response = await fetch(`${appBase}/health`); if (response.ok) return; } catch {}
    await new Promise(ok => setTimeout(ok, 100));
  }
  throw new Error('Fixture webmail failed to start');
};
await waitForApp();
const login = await fetch(`${appBase}/mail/login`);
const loginHtml = await login.text();
const csrf = loginHtml.match(/name="csrf" value="([^"]+)"/)?.[1];
const initialCookie = login.headers.getSetCookie().find(value => /^kmsmail=/.test(value))?.split(';')[0];
if (!csrf || !initialCookie) throw new Error('Could not open fixture login');
const signed = await fetch(`${appBase}/mail/login`, {
  method: 'POST', redirect: 'manual', headers: { cookie: initialCookie, 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ csrf, address: 'mara@juniper.example.test', password: 'fictional-mailbox-password' })
});
const cookie = signed.headers.getSetCookie().find(value => /^kmsmail=/.test(value))?.split(';')[0];
if (signed.status !== 302 || !cookie) throw new Error(`Fixture login failed: ${signed.status} ${await signed.text()}`);
const getPage = async path => {
  const response = await fetch(`${appBase}${path}`, { headers: { cookie } });
  const html = await response.text();
  if (!response.ok || !html.includes('class="mail-ribbon"')) throw new Error(`Fixture page failed: ${path} (${response.status})`);
  return html.replace('href="/brand.css"', 'href="/theme.css"');
};
const pages = {
  inbox: await getPage('/mail/message?folder=INBOX&uid=9'),
  compose: await getPage('/mail/compose?to=iris%40juniper.example.test&subject=North%20Loop%20print%20proof')
};
if (!pages.inbox.includes('North Loop print proof') || !pages.compose.includes('iris@juniper.example.test')) throw new Error('Fixture content missing');
const assetTypes = { '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };
const staticServer = createServer(async (req, res) => {
  try {
    const request = new URL(req.url, `http://127.0.0.1:${capturePort}`);
    const theme = themes.find(item => item.id === request.searchParams.get('theme')) || themes[0];
    if (request.pathname === '/inbox' || request.pathname === '/compose') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
        'content-security-policy': "default-src 'self'; script-src 'none'; connect-src 'none'; style-src 'self' 'unsafe-inline'" });
      res.end(pages[request.pathname.slice(1)].replace('href="/theme.css"', `href="/theme.css?theme=${theme.id}"`));
      return;
    }
    if (request.pathname === '/theme.css') {
      res.writeHead(200, { 'content-type': 'text/css; charset=utf-8' });
      res.end(themeCss(theme.id, theme.accent));
      return;
    }
    if (request.pathname === '/site-logo') {
      const response = await fetch(`${appBase}/site-logo`);
      res.writeHead(response.status, { 'content-type': response.headers.get('content-type') || 'image/svg+xml' });
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    if (/^\/[a-z-]+\.css$/.test(request.pathname)) {
      const data = await readFile(join(here, 'public', request.pathname.slice(1)));
      res.writeHead(200, { 'content-type': assetTypes['.css'] });
      res.end(data);
      return;
    }
    res.writeHead(404); res.end();
  } catch (error) { console.error('Screenshot fixture request failed:', error); res.writeHead(500); res.end('Internal Server Error'); }
});
await new Promise(ok => staticServer.listen(capturePort, '127.0.0.1', ok));
console.log(`Fixture ready: http://127.0.0.1:${capturePort}/inbox?theme=charcoal`);
console.log(`Compose: http://127.0.0.1:${capturePort}/compose?theme=charcoal`);
console.log(`Themes: ${themes.map(item => item.id).join(', ')}`);
if (process.argv.includes('--capture')) {
  const run = promisify(execFile);
  const brave = process.env.BRAVE_BIN || 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe';
  const ffmpeg = process.env.FFMPEG_BIN || 'C:\\ProgramData\\ffmpeg\\ffmpeg-master-latest-win64-gpl\\bin\\ffmpeg.exe';
  const screenshot = async (page, theme, size, output) => {
    await run(brave, ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-background-networking',
      '--hide-scrollbars', '--force-device-scale-factor=1',
      `--window-size=${size}`, `--screenshot=${output}`, `http://127.0.0.1:${capturePort}/${page}?theme=${theme}`],
    { windowsHide: true, timeout: 30000 });
    if ((await stat(output)).size < 10000) throw new Error(`Screenshot too small: ${output}`);
  };
  await screenshot('inbox', 'charcoal', '1440,920', join(here, 'docs', 'screenshots', 'inbox.png'));
  await screenshot('compose', 'charcoal', '1440,920', join(here, 'docs', 'screenshots', 'compose.png'));
  for (const theme of themes) {
    const png = join(fixture, `${theme.id}.png`);
    const webp = join(here, 'public', 'previews', 'themes', `${theme.id}.webp`);
    await screenshot('inbox', theme.id, '800,500', png);
    await run(ffmpeg, ['-loglevel', 'error', '-y', '-i', png, '-c:v', 'libwebp', '-quality', '88', webp],
      { windowsHide: true, timeout: 30000 });
    if ((await stat(webp)).size < 10000) throw new Error(`Theme preview too small: ${webp}`);
    console.log(`Captured ${theme.id}`);
  }
  console.log('Captured inbox, compose, and ten theme previews.');
  staticServer.close();
  await rm(fixture, { recursive: true, force: true });
  process.exit(0);
}
const cleanup = async () => { staticServer.close(); await rm(fixture, { recursive: true, force: true }); process.exit(0); };
process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
