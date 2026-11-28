// Authenticator-app codes (TOTP, RFC 6238): HMAC-SHA1, 30-second steps,
// 6 digits, a base32 secret of 20 random bytes. The same codes Google
// Authenticator, Microsoft Authenticator, 1Password, Authy and others show.
// node:crypto only.
import crypto from 'node:crypto';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const STEP_SECONDS = 30;
export const DIGITS = 6;

export function base32Encode(buf) {
  let bits = 0; let value = 0; let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str) {
  const clean = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0; let value = 0; const out = [];
  for (const ch of clean) {
    value = (value << 5) | B32.indexOf(ch); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

export function newSecret() { return base32Encode(crypto.randomBytes(20)); }

/** The 30-second window a time falls in. */
export const windowOf = (ms = Date.now()) => Math.floor(ms / 1000 / STEP_SECONDS);

/** The code for one window (RFC 4226 HOTP over the window number). */
export function codeFor(secret, win) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(win));
  const h = crypto.createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const off = h[h.length - 1] & 0xf;
  const n = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(n % 10 ** DIGITS).padStart(DIGITS, '0');
}

/**
 * The window a typed code matches (the current one, or one either side for
 * a phone clock that's a little off), or null. A window at or before
 * `lastUsed` is refused, so a code can't be used twice.
 */
export function matchWindow(secret, code, { now = Date.now(), lastUsed = -1 } = {}) {
  const typed = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(typed)) return null;
  const w = windowOf(now);
  for (const cand of [w, w - 1, w + 1]) {
    if (cand <= lastUsed) continue;
    const want = codeFor(secret, cand);
    if (crypto.timingSafeEqual(Buffer.from(want), Buffer.from(typed))) return cand;
  }
  return null;
}

/** The link an authenticator app reads from the QR code. */
export function otpauthUri(secret, { issuer, account }) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
}
