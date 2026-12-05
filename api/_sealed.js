// Small encrypted files in the (public) Blob store, for data that must stay
// private: the business records and the Connections settings (API keys).
// AES-256-GCM under a key only the server has:
//   STUDIO_DATA_KEY if set in Vercel, otherwise the ADMIN_PASSWORD.
// The file address is derived from the key too, so it can't be guessed. If
// STUDIO_DATA_KEY is added later, files saved under the admin password are
// moved over the first time they're read.
import crypto from 'node:crypto';
import { fetchExact } from './_blobread.js';
import { head, put, BlobNotFoundError, BlobPreconditionFailedError } from '@vercel/blob';
import { IS_PREVIEW } from './_manifest.js';

const env = (k) => (process.env[k] || '').trim();
function secret() { return env('STUDIO_DATA_KEY') || env('ADMIN_PASSWORD'); }

// Keys files may still be locked with, newest first, tried when a file isn't
// found under the current key; a file found is moved under the current key
// (create-only) the first time it's read:
//   STUDIO_DATA_KEY_PREVIOUS — the data key before a rotation;
//   ADMIN_PASSWORD_PREVIOUS  — on an older install without a data key, the
//                              password before it was changed (otherwise
//                              changing the password locks the records away);
//   ADMIN_PASSWORD           — records saved before STUDIO_DATA_KEY was added.
// See docs/KEYS.md for backup, recovery and rotation.
function olderSecrets() {
  const cur = secret();
  const out = [];
  [env('STUDIO_DATA_KEY_PREVIOUS'), env('ADMIN_PASSWORD_PREVIOUS'), env('ADMIN_PASSWORD')].forEach((x) => {
    if (x && x !== cur && !out.includes(x)) out.push(x);
  });
  return out;
}

// scrypt is slow on purpose; derive each secret's key once per instance.
const derived = new Map();
function deriveKey(s) {
  if (!derived.has(s)) derived.set(s, crypto.scryptSync(s, 'studio-vault-v1', 32));
  return derived.get(s);
}
export function sealKeySource() { return env('STUDIO_DATA_KEY') ? 'data key' : (env('ADMIN_PASSWORD') ? 'admin password' : ''); }

// name '' is the business-records file (its original address).
/** The 40-character path tag a secret's files carry (vault/<tag>-name.bin). */
export function sealTag(s) { return crypto.createHash('sha256').update(`path:${s}`).digest('hex').slice(0, 40); }
/**
 * Open a sealed file's bytes with the current key or any older one still
 * configured. Returns { data, tag } or throws (kind 'undecryptable'). The
 * AES-GCM tag makes this an authenticity check too: only a file sealed with
 * one of this site's keys opens.
 */
export function openSealedBytes(buf) {
  for (const s of [secret(), ...olderSecrets()].filter(Boolean)) {
    try { return { data: decrypt(buf, deriveKey(s)), tag: sealTag(s) }; } catch { /* next key */ }
  }
  throw Object.assign(new Error('This file can’t be opened with this site’s keys.'), { kind: 'undecryptable' });
}
/** An HMAC with a key derived from the data key: proves a backup index came from this site. */
export function sealMac(text) {
  return crypto.createHmac('sha256', deriveKey(`${secret()}:backup-mac`)).update(text).digest('hex');
}
export function sealMacMatches(text, mac) {
  for (const s of [secret(), ...olderSecrets()].filter(Boolean)) {
    const want = crypto.createHmac('sha256', deriveKey(`${s}:backup-mac`)).update(text).digest('hex');
    if (typeof mac === 'string' && mac.length === want.length && crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(want))) return true;
  }
  return false;
}

/** Tags of the current secret and every older one still configured. */
export function knownSealTags() {
  const cur = secret();
  return { current: cur ? sealTag(cur) : '', older: olderSecrets().map(sealTag) };
}

function keyAndPath(name, s = secret()) {
  if (!s) throw new Error('No STUDIO_DATA_KEY or ADMIN_PASSWORD is set.');
  const key = deriveKey(s);
  const tag = crypto.createHash('sha256').update(`path:${s}`).digest('hex').slice(0, 40);
  return { key, path: `vault/${tag}${name ? `-${name}` : ''}${IS_PREVIEW ? '-preview' : ''}.bin` };
}

function encrypt(obj, key) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([Buffer.from('CCV1'), iv, c.getAuthTag(), data]);
}
function decrypt(buf, key) {
  if (buf.subarray(0, 4).toString() !== 'CCV1') throw new Error('Not a sealed file');
  const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(4, 16));
  d.setAuthTag(buf.subarray(16, 32));
  return JSON.parse(Buffer.concat([d.update(buf.subarray(32)), d.final()]).toString('utf8'));
}

// Storage failures are typed, never mistaken for "nothing saved":
//   kind 'permission'    the store refused (bad/expired token, 401/403)
//   kind 'unavailable'   anything transient (5xx, network)
//   kind 'undecryptable' a file IS there but this key can't open it
//   kind 'unverified'    its version couldn't be proven (_blobread.js)
// Only a confirmed "not found" reads as null.
function storageError(err, status) {
  const msg = String((err && err.message) || err || '');
  const st = status || (err && (err.status || err.statusCode));
  const kind = st === 401 || st === 403 || /access denied|forbidden|token/i.test(msg) ? 'permission' : 'unavailable';
  const e = new Error(kind === 'permission'
    ? 'Storage refused access to saved data (check the Blob token). Nothing was changed.'
    : `Could not read saved data (${status || msg || 'storage error'}). Nothing was changed; try again.`);
  e.kind = kind;
  return e;
}
function undecryptable() {
  const e = new Error('Saved data can’t be unlocked with the current key. Was STUDIO_DATA_KEY or the admin password changed? Nothing was changed.');
  e.kind = 'undecryptable';
  return e;
}

// The saved object and the version (ETag) it is, from ONE head(): the
// content is checked to be that very version (_blobread.js), so a cached
// older copy can never pass as current. null only when nothing is saved.
async function readVersion({ key, path }) {
  for (let i = 0; i < 3; i += 1) {
    let meta;
    try { meta = await head(path); } catch (err) {
      if (err instanceof BlobNotFoundError) return null;
      throw storageError(err);
    }
    let res;
    try { res = await fetchExact(meta); } catch (err) {
      if (err.stale) continue; // changed while being read: read again
      if (err.unverified) throw err;
      throw storageError(err);
    }
    // head() just found it, so a 404 now is not "nothing saved": it changed
    // (or the CDN disagrees) mid-read. Read again; never treat it as absent.
    if (res.status === 404) continue;
    if (!res.ok) throw storageError(null, res.status);
    let buf;
    try { buf = Buffer.from(await res.arrayBuffer()); } catch (err) { throw storageError(err); }
    try {
      return { data: decrypt(buf, key), etag: meta.etag };
    } catch {
      throw undecryptable();
    }
  }
  const e = new Error('Could not read saved data (it kept changing while being read). Nothing was changed; try again.');
  e.kind = 'unavailable';
  throw e;
}

async function readAt(kp) {
  const v = await readVersion(kp);
  return v ? v.data : null;
}

/** The saved object, or null when nothing has been saved yet. */
export async function readSealed(name) {
  const found = await readAt(keyAndPath(name));
  if (found) return found;
  for (const older of olderSecrets()) {
    // No catch: an outage, a refusal or a damaged file on an older copy must
    // surface, or a caller would take it as "nothing saved" and write an
    // empty record over the real one.
    const old = await readAt(keyAndPath(name, older));
    if (old) {
      // Moved under the current key, without overwriting: if another request
      // moved (or changed) it first, theirs stands and is what's returned.
      const kp = keyAndPath(name);
      try {
        await put(kp.path, encrypt(old, kp.key), {
          access: 'public', contentType: 'application/octet-stream',
          addRandomSuffix: false, allowOverwrite: false, cacheControlMaxAge: 60,
        });
      } catch (err) {
        if (!/exist/i.test(String((err && err.message) || ''))) throw err;
        return (await readAt(kp)) || old;
      }
      return old;
    }
  }
  return null;
}

export async function writeSealed(name, obj) {
  const { key, path } = keyAndPath(name);
  await put(path, encrypt(obj, key), {
    access: 'public', contentType: 'application/octet-stream',
    addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 60,
  });
}

/**
 * Read, change and write a sealed file without losing a change made at the
 * same moment by another request: the write only lands if the file is still
 * the version that was read (its ETag), otherwise it reads again and retries
 * (the same pattern as updateManifest in _manifest.js).
 *   mutate(current) returns the new object, or undefined to write nothing.
 * Returns what was written (or the current object when nothing was).
 */
export async function updateSealed(name, mutate, { tries = 4 } = {}) {
  const kp = keyAndPath(name);
  for (let i = 0; i < tries; i += 1) {
    const found = await readVersion(kp);
    const etag = found ? found.etag : null;
    const current = found ? found.data : await readSealed(name);
    // (readSealed above may have just moved a legacy file under the data
    // key; then this pass's create-only write loses and the next pass reads
    // the moved copy with its version.)
    const next = await mutate(current ? JSON.parse(JSON.stringify(current)) : null);
    if (next === undefined) return current;
    try {
      // An existing file: only if it's still the version read (ifMatch).
      // A new file: only if nobody created it meanwhile (no overwrite), so
      // simultaneous first writes can't erase each other either.
      await put(kp.path, encrypt(next, kp.key), {
        access: 'public', contentType: 'application/octet-stream',
        addRandomSuffix: false, cacheControlMaxAge: 60,
        ...(etag ? { allowOverwrite: true, ifMatch: etag } : { allowOverwrite: false }),
      });
      return next;
    } catch (err) {
      const raced = err instanceof BlobPreconditionFailedError || (!etag && /exist/i.test(String((err && err.message) || '')));
      if (!raced || i === tries - 1) {
        if (raced) { const e = new Error('Saved data changed at the same moment, several times over. Nothing was saved; try again.'); e.conflict = true; throw e; }
        throw err;
      }
      await new Promise((r) => setTimeout(r, 10 + Math.floor(Math.random() * 40)));
    }
  }
  return null;
}
