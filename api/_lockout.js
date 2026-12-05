// Stops anyone guessing their way in (the password, a two-step code, a
// recovery code or a helper key):
//   • one internet address: 5 wrong tries within 15 minutes and it is refused
//     for 15 minutes, right answer or not, so a script learns nothing;
//   • the whole site: more than 50 wrong tries from anywhere within 15 minutes
//     pauses sign-in for 15 minutes and emails the owner (a spread-out attack
//     from many addresses).
//
// Deliberate lockout of the owner (someone sending 51 wrong tries on purpose
// to pause everyone): an address the owner has FULLY signed in from (password
// and two-step code) in the last 30 days is a "known address" and is not held
// by the site-wide pause. It is still held by its own per-address limit, and
// still needs the password and the code; nothing about checking credentials
// is relaxed. Known addresses are stored only as fingerprints.
//
// Cost and abuse: tries are counted in this server instance's memory, so a
// wrong try costs no storage operation. Only the START of a pause is written
// to the owner's encrypted files (so every instance honours it), at most one
// write per WRITE_GAP_MS per instance, a site pause always. (Writing every
// wrong try let anyone run up billed storage operations; on the free plan,
// enough of them blocks the whole store and takes the site down.)
// If stored pauses can't be read, sign-in still works (the password and code
// are still checked): a storage hiccup must never lock the owner out.
//
// The address comes from x-vercel-forwarded-for / x-forwarded-for, which
// Vercel sets itself and overwrites if a client sends them (Vercel docs,
// "Request headers"). On other hosting these headers can be forged: this
// product is built for Vercel.
import crypto from 'node:crypto';
import { readSealed, updateSealed } from './_sealed.js';

const FILE = 'signin-attempts';
const KNOWN_FILE = 'signin-known';
export const MAX_TRIES = 5;
export const SITE_MAX = 50;
const WINDOW_MS = 15 * 60 * 1000;
export const LOCK_MS = 15 * 60 * 1000;
const CACHE_MS = 5 * 1000;
const WRITE_GAP_MS = 30 * 1000;
const KNOWN_DAYS = 30;
const MAX_KNOWN = 20;

let cache = { at: 0, data: null };
let knownCache = { at: 0, data: null };
const mem = new Map(); // fingerprint -> { n, first, until }, plus '_site'
let lastWrite = 0;

export function ipOf(req) {
  const h = (req && req.headers) || {};
  const first = (v) => String(v || '').split(',')[0].trim();
  return first(h['x-vercel-forwarded-for']) || first(h['x-forwarded-for']) || first(h['x-real-ip']) || 'unknown';
}
const keyOf = (req) => crypto.createHash('sha256').update(`signin:${ipOf(req)}`).digest('hex').slice(0, 32);

async function load() {
  if (cache.data && Date.now() - cache.at < CACHE_MS) return cache.data;
  let data = {};
  try { data = (await readSealed(FILE)) || {}; } catch { data = {}; }
  cache = { at: Date.now(), data };
  return data;
}

async function knownAddresses() {
  if (knownCache.data && Date.now() - knownCache.at < 60 * 1000) return knownCache.data;
  let data = {};
  try { data = (await readSealed(KNOWN_FILE)) || {}; } catch { data = {}; }
  knownCache = { at: Date.now(), data };
  return data;
}

// Forget what's old, never what's still locked.
function prune(d, now) {
  for (const k of Object.keys(d)) {
    if (k === '_site') continue;
    const e = d[k];
    if (!(e.until > now) && now - (e.first || 0) > WINDOW_MS) delete d[k];
  }
}

/** Milliseconds this address (or the whole site) is still paused for, or 0. */
export async function lockedFor(req) {
  const k = keyOf(req);
  const now = Date.now();
  const left = (e) => (e && e.until ? Math.min(e.until - now, LOCK_MS) : 0);
  const d = await load();
  const own = Math.max(0, left(mem.get(k)), left(d[k]));
  const site = Math.max(0, left(mem.get('_site')), left(d._site));
  if (own) return own;
  if (!site) return 0;
  // A site-wide pause doesn't hold an address the owner signs in from.
  const known = await knownAddresses();
  return known[k] && now - known[k] < KNOWN_DAYS * 86400000 ? 0 : site;
}

/** Count one wrong try from this address. */
export async function recordFailure(req) {
  const k = keyOf(req);
  const now = Date.now();
  const bump = (key) => {
    let e = mem.get(key);
    if (!e || (now - e.first > WINDOW_MS && !(e.until > now))) e = { n: 0, first: now, until: 0 };
    e.n += 1;
    mem.set(key, e);
    return e;
  };
  for (const [key, e] of mem) if (key !== k && key !== '_site' && !(e.until > now) && now - e.first > WINDOW_MS) mem.delete(key);
  const e = bump(k);
  const s = bump('_site');
  let ipLock = false;
  let sitePause = false;
  if (e.n >= MAX_TRIES && !(e.until > now)) { e.until = now + LOCK_MS; ipLock = true; }
  if (s.n > SITE_MAX && !(s.until > now)) { s.until = now + LOCK_MS; sitePause = true; }
  if (!ipLock && !sitePause) return e;

  // A pause just started: share it with the other instances, at most one
  // write per WRITE_GAP_MS here (a site pause always gets through).
  if (sitePause || now - lastWrite >= WRITE_GAP_MS) {
    lastWrite = now;
    try {
      const written = await updateSealed(FILE, (d) => {
        d = d || {};
        prune(d, now);
        if (ipLock) d[k] = { n: e.n, first: e.first, until: Math.max(e.until, (d[k] && d[k].until) || 0) };
        if (sitePause) d._site = { n: s.n, first: s.first, until: Math.max(s.until, (d._site && d._site.until) || 0) };
        return d;
      }, { tries: 6 });
      if (written) cache = { at: Date.now(), data: written };
    } catch { /* the pause still holds on this instance */ }
  }
  if (sitePause) {
    try {
      const { sendToStudio } = await import('./_email.js');
      await sendToStudio('Sign-in to your site is paused for 15 minutes', {
        What_happened: `More than ${SITE_MAX} wrong sign-in tries in 15 minutes, from many places. That looks like someone trying to break in, so sign-in is paused for 15 minutes for every address you haven't signed in from before.`,
        When: new Date().toISOString(),
        Last_address: ipOf(req),
        What_to_do: 'Nothing, if your password is long and two-step sign-in is on: you can still sign in from a phone or computer you have used before. If this keeps happening, add a Firewall rate limit in Vercel.',
      }, { toOwner: true, ownerOnly: true });
    } catch { /* the pause itself still holds */ }
  }
  return e;
}

/** A right answer clears this address's count (never an active lock). */
export async function clearFailures(req) {
  const k = keyOf(req);
  const m = mem.get(k);
  if (m && !(m.until > Date.now())) mem.delete(k);
  const d = await load();
  if (!d[k]) return;
  try {
    const written = await updateSealed(FILE, (cur) => {
      if (!cur || !cur[k]) return undefined;
      if (cur[k].until > Date.now()) return undefined;
      delete cur[k];
      return cur;
    });
    if (written) cache = { at: Date.now(), data: written };
  } catch { /* best effort */ }
}

/**
 * The owner fully signed in (password and two-step code) from this address:
 * remember it, so a deliberate site-wide pause can't lock them out. Written
 * at most once a day per address. Best effort.
 */
export async function rememberOwnerAddress(req) {
  const k = keyOf(req);
  const now = Date.now();
  const known = await knownAddresses();
  if (known[k] && now - known[k] < 86400000) return;
  try {
    const written = await updateSealed(KNOWN_FILE, (cur) => {
      const next = {};
      Object.entries(cur || {}).forEach(([key, at]) => { if (now - at < KNOWN_DAYS * 86400000) next[key] = at; });
      next[k] = now;
      // Keep the most recent few.
      const keep = Object.entries(next).sort((a, b) => b[1] - a[1]).slice(0, MAX_KNOWN);
      return Object.fromEntries(keep);
    });
    if (written) knownCache = { at: Date.now(), data: written };
  } catch { /* convenience only */ }
}

export function forgetLockoutCache() {
  cache = { at: 0, data: null };
  knownCache = { at: 0, data: null };
  mem.clear();
  lastWrite = 0;
}
