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
// Shared accounting (review 2026-12-05): EVERY wrong try is counted in the
// owner's encrypted storage, so the limits hold across all serverless
// instances (an instance-memory count alone let an attacker spread guesses
// over instances). The storage cost is bounded:
//   • once the site-wide pause starts, unknown addresses are refused before
//     their password is even checked, so nothing more is written: at most
//     about SITE_MAX + 1 writes per 15-minute window, plus the owner's own
//     known addresses (each capped by its per-address limit);
//   • each instance also has a hard budget (WRITE_BUDGET per window); past
//     it, that instance pauses sign-in for unknown addresses itself.
// On Vercel's free plan even this bound is a real share of the monthly
// storage operations; a Vercel Firewall rate-limit rule on /api/verify (see
// docs/COMMERCIAL-READINESS.md) stops floods before they reach this code.
//
// Storage failures never switch protection off: counts are also kept in this
// instance's memory and enforced from there (with a stricter per-address
// limit while storage can't be read), and the owner is emailed, at most once
// an hour, that sign-in protection is running degraded.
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
export const DEGRADED_MAX_TRIES = 3;
export const SITE_MAX = 50;
const WINDOW_MS = 15 * 60 * 1000;
export const LOCK_MS = 15 * 60 * 1000;
const CACHE_MS = 5 * 1000;
export const WRITE_BUDGET = 60;
const KNOWN_DAYS = 30;
const MAX_KNOWN = 20;

let cache = { at: 0, data: null, ok: true };
let knownCache = { at: 0, data: null };
const mem = new Map(); // fingerprint -> { n, first, until }, plus '_site'
let budget = { first: 0, used: 0 };
let lastAlert = 0;

export function ipOf(req) {
  const h = (req && req.headers) || {};
  const first = (v) => String(v || '').split(',')[0].trim();
  return first(h['x-vercel-forwarded-for']) || first(h['x-forwarded-for']) || first(h['x-real-ip']) || 'unknown';
}
const keyOf = (req) => crypto.createHash('sha256').update(`signin:${ipOf(req)}`).digest('hex').slice(0, 32);

async function load() {
  if (cache.data && Date.now() - cache.at < CACHE_MS) return cache;
  try {
    const data = (await readSealed(FILE)) || {};
    cache = { at: Date.now(), data, ok: true };
  } catch (err) {
    cache = { at: Date.now(), data: cache.data || {}, ok: false };
    await degraded(`the sign-in records couldn't be read (${(err && err.message) || err})`);
  }
  return cache;
}

// Protection running on this instance's memory alone: say so, loudly.
async function degraded(why) {
  console.error('sign-in protection degraded:', why);
  if (Date.now() - lastAlert < 60 * 60 * 1000) return;
  lastAlert = Date.now();
  try {
    const { sendToStudio } = await import('./_email.js');
    await sendToStudio('Sign-in protection is running degraded', {
      What_happened: `Sign-in protection couldn't use storage: ${String(why).slice(0, 200)}. Sign-in is refused for every address you haven't signed in from recently, until storage is back.`,
      When: new Date().toISOString(),
      What_to_do: 'Usually nothing: it recovers by itself. If this repeats, check Vercel Blob in the Vercel dashboard (Storage).',
    }, { toOwner: true, ownerOnly: true });
  } catch { /* the limits still hold */ }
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

// Fail closed (second review, 2026-12-05): counts kept in one instance's
// memory are not distributed protection, so while the shared records can't
// be read or written, sign-in is REFUSED for every address except those the
// owner fully signed in from recently and that this instance already knows.
// (The admin needs storage to work anyway, so this costs the owner little.)
export const STORAGE_PAUSE_MS = 60 * 1000;
let lastReason = '';
/** Why the last lockedFor() answer was non-zero: 'tries' | 'site' | 'storage'. */
export const lockReason = () => lastReason;

/** Milliseconds this address (or the whole site) is still paused for, or 0. */
export async function lockedFor(req) {
  lastReason = '';
  const k = keyOf(req);
  const now = Date.now();
  const left = (e) => (e && e.until ? Math.max(0, Math.min(e.until - now, LOCK_MS)) : 0);
  const { data: d, ok } = await load();
  if (!ok) {
    const known = knownCache.data || {};
    if (known[k] && now - known[k] < KNOWN_DAYS * 86400000) return 0;
    lastReason = 'storage';
    return STORAGE_PAUSE_MS;
  }
  const m = mem.get(k);
  // While storage can't be read, this instance's own count locks sooner.
  const memLocked = !ok && m && m.n >= DEGRADED_MAX_TRIES && now - m.first < WINDOW_MS ? LOCK_MS - Math.min(LOCK_MS, now - m.first) : 0;
  const own = Math.max(left(m), left(d[k]), memLocked);
  const overBudget = budget.used >= WRITE_BUDGET && now - budget.first < WINDOW_MS ? WINDOW_MS - (now - budget.first) : 0;
  const site = Math.max(left(mem.get('_site')), left(d._site), overBudget);
  if (own) { lastReason = 'tries'; return own; }
  if (!site) return 0;
  lastReason = 'site';
  // A site-wide pause doesn't hold an address the owner signs in from.
  const known = await knownAddresses();
  return known[k] && now - known[k] < KNOWN_DAYS * 86400000 ? 0 : site;
}

/** Count one wrong try from this address: in storage (shared) and in memory. */
export async function recordFailure(req) {
  const k = keyOf(req);
  const now = Date.now();
  const bump = (e) => {
    const cur = e && (now - e.first <= WINDOW_MS || e.until > now) ? { ...e } : { n: 0, first: now, until: 0 };
    cur.n += 1;
    if (cur.n >= MAX_TRIES && !(cur.until > now)) cur.until = now + LOCK_MS;
    return cur;
  };
  const bumpSite = (e) => {
    const cur = e && (now - e.first <= WINDOW_MS || e.until > now) ? { ...e } : { n: 0, first: now, until: 0 };
    cur.n += 1;
    if (cur.n > SITE_MAX && !(cur.until > now)) cur.until = now + LOCK_MS;
    return cur;
  };
  for (const [key, e] of mem) if (key !== k && key !== '_site' && !(e.until > now) && now - e.first > WINDOW_MS) mem.delete(key);
  const e = bump(mem.get(k));
  mem.set(k, e);
  const s0 = mem.get('_site');
  const s = bumpSite(s0);
  mem.set('_site', s);
  const startedSitePause = s.until > now && !(s0 && s0.until > now);

  // The shared count. Budgeted per instance so cost can't run away.
  if (now - budget.first > WINDOW_MS) budget = { first: now, used: 0 };
  let sharedSite = null;
  if (budget.used < WRITE_BUDGET) {
    budget.used += 1;
    try {
      const written = await updateSealed(FILE, (d) => {
        d = d || {};
        prune(d, now);
        d[k] = bump(d[k]);
        d._site = bumpSite(d._site);
        return d;
      }, { tries: 6 });
      if (written) { cache = { at: Date.now(), data: written, ok: true }; sharedSite = written._site; }
    } catch (err) {
      // Couldn't share the count: stop accepting tries until storage is back.
      cache = { at: Date.now(), data: cache.data || {}, ok: false };
      await degraded(`a wrong try couldn't be recorded (${(err && err.message) || err})`);
    }
  }
  const sitePauseNow = startedSitePause || (sharedSite && sharedSite.until > now && sharedSite.n === SITE_MAX + 1);
  if (sitePauseNow) {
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
  const { data: d } = await load();
  if (!d[k]) return;
  try {
    const written = await updateSealed(FILE, (cur) => {
      if (!cur || !cur[k]) return undefined;
      if (cur[k].until > Date.now()) return undefined;
      delete cur[k];
      return cur;
    });
    if (written) cache = { at: Date.now(), data: written, ok: true };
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
  cache = { at: 0, data: null, ok: true };
  knownCache = { at: 0, data: null };
  mem.clear();
  budget = { first: 0, used: 0 };
  lastAlert = 0;
}
