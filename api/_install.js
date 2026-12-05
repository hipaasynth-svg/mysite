// Which installation (and which environment of it) a payment belongs to.
//
// One Stripe account can serve more than one site, and a preview deployment
// can share the production keys, so every Checkout Session and PaymentIntent
// this site creates is tagged:
//   metadata.install      — this installation's id (stable: NOT the domain,
//                           which changes when a site moves),
//   metadata.install_env  — production / preview / development.
// The webhook, gift lookups and download links act only on payments that are
// "ours" (both match), or that predate tagging and still prove they're ours:
//   'legacy'   — tagged with the old domain tag (metadata.site) this site
//                 used before installation ids, which is still accepted;
//   'untagged' — no tags at all: an original bought before tagging, or a
//                 Stripe Payment Link. Callers accept these only when the
//                 payment names a piece in THIS site's listings.
// Anything else is 'foreign' and is ignored.
//
// The id comes from INSTALLATION_ID in Vercel when set; otherwise one is made
// once and kept in the encrypted settings (so it survives domain changes,
// redeploys and key rotations of Stripe). Never change it once payments
// exist: payments tagged with the old id would read as foreign.
import crypto from 'node:crypto';
import { getInternal, updateInternal } from './_settings.js';
import { siteInfo } from './_config.js';

export const LEGACY_SITE_TAG = (() => { try { return siteInfo().domain || 'site'; } catch { return 'site'; } })();
const ID_RE = /^[a-z0-9][a-z0-9_-]{5,39}$/;

// The domain tags this site's older payments carry: its current domain, plus
// any it used before (PREVIOUS_SITE_DOMAINS in Vercel, comma-separated, e.g.
// "old-name.com, www.old-name.com"), so a move to a new domain doesn't orphan
// gift certificates, prints or downloads sold before installation ids.
export function legacyTags() {
  const prev = String(process.env.PREVIOUS_SITE_DOMAINS || '').split(',').map((d) => d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')).filter(Boolean);
  return [LEGACY_SITE_TAG, ...prev];
}

export function envName() {
  const v = String(process.env.VERCEL_ENV || '').trim();
  return v === 'production' || v === 'preview' ? v : 'development';
}

let cached = null;
export function forgetInstallationId() { cached = null; }

export async function installationId() {
  if (cached) return cached;
  const fromEnv = String(process.env.INSTALLATION_ID || '').trim().toLowerCase();
  if (ID_RE.test(fromEnv)) { cached = fromEnv; return cached; }
  const saved = await getInternal('installationId');
  if (typeof saved === 'string' && ID_RE.test(saved)) { cached = saved; return cached; }
  // First use: made once, atomically (two first requests agree on one id).
  cached = await updateInternal('installationId', (cur) => (typeof cur === 'string' && ID_RE.test(cur)
    ? cur : `in_${crypto.randomBytes(8).toString('hex')}`));
  return cached;
}

/** Metadata to stamp on every Checkout Session and PaymentIntent this site creates. */
export async function installTags() {
  return { install: await installationId(), install_env: envName(), site: LEGACY_SITE_TAG };
}

/** 'ours' | 'legacy' | 'untagged' | 'foreign' for a payment's metadata. */
export async function ownership(md) {
  const m = md || {};
  if (m.orderType) return 'foreign'; // another site's orders on a shared account
  if (m.install) {
    return m.install === await installationId() && (m.install_env || 'production') === envName() ? 'ours' : 'foreign';
  }
  if (m.site) return legacyTags().includes(m.site) ? 'legacy' : 'foreign';
  return 'untagged';
}

export const isOurs = (o) => o === 'ours' || o === 'legacy';
