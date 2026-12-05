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
import { LEGACY_SITE_TAG, ownership, isOurs, installTags } from './_install.js';
import { readSealed, updateSealed } from './_sealed.js';
import { beginOnce, finishOnce, abandonOnce } from './_claims.js';
import { siteInfo } from './_config.js';
import crypto from 'node:crypto';
import { sendToStudio } from './_email.js';
import { getSettingCached } from './_settings.js';

// Tags this site's Stripe payments, so a Stripe account shared with another
// site only ever handles its own. Changing it orphans earlier gift codes.
// The old domain-based tag. New payments carry an installation id instead
// (api/_install.js); this is kept so payments tagged before that still match.
export const SITE_TAG = LEGACY_SITE_TAG;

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
// Signing secret for NEW codes, in order: GIFT_CODE_SECRET in Vercel; one
// derived from STUDIO_DATA_KEY (stable: never tied to the Stripe key, which
// changes when keys are rolled or test mode becomes live); and, only for an
// older installation without either, the Stripe key as before. A code is
// stamped on its payment the first time it's made (stampGift) and is looked
// up by that stamp from then on, so changing the secret never changes a code
// a buyer has already been given.
function codeSecret() {
  if (process.env.GIFT_CODE_SECRET) return process.env.GIFT_CODE_SECRET;
  const dataKey = String(process.env.STUDIO_DATA_KEY || '').trim();
  if (dataKey) return crypto.createHmac('sha256', dataKey).update('gift-code-secret-v1').digest('hex');
  return process.env.STRIPE_SECRET_KEY || getSettingCached('STRIPE_SECRET_KEY') || '';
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
  if (md.kind !== 'gift' || !isOurs(await ownership(md))) return null;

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
    // Only the code: the redeemed amount lives in the ledger (giftLedger),
    // and stamping never writes a balance, so a late or repeated stamp can't
    // reset one.
    updates.gift_code = code;
    if (buyerEmail) updates.gift_buyer_email = buyerEmail.slice(0, 500);
  }
  if (Object.keys(updates).length) await stripe.paymentIntents.update(pi.id, { metadata: updates });
  // One email, even when the webhook and the success page arrive together.
  const lease = piMeta.gift_notified !== '1' ? await beginOnce(`gift-sold-${pi.id}`) : false;
  if (lease) {
    let sent = false;
    try { sent = await notifyStudio(cert); } finally {
      if (sent) await finishOnce(`gift-sold-${pi.id}`, lease); else await abandonOnce(`gift-sold-${pi.id}`, lease);
    }
    if (sent) await stripe.paymentIntents.update(pi.id, { metadata: { gift_notified: '1' } });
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
  // Only this installation's certificates (api/_install.js). A code from
  // another site sharing the Stripe account is "not found" here.
  const owner = await ownership(md);
  if (!isOurs(owner)) return null;
  // Tag an older certificate with this installation, so moving the site to a
  // new domain later can't orphan it. Best effort: the lookup works either way.
  if (owner === 'legacy') {
    await stripe.paymentIntents.update(pi.id, { metadata: await installTags() }).catch(() => {});
  }
  const charge = pi.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
  const ledger = await readSealed(ledgerFile(pi.id));
  const fromStripe = Math.max(0, parseInt(md.gift_redeemed || '0', 10) || 0);
  const redeemed = ledger && Number.isInteger(ledger.redeemedCents) ? ledger.redeemedCents : fromStripe;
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
    history: ledger && Array.isArray(ledger.entries) ? ledger.entries : [],
    stripeRedeemedCents: fromStripe,
    purchasedAt: pi.created,
  };
}

/**
 * Record a redemption against a code. Throws with a readable message.
 *
 * The balance check and the redemption are ONE conditional write to the
 * certificate's ledger (updateSealed): two redemptions at once can't both
 * spend the same balance. `requestId` (one per button press, reused when the
 * same request is retried) makes a retry a no-op instead of a second
 * redemption. The ledger keeps every entry (Stripe metadata only holds 500
 * characters); Stripe's gift_redeemed/gift_log are a copy for the Dashboard.
 * A certificate redeemed before the ledger existed starts from Stripe's
 * gift_redeemed; the ledger is only ever created once (create-only write),
 * so starting it can't reset a balance.
 */
export async function redeem(stripe, code, amountCents, note, requestId = '') {
  const cert = await findByCode(stripe, code);
  if (!cert) throw new Error('No gift certificate found with that code.');
  if (cert.status !== 'succeeded') throw new Error('This payment has not completed, so the certificate cannot be used yet.');
  if (cert.disputed) throw new Error('This payment is disputed with the bank — do not redeem it until the dispute is resolved.');
  if (!Number.isInteger(amountCents) || amountCents <= 0) throw new Error('Enter an amount to redeem.');
  const rid = /^[\w-]{8,64}$/.test(String(requestId)) ? String(requestId) : crypto.randomBytes(12).toString('hex');
  const cleanNote = note ? String(note).replace(/[;\n\r]/g, ' ').slice(0, 60) : '';

  let duplicate = false;
  const led = await updateSealed(ledgerFile(cert.paymentIntentId), (cur) => {
    duplicate = false; // reset on every run: a lost race re-runs this function
    const ledger = cur && Array.isArray(cur.entries)
      ? cur
      : { redeemedCents: cert.stripeRedeemedCents, startedFrom: cert.stripeRedeemedCents, entries: [] };
    const prior = ledger.entries.find((e) => e.id === rid);
    if (prior) {
      // The same request again (a retry) is recorded once. The same id with a
      // different amount or note is NOT a retry: refuse it rather than
      // silently report the first one as done.
      if (prior.cents !== amountCents || (prior.note || '') !== cleanNote) {
        throw Object.assign(new Error('That request id was already used for a different redemption. Nothing was changed; reload and try again.'), { userFacing: true, conflict: true });
      }
      duplicate = true;
      return undefined;
    }
    const balance = Math.max(0, cert.amountCents - ledger.redeemedCents - cert.refundedCents);
    if (amountCents > balance) {
      throw Object.assign(new Error(`That's more than the remaining balance (${centsToDollars(balance)}).`), { userFacing: true });
    }
    return {
      ...ledger,
      redeemedCents: ledger.redeemedCents + amountCents,
      entries: [...ledger.entries, { id: rid, cents: amountCents, note: cleanNote, at: new Date().toISOString() }],
    };
  }, { tries: 8 });

  // The Dashboard copy: the total and the newest entries that fit.
  let log = '';
  for (let i = led.entries.length - 1; i >= 0; i -= 1) {
    const e = led.entries[i];
    const line = `${e.at.slice(0, 10)} -${centsToDollars(e.cents)}${e.note ? ` ${e.note}` : ''}`;
    const next = log ? `${line}; ${log}` : line;
    if (next.length > 500) break;
    log = next;
  }
  await stripe.paymentIntents.update(cert.paymentIntentId, {
    metadata: { gift_redeemed: String(led.redeemedCents), gift_log: log },
  }).catch(() => { /* the ledger is the record; the Dashboard copy catches up next time */ });
  const balanceCents = Math.max(0, cert.amountCents - led.redeemedCents - cert.refundedCents);
  // A refund or dispute can land in Stripe between the balance check above
  // and now: Stripe and this ledger can't change in one step. Check again
  // after writing, and if the certificate is now overdrawn, flag it and tell
  // the owner (the same check runs when Stripe reports a refund or dispute).
  const check = duplicate ? { overdrawn: false } : await reconcileGift(stripe, cert.paymentIntentId);
  return { ...cert, redeemedCents: led.redeemedCents, balanceCents, log, history: led.entries, duplicate, overdrawn: check.overdrawn };
}

/**
 * Compare a certificate's ledger with Stripe right now. If refunds plus
 * redemptions exceed what was paid, or the payment is disputed after
 * redemptions, flag the ledger and email the owner once per state.
 * Returns { overdrawn, disputed, redeemedCents, refundedCents }.
 */
export async function reconcileGift(stripe, piId) {
  let pi;
  try { pi = await stripe.paymentIntents.retrieve(piId, { expand: ['latest_charge'] }); } catch { return { overdrawn: false, unknown: true }; }
  const charge = pi && pi.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : {};
  const refundedCents = Number(charge.amount_refunded || 0);
  const disputed = Boolean(charge.disputed);
  const led = await readSealed(ledgerFile(piId));
  const redeemedCents = led && Number.isInteger(led.redeemedCents) ? led.redeemedCents : 0;
  const overdrawn = redeemedCents > 0 && (redeemedCents + refundedCents > Number(pi.amount || 0) || disputed);
  if (!overdrawn) return { overdrawn, disputed, redeemedCents, refundedCents };
  const state = `${refundedCents}:${disputed ? 'd' : ''}:${redeemedCents}`;
  let isNew = false;
  await updateSealed(ledgerFile(piId), (cur) => {
    isNew = false;
    if (!cur || cur.alerted === state) return undefined;
    isNew = true;
    return { ...cur, flagged: true, alerted: state };
  }, { tries: 8 });
  if (isNew) {
    const { sendToStudio } = await import('./_email.js');
    await sendToStudio('Gift certificate overdrawn: refunded or disputed after it was redeemed', {
      Payment: piId,
      Paid: centsToDollars(pi.amount),
      Redeemed: centsToDollars(redeemedCents),
      Refunded: centsToDollars(refundedCents),
      Disputed: disputed ? 'yes' : 'no',
      What_to_do: 'The gift certificate was used and then refunded or disputed in Stripe (or both happened at the same moment). Check the refund in Stripe and the goods handed over; the certificate is flagged in the admin.',
    }, { toOwner: true }).catch(() => false);
  }
  return { overdrawn, disputed, redeemedCents, refundedCents };
}

function ledgerFile(piId) { return `giftledger-${String(piId).replace(/[^\w-]/g, '').slice(0, 64)}`; }
