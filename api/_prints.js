// Prints (made and shipped by Printful) and hi-res digital downloads of a
// painting. Shared by /api/checkout (sells them, delivers downloads),
// /api/upload (stores the hi-res scan) and the Stripe webhook (sends paid
// print orders to Printful).
//
// Like gift certificates, there is no database: Stripe is the ledger. A print
// or download is a Checkout Session tagged metadata.site = SITE_TAG and
// metadata.kind = "print" | "download"; the Printful order id is stamped on
// the PaymentIntent once the order is placed, which is what stops a retried
// webhook from printing it twice.
//
// THE HI-RES SCAN IS NEVER IN THE PUBLIC MANIFEST. Anyone can read the
// manifest, and the scan is what download buyers pay for. It lives in Blob
// storage at masters/<pieceId>/<64 random hex>.<ext>, an address nobody can
// guess, and the server finds it with list(). The manifest only records that a
// scan exists and its pixel size (hasMaster, masterW, masterH).
import crypto from 'node:crypto';
import { list, del, put, copy, head } from '@vercel/blob';
import { SITE_TAG } from './_gift.js';
import { ownership, isOurs } from './_install.js';
import { beginOnce, finishOnce, abandonOnce } from './_claims.js';
import { privateEnabled, listPrivate, headPrivate, deletePrivate, signedLink, readPrivate, putPrivate } from './_private.js';
import { mediaPath, mayChange, assertWritable, maintenanceAllowed, isPreview } from './_media.js';
import { readSealed, updateSealed } from './_sealed.js';
import { sendToStudio } from './_email.js';
import { cleanCrop, centeredCrop, cropToPixels, printFileSize, enlargement } from '../js/print-prep-math.js';
import { getSetting } from './_settings.js';
import { fetchExact } from './_blobread.js';

export { SITE_TAG };

const PRINTFUL_API = 'https://api.printful.com';

// Stripe tax codes (confirmed against the Stripe API, 2026-11-15).
export const TAX_CODE_PRINT = 'txcd_99999999'; // General - Tangible Goods
export const TAX_CODE_DOWNLOAD = 'txcd_10501000'; // Digital Photographs/Images - downloaded, permanent rights

const PIECE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const validPieceId = (id) => typeof id === 'string' && PIECE_ID_RE.test(id);

export function printSettings(cfg) {
  const p = (cfg && cfg.prints) || {};
  const products = (Array.isArray(p.products) ? p.products : []).filter((x) => x && x.id && x.price > 0 && x.printfulVariantId);
  const download = p.download && p.download.price > 0 ? p.download : null;
  return { products, download };
}

// What this painting is actually offered as right now. A format is offered
// only when the painting has a hi-res scan AND the format is ticked in /admin.
export function offersFor(piece, cfg) {
  const { products, download } = printSettings(cfg);
  if (!piece || !piece.hasMaster) return { prints: [], download: null };
  const ticked = new Set(Array.isArray(piece.prints) ? piece.prints : []);
  return {
    prints: products.filter((p) => ticked.has(p.id)),
    download: piece.download && download ? download : null,
  };
}

export function masterPrefix(pieceId) {
  return `masters/${pieceId}/`;
}

// A fresh, unguessable path for a new scan of this piece (under preview/ on a
// preview deployment: api/_media.js).
export function newMasterPath(pieceId, contentType) {
  const ext = contentType === 'image/png' ? 'png' : 'jpg';
  return mediaPath(`${masterPrefix(pieceId)}${crypto.randomBytes(32).toString('hex')}.${ext}`);
}

// Which scan is CURRENT is a durable record (second review, 2026-12-05), not
// "the newest file under the prefix": a half-finished or racing upload can
// never become current, and pruning keeps exactly the committed scan.
//   master-<pieceId> (encrypted settings store): { pathname, size, width,
//   height, format, at, previous }
const refName = (pieceId) => `master-${pieceId}`;
export const MASTER_GRACE_MS = 60 * 60 * 1000; // uploads younger than this are never pruned
export const MASTER_MAX_PIXELS = 300000000;
export const MASTER_MAX_SIDE = 40000;

async function locate(pathname) {
  if (privateEnabled()) {
    const p = await headPrivate(pathname).catch(() => null);
    if (p) return { ...p, private: true };
  }
  const h = await head(pathname).catch(() => null);
  return h ? { ...h, private: false } : null;
}

// The piece's current scan, or null. With a committed reference, exactly
// that file. Without one (scans from before references existed), the newest
// file, private first: read-only; nothing is ever pruned on that basis.
export async function findMaster(pieceId) {
  if (!validPieceId(pieceId)) return null;
  const ref = await readSealed(refName(pieceId)).catch((err) => { throw err; });
  if (ref && ref.pathname) {
    const at = await locate(ref.pathname);
    if (at) return { ...at, pathname: ref.pathname };
  }
  const newest = (blobs) => blobs.slice().sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt))[0] || null;
  const prefixes = isPreview() ? [mediaPath(masterPrefix(pieceId)), masterPrefix(pieceId)] : [masterPrefix(pieceId)];
  for (const prefix of prefixes) {
    if (privateEnabled()) {
      const { blobs } = await listPrivate(prefix, 20);
      if (blobs.length) return { ...newest(blobs), private: true };
    }
    const { blobs } = await list({ prefix, limit: 20 });
    if (blobs.length) return newest(blobs);
  }
  return null;
}

/**
 * Check an image's decoded header: really JPEG or PNG, sane dimensions, not
 * a decompression bomb. Reads only the first part of a large file.
 * Returns { format, width, height } or throws a userFacing error.
 */
export async function inspectImage(buf, { formats = ['jpeg', 'png'], maxPixels = MASTER_MAX_PIXELS, maxSide = MASTER_MAX_SIDE, minSide = 1 } = {}) {
  const { default: sharp } = await import('sharp');
  let m;
  try { m = await sharp(buf, { limitInputPixels: false, failOn: 'none' }).metadata(); } catch {
    throw Object.assign(new Error('That file isn’t a readable image.'), { userFacing: true });
  }
  if (!formats.includes(m.format)) throw Object.assign(new Error(`That file is ${m.format || 'not an image'}, not ${formats.join(' or ')}.`), { userFacing: true });
  const w = m.width || 0; const h = m.height || 0;
  if (w < minSide || h < minSide) throw Object.assign(new Error('That image has no size.'), { userFacing: true });
  if (w > maxSide || h > maxSide || w * h > maxPixels) throw Object.assign(new Error(`That image is too large (${w} × ${h}; the most is ${maxSide} px a side and ${Math.round(maxPixels / 1e6)} megapixels).`), { userFacing: true });
  return { format: m.format, width: w, height: h };
}

// Full decoding can use substantially more memory than a header check.
// Bound new uploads conservatively until the real function-size gate runs.
export const MASTER_DECODE_MAX_PIXELS = 120000000;
export const MASTER_DECODE_MAX_BYTES = 200 * 1024 * 1024;

async function validateMaster(at, pathname) {
  const bad = (message) => Object.assign(new Error(message), { userFacing: true });
  if (!at.etag || at.size > MASTER_DECODE_MAX_BYTES) throw bad('The scan is too large or its stored version could not be verified.');
  let buf;
  if (at.private) {
    buf = await readPrivate(pathname);
  } else {
    const res = await fetchExact(at);
    if (!res.ok) throw bad('The new scan could not be read; the previous scan was kept.');
    buf = Buffer.from(await res.arrayBuffer());
  }
  if (buf.length !== at.size) throw bad('The scan was incomplete; the previous scan was kept.');
  const img = await inspectImage(buf, { maxPixels: MASTER_DECODE_MAX_PIXELS });
  const expected = pathname.endsWith('.png') ? 'png' : 'jpeg';
  if (img.format !== expected) throw bad('The scan contents do not match its file type.');
  try {
    const { default: sharp } = await import('sharp');
    // stats reads all pixels, rather than merely trusting the image header.
    await sharp(buf, { limitInputPixels: MASTER_DECODE_MAX_PIXELS, failOn: 'warning', sequentialRead: true }).stats();
  } catch {
    throw bad('The complete scan could not be decoded; the previous scan was kept.');
  }
  const after = at.private ? await headPrivate(pathname) : await head(pathname);
  if (!after.etag || after.etag !== at.etag || after.size !== at.size) throw bad('The scan changed during validation. Try again.');
  return img;
}

/**
 * Make an uploaded scan the piece's CURRENT scan, after checking it: it must
 * exist, be this piece's, have a size, and decode as a sane JPEG/PNG. Only
 * then is the reference switched (one conditional write). Nothing is
 * deleted here. Returns the new reference.
 */
export async function commitMaster(pieceId, pathname) {
  if (!validPieceId(pieceId) || !isMasterPathFor(pieceId, pathname)) throw Object.assign(new Error('That isn’t a scan of this piece.'), { userFacing: true });
  assertWritable(pathname);
  const at = await locate(pathname);
  if (!at || !(at.size > 0)) throw Object.assign(new Error('The new scan isn’t in storage yet, so the current one was kept.'), { userFacing: true });
  const img = await validateMaster(at, pathname);
  let ref;
  await updateSealed(refName(pieceId), (cur) => {
    ref = { pathname, size: at.size, ...img, at: Date.now(), previous: cur && cur.pathname !== pathname ? cur.pathname : (cur && cur.previous) || '' };
    return ref;
  }, { tries: 8 });
  return ref;
}

export function isMasterPathFor(pieceId, pathname) {
  const prefix = mediaPath(masterPrefix(pieceId));
  return typeof pathname === 'string' && pathname.startsWith(prefix) && /^[0-9a-f]{64}\.(jpg|png)$/.test(pathname.slice(prefix.length));
}

// Delete old scans of a piece: never the committed one, never one younger
// than MASTER_GRACE_MS (another upload may be on its way to being
// committed), and only in this deployment's own namespace. Refuses without
// a committed reference. Returns the number removed.
export async function pruneMasters(pieceId) {
  if (!validPieceId(pieceId)) return 0;
  const ref = await readSealed(refName(pieceId));
  if (!ref || !ref.pathname) throw Object.assign(new Error('No scan has been confirmed for this piece yet, so nothing was removed.'), { userFacing: true });
  if (!(await locate(ref.pathname))) throw Object.assign(new Error('The confirmed scan can’t be found, so nothing was removed.'), { userFacing: true });
  const cutoff = Date.now() - MASTER_GRACE_MS;
  const prefix = mediaPath(masterPrefix(pieceId));
  const stale = (b) => b.pathname !== ref.pathname && new Date(b.uploadedAt).getTime() < cutoff && mayChange(b.pathname);
  let removed = 0;
  if (privateEnabled()) {
    const { blobs } = await listPrivate(prefix, 100);
    const old = blobs.filter(stale).map((b) => b.url);
    if (old.length) { assertWritable(old.map((u, i) => blobs.filter(stale)[i].pathname)); await deletePrivate(old); removed += old.length; }
  }
  const { blobs } = await list({ prefix, limit: 100 });
  const oldPub = blobs.filter(stale);
  if (oldPub.length) { assertWritable(oldPub.map((b) => b.pathname)); await del(oldPub.map((b) => b.url)); removed += oldPub.length; }
  return removed;
}

/**
 * Move public scans into the private store, a few per run (production only).
 * Each copy is read back and compared byte for byte (SHA-256) with the
 * original before the public one is deleted. A private object that was
 * ALREADY there and differs is never deleted or overwritten: both are kept
 * and the scan is reported as a conflict for the owner. A copy this run made
 * that doesn't verify is removed (it never became anything's current scan).
 * Returns { moved, failed, conflicts, left }.
 */
export async function migrateMasters({ limit = 3 } = {}) {
  const out = { moved: 0, failed: 0, conflicts: 0, left: 0 };
  if (!privateEnabled() || !maintenanceAllowed()) return out;
  const { blobs } = await list({ prefix: 'masters/', limit: 1000 });
  out.left = blobs.length;
  for (const b of blobs.slice(0, limit)) {
    let created = false;
    try {
      const res = await fetch(`${b.url}${String(b.url).includes('?') ? '&' : '?'}v=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`read failed (${res.status})`);
      const bytes = Buffer.from(await res.arrayBuffer());
      const want = crypto.createHash('sha256').update(bytes).digest('hex');
      const type = /\.png$/i.test(b.pathname) ? 'image/png' : 'image/jpeg';
      const existing = await headPrivate(b.pathname).catch(() => null);
      if (!existing) { await putPrivate(b.pathname, bytes, type); created = true; }
      const copy = await readPrivate(b.pathname);
      const got = crypto.createHash('sha256').update(copy).digest('hex');
      if (got !== want || copy.length !== bytes.length) {
        if (created) {
          await deletePrivate([b.pathname]).catch(() => {});
          throw new Error('the private copy didn’t match');
        }
        out.conflicts += 1;
        console.error('scan move: a different private file already exists at', b.pathname, '- both kept');
        continue;
      }
      await del([b.url]);
      out.moved += 1;
      out.left -= 1;
    } catch (err) {
      out.failed += 1;
      console.error('scan move:', b.pathname, (err && err.message) || err);
    }
  }
  return out;
}

// ------------------------------------------------------ paid download copies
// A buyer never gets the scan's own address: it would work forever and for
// anyone they shared it with, refunds included. Each purchase gets its own
// copy at an address only the server can work out, and the daily job
// (api/studio.js digest) deletes copies older than DOWNLOAD_COPY_DAYS. The
// buyer's link from their receipt makes a fresh copy if theirs is gone, while
// the purchase is still within its limits (api/checkout.js).
export const DOWNLOAD_PREFIX = 'downloads/';
export const DOWNLOAD_COPY_DAYS = 7;
const copySecret = () => process.env.STUDIO_DATA_KEY || process.env.ADMIN_PASSWORD || process.env.STRIPE_SECRET_KEY || 'downloads';

const copyTag = (sessionId) => crypto.createHmac('sha256', copySecret()).update(`download:${sessionId}`).digest('hex').slice(0, 48);

/** Delete a purchase's copy now (on a refund or a dispute, api/webhook.js). */
export async function removePurchaseCopy(sessionId) {
  const { blobs } = await list({ prefix: mediaPath(`${DOWNLOAD_PREFIX}${copyTag(sessionId)}`), limit: 10 });
  if (blobs.length) { assertWritable(blobs.map((b) => b.pathname)); await del(blobs.map((b) => b.url)); }
  return blobs.length;
}

export async function purchaseCopy(sessionId, master) {
  // A private scan: a signed link that expires in minutes, no copy needed.
  if (master && master.private) {
    const link = await signedLink(master.pathname);
    return { url: link, downloadUrl: link };
  }
  const ext = (String(master.pathname || master.url).match(/\.(jpe?g|png)(?:$|\?)/i) || [, 'jpg'])[1].toLowerCase();
  const tag = copyTag(sessionId);
  const path = mediaPath(`${DOWNLOAD_PREFIX}${tag}.${ext}`);
  assertWritable(path);
  try {
    const found = await head(path);
    if (found) return found;
  } catch { /* not made yet */ }
  return copy(master.url, path, { access: 'public', addRandomSuffix: false });
}

export async function pruneDownloadCopies(days = DOWNLOAD_COPY_DAYS) {
  const cutoff = Date.now() - days * 86400e3;
  let removed = 0;
  let cursor;
  do {
    const page = await list({ prefix: mediaPath(DOWNLOAD_PREFIX), limit: 1000, cursor });
    const oldBlobs = page.blobs.filter((b) => new Date(b.uploadedAt).getTime() < cutoff && mayChange(b.pathname));
    if (oldBlobs.length) { assertWritable(oldBlobs.map((b) => b.pathname)); await del(oldBlobs.map((b) => b.url)); removed += oldBlobs.length; }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return removed;
}

// Email the studio inbox (Zoho Mail, or FormSubmit until Zoho is set up).
export async function notifyStudio(subject, fields) {
  return sendToStudio(subject, fields);
}

async function printful(path, options = {}) {
  const res = await fetch(`${PRINTFUL_API}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${await getSetting('PRINTFUL_API_KEY')}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, ok: res.ok, data };
}

function recipientFrom(session) {
  const ship = (session.collected_information && session.collected_information.shipping_details)
    || session.shipping_details || null;
  if (!ship || !ship.address) return null;
  const a = ship.address;
  return {
    name: ship.name || '',
    address1: a.line1 || '',
    address2: a.line2 || '',
    city: a.city || '',
    state_code: a.state || '',
    country_code: a.country || '',
    zip: a.postal_code || '',
    email: (session.customer_details && session.customer_details.email) || '',
  };
}

/**
 * Send a paid print order to Printful, exactly once. Safe to call again for
 * the same session (a retried webhook): the PaymentIntent's metadata and
 * Printful's own external_id both say whether it was already placed. Throws
 * on failure so the webhook answers 500 and Stripe retries.
 */
// Only one request at a time may place a given order: two webhook
// deliveries (or a delivery and the daily sweep) arriving together both
// passed the "already placed?" checks before either placed it. The lease
// (api/_claims.js) lets exactly one through; the other fails with a retry,
// and by then the order id is stamped. Printful's external_id (the
// PaymentIntent id) is the second guard.
export async function fulfillPrint(stripe, sessionId, cfg) {
  const lease = `print-${String(sessionId).replace(/[^\w-]/g, '').slice(0, 80)}`;
  const token = await beginOnce(lease);
  if (!token) {
    // Already placed (the lease is finished): say so instead of asking for a retry.
    const done = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['payment_intent'] }).catch(() => null);
    const pm = done && done.payment_intent && typeof done.payment_intent === 'object' ? (done.payment_intent.metadata || {}) : {};
    if (pm.printful_order_id) return { already: pm.printful_order_id };
    const e = new Error('This print order is being placed by another request; Stripe will retry.');
    e.retry = true;
    throw e;
  }
  let result;
  try {
    result = await placePrintOrder(stripe, sessionId, cfg);
  } catch (err) {
    await abandonOnce(lease, token).catch(() => {});
    throw err;
  }
  // Done for good once an order exists; otherwise (not paid yet) let a later try in.
  if (result && (result.placed || result.already)) await finishOnce(lease, token); else await abandonOnce(lease, token);
  return result;
}

async function placePrintOrder(stripe, sessionId, cfg) {
  const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['payment_intent'] });
  const md = session.metadata || {};
  if (md.kind !== 'print' || !isOurs(await ownership(md))) return { skipped: 'not a print order' };
  if (session.payment_status !== 'paid') return { skipped: 'not paid yet' };
  const pi = session.payment_intent && typeof session.payment_intent === 'object' ? session.payment_intent : null;
  if (!pi) throw new Error('Paid print order has no PaymentIntent.');
  if (pi.metadata && pi.metadata.printful_order_id) return { already: pi.metadata.printful_order_id };

  const fail = async (reason) => {
    // One email per order, not one per Stripe retry.
    if (!(pi.metadata && pi.metadata.print_error_notified === '1')) {
      const sent = await notifyStudio(`Print order needs attention — ${md.piece || md.pieceId}`, {
        problem: reason,
        piece: md.piece || md.pieceId,
        format: md.printLabel || md.printId,
        buyer_email: (session.customer_details && session.customer_details.email) || '',
        stripe_payment: pi.id,
        what_to_do: 'The customer has paid. Fix the problem and the order will be retried automatically for up to 3 days, or place it by hand in Printful and refund nothing.',
      });
      if (sent) await stripe.paymentIntents.update(pi.id, { metadata: { print_error_notified: '1' } });
    }
    throw new Error(reason);
  };

  // A preview copy never places a real print order (it would print and ship,
  // billed to the studio's Printful account), and never writes a print file.
  if (process.env.VERCEL_ENV === 'preview') return { skipped: 'preview copy: no print order sent to Printful' };
  if (!(await getSetting('PRINTFUL_API_KEY'))) return fail('Printful isn’t connected: add its token on the admin Connections screen.');
  const product = printSettings(cfg).products.find((p) => p.id === md.printId);
  if (!product) return fail(`Print format "${md.printId}" is no longer in js/config.js.`);
  const master = await findMaster(md.pieceId);
  if (!master) return fail('No hi-res scan is stored for this painting.');
  const recipient = recipientFrom(session);
  if (!recipient) return fail('Stripe collected no shipping address.');

  // external_id is the PaymentIntent id (27 characters; Printful allows 32),
  // so if an earlier attempt placed the order but crashed before stamping
  // Stripe, this finds it instead of printing a second copy.
  const existing = await printful(`/orders/@${encodeURIComponent(pi.id)}`);
  let orderId = existing.ok && existing.data && existing.data.result ? existing.data.result.id : null;

  let fileUrl = master.url;
  let fileNote = '';
  if (!orderId && master.private) {
    // The fallback (whole scan) for a private scan: a signed link Printful
    // can fetch for a day. Only used if cutting the print file fails.
    fileUrl = await signedLink(master.pathname, 24 * 3600).catch(() => '');
  }
  if (!orderId) {
    // Printful gets a file cut to the print's exact shape and pixel size, from
    // the crop chosen in /admin. If that somehow fails, the paid order still
    // goes through with the whole scan (Printful fits it to the paper) and
    // the studio email says to check it, rather than leaving a buyer waiting.
    try {
      const built = await buildPrintFile(master, product, md.crop, md.pieceId);
      fileUrl = built.url;
      fileNote = `${built.width} × ${built.height} px, ${built.enlarged}`;
    } catch (err) {
      fileNote = `Could not cut the print file (${String((err && err.message) || err).slice(0, 200)}), so Printful got the whole scan. Check the crop on this order in Printful before it prints.`;
    }
    if (!fileUrl) return fail('The print file couldn’t be prepared from the private scan. Check the scan in the admin.');
    const placed = await printful('/orders', {
      method: 'POST',
      body: JSON.stringify({
        external_id: pi.id,
        recipient,
        items: [{
          variant_id: product.printfulVariantId,
          quantity: 1,
          name: `${md.piece || 'Painting'} — ${product.label}`,
          files: [{ url: fileUrl }],
        }],
        // Stripe has already taken payment, so skip Printful's draft step.
        confirm: true,
      }),
    });
    if (!placed.ok || !placed.data || !placed.data.result) {
      const detail = placed.data && placed.data.error ? JSON.stringify(placed.data.error) : `HTTP ${placed.status}`;
      return fail(`Printful refused the order: ${detail}`);
    }
    orderId = placed.data.result.id;
  }

  await stripe.paymentIntents.update(pi.id, { metadata: { printful_order_id: String(orderId) } });
  await notifyStudio(`Print sold — ${md.piece || md.pieceId}`, {
    piece: md.piece || md.pieceId,
    format: product.label,
    amount: `$${(session.amount_total / 100).toFixed(2)} (incl. shipping and tax)`,
    printful_order: String(orderId),
    ...(fileNote ? { print_file: fileNote } : {}),
    ship_to: `${recipient.name}, ${recipient.city}, ${recipient.state_code}`,
    buyer_email: recipient.email,
  });
  return { placed: orderId };
}

/**
 * Cut the print file for one format: the crop chosen in /admin (or a centred
 * one), resized to the exact pixels Printful wants for that size. Stored at an
 * unguessable path, since it's nearly as good as the paid download.
 * `crop` is the "x,y,w,h" fractions string carried in checkout metadata.
 */
export async function buildPrintFile(master, product, crop, pieceId) {
  const { default: sharp } = await import('sharp');
  let input;
  if (master && typeof master === 'object' && master.private) {
    input = await readPrivate(master.pathname);
  } else {
    const res = await fetch(typeof master === 'string' ? master : master.url);
    if (!res.ok) throw new Error(`could not read the scan (HTTP ${res.status})`);
    input = Buffer.from(await res.arrayBuffer());
  }
  // The crop was chosen on the photo the right way up, so measure it the
  // right way up: orientations 5-8 are stored on their side.
  const meta = await sharp(input, { limitInputPixels: 300000000 }).metadata();
  const sideways = (meta.orientation || 1) >= 5;
  const W = sideways ? meta.height : meta.width;
  const H = sideways ? meta.width : meta.height;
  const fractions = cleanCrop(parseCropParam(crop)) || centeredCrop(product.aspect, W, H);
  const px = cropToPixels(fractions, W, H);
  const size = printFileSize(product, px.width, px.height);
  const grow = Math.max(size.w / px.width, size.h / px.height);
  // rotate() before extract(): apply the orientation flag, then cut.
  let img = sharp(input, { limitInputPixels: 300000000 })
    .rotate()
    .extract(px)
    // cover, not fill: if a stored crop isn't exactly the print's shape (say
    // the sizes change later), trim the sliver rather than stretch the painting.
    .resize(size.w, size.h, { kernel: 'lanczos3', fit: 'cover', position: 'centre' });
  if (grow > 1.05) img = img.sharpen({ sigma: 0.6 });
  const out = await img
    .toColorspace('srgb')
    .jpeg({ quality: 92, chromaSubsampling: '4:4:4', mozjpeg: true })
    .withMetadata({ density: 150 })
    .toBuffer();
  const printPath = mediaPath(`prints/${pieceId}/${crypto.randomBytes(24).toString('hex')}.jpg`);
  assertWritable(printPath);
  const blob = await put(printPath, out, {
    access: 'public',
    contentType: 'image/jpeg',
    addRandomSuffix: false,
  });
  return {
    url: blob.url,
    width: size.w,
    height: size.h,
    enlarged: enlargement(product, px.width, px.height).text,
  };
}

// "0.05,0.1,0.9,0.8" → { x, y, w, h }; anything else → null.
export function parseCropParam(text) {
  const parts = String(text || '').split(',').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const [x, y, w, h] = parts;
  return { x, y, w, h };
}

// The crop for one format as a short string for Stripe metadata (≤ 500 chars).
export function cropParam(piece, printId) {
  const c = cleanCrop(piece && piece.printCrops && piece.printCrops[printId]);
  return c ? [c.x, c.y, c.w, c.h].join(',') : '';
}
