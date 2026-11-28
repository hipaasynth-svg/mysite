// Stops anyone guessing the admin password (or a helper key) by trying over
// and over: after 5 wrong tries from one internet address within 15 minutes,
// that address is refused for 15 minutes, right password or not, so a
// script learns nothing while it's locked.
//
// Kept in the owner's encrypted files (api/_sealed.js), so every server
// instance sees the same count. Addresses are stored only as a fingerprint.
// If the count can't be read, sign-in still works (the password is still
// checked): a storage hiccup must never lock the owner out of their own site.
import crypto from 'node:crypto';
import { readSealed, writeSealed } from './_sealed.js';

const FILE = 'signin-attempts';
export const MAX_TRIES = 5;
const WINDOW_MS = 15 * 60 * 1000;
export const LOCK_MS = 15 * 60 * 1000;
const CACHE_MS = 5 * 1000;

let cache = { at: 0, data: null };

function ipOf(req) {
  const h = (req && req.headers) || {};
  const fwd = String(h['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || String(h['x-real-ip'] || '').trim() || 'unknown';
}
const keyOf = (req) => crypto.createHash('sha256').update(`signin:${ipOf(req)}`).digest('hex').slice(0, 32);

async function load(fresh = false) {
  if (!fresh && cache.data && Date.now() - cache.at < CACHE_MS) return cache.data;
  let data = {};
  try { data = (await readSealed(FILE)) || {}; } catch { data = {}; }
  cache = { at: Date.now(), data };
  return data;
}
async function save(data) {
  const now = Date.now();
  // Forget anything older than the window and not locked.
  for (const k of Object.keys(data)) {
    const e = data[k];
    if ((!e.until || e.until < now) && now - (e.first || 0) > WINDOW_MS) delete data[k];
  }
  cache = { at: now, data };
  try { await writeSealed(FILE, data); } catch { /* best effort */ }
}

/** Milliseconds this address is still locked out for, or 0. */
export async function lockedFor(req) {
  const e = (await load())[keyOf(req)];
  const left = e && e.until ? e.until - Date.now() : 0;
  return left > 0 ? left : 0;
}

/** Count a wrong password or key from this address. */
export async function recordFailure(req) {
  const data = await load(true);
  const k = keyOf(req);
  const now = Date.now();
  let e = data[k];
  if (!e || now - e.first > WINDOW_MS) e = { n: 0, first: now };
  e.n += 1;
  if (e.n >= MAX_TRIES) e.until = now + LOCK_MS;
  data[k] = e;
  await save(data);
  return e;
}

/** A right password clears the count for this address. */
export async function clearFailures(req) {
  const data = await load();
  const k = keyOf(req);
  if (!data[k]) return;
  delete data[k];
  await save(data);
}

export function forgetLockoutCache() { cache = { at: 0, data: null }; }
