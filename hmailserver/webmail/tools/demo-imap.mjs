import { EventEmitter } from 'node:events';

const address = 'mara@juniper.example.test';
const password = 'fictional-mailbox-password';
const folders = ['INBOX', 'Sent', 'Drafts', 'Archive', 'Junk', 'Trash', 'Field notes', 'Print studio'];
const sample = [
  ['Morning field notes', 'Noah Price', 'noah@juniper.example.test', 'A short update from the north trail. The new signs are ready for review.'],
  ['Your calendar for next week', 'Iris Chen', 'iris@juniper.example.test', 'Monday: layout review. Wednesday: team check-in. Friday: final proof.'],
  ['Studio supply list', 'Oliver Reed', 'oliver@juniper.example.test', 'Paper samples, ink swatches, and the latest envelope mockups are on the shared shelf.'],
  ['Trailhead wayfinding', 'Mila Torres', 'mila@juniper.example.test', 'I adjusted the markers for the western entrance and left a copy for the team.'],
  ['Saturday market plans', 'Theo Walsh', 'theo@juniper.example.test', 'The stall map is attached to the project board. We can set up at nine.'],
  ['Re: Autumn postcard set', 'Iris Chen', 'iris@juniper.example.test', 'The color proofs look great. Let us use the warmer paper for this run.'],
  ['Workshop room booking', 'Noah Price', 'noah@juniper.example.test', 'The workshop room is reserved for Thursday afternoon. See you there.'],
  ['New brand illustrations', 'Mila Torres', 'mila@juniper.example.test', 'The latest illustration sheet is ready. I kept the lines simple and bright.'],
  ['North Loop print proof', 'Iris Chen', 'iris@juniper.example.test', 'Hi Mara,\n\nThe North Loop print proof is ready for a final look. I adjusted the headline spacing and brought the orange accent into the route markers.\n\nIf the colors look right to you, I will send the files to print on Thursday.\n\nThanks,\nIris']
];
const inbox = sample.map(([subject, name, from, body], index) => {
  const date = new Date(Date.UTC(2026, 10, 17, 14 + index, 12));
  const source = Buffer.from([
    `From: ${name} <${from}>`, `To: Mara Lane <${address}>`, `Subject: ${subject}`,
    `Date: ${date.toUTCString()}`, `Message-ID: <demo-${index + 1}@juniper.example.test>`,
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '', body, ''
  ].join('\r\n'));
  return { uid: index + 1, source, internalDate: date, flags: new Set(index >= 6 ? [] : ['\\Seen']) };
});

export class ImapFlow extends EventEmitter {
  constructor(options) { super(); this.options = options; this.mailbox = { exists: 0 }; this.folder = 'INBOX'; }
  async connect() {
    if (this.options.auth.user !== address || this.options.auth.pass !== password) throw new Error('Invalid fictional mailbox credentials');
  }
  async logout() {}
  async list() { return folders.map(path => ({ path, flags: new Set(), specialUse: null })); }
  async mailboxCreate(name) { if (!folders.includes(name)) folders.push(name); }
  async status(name) { return { unseen: name === 'INBOX' ? inbox.filter(row => !row.flags.has('\\Seen')).length : 0, uidNext: 10, uidValidity: '1' }; }
  async getMailboxLock(name) {
    this.folder = name;
    this.mailbox = { exists: name === 'INBOX' ? inbox.length : 0 };
    return { release() {} };
  }
  async fetchAll(range, query, options = {}) {
    if (this.folder !== 'INBOX') return [];
    return range.split(',').map(Number).map(id => options.uid ? inbox.find(row => row.uid === id) : inbox[id - 1]).filter(Boolean)
      .map(row => ({ uid: row.uid, flags: new Set(row.flags), internalDate: row.internalDate, source: row.source.subarray(0, query.source.maxLength) }));
  }
  async fetchOne(id, query) {
    const row = this.folder === 'INBOX' ? inbox.find(item => item.uid === Number(id)) : null;
    if (!row) return null;
    if (query.size) return { size: row.source.length };
    return { source: row.source.subarray(0, query.source.maxLength), flags: new Set(row.flags) };
  }
}
