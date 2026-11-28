// Shared helper for the admin API routes. The admin password is set as an
// environment variable (ADMIN_PASSWORD) in the Vercel project — it never
// lives in the codebase. Every write route (upload, save) requires it; the
// read route (gallery) is public since visitors need it to see photos.
//
// isAuthorized() is the OWNER only, and stays the default for every route.
// whoIs() also recognises a helper's sign-in key (api/_helpers.js); a route
// lets a helper in only where it calls whoIs() on purpose.
import crypto from 'node:crypto';
import { helperForKey, looksLikeHelperKey } from './_helpers.js';
import { lockedFor, recordFailure, clearFailures } from './_lockout.js';

/**
 * { role: 'owner' } | { role: 'helper', id, name, prices } | null.
 * Every route that lets someone in goes through here, so the lockout
 * (api/_lockout.js) covers them all: 5 wrong tries from one address and it
 * is refused for 15 minutes, whatever it sends.
 */
export async function whoIs(req) {
  const provided = req.headers && req.headers['x-admin-password'];
  if (typeof provided !== 'string' || !provided) return null;
  if (await lockedFor(req)) return null;
  if (isAuthorized(req)) { await clearFailures(req); return { role: 'owner' }; }
  const helper = looksLikeHelperKey(provided) ? await helperForKey(provided) : null;
  if (helper) { await clearFailures(req); return helper; }
  await recordFailure(req);
  return null;
}

/** True only for the owner who signed in through whoIs(). */
export async function isOwner(req) {
  const who = await whoIs(req);
  return Boolean(who && who.role === 'owner');
}

/** Compare a typed password with ADMIN_PASSWORD in constant time. */
export function matchesAdminPassword(provided) {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected || typeof provided !== 'string') return false; // fail closed
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

// The bare password comparison, with no lockout. Routes use whoIs() or
// isOwner() instead; this is for code that already went through them.
export function isAuthorized(req) {
  return matchesAdminPassword(req.headers && req.headers['x-admin-password']);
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
