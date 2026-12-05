// Two-step sign-in for the OWNER (mandatory): the password plus a code from
// an authenticator app, or one of 10 one-time recovery codes.
//
// Kept in the owner's encrypted files (api/_sealed.js, file 'twofactor') and
// always changed with updateSealed, so two sign-ins at the same moment can't
// both use one code:
//   { secret, enabledAt, lastWindow, recovery: [sha256…], epoch,
//     pending: { secret, exp }, setup: { hash, exp, tries, sentAt },
//     resetDone }
// The secret is shown to the browser once, while it's being set up, and
// never again.
//
// Setting up (enrolment) needs an 8-digit setup code emailed to the address
// in js/config.js (it can't be changed from the admin), or, if email isn't
// working, the TOTP_SETUP_CODE the owner puts in Vercel. So someone who only
// has the password can't set up their own app on a new site.
//
// RESET_2FA=1 in Vercel (last resort, lost phone AND recovery codes): the
// next password sign-in goes back to setup, which still needs the setup code.
import crypto from 'node:crypto';
import { readSealed, updateSealed } from './_sealed.js';
import { newSecret, matchWindow, otpauthUri } from './_totp.js';

const FILE = 'twofactor';
const SETUP_TTL_MS = 15 * 60 * 1000;
const SETUP_TRIES = 5;
const PENDING_TTL_MS = 30 * 60 * 1000;
const RECOVERY_COUNT = 10;
const EPOCH_CACHE_MS = 10 * 1000;

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const eqHex = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length
  && crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
const normRecovery = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const resetRequested = () => String(process.env.RESET_2FA || '').trim() === '1';

let epochCache = { at: 0, value: 0 };

export async function readState() {
  return (await readSealed(FILE)) || {};
}

/** Is two-step sign-in on? (False while a RESET_2FA hasn't been used yet.) */
export function isEnrolled(state) {
  if (!state || !state.secret) return false;
  if (resetRequested() && !state.resetDone) return false;
  return true;
}

/**
 * Tokens issued at or before this time are refused ("sign out everywhere").
 * Each instance re-reads it at most EPOCH_CACHE_MS apart, so a sign-out on
 * one instance reaches every other within that time. If it can't be read,
 * every owner session is refused (Infinity) until it can: a storage failure
 * must never let a signed-out session back in. (The admin can't load
 * without storage anyway.)
 */
export async function sessionEpoch() {
  if (Date.now() - epochCache.at < EPOCH_CACHE_MS) return epochCache.value;
  let value;
  try { value = Number((await readState()).epoch) || 0; } catch (err) {
    console.error('sign-out record unreadable; refusing sessions:', (err && err.message) || err);
    return Infinity; // not cached: the next request tries again
  }
  epochCache = { at: Date.now(), value };
  return value;
}

export async function signOutEverywhere() {
  const now = Date.now();
  await updateSealed(FILE, (s) => ({ ...(s || {}), epoch: now }));
  epochCache = { at: Date.now(), value: now };
  return now;
}

/**
 * Check the second step: an app code (6 digits) or a recovery code.
 * Returns { ok, via: 'app' | 'recovery', left } and records the use, so the
 * same code can't work again.
 */
export async function checkSecondStep(code) {
  const typed = String(code || '').trim();
  let result = { ok: false };
  await updateSealed(FILE, (s) => {
    result = { ok: false };
    if (!s || !s.secret) return undefined;
    if (/^\d{6}$/.test(typed.replace(/\s+/g, ''))) {
      const w = matchWindow(s.secret, typed, { lastUsed: Number.isInteger(s.lastWindow) ? s.lastWindow : -1 });
      if (w === null) return undefined;
      s.lastWindow = w;
      result = { ok: true, via: 'app' };
      return s;
    }
    const h = sha(normRecovery(typed));
    const list = Array.isArray(s.recovery) ? s.recovery : [];
    const i = normRecovery(typed).length === 10 ? list.findIndex((x) => eqHex(x, h)) : -1;
    if (i < 0) return undefined;
    list.splice(i, 1);
    s.recovery = list;
    result = { ok: true, via: 'recovery', left: list.length };
    return s;
  }, { tries: 6 });
  return result;
}

/**
 * Begin setting up: a new secret to scan, and (at most once a minute) a new
 * 8-digit setup code. Returns { secret, uri, code, codeIsNew } — the caller
 * emails `code` when codeIsNew, and never shows it in the browser.
 */
export async function startEnrolment({ issuer, account }) {
  let out = null;
  await updateSealed(FILE, (s) => {
    s = s || {};
    const now = Date.now();
    if (!s.pending || !(s.pending.exp > now)) s.pending = { secret: newSecret(), exp: now + PENDING_TTL_MS };
    let code = null;
    if (!s.setup || !(s.setup.exp > now) || now - (s.setup.sentAt || 0) > 60 * 1000) {
      code = String(crypto.randomInt(0, 1e8)).padStart(8, '0');
      s.setup = { hash: sha(`setup:${code}`), exp: now + SETUP_TTL_MS, tries: 0, sentAt: now };
    }
    out = { secret: s.pending.secret, code, codeIsNew: Boolean(code) };
    return s;
  });
  return { ...out, uri: otpauthUri(out.secret, { issuer, account }) };
}

function setupCodeOk(s, typed) {
  const t = String(typed || '').replace(/\s+/g, '');
  const envCode = String(process.env.TOTP_SETUP_CODE || '').trim();
  if (envCode && t.length === envCode.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(envCode))) return true;
  return Boolean(/^\d{8}$/.test(t) && s.setup && s.setup.exp > Date.now() && (s.setup.tries || 0) < SETUP_TRIES
    && eqHex(s.setup.hash, sha(`setup:${t}`)));
}

/**
 * Finish setting up: the setup code (emailed, or TOTP_SETUP_CODE) and one
 * code from the app. Returns { ok, recoveryCodes } or { ok: false, why }.
 *   why: 'setup' (wrong/expired setup code), 'app' (wrong app code),
 *        'expired' (start again)
 */
export async function finishEnrolment(setupCode, appCode) {
  let res = { ok: false, why: 'expired' };
  await updateSealed(FILE, (s) => {
    s = s || {};
    const now = Date.now();
    if (!s.pending || !(s.pending.exp > now)) { res = { ok: false, why: 'expired' }; return undefined; }
    if (!setupCodeOk(s, setupCode)) {
      res = { ok: false, why: 'setup' };
      if (s.setup) { s.setup.tries = (s.setup.tries || 0) + 1; return s; }
      return undefined;
    }
    const w = matchWindow(s.pending.secret, appCode);
    if (w === null) { res = { ok: false, why: 'app' }; return undefined; }
    const codes = Array.from({ length: RECOVERY_COUNT }, () => {
      const raw = crypto.randomBytes(8).toString('hex').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
      return raw.padEnd(10, '0');
    });
    res = { ok: true, recoveryCodes: codes.map((c) => `${c.slice(0, 5)}-${c.slice(5)}`) };
    return {
      secret: s.pending.secret,
      enabledAt: new Date(now).toISOString(),
      lastWindow: w,
      recovery: codes.map((c) => sha(c)),
      epoch: s.epoch || 0,
      resetDone: resetRequested(),
    };
  }, { tries: 6 });
  return res;
}

export function forgetTwoFactorCache() { epochCache = { at: 0, value: 0 }; }
