// Back up and restore the site's MEDIA (photos, scans, print files) file by
// file, outside the admin: large images don't belong in one JSON document.
// Records are backed up from the admin (Backup); this covers the rest.
//
//   Back up:  BLOB_READ_WRITE_TOKEN=… [PRIVATE_BLOB_READ_WRITE_TOKEN=…] \
//             node scripts/media-backup.mjs backup ./media-backup
//   Restore:  (tokens of the store to restore INTO) \
//             node scripts/media-backup.mjs restore ./media-backup
//
// Backup writes every file under gallery/, masters/ and prints/ (public and,
// with the private key, private) plus media-index.json with each file's size
// and SHA-256. Restore first checks EVERY file against the index and writes
// nothing if any is missing or damaged; then uploads create-only (an existing
// different file is kept and reported) and prints the new store's address, to
// pass to the admin's records restore as the photo-address rewrite.
// Never run restore with a preview's token pointed at production files, or
// the other way round: use the token of the store you mean to fill.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { list, put, head, get, BlobNotFoundError } from '@vercel/blob';

const PREFIXES = ['gallery/', 'masters/', 'prints/'];
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const privToken = () => String(process.env.PRIVATE_BLOB_READ_WRITE_TOKEN || '').trim();

async function listAll(prefix, opts = {}) {
  const out = []; let cursor;
  do { const p = await list({ prefix, limit: 1000, cursor, ...opts }); out.push(...p.blobs); cursor = p.hasMore ? p.cursor : undefined; } while (cursor);
  return out;
}
async function readPublic(b) {
  const res = await fetch(b.url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${b.pathname}: read failed (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}
async function readPrivateBytes(pathname) {
  const r = await get(pathname, { access: 'private', token: privToken() });
  if (!r || r.statusCode !== 200) throw new Error(`${pathname}: private read failed`);
  return Buffer.from(await new Response(r.stream).arrayBuffer());
}
const safeJoin = (dir, store, p) => {
  const full = path.resolve(dir, store, p);
  if (!full.startsWith(path.resolve(dir, store) + path.sep)) throw new Error(`unsafe path ${p}`);
  return full;
};

export async function backupMedia(dir) {
  const index = { version: 1, createdAt: new Date().toISOString(), files: [] };
  const stores = [['public', {}]];
  if (privToken()) stores.push(['private', { token: privToken() }]);
  for (const [store, opts] of stores) {
    for (const prefix of PREFIXES) {
      for (const b of await listAll(prefix, opts)) {
        const buf = store === 'private' ? await readPrivateBytes(b.pathname) : await readPublic(b);
        const file = safeJoin(dir, store, b.pathname);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, buf);
        if (fs.statSync(file).size !== buf.length) throw new Error(`${b.pathname}: written size differs`);
        index.files.push({ store, path: b.pathname, size: buf.length, sha256: sha(buf), from: b.url });
      }
    }
  }
  fs.writeFileSync(path.join(dir, 'media-index.json'), JSON.stringify(index, null, 2));
  return index;
}

export async function restoreMedia(dir) {
  const index = JSON.parse(fs.readFileSync(path.join(dir, 'media-index.json'), 'utf8'));
  // Preflight: every file present and intact before anything is written.
  const problems = [];
  for (const f of index.files) {
    const file = safeJoin(dir, f.store, f.path);
    if (!fs.existsSync(file)) { problems.push(`missing ${f.path}`); continue; }
    if (sha(fs.readFileSync(file)) !== f.sha256) problems.push(`damaged ${f.path}`);
    if (f.store === 'private' && !privToken()) problems.push(`${f.path} needs PRIVATE_BLOB_READ_WRITE_TOKEN`);
  }
  if (problems.length) throw new Error(`Nothing restored: ${problems.slice(0, 10).join('; ')}`);
  const results = []; let host = '';
  for (const f of index.files) {
    const buf = fs.readFileSync(safeJoin(dir, f.store, f.path));
    const opts = f.store === 'private' ? { access: 'private', token: privToken() } : { access: 'public' };
    const type = /\.png$/i.test(f.path) ? 'image/png' : /\.webp$/i.test(f.path) ? 'image/webp' : 'image/jpeg';
    let existing = null;
    try { existing = await head(f.path, f.store === 'private' ? { token: privToken() } : {}); } catch (err) { if (!(err instanceof BlobNotFoundError)) throw err; }
    if (existing) {
      const cur = f.store === 'private' ? await readPrivateBytes(f.path) : await readPublic(existing);
      results.push({ path: f.path, result: sha(cur) === f.sha256 ? 'same' : 'kept-existing' });
      if (f.store === 'public' && !host) host = existing.url.slice(0, existing.url.length - f.path.length);
      continue;
    }
    const out = await put(f.path, buf, { ...opts, addRandomSuffix: false, allowOverwrite: false, contentType: type, multipart: buf.length > 100 * 1024 * 1024 });
    if (f.store === 'public' && !host) host = out.url.slice(0, out.url.length - f.path.length);
    results.push({ path: f.path, result: 'restored' });
  }
  const oldHost = (index.files.find((f) => f.store === 'public') || {}).from;
  const fromHost = oldHost ? oldHost.slice(0, oldHost.length - index.files.find((f) => f.store === 'public').path.length) : '';
  return { results, mediaHost: fromHost && host && fromHost !== host ? { from: fromHost, to: host } : null };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [cmd, dir] = process.argv.slice(2);
  if (!['backup', 'restore'].includes(cmd) || !dir) { console.error('usage: node scripts/media-backup.mjs backup|restore <folder>'); process.exit(2); }
  fs.mkdirSync(dir, { recursive: true });
  const run = cmd === 'backup' ? backupMedia(dir) : restoreMedia(dir);
  run.then((r) => { console.log(JSON.stringify(cmd === 'backup' ? { files: r.files.length } : { counts: r.results.reduce((o, x) => ({ ...o, [x.result]: (o[x.result] || 0) + 1 }), {}), mediaHost: r.mediaHost }, null, 2)); })
    .catch((e) => { console.error(e.message || e); process.exit(1); });
}
