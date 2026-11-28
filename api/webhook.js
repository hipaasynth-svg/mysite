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
import { stampGift } from './_gift.js';
import { loadConfig, siteInfo } from './_config.js';
import { SITE_TAG, fulfillPrint, notifyStudio, removePurchaseCopy } from './_prints.js';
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

// A paid original (one-of-a-kind painting or sculpture):
//   • mark it Sold on the site,
//   • email the studio once, with the ship-to address, so it gets packed, and
//   • if it was ALREADY sold (two buyers, or sold in person at the window
//     after someone opened a checkout), refund this second payment in full
//     and tell the studio, rather than charging someone for art that's gone.
// Stripe is the ledger, as for prints: the PaymentIntent's metadata records
// original_sale = "won" (this payment bought the piece) or
// "refunded_duplicate", so a retried webhook does the same thing again.
// "won" is stamped BEFORE the manifest is written: if the write then fails
// and Stripe retries, the retry sees "won" and finishes the job instead of
// mistaking the rightful buyer for a duplicate and refunding them.
async function markPieceSold(stripe, session) {
  const pieceId = session.metadata && session.metadata.pieceId;

  // Collect the Price IDs actually purchased so we can match Payment Link
  // sales (which carry no metadata from us) as well.
  let priceIds = [];
  try {
    const items = await stripe.checkout.sessions.listLineItems(session.id, { limit: 20 });
    priceIds = items.data.map((li) => li.price && li.price.id).filter(Boolean);
  } catch {
    // If line items can't be fetched we can still match on metadata below.
  }

  // The exact copy, never the empty fallback: a failed read must make Stripe
  // retry, not quietly skip marking a sale.
  const manifest = await readManifestExact();
  if (!manifest) throw new Error('Could not read the manifest to record an original sale; Stripe will retry.');
  const isMatch = (p) => p && ((pieceId && p.id === pieceId) || (p.stripePriceId && priceIds.includes(p.stripePriceId)));
  const piece = [...(manifest.paintings || []), ...(manifest.sculptures || [])].find(isMatch);
  if (!piece) return { matched: false };

  const piId = typeof session.payment_intent === 'string'
    ? session.payment_intent
    : session.payment_intent && session.payment_intent.id;
  const pi = piId ? await stripe.paymentIntents.retrieve(piId) : null;
  const sale = (pi && pi.metadata && pi.metadata.original_sale) || '';
  const title = piece.title || pieceId || 'Original';

  if (sale === 'refunded_duplicate') return { duplicate: true, already: true };

  if (piece.status === 'sold' && sale !== 'won') {
    if (!pi) {
      await notifyStudio(`Check this payment: "${title}" was already sold`, saleFields(session, piece, {
        problem: 'A Payment Link payment came in for a piece already marked Sold. It was NOT refunded automatically (no payment id). Refund it in Stripe if it is a second sale.',
      }));
      return { duplicate: true, refunded: false };
    }
    await stripe.refunds.create({ payment_intent: pi.id }, { idempotencyKey: `original-duplicate-${pi.id}` });
    await stripe.paymentIntents.update(pi.id, { metadata: { original_sale: 'refunded_duplicate' } });
    await notifyStudio(`Refunded: "${title}" was already sold`, saleFields(session, piece, {
      what_happened: 'This buyer paid after the piece was already sold, so their payment was refunded in full automatically. Stripe emails them a refund receipt.',
      what_to_do: 'Consider emailing them: a similar painting or a commission could still be a sale.',
    }));
    return { duplicate: true, refunded: true };
  }

  if (pi && sale !== 'won') await stripe.paymentIntents.update(pi.id, { metadata: { original_sale: 'won' } });

  if (piece.status !== 'sold') {
    // Re-read and retry if the admin saved at the same moment: a sale must
    // never be lost to a concurrent write.
    await updateManifest((m) => {
      const target = [...(m.paintings || []), ...(m.sculptures || [])].find(isMatch);
      if (!target || target.status === 'sold') return null;
      const markSold = (list) => (list || []).map((p) => (p === target ? { ...p, status: 'sold' } : p));
      return { ...m, paintings: markSold(m.paintings), sculptures: markSold(m.sculptures) };
    });
  }

  // One email per sale, not one per Stripe retry.
  if (!(pi && pi.metadata && pi.metadata.original_notified === '1')) {
    const how = (session.metadata && session.metadata.fulfillment) || 'ship';
    const pickup = how === 'pickup';
    const local = how === 'local';
    const subject = pickup ? `Sold at the display: "${title}" (taking it home)`
      : local ? `Sold for local pickup: "${title}" (contact the buyer)` : `Original sold: "${title}"`;
    const sent = await notifyStudio(subject, saleFields(session, piece, pickup ? {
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
  const host = req.headers['x-forwarded-host'] || req.headers.host || siteInfo().domain;
  const md = session.metadata || {};
  const sent = await notifyStudio(`Download sold — ${md.piece || md.pieceId}`, {
    piece: md.piece || md.pieceId,
    amount: `$${(session.amount_total / 100).toFixed(2)} (incl. tax)`,
    buyer_email: (session.customer_details && session.customer_details.email) || '',
    download_link: `https://${host}/api/checkout?download=${session.id}`,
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
      if (pi) {
        const { data } = await stripe.checkout.sessions.list({ payment_intent: pi, limit: 1 });
        const s = data && data[0];
        const md = (s && s.metadata) || {};
        if (s && md.site === SITE_TAG && md.kind === 'download') removed = await removePurchaseCopy(s.id);
      }
      res.status(200).json({ received: true, downloadCopiesRemoved: removed });
      return;
    }
    if (event.type === 'checkout.session.completed'
      || event.type === 'checkout.session.async_payment_succeeded') {
      const session = event.data.object;
      // The Stripe account may also take payments for another site, whose sessions
      // are tagged metadata.orderType. Those are never paintings here, so
      // acknowledge them without touching the manifest — reading it for an
      // order that can't match only risks a failed delivery for no reason.
      if (session.metadata && session.metadata.orderType) {
        res.status(200).json({ received: true, ignored: 'not a checkout from this site' });
        return;
      }
      // Gift certificates aren't inventory: stamp the redemption code on the
      // payment and email the studio (idempotent — the /gift success page
      // may already have done it), and leave the manifest alone.
      if (session.metadata && session.metadata.kind === 'gift') {
        await stampGift(stripe, session.id);
        res.status(200).json({ received: true, gift: true });
        return;
      }
      // For the sync case require a paid status; the async event only fires on success.
      const paid = event.type === 'checkout.session.async_payment_succeeded'
        || session.payment_status === 'paid';
      // Prints and downloads are reproductions: they carry the painting's
      // pieceId, so they MUST be handled here and never reach markPieceSold,
      // which would mark the original sold.
      const md = session.metadata || {};
      if (md.site === SITE_TAG && (md.kind === 'print' || md.kind === 'download')) {
        if (paid && md.kind === 'print') await fulfillPrint(stripe, session.id, loadConfig());
        if (paid && md.kind === 'download') await notifyDownloadSale(stripe, session, req);
        res.status(200).json({ received: true, kind: md.kind });
        return;
      }
      if (paid) await markPieceSold(stripe, session);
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
