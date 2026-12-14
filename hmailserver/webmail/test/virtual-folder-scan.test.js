import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_VIRTUAL_FOLDERS, readUnreadCounts, scanVirtualFolder, VirtualFolderLimitError } from '../virtual-folder-scan.js';

const header = uid => Buffer.from(`From: Example <sender@example.test>\r\nSubject: Message ${uid}\r\n\r\nBody`);
function mailbox(folderCount = 1, exists = 75) {
  const calls = { status: [], search: [], metadata: [], headers: [], locks: [] };
  const client = {
    mailbox: { exists: 0, uidValidity: 1 },
    socket: { bytesRead: 0, destroy() {} },
    async status(name) { calls.status.push(name); return { unseen: 1 }; },
    async getMailboxLock(name) {
      calls.locks.push(name);
      this.folder = Number(name.slice(1));
      this.mailbox = { exists, uidValidity: 1 };
      return { release() {} };
    },
    async search(query, options) { calls.search.push({ query, options }); return []; },
    async fetchAll(range, query, options) {
      const ids = range.split(',').map(Number);
      const rows = ids.map(id => {
        const uid = options.uid ? id : this.folder * 1000 + id;
        return { uid, seq: id, flags: new Set(['\\Flagged']), internalDate: new Date(Date.UTC(2026, 0, 1 + this.folder, 0, id)),
          ...(query.source ? { source: header(uid) } : {}) };
      });
      (query.source ? calls.headers : calls.metadata).push({ folder: this.folder, ids, options });
      return rows;
    }
  };
  const folders = Array.from({ length: folderCount }, (_, index) => ({ path: `F${index}`, flags: new Set() }));
  return { client, folders, calls };
}

test('virtual views refuse too many folders before status or message work', async () => {
  const { client, folders, calls } = mailbox(MAX_VIRTUAL_FOLDERS + 1);
  await assert.rejects(scanVirtualFolder(client, folders, 'All Mail'), error =>
    error instanceof VirtualFolderLimitError && error.status === 413 && /32 folders/.test(error.message));
  assert.equal(calls.status.length, 0);
  assert.equal(calls.locks.length, 0);
});

test('All Mail uses a fixed top 75 and fetches source only for final candidates', async () => {
  const { client, folders, calls } = mailbox(8);
  const data = await scanVirtualFolder(client, folders, 'All Mail');
  assert.equal(data.count, 600);
  assert.equal(data.messages.length, 75);
  assert.equal(data.messages[0].uid, 7075);
  assert.equal(data.messages.at(-1).uid, 7001);
  assert.equal(calls.metadata.reduce((sum, call) => sum + call.ids.length, 0), 600);
  assert.equal(calls.headers.reduce((sum, call) => sum + call.ids.length, 0), 75);
  assert.ok(calls.headers.every(call => call.folder === 7));
  assert.ok(data.messages.every(row => row.envelope.subject.startsWith('Message ') && !('source' in row)));
});

test('Starred search is limited to the newest 500 sequences and rejects excess matches', async () => {
  const { client, folders, calls } = mailbox(1, 10000);
  client.search = async (query, options) => {
    calls.search.push({ query, options });
    return Array.from({ length: 501 }, (_, index) => index + 1);
  };
  await assert.rejects(scanVirtualFolder(client, folders, 'Starred'), VirtualFolderLimitError);
  assert.deepEqual(calls.search, [{ query: { flagged: true, seq: '9501:10000' }, options: { uid: false } }]);
  assert.equal(calls.metadata.length, 0);
});

test('Starred resolves bounded sequence matches to stable UIDs before header fetch', async () => {
  const { client, folders, calls } = mailbox(1, 1000);
  client.search = async (query, options) => { calls.search.push({ query, options }); return [501, 750, 1000]; };
  const data = await scanVirtualFolder(client, folders, 'Starred');
  assert.equal(data.count, 3);
  assert.deepEqual(data.messages.map(row => row.uid), [1000, 750, 501]);
  assert.deepEqual(calls.metadata[0].ids, [501, 750, 1000]);
  assert.equal(calls.metadata[0].options.uid, false);
  assert.ok(calls.headers.every(call => call.options.uid === true));
});

test('preliminary unread work is bounded and keeps the selected folder in scope', async () => {
  const { client, folders, calls } = mailbox(100);
  folders.unshift({ path: 'INBOX', flags: new Set() });
  const unread = await readUnreadCounts(client, folders, { selected: 'F99', maxStatuses: 3 });
  assert.deepEqual(calls.status, ['INBOX', 'F99', 'F0']);
  assert.equal(unread.f99, 1);
  assert.equal(Object.keys(unread).length, 3);
});

test('request-wide fetched row and wire-byte budgets fail closed', async () => {
  const rows = mailbox(1, 2);
  await assert.rejects(scanVirtualFolder(rows.client, rows.folders, 'All Mail', { maxRows: 1 }), VirtualFolderLimitError);
  assert.equal(rows.calls.headers.length, 0);
  const bytes = mailbox(1);
  bytes.client.status = async () => { bytes.client.socket.bytesRead = 300; return { unseen: 1 }; };
  await assert.rejects(scanVirtualFolder(bytes.client, bytes.folders, 'All Mail', { maxBytes: 200 }), VirtualFolderLimitError);
  assert.equal(bytes.calls.locks.length, 0);
  const commands = mailbox(1);
  await assert.rejects(scanVirtualFolder(commands.client, commands.folders, 'All Mail', { maxCommands: 1 }), VirtualFolderLimitError);
  assert.equal(commands.calls.locks.length, 0);
});

test('total scan deadline destroys the IMAP socket and returns a retryable error', async () => {
  const { client, folders } = mailbox();
  let destroyed = 0;
  let abortStatus;
  client.socket.destroy = () => { destroyed++; abortStatus(new Error('socket closed')); };
  client.status = () => new Promise((_, reject) => { abortStatus = reject; });
  await assert.rejects(scanVirtualFolder(client, folders, 'All Mail', { deadlineMs: 20 }), error =>
    error instanceof VirtualFolderLimitError && error.status === 503);
  assert.equal(destroyed, 1);
});
