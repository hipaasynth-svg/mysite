// The site's own address, for every link that ends up in a payment flow or an
// email: Stripe success/cancel URLs, receipt and download links.
//
// It never comes from the request's Origin, Host or X-Forwarded-* headers,
// which a caller controls: a forged header could send a buyer, after paying,
// to a look-alike site, or put an attacker's address in a receipt link.
//   • production: the canonical address in js/config.js (site.url);
//   • a Vercel preview: that deployment's own address, from VERCEL_URL, which
//     Vercel sets (not the request);
//   • local development (not on Vercel): http://localhost or 127.0.0.1 only,
//     from the Host header, since nothing else is available there.
// SITE_URL in Vercel overrides js/config.js (e.g. before the domain is set).
import { siteInfo } from './_config.js';
import { envName, legacyTags } from './_install.js';

const clean = (u) => String(u || '').trim().replace(/\/+$/, '');

export function canonicalOrigin() {
  const fromEnv = clean(process.env.SITE_URL);
  if (/^https:\/\/[^/\s]+$/.test(fromEnv)) return fromEnv;
  let url = '';
  try { url = clean(siteInfo().url); } catch { url = ''; }
  return /^https:\/\/[^/\s]+$/.test(url) ? url : '';
}

export function trustedOrigin(req) {
  const env = envName();
  if (env === 'preview') {
    const v = clean(process.env.VERCEL_URL);
    if (/^[a-z0-9.-]+$/i.test(v)) return `https://${v}`;
  }
  if (env === 'development' && !process.env.VERCEL) {
    const host = String((req && req.headers && req.headers.host) || '').toLowerCase();
    if (/^(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(host)) return `http://${host}`;
  }
  const c = canonicalOrigin();
  if (c) return c;
  throw Object.assign(new Error('The site address isn’t set: fill in site.url in js/config.js (or SITE_URL in Vercel) before taking payments.'), { userFacing: true });
}

// Was this checkout started on this site? Its success_url is one of this
// site's origins (the current one, or a domain it used before). Evidence of
// ownership for payments without installation tags (api/_install.js).
export function startedHere(session) {
  const url = String((session && session.success_url) || '');
  if (!url) return false;
  let host = '';
  try { host = new URL(url).host.toLowerCase(); } catch { return false; }
  const mine = new Set(legacyTags().map((d) => d.toLowerCase()));
  try { const c = canonicalOrigin(); if (c) mine.add(new URL(c).host.toLowerCase()); } catch { /* none set */ }
  return mine.has(host) || mine.has(host.replace(/^www\./, '')) || mine.has(`www.${host}`);
}
