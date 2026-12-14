import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { MessageLimitError, MAX_MESSAGE_SOURCE_BYTES } from './message-limits.js';

const CHUNK_BYTES = 64 * 1024;

function increment(map, key) { map.set(key, (map.get(key) || 0) + 1); }
function decrement(map, key) {
  const remaining = map.get(key) - 1;
  if (remaining) map.set(key, remaining);
  else map.delete(key);
}

export function createMessageResponseAdmission({ maxActive = 2, maxPerMailbox = 1, maxPerSession = 1,
  maxPerIp = 2, timeoutMs = 90000 } = {}) {
  const mailboxes = new Map(), sessions = new Map(), ips = new Map();
  let active = 0;

  function admit(req, res, next) {
    const mailbox = req.session?.mail?.address;
    const session = req.sessionId || mailbox;
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    if (!mailbox) return next(new Error('A mailbox session is required'));
    const mailboxBusy = (mailboxes.get(mailbox) || 0) >= maxPerMailbox;
    const sessionBusy = (sessions.get(session) || 0) >= maxPerSession;
    const ipBusy = (ips.get(ip) || 0) >= maxPerIp;
    if (active >= maxActive || mailboxBusy || sessionBusy || ipBusy) {
      res.statusCode = mailboxBusy || sessionBusy || ipBusy ? 429 : 503;
      res.setHeader('Cache-Control', 'no-store');
      return res.end('Webmail is busy sending a message. Try again shortly.');
    }

    active++;
    increment(mailboxes, mailbox);
    increment(sessions, session);
    increment(ips, ip);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      clearTimeout(timer);
      res.off('finish', release);
      res.off('close', release);
      req.off('aborted', abort);
      active--;
      decrement(mailboxes, mailbox);
      decrement(sessions, session);
      decrement(ips, ip);
    };
    const abort = () => { res.destroy(); release(); };
    const timer = setTimeout(() => { res.destroy(); release(); }, timeoutMs);
    timer.unref?.();
    res.once('finish', release);
    res.once('close', release);
    req.once('aborted', abort);
    next();
  }

  return { admit };
}

function* chunks(buffer) {
  for (let offset = 0; offset < buffer.length; offset += CHUNK_BYTES) {
    yield buffer.subarray(offset, Math.min(offset + CHUNK_BYTES, buffer.length));
  }
}

export async function sendMessageBuffer(res, value, { maxBytes = MAX_MESSAGE_SOURCE_BYTES, timeoutMs = 30000 } = {}) {
  const buffer = Buffer.isBuffer(value) ? value : Buffer.from(value);
  if (buffer.length > maxBytes) throw new MessageLimitError(413, 'This message is too large to send through webmail. Use an IMAP client to read it.');
  res.setHeader('Content-Length', buffer.length);
  const timer = setTimeout(() => res.destroy(), timeoutMs);
  timer.unref?.();
  try {
    await pipeline(Readable.from(chunks(buffer), { objectMode: false, highWaterMark: CHUNK_BYTES }), res);
  } catch (error) {
    if (!res.destroyed) throw error;
  } finally {
    clearTimeout(timer);
  }
}
