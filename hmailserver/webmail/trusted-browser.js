import { createHash, randomBytes } from 'node:crypto';
import { mkdir, opendir, open, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

const MAX_RECORD_BYTES = 4096;
const recordName = /^[A-Za-z0-9_-]{43}\.json$/;

export function createTrustedBrowserStore({ secure = req => req.secure, ttlMs = 7 * 24 * 60 * 60 * 1000,
  maxBrowsers = 10000, maxPrincipals = 10, now = Date.now,
  randomId = () => randomBytes(32).toString('base64url'), directory } = {}) {
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1 || !Number.isSafeInteger(maxBrowsers) || maxBrowsers < 1 ||
      !Number.isSafeInteger(maxPrincipals) || maxPrincipals < 1) throw new Error('Invalid trusted browser limits');
  const browsers = new Map();
  const tokenKey = id => createHash('sha256').update(id).digest('base64url');
  const subject = (realm, principal) => JSON.stringify([realm, String(principal || '').trim().toLowerCase()]);
  const cookieName = req => secure(req) ? '__Host-kmsknown' : 'kmsknown';
  const filePath = key => path.join(directory, key + '.json');
  let pendingWrite = Promise.resolve();

  function validSubject(value) {
    if (typeof value !== 'string' || value.length > 1024) return false;
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) && parsed.length === 2 && typeof parsed[0] === 'string' &&
        /^[a-z-]{1,32}$/.test(parsed[0]) && typeof parsed[1] === 'string' && parsed[1].length <= 254 &&
        subject(parsed[0], parsed[1]) === value;
    } catch { return false; }
  }

  async function readBounded(file) {
    const handle = await open(file, 'r');
    try {
      const bytes = Buffer.alloc(MAX_RECORD_BYTES + 1);
      let length = 0;
      while (length < bytes.length) {
        const result = await handle.read(bytes, length, bytes.length - length, length);
        if (!result.bytesRead) break;
        length += result.bytesRead;
      }
      if (length > MAX_RECORD_BYTES) throw new Error('Trusted browser record is too large');
      return bytes.toString('utf8', 0, length);
    } finally { await handle.close(); }
  }

  async function save(key, browser) {
    if (!directory) return;
    const content = JSON.stringify({ version: 1, expires: browser.expires, principals: [...browser.principals] });
    if (Buffer.byteLength(content, 'utf8') > MAX_RECORD_BYTES) throw new Error('Trusted browser record is too large');
    const temp = filePath(key) + '.' + randomBytes(8).toString('hex') + '.tmp';
    try {
      await writeFile(temp, content, { flag: 'wx', mode: 0o600, flush: true });
      await rename(temp, filePath(key));
    } finally { await unlink(temp).catch(() => {}); }
  }

  async function remove(key) {
    if (!directory) return;
    await unlink(filePath(key)).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }

  async function pruneNow() {
    for (const [key, browser] of browsers) {
      if (browser.expires > now()) continue;
      await remove(key);
      browsers.delete(key);
    }
  }

  async function load() {
    if (!directory) return;
    await mkdir(directory, { recursive: true, mode: 0o700 });
    let scanned = 0, records = 0;
    for await (const entry of await opendir(directory)) {
      if (++scanned > maxBrowsers + 64) throw new Error('Too many trusted browser files');
      if (!entry.isFile() || !recordName.test(entry.name)) continue;
      if (++records > maxBrowsers) throw new Error('Too many trusted browser records');
      const key = entry.name.slice(0, -5);
      const record = JSON.parse(await readBounded(filePath(key)));
      if (record.version !== 1 || !Number.isSafeInteger(record.expires) || record.expires < 1 ||
          record.expires > now() + ttlMs || !Array.isArray(record.principals) ||
          record.principals.length > maxPrincipals || !record.principals.every(validSubject) ||
          new Set(record.principals).size !== record.principals.length) throw new Error('Invalid trusted browser record');
      browsers.set(key, { principals: new Set(record.principals), expires: record.expires });
    }
    await pruneNow();
  }

  const ready = load();
  function serialize(action) {
    const operation = pendingWrite.then(async () => { await ready; return action(); });
    pendingWrite = operation.catch(() => {});
    return operation;
  }

  function read(req) {
    const name = cookieName(req);
    const matches = (req.headers.cookie || '').split(';').map(value => value.trim()).filter(value => value.startsWith(`${name}=`));
    if (matches.length !== 1) return;
    const id = matches[0].slice(name.length + 1);
    if (!/^[A-Za-z0-9_-]{43}$/.test(id)) return;
    const browser = browsers.get(tokenKey(id));
    return browser?.expires > now() ? { id, browser } : undefined;
  }

  function claim(req, realm, principal) {
    const found = read(req);
    return found?.browser.principals.has(subject(realm, principal)) ? found.id : undefined;
  }

  function issue(req, res, realm, principal, extraRealms = []) {
    return serialize(async () => {
      let found = read(req);
      if (!found) {
        if (browsers.size >= maxBrowsers) await pruneNow();
        if (browsers.size >= maxBrowsers) return false;
        for (let attempt = 0; attempt < 3 && !found; attempt++) {
          const id = randomId();
          if (!/^[A-Za-z0-9_-]{43}$/.test(id)) throw new Error('Invalid trusted browser ID');
          if (!browsers.has(tokenKey(id))) found = { id, browser: { principals: new Set(), expires: 0 } };
        }
        if (!found) throw new Error('Could not allocate trusted browser ID');
      }
      const key = tokenKey(found.id);
      const browser = { principals: new Set(found.browser.principals), expires: now() + ttlMs };
      for (const entry of [realm, ...extraRealms]) {
        const name = subject(entry, principal);
        if (!validSubject(name)) throw new Error('Invalid trusted browser principal');
        browser.principals.delete(name);
        browser.principals.add(name);
        if (browser.principals.size > maxPrincipals) browser.principals.delete(browser.principals.values().next().value);
      }
      await save(key, browser);
      browsers.set(key, browser);
      res.append('Set-Cookie', `${cookieName(req)}=${found.id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(ttlMs / 1000)}${secure(req) ? '; Secure' : ''}`);
      return true;
    });
  }

  function revoke(realm, principal) {
    return serialize(async () => {
      const name = subject(realm, principal);
      for (const [key, browser] of browsers) {
        if (!browser.principals.has(name)) continue;
        const principals = new Set(browser.principals);
        principals.delete(name);
        if (principals.size) {
          const next = { ...browser, principals };
          await save(key, next);
          browsers.set(key, next);
        } else {
          await remove(key);
          browsers.delete(key);
        }
      }
    });
  }

  function prune() { return serialize(pruneNow); }

  return { ready, claim, issue, revoke, prune };
}
