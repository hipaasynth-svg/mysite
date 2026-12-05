// Helpers: people the owner lets into /admin to add and edit their work,
// without the admin password and without seeing money, records or settings.
//
//   • The owner adds a helper on the admin's Helpers screen and gets a
//     sign-in key ONCE (h1.<id>.<secret>, 32 random bytes). The helper types
//     it where the admin password goes.
//   • Only a SHA-256 fingerprint of the key is kept, in the owner's encrypted
//     files (api/_sealed.js). A lost key can't be shown again: remove the
//     helper and add them again.
//   • What a helper can and can't do is enforced on the server: see
//     helperCan() and limitHelperSave(). The admin page hiding screens is
//     only for tidiness, never the protection.
//   • Removing a helper stops their key within about 15 seconds everywhere.
//   • Sign-ins and saves are logged, so the owner can see who did what.
import crypto from 'node:crypto';
import { readSealed, updateSealed } from './_sealed.js';

const FILE = 'helpers';
const MAX_HELPERS = 10;
const MAX_LOG = 40;
const CACHE_MS = 15 * 1000;

let cache = null; // { at, data }

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const clean = (d) => ({
  helpers: Array.isArray(d && d.helpers) ? d.helpers : [],
  log: Array.isArray(d && d.log) ? d.log : [],
});

export function forgetHelperCache() { cache = null; }

async function load(fresh = false) {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.data;
  const data = clean(await readSealed(FILE));
  cache = { at: Date.now(), data };
  return data;
}
// Change the helper list atomically (updateSealed): `fn` edits the current
// list in place and returns its result; returning `undefined` from the
// mutation means nothing changes. A lost race re-runs `fn` on the newer
// list, so two owners' (or devices') changes at once both stick.
async function change(fn) {
  let result;
  const written = await updateSealed(FILE, (cur) => {
    const data = clean(cur);
    result = fn(data);
    if (result === NOTHING) return undefined;
    data.log = data.log.slice(-MAX_LOG);
    return data;
  });
  cache = { at: Date.now(), data: clean(written) };
  return result;
}
const NOTHING = Symbol('nothing');

const KEY_RE = /^h1\.([a-z0-9]{8})\.([A-Za-z0-9_-]{43})$/;
export const looksLikeHelperKey = (k) => typeof k === 'string' && KEY_RE.test(k);

/** The helper a key belongs to, or null. Never throws on a bad key. */
export async function helperForKey(key) {
  const m = KEY_RE.exec(String(key || ''));
  if (!m) return null;
  let data;
  try { data = await load(); } catch { return null; }
  const h = data.helpers.find((x) => x.id === m[1]);
  if (!h || typeof h.hash !== 'string') return null;
  const a = Buffer.from(sha(key), 'hex');
  const b = Buffer.from(h.hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return { role: 'helper', id: h.id, name: h.name, prices: h.prices === true };
}

// What the owner sees: never the fingerprint.
const view = (h) => ({ id: h.id, name: h.name, prices: h.prices === true, added: h.added, lastSeen: h.lastSeen || null });

export async function listHelpers() {
  const data = await load(true);
  return { helpers: data.helpers.map(view), log: data.log.slice().reverse() };
}

export async function addHelper({ name, prices }) {
  const n = String(name || '').trim().slice(0, 60);
  if (!n) throw new Error('Give your helper a name, so you can tell who did what.');
  // The key is made once, outside the (possibly repeated) change.
  const secret = crypto.randomBytes(32).toString('base64url');
  return change((data) => {
    if (data.helpers.length >= MAX_HELPERS) throw new Error(`You can have up to ${MAX_HELPERS} helpers. Remove one first.`);
    let id;
    do { id = crypto.randomBytes(6).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, '').padEnd(8, '0').slice(0, 8); }
    while (data.helpers.some((h) => h.id === id));
    const key = `h1.${id}.${secret}`;
    const h = { id, name: n, prices: prices === true, hash: sha(key), added: new Date().toISOString(), lastSeen: null };
    data.helpers.push(h);
    data.log.push({ at: h.added, who: 'Owner', what: `Added ${n}${h.prices ? ' (can change prices)' : ''}` });
    return { helper: view(h), key };
  });
}

export async function updateHelper(id, { prices }) {
  return change((data) => {
    const h = data.helpers.find((x) => x.id === id);
    if (!h) throw new Error('That helper was already removed.');
    h.prices = prices === true;
    data.log.push({ at: new Date().toISOString(), who: 'Owner', what: `${h.prices ? 'Let' : 'Stopped'} ${h.name} ${h.prices ? 'change' : 'changing'} prices` });
    return view(h);
  });
}

export async function removeHelper(id) {
  const removed = await change((data) => {
    const h = data.helpers.find((x) => x.id === id);
    if (!h) return NOTHING;
    data.helpers = data.helpers.filter((x) => x.id !== id);
    data.log.push({ at: new Date().toISOString(), who: 'Owner', what: `Removed ${h.name}. Their key no longer works.` });
    return true;
  });
  return removed === true;
}

/** Record something a helper did. Best effort: never blocks their work. */
export async function logHelper(who, what, { signIn = false } = {}) {
  try {
    await change((data) => {
      const h = data.helpers.find((x) => x.id === who.id);
      if (!h) return NOTHING;
      const now = new Date();
      // A sign-in is logged at most once an hour, so reloading the page
      // doesn't fill the log.
      if (signIn && h.lastSeen && now - new Date(h.lastSeen) < 3600 * 1000) return NOTHING;
      h.lastSeen = now.toISOString();
      data.log.push({ at: h.lastSeen, who: h.name, what });
      return true;
    });
  } catch { /* the log is a convenience, not a gate */ }
}

// ----------------------------------------------------------------- limits

/** Studio actions a helper may use. Everything else is the owner's alone. */
export const HELPER_STUDIO_ACTIONS = new Set(['describe']);

const LOCKED = ['buyUrl', 'stripePriceId', 'hasMaster', 'masterW', 'masterH', 'prints', 'download', 'printCrops'];
const BLANK = { buyUrl: '', stripePriceId: '', hasMaster: false, masterW: 0, masterH: 0, prints: [], download: false, printCrops: {} };
const sameSite = (u) => !u || u.startsWith('#') || (u.startsWith('/') && !u.startsWith('//'));

/**
 * A helper's save, made safe against the stored copy. Returns
 * { manifest, summary } or { error }.
 *   • Payment links, Stripe IDs, prints, downloads and hi-res scans always
 *     stay as the owner set them (a changed payment link could send buyers'
 *     money elsewhere).
 *   • Prices stay as they were unless the owner let this helper change them;
 *     a new piece gets no price until the owner adds one.
 *   • Pieces can't be deleted (mark them Sold instead), so a sale's record
 *     always matches a piece, and a Sold piece can't be made available
 *     again (only the owner can relist one).
 *   • Slideshow buttons may only link within the site.
 */
export function limitHelperSave(next, cur, who) {
  const before = new Map();
  for (const store of ['paintings', 'sculptures']) for (const p of cur[store] || []) if (p && p.id) before.set(p.id, p);
  const after = new Set();
  let added = 0; let edited = 0;
  const out = { ...next };
  for (const store of ['paintings', 'sculptures']) {
    out[store] = (next[store] || []).map((p) => {
      after.add(p.id);
      const old = before.get(p.id);
      const q = { ...p };
      if (old) {
        for (const k of LOCKED) q[k] = old[k] !== undefined ? old[k] : BLANK[k];
        if (!who.prices) q.price = old.price || '';
        // A sold piece stays sold: relisting it would let a second buyer pay
        // for a one-of-a-kind piece that's already gone. The owner decides.
        if (old.status === 'sold') q.status = 'sold';
        if (JSON.stringify(q) !== JSON.stringify(old)) edited += 1;
      } else {
        for (const k of LOCKED) q[k] = BLANK[k];
        if (!who.prices) q.price = '';
        added += 1;
      }
      return q;
    });
  }
  const gone = [...before.keys()].filter((id) => !after.has(id));
  if (gone.length) {
    const titles = gone.map((id) => before.get(id).title || 'Untitled').slice(0, 3).join(', ');
    return { error: `Helpers can’t delete pieces (${titles}). Mark it Sold, or ask the owner. Nothing was saved.` };
  }
  const oldSlides = new Map((cur.projects || []).map((s) => [s.id, s]));
  out.projects = (next.projects || []).map((s) => {
    if (sameSite(s.ctaUrl)) return s;
    const old = oldSlides.get(s.id);
    return { ...s, ctaUrl: old && old.ctaUrl === s.ctaUrl ? s.ctaUrl : '' };
  });
  const bits = [];
  if (added) bits.push(`added ${added} piece${added === 1 ? '' : 's'}`);
  if (edited) bits.push(`edited ${edited}`);
  return { manifest: out, summary: bits.length ? `Saved: ${bits.join(', ')}` : 'Saved photos or text' };
}
