// Backup and restore of the owner's records (commercial-readiness PR 5).
//
// What a backup holds: every encrypted record file (vault/…: business
// records, receipts, settings and connection keys, helpers, two-step
// sign-in, sale claims, gift ledgers, download counts) exactly as stored,
// still encrypted, plus the public listings file. It is useless without the
// STUDIO_DATA_KEY it was made under, and restoring needs that same key.
// Not included: photo and scan FILES themselves (they stay in Blob storage;
// the listings point at them). The backup lists them so you can see what a
// full disaster recovery would also need.
//
// Restore never overwrites: each file is created only if nothing is at its
// path (allowOverwrite: false). Restoring onto a site that already has the
// file keeps the site's copy and reports it. So a restore can't erase
// newer records, and running it twice is harmless.
//
// Files move one at a time (each well under Vercel's 4.5 MB request limit;
// the biggest is the records file, about 2.5 MB at the 10,000-expense limit),
// each with a SHA-256 checked on both ends.
import crypto from 'node:crypto';
import { head, list, put, BlobNotFoundError } from '@vercel/blob';
import { MANIFEST_PATH } from './_manifest.js';
import { fetchExact } from './_blobread.js';
import { knownSealTags } from './_sealed.js';

export const BACKUP_VERSION = 1;
// Base64 adds a third: 2.8 MB becomes ~3.8 MB, inside the 4 MB records limit.
const MAX_FILE = Math.floor(2.8 * 1024 * 1024);
const SEALED = /^vault\/([0-9a-f]{40})(-[\w-]{1,120})?\.bin$/;
export const backupPath = (p) => typeof p === 'string' && (SEALED.test(p) || p === MANIFEST_PATH);
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function listAll(prefix) {
  const out = [];
  let cursor;
  do {
    const page = await list({ prefix, limit: 1000, cursor });
    out.push(...page.blobs);
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return out;
}

/** What a backup made now would contain. */
export async function backupIndex() {
  const files = [];
  for (const b of await listAll('vault/')) {
    if (backupPath(b.pathname)) files.push({ path: b.pathname, size: b.size });
  }
  try {
    const m = await head(MANIFEST_PATH);
    files.push({ path: MANIFEST_PATH, size: m.size });
  } catch (err) {
    if (!(err instanceof BlobNotFoundError)) throw err;
  }
  const media = {};
  for (const prefix of ['gallery/', 'masters/', 'prints/', 'downloads/']) {
    const blobs = await listAll(prefix).catch(() => []);
    media[prefix] = { files: blobs.length, bytes: blobs.reduce((t, b) => t + (b.size || 0), 0) };
  }
  return { version: BACKUP_VERSION, createdAt: new Date().toISOString(), files, media, keyTag: knownSealTags().current.slice(0, 8) };
}

/** One file's exact bytes (base64) and checksum. */
export async function backupFile(path) {
  if (!backupPath(path)) throw Object.assign(new Error('Not a file a backup holds.'), { userFacing: true });
  const meta = await head(path);
  if (meta.size > MAX_FILE) throw Object.assign(new Error(`${path} is larger than a backup can carry in one piece.`), { userFacing: true });
  const res = await fetchExact(meta);
  if (!res.ok) throw new Error(`Could not read ${path} (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  return { path, data: buf.toString('base64'), sha256: sha(buf), size: buf.length };
}

/**
 * Put one file back. Create-only: an existing file at that path is kept.
 * Returns { path, result: 'restored' | 'same' | 'kept-existing' }.
 */
export async function restoreFile({ path, data, sha256 }) {
  if (!backupPath(path)) throw Object.assign(new Error('Not a file a backup holds.'), { userFacing: true });
  const buf = Buffer.from(String(data || ''), 'base64');
  if (!buf.length || buf.length > MAX_FILE) throw Object.assign(new Error(`${path}: empty or too large.`), { userFacing: true });
  if (sha(buf) !== sha256) throw Object.assign(new Error(`${path}: the file is damaged (checksum mismatch). Nothing was written.`), { userFacing: true });
  try {
    await put(path, buf, {
      access: 'public', addRandomSuffix: false, allowOverwrite: false, cacheControlMaxAge: 60,
      contentType: path.endsWith('.json') ? 'application/json' : 'application/octet-stream',
    });
    return { path, result: 'restored' };
  } catch (err) {
    if (!/exist/i.test(String((err && err.message) || ''))) throw err;
    const cur = await backupFile(path).catch(() => null);
    return { path, result: cur && cur.sha256 === sha256 ? 'same' : 'kept-existing' };
  }
}

/** After a restore: can this site's key open the restored record files? */
export function keyCheck(paths) {
  const { current, older } = knownSealTags();
  const tags = new Set((paths || []).map((p) => (SEALED.exec(p) || [])[1]).filter(Boolean));
  const unreadable = [...tags].filter((t) => t !== current && !older.includes(t));
  return { ok: unreadable.length === 0, unreadableKeys: unreadable.length };
}
