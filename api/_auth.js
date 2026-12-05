// Shared helper for the admin API routes. The admin password is set as an
// environment variable (ADMIN_PASSWORD) in the Vercel project — it never
// lives in the codebase. Every write route (upload, save) requires it; the
// read route (gallery) is public since visitors need it to see photos.
//
// The OWNER signs in at api/verify.js with the password AND a two-step code
// (api/_twofactor.js) and gets a signed session (api/_session.js). Every
// other route accepts the owner ONLY through that session, sent as
// `x-admin-session`; the raw password is never accepted outside sign-in.
// A helper (api/_helpers.js) still sends their key as `x-admin-password`.
import crypto from 'node:crypto';
import { helperForKey, looksLikeHelperKey } from './_helpers.js';
import { lockedFor, recordFailure, clearFailures } from './_lockout.js';
import { readSession } from './_session.js';
import { sessionEpoch } from './_twofactor.js';

/**
 * { role: 'owner', sid } | { role: 'helper', id, name, prices } | null.
 * Every route that lets someone in goes through here, so the lockout
 * (api/_lockout.js) covers them all.
 */
// { count: false }: don't count a bad credential as a guess (the public
// gallery, which just falls back to the public view; counting there would let
// anyone run up sign-in bookkeeping with made-up headers).
export async function whoIs(req, { count = true } = {}) {
  const h = req.headers || {};
  const token = h['x-admin-session'];
  if (typeof token === 'string' && token) {
    if (await lockedFor(req)) return null;
    const s = readSession(token);
    if (!s.ok) {
      if (s.forged && count) await recordFailure(req); // a made-up token is a guess
      return null;
    }
    // Only a full owner session; an 'enroll' session can only set up
    // two-step sign-in (api/verify.js).
    if (s.payload.r !== 'owner') return null;
    // "<=": a session made in the same millisecond as "sign out everywhere"
    // is ended too (fail closed; that person just signs in again).
    if (s.payload.iat <= await sessionEpoch()) return null; // signed out everywhere
    return { role: 'owner', sid: s.payload.sid };
  }
  const provided = h['x-admin-password'];
  // The raw admin password is NOT accepted here (only at sign-in); an old
  // browser tab still sending it just gets "signed out", not a lockout.
  if (!looksLikeHelperKey(provided)) return null;
  if (await lockedFor(req)) return null;
  const helper = await helperForKey(provided);
  if (helper) { await clearFailures(req); return helper; }
  if (count) await recordFailure(req);
  return null;
}

/** The setup-only session a correct password gets before two-step is on. */
export function enrolmentSession(req) {
  const s = readSession(req.headers && req.headers['x-admin-session']);
  return s.ok && s.payload.r === 'enroll' ? s.payload : null;
}

export const MIN_PASSWORD_LENGTH = 16;
export function passwordTooShort() {
  return String(process.env.ADMIN_PASSWORD || '').length < MIN_PASSWORD_LENGTH;
}

/** True only for the owner who signed in through whoIs(). */
export async function isOwner(req) {
  const who = await whoIs(req);
  return Boolean(who && who.role === 'owner');
}

/** Compare a typed password with ADMIN_PASSWORD in constant time. */
export function matchesAdminPassword(provided) {
  // Trimmed on both sides: a space or line break pasted into Vercel, or
  // added by a phone keyboard, must not make the right password fail.
  const expected = String(process.env.ADMIN_PASSWORD || '').trim();
  if (!expected || typeof provided !== 'string') return false; // fail closed
  const a = crypto.createHash('sha256').update(provided.trim()).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}


// A second, narrow key for changing prices without the admin password:
// `Authorization: Bearer <ADMIN_API_TOKEN>`. It exists so an assistant (or a
// script) can reprice pieces on the owner's say-so. It is accepted ONLY by
// the set-prices action in save.js, never by upload, save or the gift tools,
// so it can't touch photos, text or anything else. Unset (or shorter than 32
// characters) = off. Delete it in Vercel to revoke it.
export function hasPriceToken(req) {
  const expected = process.env.ADMIN_API_TOKEN || '';
  if (expected.length < 32) return false;
  const match = /^Bearer\s+(\S+)$/.exec(String(req.headers.authorization || ''));
  if (!match) return false;
  const given = Buffer.from(match[1]);
  const want = Buffer.from(expected);
  return given.length === want.length && crypto.timingSafeEqual(given, want);
}
