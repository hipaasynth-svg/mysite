// Stripe webhook: when a piece is purchased, automatically flip it to "sold"
// in the manifest so it can't be bought twice and shows a Sold ribbon on the
// site without anyone touching the admin page.
//
// Setup:
//   1. Deploy this project.
//   2. In the Stripe Dashboard → Developers → Webhooks, add an endpoint at
//      https://<your-domain>/api/webhook listening for
//      "checkout.session.completed" (and, optionally,
//      "checkout.session.async_payment_succeeded").
//   3. Copy the endpoint's signing secret (starts with "whsec_") into the
//      STRIPE_WEBHOOK_SECRET environment variable on the Vercel project.
//
// Matching a purchase back to a piece:
//   • On-site checkout (/api/checkout) stamps the piece's stable `id` into the
//     session metadata, so those always match.
//   • For any checkout (including Stripe Payment Links), we also match the
//     purchased Price ID against a piece's `stripePriceId`. Set that field on
//     a Payment Link piece too if you want it auto-marked sold.
import Stripe from 'stripe';
import { readManifestExact, updateManifest } from './_manifest.js';
import { ownership, isOurs, legacyTags } from './_install.js';
import { canonicalOrigin } from './_origin.js';
import { claimSale, saleClaim, updateSaleClaim, releaseSale, beginOnce, finishOnce, abandonOnce } from './_claims.js';
import { stampGift, reconcileGift } from './_gift.js';
import { loadConfig, siteInfo } from './_config.js';
import { fulfillPrint, notifyStudio, removePurchaseCopy } from './_prints.js';
import { getSetting } from './_settings.js';

// Stripe signature verification needs the exact raw bytes. This route used to
// rely on `export const config = { api: { bodyParser: false } }`, but on this
// deployment Vercel still parsed the JSON body before the handler ran, so
// every delivery failed with RAW_BODY_UNAVAILABLE below (checked 2026-11-18
// against production): no piece was ever auto-marked sold and no paid print
// would ever have reached Printful. The route now uses Vercel's Web handler
// signature (default export with fetch, see the bottom of this file), which
// gets the untouched Request, so request.arrayBuffer() IS the signed bytes.

// Sentinel: the payload arrived already parsed into an object, so the exact
// bytes Stripe signed are gone and signature verification cannot succeed.
const RAW_BODY_UNAVAILABLE = 'RAW_BODY_UNAVAILABLE';

async function readRawBody(req) {
  // Defensive: if some layer already buffered the body, reuse it as-is.
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body, 'utf8');
  // If a body parser turned the payload into an object (bodyParser:false not
  // honored by the platform), the raw bytes are unrecoverable — re-serializing
  // would change whitespace/key order and never match the signature. Fail with
  // a clear, specific error instead of a mysterious "bad signature".
  if (req.body && typeof req.body === 'object') {
    throw new Error(RAW_BODY_UNAVAILABLE);
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

// A paid original (one-of-a-kind painting or sculpture).
//
// Exactly one payment can win an original. The winner is decided by a
// durable claim (api/_claims.js: one conditional write in the encrypted
// store), not by reading the listing and then writing it: two webhooks
// arriving together used to both read "available", both stamp themselves the
// winner and both keep the money. Now:
//   • the payment that claims the piece first wins; every other payment for
//     that listing round is refunded in full, once (a stable idempotency key),
//     and the studio is told;
//   • the winner's own retries read back the same claim, so a retry can never
//     refund the rightful buyer, and a crash between steps is finished by the
//     next delivery (or by the reconciliation in sweepSales);
//   • a piece the owner marked Sold by hand (sold in person) holds a manual
//     claim (api/save.js), so an online payment for it is refunded;
//   • a delayed payment (bank debit clearing) claims and RESERVES the piece
//     when the checkout completes, and releases it if the payment fails.
// A "round" is the piece's listing round (piece.listing, bumped when the
// owner relists a sold piece), so relisting starts a fresh claim.
// PaymentIntent states that mean the money will never arrive.
const TERMINAL_FAILED = ['canceled', 'requires_payment_method'];

async function sessionPi(stripe, session) {
  const piId = typeof session.payment_intent === 'string'
    ? session.payment_intent
    : session.payment_intent && session.payment_intent.id;
  return piId ? stripe.paymentIntents.retrieve(piId) : null;
}

// Was this checkout started on this site? Its success_url is one of this
// site's origins (the current one, or a domain it used before).
function startedHere(session) {
  const url = String((session && session.success_url) || '');
  if (!url) return false;
  let host = '';
  try { host = new URL(url).host.toLowerCase(); } catch { return false; }
  const mine = new Set(legacyTags().map((d) => d.toLowerCase()));
  try { const c = canonicalOrigin(); if (c) mine.add(new URL(c).host.toLowerCase()); } catch { /* none set */ }
  return mine.has(host) || mine.has(host.replace(/^www\./, '')) || mine.has(`www.${host}`);
}

async function findOriginal(stripe, session) {
  const md = session.metadata || {};
  const owner = await ownership(md);
  if (!isOurs(owner) && owner !== 'untagged') return { ignored: 'not a payment from this site' };
  // Collect the Price IDs actually purchased so Payment Link sales (which
  // carry no metadata from us) can be matched to a piece's stripePriceId.
  let priceIds = [];
  try {
    const items = await stripe.checkout.sessions.listLineItems(session.id, { limit: 20 });
    priceIds = items.data.map((li) => li.price && li.price.id).filter(Boolean);
  } catch { /* match on metadata below */ }
  // The exact copy, never the empty fallback: a failed read must make Stripe
  // retry, not quietly skip marking a sale.
  const manifest = await readManifestExact();
  if (!manifest) throw new Error('Could not read the manifest to record an original sale; Stripe will retry.');
  const pieceId = md.pieceId;
  // An untagged payment is only ours if it names a piece HERE: by id (an
  // original bought before tagging) or by this site's own Stripe Price ID.
  // A piece id alone is weak evidence on a Stripe account shared by several
  // sites (ids like "p1" repeat), so an untagged payment that matches only by
  // id must also have been started on THIS site: its return address is one of
  // this site's own origins. A match by Stripe Price ID is strong on its own
  // (price ids are unique to the account and this listing names it).
  const byPrice = (p) => p && p.stripePriceId && priceIds.includes(p.stripePriceId);
  const byId = (p) => p && pieceId && p.id === pieceId;
  const all = [...(manifest.paintings || []), ...(manifest.sculptures || [])];
  let piece = all.find(byPrice);
  if (!piece) {
    piece = all.find(byId);
    if (piece && owner === 'untagged' && !startedHere(session)) return { ignored: 'untagged payment with no proof it came from this site', matched: false };
  }
  if (!piece) return { matched: false };
  const isMatch = (p) => p && p.id === piece.id;
  const current = Number(piece.listing) || 0;
  // A payment with no listing round predates rounds (they arrived together
  // with relisting), so it belongs to round 0: it is NEVER tied to a newer
  // listing just because the tag is missing.
  const round = md.listing !== undefined && md.listing !== '' && Number.isInteger(Number(md.listing)) ? Number(md.listing) : 0;
  return { piece, isMatch, round, current };
}

async function refundDuplicate(stripe, session, piece, pi, why) {
  const title = piece.title || piece.id || 'Original';
  if (!pi) {
    await notifyOnce(`dup-${session.id}`, `Check this payment: "${title}" was already sold`, saleFields(session, piece, {
      problem: 'A payment came in for a piece that was already sold. It was NOT refunded automatically (no payment id). Refund it in Stripe if it is a second sale.',
    }));
    return { duplicate: true, refunded: false };
  }
  // A payment still clearing (bank debit) can't be refunded yet. Mark it; when
  // it succeeds, that event comes back here and the refund is made then. If
  // it fails instead, there is nothing to refund.
  if (pi.status !== 'succeeded') {
    if ((pi.metadata || {}).original_sale !== 'duplicate_pending') await stripe.paymentIntents.update(pi.id, { metadata: { original_sale: 'duplicate_pending' } });
    return { duplicate: true, refunded: false, pendingRefund: true };
  }
  // A stable key: however often this runs, Stripe makes one refund.
  await stripe.refunds.create({ payment_intent: pi.id }, { idempotencyKey: `original-duplicate-${pi.id}` });
  await stripe.paymentIntents.update(pi.id, { metadata: { original_sale: 'refunded_duplicate' } });
  await notifyOnce(`dup-${pi.id}`, `Refunded: "${title}" was already sold`, saleFields(session, piece, {
    what_happened: `${why} This payment was refunded in full automatically; Stripe emails the buyer a refund receipt.`,
    what_to_do: 'Consider emailing them: a similar painting or a commission could still be a sale.',
  }));
  return { duplicate: true, refunded: true };
}

// One email per key, however many deliveries or instances race to send it.
async function notifyOnce(key, subject, fields) {
  const token = await beginOnce(`mail-${key}`);
  if (!token) return false;
  let sent = false;
  try { sent = await notifyStudio(subject, fields); } finally {
    if (sent) await finishOnce(`mail-${key}`, token); else await abandonOnce(`mail-${key}`, token);
  }
  return sent;
}

// Every listing change checks the listing ROUND as well as the status: a
// delayed event from an earlier round must never reserve, sell or release
// the piece as it is listed now.
const setStatus = (isMatch, from, to, round) => async (m) => {
  const target = [...(m.paintings || []), ...(m.sculptures || [])].find(isMatch);
  if (!target || !from.includes(target.status || 'available')) return null;
  if ((Number(target.listing) || 0) !== (Number(round) || 0)) return null;
  const mark = (list) => (list || []).map((p) => (p === target ? { ...p, status: to } : p));
  return { ...m, paintings: mark(m.paintings), sculptures: mark(m.sculptures) };
};

export async function markPieceSold(stripe, session, { pending = false } = {}) {
  const found = await findOriginal(stripe, session);
  if (!found.piece) return found;
  const { piece, isMatch, round, current } = found;
  const pi = await sessionPi(stripe, session);
  const sale = (pi && pi.metadata && pi.metadata.original_sale) || '';
  if (sale === 'refunded_duplicate') return { duplicate: true, already: true };
  const payer = pi ? pi.id : `session:${session.id}`;

  // A payment that has failed for good never reserves (an out-of-order
  // "completed" after the "failed", or the daily sweep seeing it later).
  if (pi && TERMINAL_FAILED.includes(pi.status)) {
    await releaseFailedPayment(stripe, session);
    return { failed: true };
  }

  // A payment for a listing round that is over (the piece was relisted
  // since): it can never touch the current listing. Its own recorded win
  // stands; anything else is refunded.
  if (round !== current) {
    const prior = await saleClaim(piece.id, round);
    // Its own recorded win (a claim, or the old code's original_sale=won
    // stamp) stands: never refunded, never a new sale.
    if ((prior && prior.pi === payer) || sale === 'won') return { already: true, staleRound: true };
    return refundDuplicate(stripe, session, piece, pi, 'That listing had already ended (the piece was sold and listed again since).');
  }

  // Sold before sale claims existed (no claim, but Sold in this round): only
  // the historical winner keeps it; any other payment is a duplicate.
  const { won, claim } = await claimSale(piece.id, round, { pi: payer, session: session.id, pending }, {
    legacySold: (piece.status || 'available') === 'sold',
    historicWinner: sale === 'won',
  });
  if (!won) {
    if (claim && claim.failed) return { failed: true };
    const why = claim && claim.manual
      ? 'The piece had already been marked Sold (sold in person).'
      : claim && claim.legacy ? 'The piece had already been sold.'
        : 'Another buyer\'s payment for the piece came in first.';
    return refundDuplicate(stripe, session, piece, pi, why);
  }

  if (pending) {
    // Hold it while the payment clears; nobody else can buy it meanwhile.
    await updateManifest(setStatus(isMatch, ['available'], 'reserved', round));
    return { reserved: true };
  }
  if (claim.pending) await updateSaleClaim(piece.id, round, payer, { pending: false });
  if (pi && sale !== 'won') await stripe.paymentIntents.update(pi.id, { metadata: { original_sale: 'won' } });
  // Re-read and retry if the admin saved at the same moment: a sale must
  // never be lost to a concurrent write.
  await updateManifest(setStatus(isMatch, ['available', 'reserved'], 'sold', round));

  // One email per sale, not one per Stripe retry or racing instance.
  if (!(pi && pi.metadata && pi.metadata.original_notified === '1')) {
    const title = piece.title || piece.id || 'Original';
    const how = (session.metadata && session.metadata.fulfillment) || 'ship';
    const pickup = how === 'pickup';
    const local = how === 'local';
    const subject = pickup ? `Sold at the display: "${title}" (taking it home)`
      : local ? `Sold for local pickup: "${title}" (contact the buyer)` : `Original sold: "${title}"`;
    const sent = await notifyOnce(`sold-${payer}`, subject, saleFields(session, piece, pickup ? {
      ship_to: 'NONE: bought from the price tag to carry home in person',
      what_to_do: 'The buyer paid from the price tag and is taking it with them. Their phone shows a green PAID screen with this piece\'s name; check it, then hand the piece over. It is marked Sold on the site already.',
    } : local ? {
      ship_to: 'NONE: the buyer will pick it up in person',
      what_to_do: 'Text or email the buyer (phone and email above) within a day to set a pickup time and place. They were told to expect that. It is marked Sold on the site already. When you hand it over, check their name against the one above.',
    } : {
      what_to_do: 'Pack it and ship it to the address above, then email the buyer the tracking number. It is marked Sold on the site already.',
    }));
    if (sent && pi) await stripe.paymentIntents.update(pi.id, { metadata: { original_notified: '1' } });
  }
  return { sold: true };
}

// A delayed payment that failed: give the piece back, if this payment held it.
export async function releaseFailedPayment(stripe, session) {
  const found = await findOriginal(stripe, session);
  if (!found.piece) return found;
  const pi = await sessionPi(stripe, session);
  const payer = pi ? pi.id : `session:${session.id}`;
  // Remembered as failed for good, so a late "completed" can't re-reserve.
  const released = await releaseSale(found.piece.id, found.round, payer, { failed: true });
  if (released) await updateManifest(setStatus(found.isMatch, ['reserved'], 'available', found.round));
  return { released };
}

// Reconciliation, run by the daily job (api/studio.js): every checkout this
// site completed in the last few days is walked through the same steps the
// webhook takes, so an order whose webhook never arrived, or stopped partway
// (marked won but not Sold, a print paid but never placed, a gift never
// stamped), is finished. Every step is idempotent, so a payment that was
// fully handled is only read, never charged, refunded or emailed again.
export async function sweepSales(stripe, { days = 3, maxPages = 10 } = {}) {
  const out = { checked: 0, finished: 0, errors: 0 };
  const since = Math.floor(Date.now() / 1000) - days * 86400;
  let after;
  for (let page = 0; page < maxPages; page += 1) {
    const list = await stripe.checkout.sessions.list({
      created: { gte: since }, status: 'complete', limit: 100, expand: ['data.payment_intent'],
      ...(after ? { starting_after: after } : {}),
    });
    for (const session of list.data || []) {
      out.checked += 1;
      const md = session.metadata || {};
      const owner = await ownership(md);
      if (owner === 'foreign') continue;
      const pi = session.payment_intent && typeof session.payment_intent === 'object' ? session.payment_intent : null;
      const pm = (pi && pi.metadata) || {};
      try {
        if (md.kind === 'print') {
          if (!isOurs(owner) || session.payment_status !== 'paid' || pm.printful_order_id) continue;
          await fulfillPrint(stripe, session.id, loadConfig());
        } else if (md.kind === 'gift') {
          if (!isOurs(owner) || pm.gift_code) continue;
          await stampGift(stripe, session.id);
        } else if (md.kind === 'download') {
          continue;
        } else {
          if (pm.original_sale === 'refunded_duplicate') continue;
          if (pm.original_sale === 'won' && pm.original_notified === '1') continue;
          // By the PaymentIntent's own state, not just the session's:
          //   succeeded → sold; processing → reserved while it clears;
          //   canceled / requires_payment_method → failed for good: released,
          //   never reserved again. Anything else is left for its webhook.
          const flat = { ...session, payment_intent: pi ? pi.id : session.payment_intent };
          const st = pi ? pi.status : (session.payment_status === 'paid' ? 'succeeded' : '');
          if (st === 'succeeded') await markPieceSold(stripe, flat);
          else if (TERMINAL_FAILED.includes(st)) await releaseFailedPayment(stripe, flat);
          else if (st === 'processing') await markPieceSold(stripe, flat, { pending: true });
          else continue;
        }
        out.finished += 1;
      } catch (err) {
        out.errors += 1;
        console.error('sweep:', session.id, (err && err.message) || err);
      }
    }
    if (!list.has_more || !list.data || !list.data.length) break;
    after = list.data[list.data.length - 1].id;
  }
  return out;
}

// What the studio needs to fulfil (or refund) an original sale.
function saleFields(session, piece, extra) {
  const ship = (session.collected_information && session.collected_information.shipping_details)
    || session.shipping_details || {};
  const a = ship.address || {};
  const cd = session.customer_details || {};
  const money = (cents) => (typeof cents === 'number' ? `$${(cents / 100).toFixed(2)}` : '');
  const totals = session.total_details || {};
  return {
    piece: [piece.title, piece.size, piece.medium].filter(Boolean).join(' · '),
    paid: `${money(session.amount_total)} total (price ${money(session.amount_subtotal)}, shipping ${money(totals.amount_shipping) || '$0.00'}, tax ${money(totals.amount_tax) || '$0.00'})`,
    ship_to: [ship.name, a.line1, a.line2, [a.city, a.state, a.postal_code].filter(Boolean).join(' '), a.country].filter(Boolean).join(', '),
    buyer_name: cd.name || ship.name || '',
    buyer_email: cd.email || '',
    buyer_phone: cd.phone || '',
    stripe_payment: typeof session.payment_intent === 'string' ? session.payment_intent : (session.payment_intent && session.payment_intent.id) || '',
    ...extra,
  };
}

// Tell the studio about a download sale, with the buyer's link so it can be
// re-sent if they lose it. Once per payment (stamped on the PaymentIntent).
async function notifyDownloadSale(stripe, session, req) {
  const piId = typeof session.payment_intent === 'string'
    ? session.payment_intent
    : session.payment_intent && session.payment_intent.id;
  if (!piId) return;
  const pi = await stripe.paymentIntents.retrieve(piId);
  if (pi.metadata && pi.metadata.download_notified === '1') return;
  const md = session.metadata || {};
  const sent = await notifyStudio(`Download sold — ${md.piece || md.pieceId}`, {
    piece: md.piece || md.pieceId,
    amount: `$${(session.amount_total / 100).toFixed(2)} (incl. tax)`,
    buyer_email: (session.customer_details && session.customer_details.email) || '',
    download_link: `${canonicalOrigin() || `https://${siteInfo().domain}`}/api/checkout?download=${session.id}`,
    note: 'The buyer saw this link on the purchase page. If they lose it, email them this link.',
  });
  if (sent) await stripe.paymentIntents.update(piId, { metadata: { download_notified: '1' } });
}

// The Node-style handler the logic below was written against. It's called by
// the Web entry point at the bottom with a minimal req/res: req.body is the
// raw Buffer, which readRawBody returns untouched.
export async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const secret = await getSetting('STRIPE_SECRET_KEY');
  const webhookSecret = await getSetting('STRIPE_WEBHOOK_SECRET');
  if (!secret || !webhookSecret) {
    res.status(501).json({ error: 'Webhook not configured (missing STRIPE_SECRET_KEY or STRIPE_WEBHOOK_SECRET).' });
    return;
  }

  const stripe = new Stripe(secret);

  let event;
  try {
    const raw = await readRawBody(req);
    const signature = req.headers['stripe-signature'];
    event = stripe.webhooks.constructEvent(raw, signature, webhookSecret);
  } catch (err) {
    const message = String((err && err.message) || err);
    if (message === RAW_BODY_UNAVAILABLE) {
      // Deployment-level problem, not a bad request from Stripe: the raw body
      // was consumed before we could read it, so no signature can verify.
      res.status(500).json({
        error: 'Webhook cannot read the raw request body on this deployment, so Stripe signatures can never verify. Ensure this route runs with body parsing disabled (bodyParser:false).',
      });
      return;
    }
    res.status(400).json({ error: `Webhook signature verification failed: ${message}` });
    return;
  }

  try {
    // A refund or a dispute on a paid download: delete the buyer's copy now,
    // so a shared copy stops working (the receipt link already refuses a
    // refunded or disputed payment, api/checkout.js).
    if (event.type === 'charge.refunded' || event.type === 'charge.dispute.created') {
      const obj = event.data.object || {};
      const pi = typeof obj.payment_intent === 'string' ? obj.payment_intent : (obj.payment_intent && obj.payment_intent.id);
      let removed = 0;
      let gift = null;
      if (pi) {
        const { data } = await stripe.checkout.sessions.list({ payment_intent: pi, limit: 1 });
        const s = data && data[0];
        const md = (s && s.metadata) || {};
        if (s && md.kind === 'download' && isOurs(await ownership(md))) removed = await removePurchaseCopy(s.id);
        // A gift certificate refunded or disputed after it was (partly)
        // redeemed: flag it and tell the owner (api/_gift.js reconcileGift).
        if (s && md.kind === 'gift' && isOurs(await ownership(md))) gift = await reconcileGift(stripe, pi);
      }
      res.status(200).json({ received: true, downloadCopiesRemoved: removed, ...(gift ? { giftOverdrawn: gift.overdrawn } : {}) });
      return;
    }
    const checkoutEvents = ['checkout.session.completed', 'checkout.session.async_payment_succeeded', 'checkout.session.async_payment_failed'];
    if (checkoutEvents.includes(event.type)) {
      const session = event.data.object;
      const md = session.metadata || {};
      // Only this installation's payments (api/_install.js). A Stripe account
      // shared with another site, or a preview deployment's test checkouts,
      // never touch these listings, gifts, prints or records.
      const owner = await ownership(md);
      if (owner === 'foreign') {
        res.status(200).json({ received: true, ignored: 'not a checkout from this site' });
        return;
      }
      // Gifts, prints and downloads are always tagged; an untagged one isn't ours.
      const tagged = ['gift', 'print', 'download'].includes(md.kind);
      if (tagged && !isOurs(owner)) {
        res.status(200).json({ received: true, ignored: 'not a checkout from this site' });
        return;
      }
      // Gift certificates aren't inventory: stamp the redemption code on the
      // payment and email the studio (idempotent — the /gift success page
      // may already have done it), and leave the manifest alone.
      if (md.kind === 'gift') {
        if (event.type !== 'checkout.session.async_payment_failed') await stampGift(stripe, session.id);
        res.status(200).json({ received: true, gift: true });
        return;
      }
      const failed = event.type === 'checkout.session.async_payment_failed';
      // For the sync case require a paid status; the async event only fires on success.
      const paid = event.type === 'checkout.session.async_payment_succeeded'
        || (event.type === 'checkout.session.completed' && session.payment_status === 'paid');
      // Prints and downloads are reproductions: they carry the painting's
      // pieceId, so they MUST be handled here and never reach markPieceSold,
      // which would mark the original sold.
      if (md.kind === 'print' || md.kind === 'download') {
        if (paid && md.kind === 'print') await fulfillPrint(stripe, session.id, loadConfig());
        if (paid && md.kind === 'download') await notifyDownloadSale(stripe, session, req);
        res.status(200).json({ received: true, kind: md.kind });
        return;
      }
      let result;
      if (failed) result = await releaseFailedPayment(stripe, session);
      else if (paid) result = await markPieceSold(stripe, session);
      // A delayed payment (bank debit) completes the checkout unpaid: reserve
      // the piece now so nobody else buys it while the payment clears.
      else if (event.type === 'checkout.session.completed' && session.payment_status === 'unpaid') result = await markPieceSold(stripe, session, { pending: true });
      res.status(200).json({ received: true, ...(result || {}) });
      return;
    }
  } catch (err) {
    // Return 500 so Stripe retries a transient manifest-write failure.
    res.status(500).json({ error: String((err && err.message) || err) });
    return;
  }

  res.status(200).json({ received: true });
}

// Vercel Web handler signature: Vercel passes the request through untouched,
// with no body parser in between.
export default {
  async fetch(request) {
    const raw = Buffer.from(await request.arrayBuffer());
    const req = {
      method: request.method,
      headers: Object.fromEntries(request.headers),
      body: raw,
    };
    let status = 200;
    let payload = null;
    const res = {
      status(code) { status = code; return res; },
      json(body) { payload = body; return res; },
    };
    await handler(req, res);
    return Response.json(payload == null ? {} : payload, { status });
  },
};
