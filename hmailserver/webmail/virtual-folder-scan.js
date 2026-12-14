import { budgetEnvelopeRows, fetchBoundedEnvelopeRows } from './envelope-budget.js';

export const MAX_VIRTUAL_FOLDERS = 32;
export const MAX_UNREAD_STATUSES = 40;
export const MAX_STARRED_SEARCH_WINDOW = 500;
export const MAX_VIRTUAL_COMMANDS = 256;
export const MAX_VIRTUAL_SEARCH_IDS = 4000;
export const MAX_VIRTUAL_FETCH_ROWS = 2500;
export const MAX_VIRTUAL_BYTES = 4 * 1024 * 1024;
export const VIRTUAL_SCAN_DEADLINE_MS = 20 * 1000;
const MAX_FOLDER_ROWS = 75;

export class VirtualFolderLimitError extends Error {
  constructor(message, status = 413) {
    super(message);
    this.name = 'VirtualFolderLimitError';
    this.status = status;
  }
}

function budgetFor(client, { now = Date.now, deadlineMs = VIRTUAL_SCAN_DEADLINE_MS,
  maxCommands = MAX_VIRTUAL_COMMANDS, maxRows = MAX_VIRTUAL_FETCH_ROWS,
  maxSearchIds = MAX_VIRTUAL_SEARCH_IDS, maxBytes = MAX_VIRTUAL_BYTES } = {}) {
  const deadline = now() + deadlineMs;
  const initialBytes = Number(client.socket?.bytesRead);
  let commands = 0, rows = 0, searchIds = 0, estimatedBytes = 0;
  const exceeded = () => new VirtualFolderLimitError('This mail view reached its scan limit. Narrow your folders or try again shortly.');
  const timedOut = () => new VirtualFolderLimitError('This mail view took too long to scan. Try again shortly.', 503);
  async function run(task, kind = '') {
    if (++commands > maxCommands) throw exceeded();
    const remaining = deadline - now();
    if (remaining <= 0) throw timedOut();
    let timer;
    let expired = false;
    try {
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          expired = true;
          client.socket?.destroy?.();
          reject(timedOut());
        }, remaining);
      });
      const value = await Promise.race([Promise.resolve().then(task), timeout]);
      if (kind === 'search') {
        if (!Array.isArray(value)) throw exceeded();
        searchIds += value.length;
        estimatedBytes += value.length * 8;
      } else if (kind === 'fetch') {
        if (!Array.isArray(value)) throw exceeded();
        rows += value.length;
        estimatedBytes += value.reduce((size, row) => size + (Buffer.isBuffer(row?.source) ? row.source.length : 0) + 128, 0);
      } else estimatedBytes += 128;
      const wireBytes = Number(client.socket?.bytesRead) - initialBytes;
      if (rows > maxRows || searchIds > maxSearchIds || estimatedBytes > maxBytes ||
          (Number.isFinite(wireBytes) && wireBytes > maxBytes)) throw exceeded();
      return value;
    } catch (error) {
      if (expired) throw timedOut();
      throw error;
    } finally { clearTimeout(timer); }
  }
  return { run };
}

export async function readUnreadCounts(client, folders, { selected = '', maxStatuses = MAX_UNREAD_STATUSES, run = task => task() } = {}) {
  const priority = new Set(['inbox', 'sent', 'drafts', 'archive', 'junk', 'trash', String(selected).toLowerCase()]);
  const ordered = [...folders.filter(entry => priority.has(entry.path.toLowerCase())),
    ...folders.filter(entry => !priority.has(entry.path.toLowerCase()))].slice(0, maxStatuses);
  const unread = {};
  for (const entry of ordered) {
    try { unread[entry.path.toLowerCase()] = (await run(() => client.status(entry.path, { unseen: true }))).unseen || 0; }
    catch (error) {
      if (error instanceof VirtualFolderLimitError) throw error;
      unread[entry.path.toLowerCase()] = 0;
    }
  }
  return unread;
}

function insertRecent(top, value) {
  const index = top.findIndex(row => value.stamp > row.stamp ||
    (value.stamp === row.stamp && value.uid > row.uid));
  if (index < 0) {
    if (top.length < MAX_FOLDER_ROWS) top.push(value);
  } else top.splice(index, 0, value);
  if (top.length > MAX_FOLDER_ROWS) top.pop();
}

export async function scanVirtualFolder(client, folders, folder, options = {}) {
  if (folder !== 'All Mail' && folder !== 'Starred') throw new Error('Invalid virtual folder');
  const entries = folders.filter(entry => !['junk', 'trash'].includes(entry.path.toLowerCase()) &&
    (folder === 'Starred' || entry.path.toLowerCase() !== 'drafts'));
  if (entries.length > MAX_VIRTUAL_FOLDERS) throw new VirtualFolderLimitError(`This view can scan up to ${MAX_VIRTUAL_FOLDERS} folders. Remove unused folders to continue.`);
  const budget = budgetFor(client, options);
  const unread = await readUnreadCounts(client, folders, { selected: folder, run: budget.run });
  const top = [];
  let count = 0;
  for (const entry of entries) {
    const lock = await budget.run(() => client.getMailboxLock(entry.path, { readOnly: true }));
    try {
      const exists = client.mailbox?.exists;
      if (!Number.isSafeInteger(exists) || exists < 0) throw new VirtualFolderLimitError('The mail server returned an invalid folder size.');
      if (!exists) continue;
      let ids;
      if (folder === 'Starred') {
        const first = Math.max(1, exists - MAX_STARRED_SEARCH_WINDOW + 1);
        ids = await budget.run(() => client.search({ flagged: true, seq: `${first}:${exists}` }, { uid: false }), 'search');
        if (ids.length > MAX_STARRED_SEARCH_WINDOW || ids.some(id => !Number.isSafeInteger(id) || id < 1)) throw new VirtualFolderLimitError('The mail server returned too many starred matches.');
        count = Math.min(Number.MAX_SAFE_INTEGER, count + ids.length);
        ids = ids.sort((a, b) => a - b).slice(-MAX_FOLDER_ROWS);
      } else {
        count = Math.min(Number.MAX_SAFE_INTEGER, count + exists);
        ids = Array.from({ length: Math.min(MAX_FOLDER_ROWS, exists) }, (_, index) => Math.max(1, exists - MAX_FOLDER_ROWS + 1) + index);
      }
      if (!ids.length) continue;
      const metadata = await budget.run(() => client.fetchAll(ids.join(','),
        { uid: true, flags: true, internalDate: true }, { uid: false }), 'fetch');
      if (metadata.length > ids.length) throw new VirtualFolderLimitError('The mail server returned too many message rows.');
      const requested = folder === 'Starred' ? new Set(ids) : null;
      for (const row of metadata) {
        if (!Number.isSafeInteger(row.uid) || row.uid < 1 ||
            (requested && !requested.has(row.seq)) ||
            (folder === 'Starred' && !row.flags?.has('\\Flagged'))) continue;
        const stamp = new Date(row.internalDate || 0).getTime();
        insertRecent(top, { uid: row.uid, stamp: Number.isFinite(stamp) ? stamp : 0,
          folder: entry.path, uidValidity: client.mailbox?.uidValidity });
      }
    } finally { lock.release(); }
  }
  const byFolder = new Map();
  for (const row of top) {
    if (!byFolder.has(row.folder)) byFolder.set(row.folder, []);
    byFolder.get(row.folder).push(row);
  }
  const messages = [];
  for (const [name, selected] of byFolder) {
    const lock = await budget.run(() => client.getMailboxLock(name, { readOnly: true }));
    try {
      if (selected[0].uidValidity !== undefined && client.mailbox?.uidValidity !== selected[0].uidValidity)
        throw new VirtualFolderLimitError('This folder changed while scanning. Refresh the view.', 503);
      const ids = selected.map(row => row.uid);
      const fetchClient = { fetchAll: (...args) => budget.run(() => client.fetchAll(...args), 'fetch') };
      const rows = await fetchBoundedEnvelopeRows(fetchClient, ids, { uid: true, sourceFolder: name });
      const requested = new Set(ids);
      messages.push(...rows.filter(row => requested.has(row.uid)));
    } finally { lock.release(); }
  }
  messages.sort((a, b) => new Date(b.internalDate || 0) - new Date(a.internalDate || 0));
  return { folders, count, unread, messages: budgetEnvelopeRows(messages.slice(0, MAX_FOLDER_ROWS)) };
}
