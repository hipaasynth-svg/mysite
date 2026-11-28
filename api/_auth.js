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

/** { role: 'owner' } | { role: 'helper', id, name, prices } | null */
export async function whoIs(req) {
  if (isAuthorized(req)) return { role: 'owner' };
  const provided = req.headers['x-admin-password'];
  if (!looksLikeHelperKey(provided)) return null;
  return helperForKey(provided);
}

export function isAuthorized(req) {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) return false; // fail closed if not configured yet
  const provided = req.headers['x-admin-password'];
  return typeof provided === 'string' && provided === expected;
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
