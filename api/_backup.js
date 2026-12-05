// Backup and restore of the owner's records (commercial-readiness PR 5,
// rebuilt after the second independent review, 2026-12-05).
//
// WHAT A RECORDS BACKUP HOLDS: every encrypted record file of THIS
// installation and THIS environment (vault/…: business records, receipts,
// settings and connection keys, helpers, two-step sign-in, sale claims, gift
// ledgers, download counts, current-scan references) exactly as stored and
// still encrypted, plus the listings file. Signed with an HMAC derived from
// STUDIO_DATA_KEY, so a restore can prove it came from this site. Photos and
// scans are NOT in it: they are backed up file by file with
// scripts/media-backup.mjs (docs/INSTALL.md), because large images don't
// belong in one JSON document.
//
// CONSISTENCY: each file carries its version (ETag). After copying, the admin
// asks backup-verify whether anything changed meanwhile and re-copies until
// a pass finds nothing changed, so a backup taken during a sale is consistent.
//
// RESTORE IS STAGED, all checked before any live write:
//   1. restore-begin: the backup's index is checked (version, signature,
//      installation and environment, allowed paths, duplicates, sizes) and a
//      plan saved. Nothing live is touched.
//   2. restore-stage (one file per request): checksum, then CONTENT: a record
//      file must open with this site's keys (AES-GCM authenticates it), be a
//      JSON object and belong at its path; the listings must parse. Staged
//      under restore-staging/<id>/, never at the live path.
//   3. restore-commit: only when EVERY planned file is staged and valid.
//      Written in a safe order (records; then sale claims, gift ledgers and
//      download counts; then settings and helpers; two-step sign-in last),
//      create-only: an existing different file is kept unless the owner lists
//      it in `replace` AND re-types the password, and even then the current
//      copy is saved under restore-replaced/<id>/ first. Two-step sign-in is
//      only replaced if named, so a fresh install's owner (who had to set up
//      two-step to sign in) can't be locked out. Resumable: run it again and
//      it continues where it stopped.
// Transient state (sign-in counters, leases, rate limits, checkout holds,
// restore plans) is never backed up or restored.
import crypto from 'node:crypto';
import { head, list, put, del, BlobNotFoundError } from '@vercel/blob';
import { MANIFEST_PATH, normalize } from './_manifest.js';
import { fetchExact } from './_blobread.js';
import { knownSealTags, openSealedBytes, sealMac, sealMacMatches, updateSealed, readSealed } from './_sealed.js';
import { installationId, envName } from './_install.js';
import { mediaPath, assertWritable, isPreview } from './_media.js';
import { restoreMaintenance } from './_maintenance.js';

export const BACKUP_VERSION = 2;
const MAX_FILE = Math.floor(2.8 * 1024 * 1024); // base64 adds a third: inside the 4 MB records limit
const MAX_FILES = 5000;
const SEALED = /^vault\/([0-9a-f]{40})(?:-([\w-]{1,120}))?\.bin$/;
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const userErr = (msg, extra = {}) => Object.assign(new Error(msg), { userFacing: true, ...extra });

const rawName = (path) => { const m = SEALED.exec(path); return m ? (m[2] || '') : null; };
const isPreviewFile = (path) => /(^|-)preview$/.test(rawName(path) || '');
// The record name inside a sealed path ('' = business records), without the
// environment suffix.
const recordName = (path) => String(rawName(path) || '').replace(/(^|-)preview$/, '');
const TRANSIENT = /^(signin-attempts|signin-known|once-.*|rate-.*|hold-.*|restore-.*)$/;
function phaseOf(path) {
  if (path === MANIFEST_PATH) return 1;
  const n = recordName(path);
  if (n === 'twofactor') return 4;
  if (n === 'settings' || n === 'helpers') return 3;
  if (/^(sale|giftledger|dl)-/.test(n)) return 2;
  return 1;
}

/** Is this a path a backup of THIS environment may hold? */
export function backupPath(p) {
  if (typeof p !== 'string') return false;
  if (p === MANIFEST_PATH) return true;
  const match = SEALED.exec(p);
  if (!match) return false;
  // Do not enumerate or export another installation's encrypted records,
  // even when its storage happens to share this environment's namespace.
  const tags = knownSealTags();
  if (![tags.current, ...tags.older].includes(match[1])) return false;
  if (isPreviewFile(p) !== isPreview()) return false;
  return !TRANSIENT.test(recordName(p));
}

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

async function currentFiles() {
  const files = [];
  for (const b of await listAll('vault/')) {
    if (!backupPath(b.pathname)) continue;
    const h = await head(b.pathname);
    files.push({ path: b.pathname, size: h.size, etag: h.etag });
  }
  try {
    const m = await head(MANIFEST_PATH);
    files.push({ path: MANIFEST_PATH, size: m.size, etag: m.etag });
  } catch (err) {
    if (!(err instanceof BlobNotFoundError)) throw err;
  }
  return files;
}

/** What a backup made now would contain, with each file's version. */
export async function backupIndex() {
  const files = await currentFiles();
  const media = {};
  for (const prefix of ['gallery/', 'masters/', 'prints/']) {
    const blobs = await listAll(mediaPath(prefix)).catch(() => []);
    media[prefix] = { files: blobs.length, bytes: blobs.reduce((t, b) => t + (b.size || 0), 0) };
  }
  return {
    version: BACKUP_VERSION, createdAt: new Date().toISOString(),
    installation: await installationId(), env: envName(),
    keyTag: knownSealTags().current.slice(0, 8), files, media,
  };
}

/** One file's exact bytes (base64), checksum and version. */
export async function backupFile(path) {
  if (!backupPath(path)) throw userErr('Not a file a backup holds.');
  const meta = await head(path);
  if (meta.size > MAX_FILE) throw userErr(`${path} is larger than a backup can carry in one piece.`);
  const res = await fetchExact(meta);
  if (!res.ok) throw new Error(`Could not read ${path} (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  return { path, data: buf.toString('base64'), sha256: sha(buf), size: buf.length, etag: meta.etag };
}

/** Which files changed (or appeared, or went) since the copies were taken. */
export async function backupVerify(copied) {
  const had = new Map((copied || []).map((f) => [String(f.path), String(f.etag || '')]));
  const now = await currentFiles();
  const changed = now.filter((f) => had.has(f.path) && had.get(f.path) !== String(f.etag)).map((f) => f.path);
  const added = now.filter((f) => !had.has(f.path)).map((f) => f.path);
  const removed = [...had.keys()].filter((p) => !now.some((f) => f.path === p));
  return { consistent: !changed.length && !added.length && !removed.length, changed, added, removed };
}

/** The text the backup's signature covers. */
export function macText(b) {
  const files = [...(b.files || [])].map((f) => `${f.path}:${f.sha256}:${f.size}`).sort();
  return JSON.stringify([b.version, b.installation, b.env, files]);
}
/** Sign a finished backup's file list (the admin calls this last). */
export async function backupSign(files) {
  const b = { version: BACKUP_VERSION, installation: await installationId(), env: envName(), files: files || [] };
  return { version: b.version, installation: b.installation, env: b.env, mac: sealMac(macText(b)) };
}

const planName = (id) => `restore-${id}`;
const cleanId = (id) => String(id || '').replace(/[^\w]/g, '').slice(0, 40);
const stagePath = (id, path) => mediaPath(`restore-staging/${id}/${path}`);

/**
 * Step 1: check the backup's index and save a plan. Nothing live is touched.
 * A brand-new site (no business records yet) may take a backup from its
 * previous installation id, unless INSTALLATION_ID pins a different one.
 */
export async function restoreBegin(index) {
  const b = index || {};
  const problems = [];
  if (b.version !== BACKUP_VERSION) problems.push(`backup version ${b.version} (this site reads version ${BACKUP_VERSION})`);
  const files = Array.isArray(b.files) ? b.files : [];
  if (!files.length) problems.push('no files');
  if (files.length > MAX_FILES) problems.push('too many files');
  const seen = new Set();
  for (const f of files) {
    if (!backupPath(f.path)) problems.push(`not allowed here: ${String(f.path).slice(0, 120)}`);
    if (seen.has(f.path)) problems.push(`listed twice: ${f.path}`);
    seen.add(f.path);
    if (!/^[0-9a-f]{64}$/.test(String(f.sha256))) problems.push(`no checksum: ${f.path}`);
    if (!(f.size > 0) || f.size > MAX_FILE) problems.push(`bad size: ${f.path}`);
  }
  if (b.env !== envName()) problems.push(`made on ${b.env}, this is ${envName()}`);
  if (!sealMacMatches(macText(b), b.mac)) problems.push('its signature doesn’t match this site’s keys (made elsewhere, altered, or under a different STUDIO_DATA_KEY)');
  const fresh = !(await readSealed(''));
  const mine = await installationId();
  const pinned = String(process.env.INSTALLATION_ID || '').trim();
  if (b.installation !== mine && (!fresh || (pinned && pinned !== b.installation))) problems.push(`from another installation (${b.installation}); this site is ${mine}`);
  if (problems.length) throw userErr(`This backup can’t be restored here: ${problems.slice(0, 8).join('; ')}. Nothing was changed.`, { problems });
  const id = crypto.randomBytes(9).toString('hex');
  await updateSealed(planName(id), () => ({ id, at: Date.now(), files: files.map((f) => ({ path: f.path, sha256: f.sha256, size: f.size })), staged: [], done: [], installation: b.installation, fresh }));
  return { restoreId: id, files: files.length, fresh };
}

function validateContent(path, buf) {
  if (path === MANIFEST_PATH) {
    let parsed;
    try { parsed = JSON.parse(buf.toString('utf8')); } catch { throw userErr(`${path}: not valid listings.`); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw userErr(`${path}: not valid listings.`);
    normalize(parsed);
    return;
  }
  let opened;
  try { opened = openSealedBytes(buf); } catch { throw userErr(`${path}: can’t be opened with this site’s keys (or was altered).`); }
  if (!opened.data || typeof opened.data !== 'object') throw userErr(`${path}: not a valid record.`);
  if (opened.tag !== (SEALED.exec(path) || [])[1]) throw userErr(`${path}: its contents don’t belong at this path.`);
}

/** Step 2: stage one file after checking its checksum and contents. */
export async function restoreStage(restoreId, { path, data, sha256 }) {
  const plan = await readSealed(planName(cleanId(restoreId)));
  if (!plan) throw userErr('That restore wasn’t started (or has finished).');
  const want = plan.files.find((f) => f.path === path);
  if (!want) throw userErr(`${path} isn’t in this backup’s index.`);
  const buf = Buffer.from(String(data || ''), 'base64');
  if (sha(buf) !== want.sha256 || sha256 !== want.sha256 || buf.length !== want.size) throw userErr(`${path}: damaged (checksum mismatch). Nothing was written.`);
  validateContent(path, buf);
  const sp = stagePath(plan.id, path);
  assertWritable(sp);
  try {
    await put(sp, buf, { access: 'public', addRandomSuffix: false, allowOverwrite: false, contentType: 'application/octet-stream' });
  } catch (err) {
    if (!/exist/i.test(String((err && err.message) || ''))) throw err;
  }
  await updateSealed(planName(plan.id), (cur) => (cur.staged.includes(path) ? undefined : { ...cur, staged: [...cur.staged, path] }));
  return { path, staged: true };
}

async function bytesAt(path) {
  let meta;
  try { meta = await head(path); } catch (err) {
    if (err instanceof BlobNotFoundError) return null;
    throw err;
  }
  const res = await fetchExact(meta);
  if (!res.ok) throw new Error(`read failed (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Step 3: write the staged files to their live paths in the safe order,
 * create-only unless listed in `replace` with allowReplace (the password was
 * re-typed). Resumable. `mediaHost` {from, to} rewrites photo addresses in
 * the listings when the media were restored into a new store.
 */
export async function restoreCommit(restoreId, { replace = [], allowReplace = false, mediaHost = null } = {}) {
  if (!restoreMaintenance()) throw userErr('Set RESTORE_MAINTENANCE=1, redeploy, and drain all outstanding writers before committing a restore. Nothing was changed.');
  const plan = await readSealed(planName(cleanId(restoreId)));
  if (!plan) throw userErr('That restore wasn’t started (or has finished).');
  const missing = plan.files.filter((f) => !plan.staged.includes(f.path));
  if (missing.length) throw userErr(`${missing.length} file(s) aren’t staged yet, so nothing was written. Stage them all first.`);
  if (replace.length && !allowReplace) throw userErr('Replacing records needs your password typed again.');
  // Recheck every pending staged object before the first live write. On a
  // resumed commit, already-applied files need not still be staged.
  for (const f of plan.files) {
    const retryKept = (plan.kept || []).includes(f.path) && allowReplace && replace.includes(f.path);
    if (plan.done.includes(f.path) && !retryKept) continue;
    const buf = await bytesAt(stagePath(plan.id, f.path));
    if (!buf || buf.length !== f.size || sha(buf) !== f.sha256) throw userErr(`${f.path}: the staged copy is missing or changed; stage it again. No additional live files were written.`);
    validateContent(f.path, buf);
  }
  const results = [];
  const ordered = [...plan.files].sort((a, b) => phaseOf(a.path) - phaseOf(b.path));
  for (const f of ordered) {
    const kept = (plan.kept || []).includes(f.path);
    if (plan.done.includes(f.path) && !(kept && allowReplace && replace.includes(f.path))) { results.push({ path: f.path, result: kept ? 'kept-existing' : 'done-before', phase: phaseOf(f.path) }); continue; }
    let buf = await bytesAt(stagePath(plan.id, f.path));
    if (!buf || sha(buf) !== f.sha256) throw userErr(`${f.path}: the staged copy is missing or changed; stage it again. Files before it are restored.`);
    if (f.path === MANIFEST_PATH && mediaHost && mediaHost.from && mediaHost.to) {
      buf = Buffer.from(buf.toString('utf8').split(String(mediaHost.from)).join(String(mediaHost.to)));
    }
    assertWritable(f.path);
    const live = await bytesAt(f.path);
    const type = f.path.endsWith('.json') ? 'application/json' : 'application/octet-stream';
    let result;
    if (!live) {
      try {
        await put(f.path, buf, { access: 'public', addRandomSuffix: false, allowOverwrite: false, cacheControlMaxAge: 60, contentType: type });
        result = 'restored';
      } catch (err) {
        if (!/exist/i.test(String((err && err.message) || ''))) throw err;
        result = 'kept-existing';
      }
    } else if (sha(live) === sha(buf)) {
      result = 'same';
    } else if (allowReplace && replace.includes(f.path)) {
      await put(mediaPath(`restore-replaced/${plan.id}/${f.path}`), live, { access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/octet-stream' });
      await put(f.path, buf, { access: 'public', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 60, contentType: type });
      result = 'replaced';
    } else {
      result = 'kept-existing';
    }
    results.push({ path: f.path, result, phase: phaseOf(f.path) });
    await updateSealed(planName(plan.id), (cur) => {
      const done = cur.done.includes(f.path) ? cur.done : [...cur.done, f.path];
      const keptNow = result === 'kept-existing';
      const k = (cur.kept || []).filter((p) => p !== f.path).concat(keptNow ? [f.path] : []);
      return { ...cur, done, kept: k };
    });
  }
  const conflicts = results.filter((r) => r.result === 'kept-existing').map((r) => r.path);
  // The staged copies stay while the owner may still choose to replace.
  if (!conflicts.length) {
    try {
      const staged = await listAll(mediaPath(`restore-staging/${plan.id}/`));
      if (staged.length) { assertWritable(staged.map((b) => b.pathname)); await del(staged.map((b) => b.url)); }
    } catch { /* harmless leftovers */ }
  }
  return { results, conflicts };
}
