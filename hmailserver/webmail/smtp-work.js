export class SmtpBusyError extends Error {
  constructor() {
    super('Webmail is busy sending mail. Try again shortly.');
    this.name = 'SmtpBusyError';
    this.status = 503;
  }
}

export class SmtpTimeoutError extends Error {
  constructor() {
    super('Mail delivery timed out. Its status is unknown; check before sending again.');
    this.name = 'SmtpTimeoutError';
    this.status = 503;
  }
}

export function createSmtpAdmission({ maxActive = 4, maxPerMailbox = 1 } = {}) {
  let active = 0;
  const perMailbox = new Map();
  async function run(address, task) {
    const mailbox = String(address || '').toLowerCase();
    const count = perMailbox.get(mailbox) || 0;
    if (active >= maxActive || count >= maxPerMailbox) throw new SmtpBusyError();
    active++;
    perMailbox.set(mailbox, count + 1);
    try { return await task(); }
    finally {
      active--;
      const remaining = (perMailbox.get(mailbox) || 1) - 1;
      if (remaining) perMailbox.set(mailbox, remaining);
      else perMailbox.delete(mailbox);
    }
  }
  return { run };
}

export const smtpAdmission = createSmtpAdmission();

export const SMTP_TIMEOUTS = Object.freeze({ connectionTimeout: 10000, greetingTimeout: 10000,
  socketTimeout: 30000, dnsTimeout: 10000 });
export const SMTP_TOTAL_TIMEOUT_MS = 90000;

export async function sendSmtpWithDeadline(transport, message, timeoutMs = SMTP_TOTAL_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try { return await transport.sendMail({ ...message, signal: controller.signal }); }
  catch (error) {
    if (controller.signal.aborted) throw new SmtpTimeoutError();
    throw error;
  }
  finally { clearTimeout(timer); transport.close(); }
}
