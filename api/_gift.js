// Gift certificate helpers shared by /api/gift and the Stripe webhook.
//
// There is no separate database: Stripe IS the ledger. Each paid gift
// certificate is a Stripe PaymentIntent whose metadata holds:
//   gift_code           — the redemption code printed on the certificate
//   gift_redeemed       — total redeemed so far, in cents
//   gift_log            — short redemption history ("2026-11-04 -$50 oak bowl; …")
//   gift_buyer_email    — who bought it (for reissuing a lost certificate)
//   gift_notified       — "1" once the studio has been emailed about the sale
// so the Stripe Dashboard always shows the full story, and refunds/disputes
// on the same payment are visible when a code is looked up.
//
// The code is derived from the Checkout Session id with an HMAC, so the
// success page and the webhook (which can run at the same moment) always
// compute the SAME code — no race, nothing to store first.
import { siteInfo } from './_config.js';
import crypto from 'node:crypto';
import { sendToStudio } from './_email.js';
import { getSettingCached } from './_settings.js';

// Tags this site's Stripe payments, so a Stripe account shared with another
// site only ever handles its own. Changing it orphans earlier gift codes.
export const SITE_TAG = (() => { try { return siteInfo().domain || 'site'; } catch { return 'site'; } })();

// No 0/O, 1/I/L — easy to read aloud and type from a printed card.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_RE = /^CC-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/;

export function giftSettings(cfg) {
  const g = (cfg && cfg.giftCertificates) || {};
  const min = Math.max(5, Number(g.min) || 25);
  const max = Math.max(min, Math.min(10000, Number(g.max) || 2500));
  return { min, max };
}

// The signing key for gift codes. It must never change once certificates
// exist, or old codes stop matching. A Stripe key set in Vercel wins; a key
// saved on the Connections screen is used when there isn't one (callers have
// already awaited getSetting('STRIPE_SECRET_KEY'), so it's in the cache).
function codeSecret() {
  return process.env.GIFT_CODE_SECRET || process.env.STRIPE_SECRET_KEY || getSettingCached('STRIPE_SECRET_KEY') || '';
}

export function codeFor(sessionId) {
  const digest = crypto.createHmac('sha256', codeSecret()).update(`gift:${sessionId}`).digest();
  let out = '';
  for (let i = 0; i < 12; i += 1) out += ALPHABET[digest[i] % ALPHABET.length];
  return `CC-${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8, 12)}`;
}

// Accepts what a person types ("cc 7k2m-9pq4 xr8t", lowercase, no dashes) and
// returns the canonical code, or '' if it can't be one.
export function normalizeCode(input) {
  const raw = String(input || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  const body = raw.startsWith('CC') ? raw.slice(2) : raw;
  if (body.length !== 12) return '';
  const code = `CC-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
  return CODE_RE.test(code) ? code : '';
}

export const centsToDollars = (c) => `$${(Number(c || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: Number(c) % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

// Email the studio about a new gift certificate sale (once per payment).
async function notifyStudio(cert) {
  return sendToStudio(`Gift certificate sold — ${centsToDollars(cert.amountCents)}`, {
    code: cert.code,
    amount: centsToDollars(cert.amountCents),
    to: cert.to || '(not given)',
    from: cert.from || '(not given)',
    message: cert.message || '',
    buyer_email: cert.buyerEmail || '',
  }, { replyTo: cert.buyerEmail });
}

/**
 * Given a Checkout Session (object or id), make sure its gift code is stamped
 * on the PaymentIntent and return the certificate. Safe to call any number of
 * times from anywhere. Returns:
 *   null                         — not a gift certificate session
 *   { status: 'pending', … }     — not paid yet (e.g. a bank payment clearing)
 *   { status: 'paid', code, … }  — ready to give
 */
export async function stampGift(stripe, sessionOrId) {
  const id = typeof sessionOrId === 'string' ? sessionOrId : sessionOrId.id;
  const session = await stripe.checkout.sessions.retrieve(id, { expand: ['payment_intent'] });
  const md = session.metadata || {};
  if (md.kind !== 'gift' || md.site !== SITE_TAG) return null;

  const base = {
    to: md.to || '',
    from: md.from || '',
    message: md.message || '',
    amountCents: session.amount_total,
    purchasedAt: session.created,
  };
  const pi = session.payment_intent && typeof session.payment_intent === 'object' ? session.payment_intent : null;
  if (session.payment_status !== 'paid' || !pi) return { status: 'pending', ...base };

  const buyerEmail = (session.customer_details && session.customer_details.email) || '';
  const piMeta = pi.metadata || {};
  const code = piMeta.gift_code || codeFor(session.id);
  const cert = { status: 'paid', code, buyerEmail, ...base, amountCents: pi.amount };

  const updates = {};
  if (!piMeta.gift_code) {
    updates.gift_code = code;
    updates.gift_redeemed = '0';
    if (buyerEmail) updates.gift_buyer_email = buyerEmail.slice(0, 500);
  }
  if (piMeta.gift_notified !== '1' && await notifyStudio(cert)) updates.gift_notified = '1';
  if (Object.keys(updates).length) {
    await stripe.paymentIntents.update(pi.id, { metadata: updates });
  }
  return cert;
}

/** Find a certificate by its code. Returns null if no paid payment has it. */
export async function findByCode(stripe, code) {
  if (!CODE_RE.test(code)) return null;
  // Code is validated against a strict pattern above, so it's safe to embed.
  const result = await stripe.paymentIntents.search({
    query: `metadata['gift_code']:'${code}'`,
    limit: 1,
  });
  const found = result.data[0];
  if (!found) return null;
  const pi = await stripe.paymentIntents.retrieve(found.id, { expand: ['latest_charge'] });
  const md = pi.metadata || {};
  const charge = pi.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
  const redeemed = Math.max(0, parseInt(md.gift_redeemed || '0', 10) || 0);
  const refunded = charge ? charge.amount_refunded : 0;
  return {
    paymentIntentId: pi.id,
    code: md.gift_code,
    status: pi.status, // "succeeded" when the money is in
    amountCents: pi.amount,
    redeemedCents: redeemed,
    refundedCents: refunded,
    // Refunded money can't be spent too: the balance shrinks with refunds.
    balanceCents: Math.max(0, pi.amount - redeemed - refunded),
    disputed: !!(charge && charge.disputed),
    to: md.to || '',
    from: md.from || '',
    buyerEmail: md.gift_buyer_email || '',
    log: md.gift_log || '',
    purchasedAt: pi.created,
  };
}

/** Record a redemption against a code. Throws with a readable message. */
export async function redeem(stripe, code, amountCents, note) {
  const cert = await findByCode(stripe, code);
  if (!cert) throw new Error('No gift certificate found with that code.');
  if (cert.status !== 'succeeded') throw new Error('This payment has not completed, so the certificate cannot be used yet.');
  if (cert.disputed) throw new Error('This payment is disputed with the bank — do not redeem it until the dispute is resolved.');
  if (!Number.isInteger(amountCents) || amountCents <= 0) throw new Error('Enter an amount to redeem.');
  if (amountCents > cert.balanceCents) throw new Error(`That's more than the remaining balance (${centsToDollars(cert.balanceCents)}).`);

  const redeemed = cert.redeemedCents + amountCents;
  const date = new Date().toISOString().slice(0, 10);
  const entry = `${date} -${centsToDollars(amountCents)}${note ? ` ${String(note).replace(/[;\n\r]/g, ' ').slice(0, 60)}` : ''}`;
  // Stripe metadata values max out at 500 characters: keep the newest entries.
  let log = cert.log ? `${cert.log}; ${entry}` : entry;
  while (log.length > 500 && log.includes('; ')) log = log.slice(log.indexOf('; ') + 2);

  await stripe.paymentIntents.update(cert.paymentIntentId, {
    metadata: { gift_redeemed: String(redeemed), gift_log: log.slice(-500) },
  });
  return { ...cert, redeemedCents: redeemed, balanceCents: cert.balanceCents - amountCents, log };
}
