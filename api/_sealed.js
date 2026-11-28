// Small encrypted files in the (public) Blob store, for data that must stay
// private: the business records and the Connections settings (API keys).
// AES-256-GCM under a key only the server has:
//   STUDIO_DATA_KEY if set in Vercel, otherwise the ADMIN_PASSWORD.
// The file address is derived from the key too, so it can't be guessed. If
// STUDIO_DATA_KEY is added later, files saved under the admin password are
// moved over the first time they're read.
import crypto from 'node:crypto';
import { head, put, BlobNotFoundError, BlobPreconditionFailedError } from '@vercel/blob';
import { IS_PREVIEW } from './_manifest.js';

const env = (k) => (process.env[k] || '').trim();
function secret() { return env('STUDIO_DATA_KEY') || env('ADMIN_PASSWORD'); }
export function sealKeySource() { return env('STUDIO_DATA_KEY') ? 'data key' : (env('ADMIN_PASSWORD') ? 'admin password' : ''); }

// name '' is the business-records file (its original address).
function keyAndPath(name, s = secret()) {
  if (!s) throw new Error('No STUDIO_DATA_KEY or ADMIN_PASSWORD is set.');
  const key = crypto.scryptSync(s, 'studio-vault-v1', 32);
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

async function readAt({ key, path }) {
  let meta;
  try { meta = await head(path); } catch (err) {
    // Only "not found" means nothing is saved yet. Any other failure must not
    // read as empty: a save after it would overwrite the real data.
    if (err instanceof BlobNotFoundError) return null;
    throw new Error(`Could not read saved data (${(err && err.message) || err})`);
  }
  const res = await fetch(`${meta.url}?v=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Could not read saved data (${res.status})`);
  try {
    return decrypt(Buffer.from(await res.arrayBuffer()), key);
  } catch {
    throw new Error('Saved data can’t be unlocked with the current key. Was STUDIO_DATA_KEY or the admin password changed?');
  }
}

/** The saved object, or null when nothing has been saved yet. */
export async function readSealed(name) {
  const found = await readAt(keyAndPath(name));
  if (found) return found;
  if (env('STUDIO_DATA_KEY') && env('ADMIN_PASSWORD')) {
    const old = await readAt(keyAndPath(name, env('ADMIN_PASSWORD'))).catch(() => null);
    if (old) { await writeSealed(name, old); return old; }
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
    let etag = null;
    let current = null;
    try {
      etag = (await head(kp.path)).etag;
    } catch (err) {
      if (!(err instanceof BlobNotFoundError)) throw new Error(`Could not read saved data (${(err && err.message) || err})`);
    }
    current = etag ? await readAt(kp) : await readSealed(name);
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
      if (!raced || i === tries - 1) throw err;
      await new Promise((r) => setTimeout(r, 10 + Math.floor(Math.random() * 40)));
    }
  }
  return null;
}
