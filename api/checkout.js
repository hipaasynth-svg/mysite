// Creates a Stripe Checkout Session for a finished "Available Now" piece and
// returns its hosted-checkout URL, which the site redirects the buyer to.
//
// The amount charged is derived SERVER-SIDE from the piece in the saved
// manifest — the browser only sends the piece's id, never a price — so a
// visitor can't change what they're charged. In order of preference for a
// piece, this uses:
//   1. its `stripePriceId` (a Price you made in the Stripe Dashboard), else
//   2. the `price` you typed in /admin (e.g. "$1,200"), charged as-is.
// So just adding a photo + price in /admin makes a piece buyable — no Stripe
// dashboard work needed. (Setting STRIPE_SECRET_KEY in the Vercel project is
// still required for on-site checkout; a Stripe Payment Link `buyUrl` bypasses
// this route entirely.)
//
// Also sells prints and hi-res downloads of a painting (body.kind = "print"
// or "download"; see api/_prints.js), and delivers a paid download:
//   GET /api/checkout?download=<checkout session id>
// redirects to the file once Stripe confirms the payment (and it hasn't been
// refunded or disputed). The session id is long and unguessable, so the link
// itself is the buyer's key. It's one route rather than a new one because
// Vercel's Hobby plan caps the project at 12 serverless functions.
import { refuseLarge, LIMITS } from './_limits.js';
import crypto from 'node:crypto';
import { trustedOrigin } from './_origin.js';
import { installTags, envName, ownership, isOurs } from './_install.js';
import { updateSealed } from './_sealed.js';
import { privateEnabled } from './_private.js';
import Stripe from 'stripe';
import { readManifest } from './_manifest.js';
import { loadConfig, localPickup, siteInfo } from './_config.js';

// Who the site is for (js/config.js site/contact).
const SITE = siteInfo();
const OWNER = SITE.owner;
import { findPiece, isBuyable, formatPrice, SITE_URL } from './_pieces.js';
import { getSetting } from './_settings.js';
import {
  TAX_CODE_PRINT, TAX_CODE_DOWNLOAD, offersFor, findMaster, validPieceId, cropParam, purchaseCopy,
} from './_prints.js';

// "$1,200" -> 120000 (cents). Returns null if it can't be parsed to a usable
// amount. Stripe's minimum charge is 50 cents.
function priceToCents(str) {
  if (typeof str !== 'string' && typeof str !== 'number') return null;
  const n = parseFloat(String(str).replace(/[^0-9.]/g, ''));
  if (!isFinite(n) || n <= 0) return null;
  const cents = Math.round(n * 100);
  return cents >= 50 ? cents : null;
}

import { refuseDuringRestore } from './_maintenance.js';

export default async function handler(req, res) {
  if (refuseDuringRestore(res)) return;
  if (req.method === 'POST' && refuseLarge(req, res, LIMITS.small)) return;
  if (req.method === 'GET' && req.query && req.query.download) {
    await deliverDownload(req, res);
    return;
  }
  // The printed price tag's QR code: /buy/<slug> (rewritten to ?buy=<slug>).
  if (req.method === 'GET' && req.query && req.query.buy) {
    await tagBuy(req, res);
    return;
  }
  // Where a tag purchase lands after paying: a "Paid" screen for the studio.
  if (req.method === 'GET' && req.query && req.query.paid) {
    await paidScreen(req, res);
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const secret = await getSetting('STRIPE_SECRET_KEY');
  if (!secret) {
    // Fail clearly so setup problems are self-explanatory rather than a
    // generic 500. The button falls back to the inquiry form on the client.
    res.status(501).json({ error: 'Checkout is not configured yet (missing STRIPE_SECRET_KEY).' });
    return;
  }

  const body = req.body || {};
  const pieceId = typeof body.pieceId === 'string' ? body.pieceId.slice(0, 64) : '';
  if (!pieceId) {
    res.status(400).json({ error: 'Missing pieceId.' });
    return;
  }

  if (body.kind === 'print' || body.kind === 'download') {
    await startReproductionCheckout(new Stripe(secret), req, res, body, pieceId);
    return;
  }

  // Look the piece up in the saved manifest — the trusted source of its price.
  // Both for-sale stores (sculptures + paintings) share one id space.
  let piece = null;
  try {
    const manifest = await readManifest({ fresh: true });
    const inventory = [...(manifest.sculptures || []), ...(manifest.paintings || [])];
    piece = inventory.find((p) => p && p.id === pieceId) || null;
  } catch {
    res.status(500).json({ error: 'Could not load inventory.' });
    return;
  }
  if (!piece) {
    res.status(404).json({ error: 'Piece not found.' });
    return;
  }
  if ((piece.status || 'available').toLowerCase() !== 'available') {
    res.status(409).json({ error: 'This piece is no longer available.' });
    return;
  }

  const lineItem = originalLineItem(piece);
  if (!lineItem) {
    res.status(400).json({ error: 'This piece has no valid price set.' });
    return;
  }

  // 'local' = pay online, pick it up in town (only when the site offers it).
  const local = body.how === 'local' && localPickup().enabled;
  try {
    const url = await originalCheckoutUrl(new Stripe(secret), piece, originOf(req), local ? 'local' : 'ship', buyerToken(req, res));
    res.status(200).json({ url });
  } catch (err) {
    if (err.busy) { res.status(409).json({ error: `Someone is checking out this piece right now. If they don’t finish, it’s free again within ${err.minutes} minute${err.minutes === 1 ? '' : 's'}.`, busy: true, minutes: err.minutes }); return; }
    if (err.userFacing) { res.status(503).json({ error: err.message }); return; }
    res.status(500).json({ error: 'Could not start checkout. Please try again.' });
  }
}

// The Stripe line item for an original. A preset Stripe Price wins;
// otherwise the typed price. Both come from the server-side manifest, never
// the client. null when the piece has no usable price.
function originalLineItem(piece) {
  const imageUrl = typeof piece.url === 'string' && /^https?:\/\//i.test(piece.url)
    ? piece.url
    : null;
  let lineItem = null;
  if (typeof piece.stripePriceId === 'string' && /^price_[A-Za-z0-9]+$/.test(piece.stripePriceId)) {
    lineItem = { price: piece.stripePriceId, quantity: 1 };
  } else {
    const cents = priceToCents(piece.price);
    if (!cents) return null;
    const productData = { name: piece.title || 'Original artwork' };
    if (imageUrl) productData.images = [imageUrl];
    // Give the buyer context on the checkout page: medium and/or dimensions.
    const description = [piece.medium, piece.size && `Size: ${piece.size}`]
      .filter(Boolean)
      .join(' · ');
    if (description) productData.description = description;
    // Sales tax: a one-of-a-kind painting or carving is tangible goods, the
    // same code prints use. Without it Stripe Tax falls back to the account
    // default, "General - Services".
    productData.tax_code = TAX_CODE_PRINT;
    lineItem = {
      price_data: {
        currency: 'usd',
        unit_amount: cents,
        tax_behavior: 'exclusive',
        product_data: productData,
      },
      quantity: 1,
    };
  }
  return lineItem;
}

// Open (or reuse) the Checkout Session for an original and return its URL.
//   how = 'ship'   — the website's checkout: collects a US shipping address;
//                    shipping is quoted and billed separately, as the site says.
//   how = 'pickup' — bought at the display from the price tag and carried out
//                    the door: no shipping address, so tax goes by the billing
//                    address, and the buyer lands on a "Paid" screen to show.
//   how = 'local'  — bought on the website to collect in town later: no
//                    shipping, a phone number for arranging the time.
// Each browser gets a random token in a cookie, so a hold (below) can tell
// "the same buyer, back again" from "someone else". It identifies nothing
// about the person and is only ever stored as a hash.
function buyerToken(req, res) {
  const m = /(?:^|;\s*)cc_buyer=([A-Za-z0-9_-]{22,64})/.exec(String((req.headers && req.headers.cookie) || ''));
  if (m) return m[1];
  const t = crypto.randomBytes(24).toString('base64url');
  const secure = envName() === 'development' && !process.env.VERCEL ? '' : '; Secure';
  res.setHeader('Set-Cookie', `cc_buyer=${t}; Path=/; Max-Age=86400; HttpOnly; SameSite=Lax${secure}`);
  return t;
}

// One buyer at a time per original. The first buyer to start checkout HOLDS
// the piece for the life of their Stripe checkout (30 minutes); asking again
// from the same browser hands back their own checkout; anyone else is told
// it's being checked out right now. The hold is one conditional write
// (updateSealed), so two buyers can't both get one. (The old way handed the
// SAME open checkout to whoever asked next, which shared one person's
// checkout with a stranger.) The webhook's sale claim is still the final
// word: a second payment by any route is refunded.
class PieceBusy extends Error {
  constructor(until) { super('busy'); this.busy = true; this.minutes = Math.max(1, Math.ceil((until - Date.now()) / 60000)); }
}

async function originalCheckoutUrl(stripe, piece, origin, how, token) {
  const lineItem = originalLineItem(piece);
  const pickup = how === 'pickup';
  const local = how === 'local';
  const kind = pickup ? 'pickup' : local ? 'local' : 'ship';
  const priceKey = lineItem.price || String(lineItem.price_data.unit_amount);
  const mine = crypto.createHash('sha256').update(`buyer:${token}`).digest('hex');
  const now = Date.now();
  const holdFile = `hold-${String(piece.id).replace(/[^\w-]/g, '').slice(0, 64)}`;

  let decision = null;
  await updateSealed(holdFile, (cur) => {
    if (cur && cur.until > now && cur.buyer !== mine) { decision = { busy: cur.until }; return undefined; }
    if (cur && cur.buyer === mine && cur.until > now + 60 * 1000 && cur.kind === kind && cur.price === priceKey && cur.url) {
      decision = { reuse: cur.url };
      return undefined;
    }
    decision = { create: true, previous: cur && cur.buyer === mine ? cur.sessionId : '' };
    return { buyer: mine, kind, price: priceKey, until: now + 31 * 60 * 1000, sessionId: '', url: '', at: now };
  }, { tries: 8 });
  if (decision.busy) throw new PieceBusy(decision.busy);
  if (decision.reuse) return decision.reuse;
  // Their own earlier checkout (another kind, or an old price): close it.
  if (decision.previous) await stripe.checkout.sessions.expire(decision.previous).catch(() => {});

  const tags = await installTags();
  const metadata = {
    ...tags,
    pieceId: piece.id,
    kind: 'original',
    listing: String(Number(piece.listing) || 0),
    ...(piece.title ? { piece: String(piece.title).slice(0, 200) } : {}),
    ...(pickup ? { fulfillment: 'pickup' } : local ? { fulfillment: 'local' } : {}),
  };
  let session;
  try {
    session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [lineItem],
      ...(pickup || local
        // Collected by hand: no shipping address. Stripe Tax then taxes by the
        // billing address, so it is always collected. A later pickup also
        // needs a phone number to arrange the time.
        ? { billing_address_collection: 'required', ...(local ? { phone_number_collection: { enabled: true } } : {}) }
        // Physical, one-of-a-kind art — collect a shipping address. US only
        // (owner's call, 2026-11-23): no customs forms or surprise duty bills.
        : { shipping_address_collection: { allowed_countries: ['US'] } }),
      // Sales tax by the buyer's address (Stripe Tax). A piece sold through a
      // preset Stripe Price takes its tax settings from that Price in the
      // Stripe dashboard, so tax is only switched on here for the typed-price path.
      ...(lineItem.price_data ? { automatic_tax: { enabled: true } } : {}),
      // Stripe's minimum. A buyer who wanders off frees the piece in 30
      // minutes instead of holding it for the default 24 hours.
      expires_at: Math.floor(now / 1000) + 30 * 60,
      success_url: pickup ? `${origin}/api/checkout?paid={CHECKOUT_SESSION_ID}` : local ? `${origin}/?purchase=pickup` : `${origin}/?purchase=success`,
      cancel_url: pickup ? `${origin}/buy/${encodeURIComponent(piece.slug || piece.id)}` : `${origin}/?purchase=cancel`,
      // Stamp the piece (and this installation) so the webhook can flip
      // exactly this piece to "sold", and only on this site.
      metadata,
      payment_intent_data: { metadata },
    }, { idempotencyKey: `original-${piece.id}-${mine.slice(0, 16)}-${now}` });
  } catch (err) {
    // Free the hold so this buyer (or the next) can try again at once.
    await updateSealed(holdFile, (cur) => (cur && cur.buyer === mine && !cur.sessionId ? { ...cur, until: 0 } : undefined)).catch(() => {});
    throw err;
  }
  await updateSealed(holdFile, (cur) => (cur && cur.buyer === mine
    ? { ...cur, sessionId: session.id, url: session.url, until: (session.expires_at ? session.expires_at * 1000 : now + 30 * 60 * 1000) }
    : undefined), { tries: 8 });
  return session.url;
}

// Escape for HTML text and attributes.
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// A small, phone-first page in the site's colours.
function shell(res, status, title, body) {
  res.status(status);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.end(`<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><meta name="robots" content="noindex" /><title>${esc(title)} — ${esc(SITE.name)}</title><style>
body{margin:0;background:#0d0c0b;color:#f4efe6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,sans-serif;line-height:1.5}
main{max-width:480px;margin:0 auto;padding:24px 20px 40px}
img.art{display:block;width:100%;max-height:48vh;object-fit:contain;border-radius:12px;background:#171513}
h1{font-family:Georgia,'Times New Roman',serif;font-weight:600;font-size:1.9rem;line-height:1.15;margin:18px 0 4px}
.meta{color:rgba(244,239,230,.72);margin:0 0 6px}.price{font-size:1.6rem;font-weight:600;margin:6px 0 18px}.price small{font-size:.85rem;font-weight:400;color:rgba(244,239,230,.72)}
a.btn{display:flex;flex-direction:column;justify-content:center;min-height:64px;padding:12px 18px;margin:0 0 12px;border-radius:14px;text-decoration:none;background:#c8a869;color:#0d0c0b;font-weight:600;font-size:1.1rem}
a.btn span{font-weight:400;font-size:.88rem}a.btn.quiet{background:transparent;color:#f4efe6;border:1px solid rgba(244,239,230,.3)}
.paid{background:#1f7a3a;color:#fff;border-radius:16px;padding:22px 18px;text-align:center;margin:0 0 18px}.paid b{display:block;font-size:2.4rem;letter-spacing:.04em}
.foot{margin-top:22px;font-size:.9rem;color:rgba(244,239,230,.72)}.foot a{color:#c8a869}
</style></head><body><main>${body}<p class="foot">Questions? ${SITE.phone ? `<a href="tel:${esc(SITE.phone)}">${esc(SITE.phoneDisplay)}</a> · ` : ''}<a href="mailto:${esc(SITE.email)}">${esc(SITE.email)}</a></p></main></body></html>`);
}

// GET /buy/<slug>: what the price tag's QR code opens. Shows the piece and
// asks how they want it; GET /buy/<slug>?how=pickup|ship starts checkout.
async function tagBuy(req, res) {
  const secret = await getSetting('STRIPE_SECRET_KEY');
  const how = req.query.how === 'pickup' || req.query.how === 'ship' ? req.query.how : '';
  let manifest;
  try {
    manifest = await readManifest({ fresh: Boolean(how) });
  } catch {
    shell(res, 500, 'Something went wrong', `<h1>Something went wrong</h1><p>Please try again in a minute, or ask ${esc(OWNER)}.</p>`);
    return;
  }
  const piece = findPiece(manifest, String(req.query.buy).slice(0, 120));
  if (!piece) {
    shell(res, 404, 'Not found', `<h1>We couldn’t find that piece</h1><p>Ask ${esc(OWNER)}, or see everything at <a style="color:#c8a869" href="/">${esc(SITE.domain)}</a>.</p>`);
    return;
  }
  const title = piece.title || 'Original artwork';
  const pageUrl = `/buy/${encodeURIComponent(piece.slug)}`;
  if (!isBuyable(piece)) {
    shell(res, 410, title, `<h1>${esc(title)}</h1><p class="meta">This piece has ${piece.status === 'reserved' ? 'been reserved' : 'sold'}.</p><p>Ask ${esc(OWNER)} about a commission or the other work on display.</p>`);
    return;
  }
  if (!secret || !originalLineItem(piece)) {
    shell(res, 503, title, `<h1>${esc(title)}</h1><p>Card checkout isn’t available right now. Ask ${esc(OWNER)}, who can take your order directly.</p>`);
    return;
  }

  if (how) {
    try {
      const url = await originalCheckoutUrl(new Stripe(secret), piece, trustedOrigin(req), how, buyerToken(req, res));
      res.statusCode = 303;
      res.setHeader('Location', url);
      res.setHeader('Cache-Control', 'private, no-store');
      res.end();
    } catch (err) {
      if (err.busy) {
        shell(res, 409, title, `<h1>${esc(title)}</h1><p class="meta">Someone is paying for this piece right now.</p><p>If they don’t finish, it’s free again within ${err.minutes} minute${err.minutes === 1 ? '' : 's'}. <a style="color:#c8a869" href="${pageUrl}">Check again</a>, or ask ${esc(OWNER)}.</p>`);
        return;
      }
      shell(res, 500, title, `<h1>Checkout didn’t start</h1><p>Please <a style="color:#c8a869" href="${pageUrl}">try again</a>, or ask ${esc(OWNER)}.</p>`);
    }
    return;
  }

  const meta = [piece.medium, piece.size].filter(Boolean).join(' · ');
  shell(res, 200, title, `
    <img class="art" src="${esc(piece.url)}" alt="${esc(piece.alt || title)}" />
    <h1>${esc(title)}</h1>
    ${meta ? `<p class="meta">${esc(meta)}</p>` : ''}
    <p class="price">${esc(formatPrice(piece.price))} <small>plus sales tax</small></p>
    <a class="btn" href="${pageUrl}?how=pickup">I’ll take it with me today<span>Pay by card now and carry it home</span></a>
    <a class="btn quiet" href="${pageUrl}?how=ship">Ship it to me<span>Shipping is billed separately; ${esc(OWNER)} emails a quote for your address</span></a>
    <p class="foot"><a href="/piece/${encodeURIComponent(piece.slug)}">More about this piece</a></p>`);
}

// GET /api/checkout?paid=cs_…: the screen a tag buyer shows before carrying
// the piece out. Checked live against Stripe, so a screenshot of someone
// else's checkout won't pass: the time and amount come from the payment.
async function paidScreen(req, res) {
  const sessionId = String(req.query.paid || '');
  const secret = await getSetting('STRIPE_SECRET_KEY');
  if (!secret || !/^cs_(live|test)_[A-Za-z0-9]{10,200}$/.test(sessionId)) {
    shell(res, 404, 'Not found', `<h1>Payment not found</h1><p>Ask ${esc(OWNER)} to check the sale.</p>`);
    return;
  }
  try {
    const session = await new Stripe(secret).checkout.sessions.retrieve(sessionId);
    const md = session.metadata || {};
    if (md.kind !== 'original' || md.orderType) {
      shell(res, 404, 'Not found', `<h1>Payment not found</h1><p>Ask ${esc(OWNER)} to check the sale.</p>`);
      return;
    }
    if (session.payment_status !== 'paid') {
      shell(res, 402, 'Processing', `<h1>Payment still processing</h1><p>This usually takes a moment. Refresh this page, or ask ${esc(OWNER)} to check the sale.</p>`);
      return;
    }
    const when = new Date((session.created || 0) * 1000).toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'medium', timeStyle: 'short' });
    const name = (session.customer_details && session.customer_details.name) || '';
    const total = typeof session.amount_total === 'number' ? `$${(session.amount_total / 100).toFixed(2)}` : '';
    shell(res, 200, 'Paid', `
      <div class="paid"><b>PAID ✓</b>${esc(total)} · ${esc(when)}</div>
      <h1>${esc(md.piece || 'Original artwork')}</h1>
      ${name ? `<p class="meta">${esc(name)}</p>` : ''}
      <p>${md.fulfillment === 'pickup'
    ? `Thank you! Show this screen to ${esc(OWNER)} and the piece is yours to take home.`
    : `Thank you! This piece is being shipped to you; ${esc(OWNER)} will email you about shipping.`} A receipt is on its way to your email.</p>`);
  } catch {
    shell(res, 500, 'Something went wrong', `<h1>Couldn’t check the payment</h1><p>Refresh this page in a moment, or ask ${esc(OWNER)} to check the sale.</p>`);
  }
}

// Never from request headers: see api/_origin.js.
const originOf = (req) => trustedOrigin(req);

// Checkout for a print or a digital download of a painting. Price, shipping
// and the Printful product all come from js/config.js and the saved
// manifest; the browser only says which piece and which format.
async function startReproductionCheckout(stripe, req, res, body, pieceId) {
  // Never take money for something that can't be delivered: a print is only
  // ever sent to Printful by the webhook, and a download link only works once
  // the webhook-independent payment check passes, but both need these.
  if (!(await getSetting('STRIPE_WEBHOOK_SECRET')) || (body.kind === 'print' && !(await getSetting('PRINTFUL_API_KEY')))) {
    res.status(503).json({ error: `Prints and downloads open very soon. Email ${SITE.email} to order one now.` });
    return;
  }
  if (!validPieceId(pieceId)) {
    res.status(400).json({ error: 'Unknown piece.' });
    return;
  }

  const cfg = loadConfig();
  const manifest = await readManifest({ fresh: true });
  const piece = (manifest.paintings || []).find((p) => p && p.id === pieceId);
  const offers = offersFor(piece, cfg);

  const title = (piece && piece.title) || 'Painting';
  const imageUrl = piece && typeof piece.url === 'string' && /^https?:\/\//i.test(piece.url) ? piece.url : null;
  const metadata = { ...(await installTags()), kind: body.kind, pieceId, piece: title.slice(0, 200) };
  const origin = originOf(req);

  let params;
  if (body.kind === 'print') {
    const product = offers.prints.find((p) => p.id === body.printId);
    if (!product) {
      res.status(404).json({ error: 'That print isn’t offered for this painting.' });
      return;
    }
    // The crop chosen in /admin travels with the order, so the buyer gets
    // the framing that was on the site when they paid.
    const crop = cropParam(piece, product.id);
    Object.assign(metadata, { printId: product.id, printLabel: product.label, ...(crop ? { crop } : {}) });
    params = {
      line_items: [{
        quantity: 1,
        price_data: {
          currency: 'usd',
          unit_amount: Math.round(product.price * 100),
          tax_behavior: 'exclusive',
          product_data: {
            name: `${title} — ${product.label}`,
            description: `${product.detail} Printed to order and shipped by our print partner.`,
            tax_code: TAX_CODE_PRINT,
            ...(imageUrl ? { images: [imageUrl] } : {}),
          },
        },
      }],
      // Shipping rates are Printful's real US quotes, so US only.
      shipping_address_collection: { allowed_countries: ['US'] },
      shipping_options: [{
        shipping_rate_data: {
          type: 'fixed_amount',
          display_name: 'Standard shipping (printed to order, ships in 2–5 business days)',
          fixed_amount: { amount: Math.round(product.shippingUsd * 100), currency: 'usd' },
          tax_behavior: 'exclusive',
        },
      }],
      success_url: `${origin}/?purchase=print`,
    };
  } else {
    const dl = offers.download;
    // Paid downloads need the private store (second review, 2026-12-05): a
    // public address isn't protection for what the buyer pays for. Existing
    // installations that accept that risk set ALLOW_PUBLIC_DOWNLOADS=1.
    if (body.kind === 'download' && !privateEnabled() && String(process.env.ALLOW_PUBLIC_DOWNLOADS || '').trim() !== '1') {
      res.status(503).json({ error: 'Downloads aren’t on sale yet: the studio is setting up protected delivery. Email to order one.' });
      return;
    }
    if (!dl) {
      res.status(404).json({ error: 'A download isn’t offered for this painting.' });
      return;
    }
    params = {
      line_items: [{
        quantity: 1,
        price_data: {
          currency: 'usd',
          unit_amount: Math.round(dl.price * 100),
          tax_behavior: 'exclusive',
          product_data: {
            name: `${title} — ${dl.label}`,
            description: dl.detail,
            tax_code: TAX_CODE_DOWNLOAD,
            ...(imageUrl ? { images: [imageUrl] } : {}),
          },
        },
      }],
      // Sales tax on a download depends on where the buyer is.
      billing_address_collection: 'required',
      success_url: `${origin}/?purchase=download&session_id={CHECKOUT_SESSION_ID}`,
    };
  }

  try {
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      ...params,
      automatic_tax: { enabled: true },
      cancel_url: `${origin}/?purchase=cancel`,
      // Tagged so the webhook (shared with any other site on the account and the original-art
      // store) treats this as a reproduction, never as the original selling.
      metadata,
      payment_intent_data: { metadata },
    });
    res.status(200).json({ url: session.url });
  } catch (err) {
    res.status(500).json({ error: 'Could not start checkout', detail: String((err && err.message) || err) });
  }
}

function page(res, status, heading, text) {
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  res.status(status).setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(`<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><meta name="robots" content="noindex" /><title>${esc(heading)} — ${esc(SITE.name)}</title><link rel="stylesheet" href="/css/styles.css" /></head><body style="background:#151312;color:#f4efe6;"><main style="max-width:520px;margin:80px auto;padding:0 24px;text-align:center;"><h1>${esc(heading)}</h1><p>${esc(text)}</p><p>${SITE.email ? `<a href="mailto:${esc(SITE.email)}" style="color:#c8a869;">${esc(SITE.email)}</a> · ` : ''}<a href="/" style="color:#c8a869;">Back to the studio</a></p></main></body></html>`);
}

// GET /api/checkout?download=cs_… — hand a paid buyer their file.
const DOWNLOAD_DAYS = 30;
const MAX_DOWNLOADS = 5;
async function deliverDownload(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  const sessionId = String(req.query.download || '');
  const secret = await getSetting('STRIPE_SECRET_KEY');
  if (!secret || !/^cs_(live|test)_[A-Za-z0-9]{10,200}$/.test(sessionId)) {
    page(res, 404, 'Download link not found', 'Check the link from your purchase page, or email the studio and we’ll send it again.');
    return;
  }
  try {
    const stripe = new Stripe(secret);
    const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['payment_intent.latest_charge'] });
    const md = session.metadata || {};
    if (md.kind !== 'download' || !isOurs(await ownership(md))) {
      page(res, 404, 'Download link not found', 'Check the link from your purchase page, or email the studio and we’ll send it again.');
      return;
    }
    if (session.payment_status !== 'paid') {
      page(res, 402, 'Payment still processing', 'Your download unlocks as soon as the payment clears. Try this link again shortly.');
      return;
    }
    const pi = session.payment_intent && typeof session.payment_intent === 'object' ? session.payment_intent : null;
    const charge = pi && pi.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
    if (charge && (charge.refunded || charge.disputed)) {
      page(res, 410, 'This download is no longer available', 'The payment for it was refunded or disputed.');
      return;
    }
    // The link from the receipt works for DOWNLOAD_DAYS after buying, up to
    // MAX_DOWNLOADS times, so a shared link runs out. The count is kept on
    // the payment itself in Stripe.
    const boughtAt = Number(session.created || 0) * 1000;
    if (boughtAt && Date.now() - boughtAt > DOWNLOAD_DAYS * 86400e3) {
      page(res, 410, 'This download link has expired', `Links work for ${DOWNLOAD_DAYS} days after buying. Email the studio and we’ll send you a fresh one.`);
      return;
    }
    const master = await findMaster(md.pieceId);
    if (!master) {
      page(res, 503, 'Your file is being prepared', 'Email the studio and we’ll send your file directly.');
      return;
    }
    // Take one of the link's MAX_DOWNLOADS uses in a single conditional write
    // (api/_sealed.js), BEFORE handing anything out: simultaneous clicks
    // can't share a use, and if the use can't be recorded no file is given.
    // Older sales kept the count on the Stripe payment; it carries over.
    const fromStripe = Number((pi && pi.metadata && pi.metadata.downloads) || 0);
    // What is counted is an AUTHORIZATION (a link handed out), not a finished
    // download: the file comes straight from storage, so the site can't see
    // whether it completed. If handing out the link fails, the use is given
    // back (below).
    let used = null;
    const ledger = `dl-${session.id.replace(/[^\w-]/g, '').slice(0, 120)}`;
    const attempt = crypto.randomBytes(8).toString('hex');
    try {
      await updateSealed(ledger, (cur) => {
        used = null; // reset on every run: a lost race re-runs this function
        const n = Math.max(fromStripe, cur && Number.isInteger(cur.used) ? cur.used : 0);
        if (n >= MAX_DOWNLOADS) return undefined;
        used = n + 1;
        return { used, at: [...((cur && cur.at) || []), new Date().toISOString()].slice(-MAX_DOWNLOADS), attempts: [...((cur && cur.attempts) || []), attempt].slice(-20) };
      }, { tries: 12 });
    } catch (err) {
      page(res, 503, 'Please try again in a minute', 'Your download couldn’t be counted just now, so it wasn’t started. Your link still works.');
      return;
    }
    if (used === null) {
      page(res, 429, 'This download link has been used up', `Each link works ${MAX_DOWNLOADS} times. Email the studio and we’ll send you a fresh one.`);
      return;
    }
    let file;
    try {
      file = await purchaseCopy(session.id, master);
    } catch (err) {
      // No link was handed out: give this attempt's use back (only its own).
      await updateSealed(ledger, (cur) => {
        if (!cur || !Array.isArray(cur.attempts) || !cur.attempts.includes(attempt)) return undefined;
        return { ...cur, used: Math.max(0, cur.used - 1), attempts: cur.attempts.filter((a) => a !== attempt) };
      }, { tries: 12 }).catch(() => {});
      page(res, 503, 'Please try again in a minute', 'Your file couldn’t be prepared just now. This try wasn’t counted; your link still works.');
      return;
    }
    // The Dashboard copy of the count; the stored count above is the record.
    if (pi && pi.id) await stripe.paymentIntents.update(pi.id, { metadata: { downloads: String(used) } }).catch((e) => console.error('download count mirror:', (e && e.message) || e));
    // downloadUrl makes the browser save the file instead of opening it.
    res.statusCode = 302;
    res.setHeader('Location', file.downloadUrl || file.url);
    res.end();
  } catch (err) {
    page(res, 500, 'Something went wrong', 'Please try the link again in a minute.');
  }
}
