import { timingSafeEqual } from 'node:crypto';

export const MAX_COMPOSE_BODY_BYTES = 17 * 1024 * 1024;
const MAX_JSON_BYTES = 512 * 1024;
const MAX_FORM_BYTES = 32 * 1024;
const MAX_APPEARANCE_BYTES = 512 * 1024;
const composePaths = new Set(['/mail/send', '/mail/draft', '/mail/draft/autosave', '/mail/draft/discard']);

export function createRequestBodyAdmission({ maxActive = 16, maxPerSession = 2, maxPerIp = 8,
  maxComposeActive = 2, maxComposePerSession = 1, maxComposePerIp = 2, timeoutMs = 30 * 1000,
  maxComposeBytes = MAX_COMPOSE_BODY_BYTES, maxJsonBytes = MAX_JSON_BYTES,
  maxFormBytes = MAX_FORM_BYTES, maxAppearanceBytes = MAX_APPEARANCE_BYTES } = {}) {
  let active = 0, composeActive = 0;
  const sessions = new Map();
  const ips = new Map();
  const composing = new Map();
  const composeIps = new Map();
  function release(req) { req.bodyAdmission?.release(); }
  function admit(req, res, next) {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
    const rejectEarly = status => {
      res.setHeader('Connection', 'close');
      res.once('finish', () => { if (!req.complete) req.destroy(); });
      return res.status(status).end();
    };
    const type = String(req.headers['content-type'] || '').split(';', 1)[0].toLowerCase();
    const multipart = type === 'multipart/form-data';
    const compose = req.method === 'POST' && composePaths.has(req.path);
    if (compose) {
      if (!req.session?.mail) return rejectEarly(401);
      if (!multipart) return rejectEarly(415);
      const given = req.headers['x-csrf-token'];
      const expected = req.session.csrf;
      if (typeof given !== 'string' || typeof expected !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(given) ||
          !/^[A-Za-z0-9_-]{43}$/.test(expected) ||
          !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) return rejectEarly(403);
    }
    const maxBytes = compose ? maxComposeBytes : multipart && req.path === '/admin/appearance' ?
      maxAppearanceBytes : multipart ? maxFormBytes : type === 'application/json' ? maxJsonBytes : maxFormBytes;
    const length = req.headers['content-length'];
    if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > maxBytes)) return rejectEarly(413);
    const key = req.sessionId || req.ip || 'unknown';
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const sessionCounts = compose ? composing : sessions;
    const ipCounts = compose ? composeIps : ips;
    if ((compose ? composeActive >= maxComposeActive || (sessionCounts.get(key) || 0) >= maxComposePerSession ||
          (ipCounts.get(ip) || 0) >= maxComposePerIp :
          active >= maxActive || (sessionCounts.get(key) || 0) >= maxPerSession ||
          (ipCounts.get(ip) || 0) >= maxPerIp)) return rejectEarly(429);
    if (!compose) active++;
    if (compose) composeActive++;
    sessionCounts.set(key, (sessionCounts.get(key) || 0) + 1);
    ipCounts.set(ip, (ipCounts.get(ip) || 0) + 1);
    let done = false, received = 0;
    const close = status => {
      if (done || res.headersSent) return;
      req.pause();
      req.unpipe();
      res.setHeader('Connection', 'close');
      res.once('finish', () => req.destroy());
      res.status(status).end();
    };
    const count = chunk => { received += chunk.length; if (received > maxBytes) close(413); };
    const timeout = setTimeout(() => close(408), timeoutMs);
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      req.off('data', count);
      if (!compose) active--;
      if (compose) composeActive--;
      const remaining = (sessionCounts.get(key) || 1) - 1;
      if (remaining) sessionCounts.set(key, remaining); else sessionCounts.delete(key);
      const ipRemaining = (ipCounts.get(ip) || 1) - 1;
      if (ipRemaining) ipCounts.set(ip, ipRemaining); else ipCounts.delete(ip);
    };
    req.bodyAdmission = { release: finish, compose, multipart };
    req.on('data', count);
    res.once('finish', finish);
    res.once('close', finish);
    res.once('finish', () => { if (!req.complete) req.destroy(); });
    next();
  }
  return { admit, release };
}
