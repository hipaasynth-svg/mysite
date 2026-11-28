// Stops anyone guessing their way in (the password, a two-step code, a
// recovery code or a helper key):
//   • one internet address: 5 wrong tries within 15 minutes and it is refused
//     for 15 minutes, right answer or not, so a script learns nothing;
//   • the whole site: more than 50 wrong tries from anywhere within 15 minutes
//     pauses ALL sign-in for 15 minutes and emails the owner (a spread-out
//     attack from many addresses).
//
// Kept in the owner's encrypted files (api/_sealed.js) and written with
// updateSealed, so guesses arriving at the same moment are all counted (each
// write only lands on the version it read) and a write can never remove a
// lock another request just set. Addresses are stored only as a fingerprint.
// If the count can't be read, sign-in still works (the password and code are
// still checked): a storage hiccup must never lock the owner out.
import crypto from 'node:crypto';
import { readSealed, updateSealed } from './_sealed.js';

const FILE = 'signin-attempts';
export const MAX_TRIES = 5;
export const SITE_MAX = 50;
const WINDOW_MS = 15 * 60 * 1000;
export const LOCK_MS = 15 * 60 * 1000;
const CACHE_MS = 5 * 1000;

let cache = { at: 0, data: null };

export function ipOf(req) {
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
  const d = await load();
  const now = Date.now();
  const mine = d[keyOf(req)];
  const site = d._site;
  return Math.max(0, mine && mine.until ? mine.until - now : 0, site && site.until ? site.until - now : 0);
}

/** Count one wrong try from this address. */
export async function recordFailure(req) {
  const k = keyOf(req);
  let paused = false;
  let written = null;
  try {
    written = await updateSealed(FILE, (d) => {
      d = d || {};
      paused = false;
      const now = Date.now();
      prune(d, now);
      let e = d[k];
      if (!e || (now - e.first > WINDOW_MS && !(e.until > now))) e = { n: 0, first: now, until: e && e.until > now ? e.until : 0 };
      e.n += 1;
      if (e.n >= MAX_TRIES) e.until = Math.max(e.until || 0, now + LOCK_MS);
      d[k] = e;
      let s = d._site;
      if (!s || (now - s.first > WINDOW_MS && !(s.until > now))) s = { n: 0, first: now, until: s && s.until > now ? s.until : 0 };
      s.n += 1;
      if (s.n > SITE_MAX && !(s.until > now)) { s.until = now + LOCK_MS; paused = true; }
      d._site = s;
      return d;
    }, { tries: 6 });
  } catch { return null; }
  if (written) cache = { at: Date.now(), data: written };
  if (paused) {
    try {
      const { sendToStudio } = await import('./_email.js');
      await sendToStudio('Sign-in to your site is paused for 15 minutes', {
        What_happened: `More than ${SITE_MAX} wrong sign-in tries in 15 minutes, from many places. That looks like someone trying to break in, so every sign-in is paused for 15 minutes.`,
        When: new Date().toISOString(),
        Last_address: ipOf(req),
        What_to_do: 'Nothing, if your password is long and two-step sign-in is on. If this keeps happening, add a Firewall rate limit in Vercel.',
      }, { toOwner: true, ownerOnly: true });
    } catch { /* the pause itself still holds */ }
  }
  return written && written[k];
}

/** A right answer clears this address's count (never an active lock). */
export async function clearFailures(req) {
  const k = keyOf(req);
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

export function forgetLockoutCache() { cache = { at: 0, data: null }; }
