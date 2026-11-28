// Signed sign-in sessions. After the password AND a two-step code, the owner
// gets a token the browser keeps instead of the password; every admin request
// sends it as `x-admin-session`. The password itself is only ever sent to the
// sign-in endpoint (api/verify.js).
//
//   token = "s1." + base64url(JSON {r, iat, exp, sid}) + "." + HMAC-SHA256
//   r: 'owner' (12 hours) or 'enroll' (30 minutes, can only set up two-step
//   sign-in).
//
// The signing key comes from STUDIO_DATA_KEY and ADMIN_PASSWORD together, so
// changing either one signs everybody out. "Sign out everywhere" moves an
// epoch kept in the two-step file; tokens issued before it are refused.
import crypto from 'node:crypto';

export const OWNER_TTL_MS = 12 * 3600 * 1000;
export const ENROLL_TTL_MS = 30 * 60 * 1000;

function key() {
  const a = (process.env.STUDIO_DATA_KEY || '').trim();
  const b = (process.env.ADMIN_PASSWORD || '').trim();
  if (!a && !b) return null;
  return crypto.createHmac('sha256', 'mysite-session-v1').update(`${a}\u0000${b}`).digest();
}
const b64 = (buf) => Buffer.from(buf).toString('base64url');

export function issueSession(role, ttlMs = role === 'owner' ? OWNER_TTL_MS : ENROLL_TTL_MS) {
  const k = key();
  if (!k) throw new Error('No ADMIN_PASSWORD is set.');
  const now = Date.now();
  const payload = { r: role, iat: now, exp: now + ttlMs, sid: crypto.randomBytes(9).toString('base64url') };
  const body = b64(JSON.stringify(payload));
  const sig = b64(crypto.createHmac('sha256', k).update(`s1.${body}`).digest());
  return { token: `s1.${body}.${sig}`, ...payload };
}

/**
 * { ok, payload } for a well-signed token that hasn't expired;
 * { ok: false, forged: true } when the signature is wrong (worth counting as
 * a guess); { ok: false } for an expired or malformed one.
 */
export function readSession(token) {
  const m = /^s1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(String(token || ''));
  const k = key();
  if (!m || !k) return { ok: false };
  const want = crypto.createHmac('sha256', k).update(`s1.${m[1]}`).digest();
  const got = Buffer.from(m[2], 'base64url');
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return { ok: false, forged: true };
  let p;
  try { p = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')); } catch { return { ok: false }; }
  if (!p || typeof p.exp !== 'number' || p.exp <= Date.now()) return { ok: false, expired: true };
  return { ok: true, payload: p };
}
