import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, opendir, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';

const fileBytes = 4 * 1024 * 1024;
const fieldBytes = 2 * 1024 * 1024;
const fields = new Map([
  ['csrf', 64], ['mailbox', 254], ['draftUid', 20], ['forwardFolder', 255], ['forwardUid', 20],
  ['bodyText', fieldBytes], ['bodyHtml', fieldBytes], ['to', 2000], ['cc', 2000], ['bcc', 2000],
  ['subject', 300], ['keepAttachment', 10]
]);

export class ComposeUploadError extends Error {
  constructor(message = 'Message or attachments exceed the size limit.', status = 400) {
    super(message);
    this.name = 'ComposeUploadError';
    this.status = status;
  }
}

export async function pruneStaleComposeUploads(dataDir, { now = Date.now, maxAgeMs = 60 * 60 * 1000,
  maxEntries = 128, maxDeletes = 64 } = {}) {
  const root = path.join(dataDir, 'upload-temp');
  let actualRoot;
  try {
    const rootInfo = await lstat(root);
    if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error('Upload temp root is not a private directory.');
    actualRoot = await realpath(root);
  }
  catch (error) { if (error.code === 'ENOENT') return 0; throw error; }
  const directory = await opendir(root);
  let scanned = 0, deleted = 0;
  try {
    for await (const entry of directory) {
      if (++scanned > maxEntries || deleted >= maxDeletes) break;
      if (!/^request-[a-zA-Z0-9_-]+$/.test(entry.name) || !entry.isDirectory() || entry.isSymbolicLink()) continue;
      const target = path.join(root, entry.name);
      try {
        const info = await lstat(target);
        if (!info.isDirectory() || info.isSymbolicLink() || now() - info.mtimeMs < maxAgeMs) continue;
        const actualTarget = await realpath(target);
        const expected = path.join(actualRoot, entry.name);
        if (process.platform === 'win32' ? actualTarget.toLowerCase() !== expected.toLowerCase() : actualTarget !== expected) continue;
        await rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        deleted++;
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  } finally { await directory.close().catch(() => {}); }
  return deleted;
}

export function validateComposeFields(body) {
  let count = 0;
  for (const [name, input] of Object.entries(body || {})) {
    const max = fields.get(name);
    if (!max) throw new ComposeUploadError('Check the message fields.');
    const values = Array.isArray(input) ? input : [input];
    if (values.length > (name === 'keepAttachment' ? 3 : 1)) throw new ComposeUploadError('Check the message fields.');
    for (const value of values) {
      if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > max) throw new ComposeUploadError('Check the message fields.');
      count++;
    }
  }
  if (count > 14) throw new ComposeUploadError('Check the message fields.');
}

export function createComposeUpload({ dataDir, releaseAdmission = () => {}, log = console.error }) {
  const root = path.join(dataDir, 'upload-temp');
  const storage = multer.diskStorage({
    destination(req, file, callback) {
      req.uploadTempDirPromise ||= mkdir(root, { recursive: true, mode: 0o700 })
        .then(async () => {
          const info = await lstat(root);
          if (!info.isDirectory() || info.isSymbolicLink()) throw new ComposeUploadError('Upload temp storage is unavailable.', 503);
          return mkdtemp(path.join(root, 'request-'));
        });
      req.uploadTempDirPromise.then(dir => callback(null, dir), callback);
    },
    filename(req, file, callback) { callback(null, randomBytes(24).toString('hex') + '.upload'); }
  });
  const parse = multer({ storage, limits: { fileSize: fileBytes, files: 3, fields: 14,
    fieldSize: fieldBytes, fieldNameSize: 32, parts: 17, headerPairs: 32 },
  fileFilter(req, file, callback) {
    if (Buffer.byteLength(file.originalname, 'utf8') > 255 || file.mimetype.length > 128)
      return callback(new ComposeUploadError('Check the attachment name and type.'));
    callback(null, true);
  } }).array('attachments', 3);
  return function composeUpload(req, res, next) {
    let cleaned = false;
    const cleanup = async () => {
      if (cleaned) return;
      cleaned = true;
      for (const stream of req.uploadStreams || []) stream.destroy();
      if (!req.uploadTempDirPromise) return;
      try { await rm(await req.uploadTempDirPromise, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
      catch (error) { log('Could not remove compose upload temp files:', error); }
    };
    res.once('finish', () => { void cleanup(); });
    res.once('close', () => { void cleanup(); });
    parse(req, res, error => {
      if (!error || req.complete) releaseAdmission(req);
      if (res.headersSent) return;
      if (error) return next(error);
      try { validateComposeFields(req.body); }
      catch (validation) { return next(validation); }
      next();
    });
  };
}

export function uploadedAttachments(req, pathModule = path) {
  req.uploadStreams ||= [];
  return (req.files || []).map(file => {
    const stream = createReadStream(file.path);
    req.uploadStreams.push(stream);
    return { filename: pathModule.basename(file.originalname).slice(0, 180), content: stream,
      contentType: file.mimetype, size: file.size };
  });
}
