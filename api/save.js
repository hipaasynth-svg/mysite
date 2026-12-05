import crypto from 'node:crypto';
// The admin page's Save button hits this route with the full desired state
// (which photo URLs are in which gallery, plus the collaborator content).
// It overwrites the single manifest.json blob the public site reads from.
//
// It also has one narrow action, for changing prices without the admin page:
//   POST { action: "set-prices", prices: [{ id, price }], dryRun? }
// Authorized by the admin password OR the price-only key (ADMIN_API_TOKEN,
// see _auth.js). It reads the exact current manifest, changes only the
// `price` of the listed pieces (paintings or sculptures), and writes it back.
// Nothing else in the manifest is touched. `dryRun: true` reports the change
// without saving.
import { refuseLarge, LIMITS } from './_limits.js';
import { claimSale, releaseManualSale } from './_claims.js';
import { isOwner, hasPriceToken, whoIs } from './_auth.js';
import { limitHelperSave, logHelper } from './_helpers.js';
import { EMPTY_MANIFEST, writeManifest, readManifestForWrite } from './_manifest.js';
import { cleanCrop } from '../js/print-prep-math.js';

const GALLERY_KEYS = Object.keys(EMPTY_MANIFEST.galleries);

function sanitizeCrops(input) {
  const out = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out;
  Object.keys(input).slice(0, 10).forEach((id) => {
    if (!/^[a-z0-9-]{1,40}$/.test(id)) return;
    const c = cleanCrop(input[id]);
    if (c) out[id] = c;
  });
  return out;
}

async function setPrices(req, res, body) {
  if (!hasPriceToken(req) && !(await isOwner(req))) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  const list = Array.isArray(body.prices) ? body.prices : null;
  if (!list || list.length === 0 || list.length > 50) {
    res.status(400).json({ error: 'Send prices: [{ id, price }] (1 to 50 items).' });
    return;
  }
  const wanted = new Map();
  for (const item of list) {
    const id = item && typeof item.id === 'string' ? item.id.slice(0, 64) : '';
    const n = Number(String(item && item.price != null ? item.price : '').replace(/[$,\s]/g, ''));
    if (!id || !Number.isFinite(n) || n < 1 || n > 100000) {
      res.status(400).json({ error: `Invalid entry: ${JSON.stringify(item).slice(0, 120)}. Each needs an id and a price from $1 to $100,000.` });
      return;
    }
    // Stored the way /admin stores a typed price: digits, no "$" or commas.
    wanted.set(id, String(Math.round(n * 100) / 100));
  }

  // The exact current copy, never the CDN copy or the empty fallback: this
  // is a read-modify-write, and writing back a failed read would wipe the site.
  const cur = await readManifestForWrite();
  const manifest = cur && cur.manifest;
  if (!manifest) {
    res.status(503).json({ error: 'Could not read the current manifest, so nothing was changed. Try again in a minute.' });
    return;
  }

  const changes = [];
  const reprice = (store) => (manifest[store] || []).map((p) => {
    if (!p || !wanted.has(p.id)) return p;
    const next = wanted.get(p.id);
    changes.push({ id: p.id, store, title: p.title || '', from: p.price || '', to: next });
    return { ...p, price: next };
  });
  const paintings = reprice('paintings');
  const sculptures = reprice('sculptures');
  const notFound = [...wanted.keys()].filter((id) => !changes.some((c) => c.id === id));

  if (body.dryRun === true || changes.length === 0) {
    res.status(200).json({ ok: true, saved: false, dryRun: body.dryRun === true, changes, notFound });
    return;
  }
  try {
    await writeManifest({ ...manifest, paintings, sculptures }, { etag: cur.etag });
    res.status(200).json({ ok: true, saved: true, changes, notFound });
  } catch (err) {
    if (err.conflict) { res.status(409).json({ error: 'The listings changed at the same moment (a sale or a save). Nothing was changed; send it again.' }); return; }
    res.status(500).json({ error: 'Save failed', detail: String((err && err.message) || err) });
  }
}

import { refuseDuringRestore } from './_maintenance.js';

export default async function handler(req, res) {
  if (refuseDuringRestore(res)) return;
  if (req.method === 'POST' && refuseLarge(req, res, LIMITS.listings)) return;
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  if (req.body && req.body.action === 'set-prices') {
    await setPrices(req, res, req.body);
    return;
  }
  const who = await whoIs(req);
  if (!who) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  const body = req.body || {};
  const galleries = {};
  for (const key of GALLERY_KEYS) {
    const list = Array.isArray(body.galleries?.[key]) ? body.galleries[key] : [];
    galleries[key] = list.filter((url) => typeof url === 'string' && url.length > 0);
  }

  // Background slideshow — a plain list of photo URLs (max 20).
  const background = (Array.isArray(body.background) ? body.background : [])
    .filter((url) => typeof url === 'string' && url.length > 0)
    .slice(0, 20);

  // For-sale stores — each item carries its own photo, price, and Stripe link.
  // Sanitize every field and keep only items that actually have a photo. The
  // sculptures and paintings stores share the exact same object shape.
  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  const newId = () => `p_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const ALLOWED_STATUS = new Set(['available', 'reserved', 'sold']);
  const sanitizePieces = (list, max) => (Array.isArray(list) ? list : [])
    .filter((p) => p && typeof p.url === 'string' && p.url.length > 0)
    .slice(0, max)
    .map((p) => ({
      // Stable id so a Stripe purchase can be matched back to this piece.
      id: (typeof p.id === 'string' && p.id) ? p.id.slice(0, 64) : newId(),
      url: p.url,
      title: str(p.title, 200),
      medium: str(p.medium, 100),
      size: str(p.size, 60),
      // Short story shown on the piece's own page and used as its search
      // description.
      story: str(p.story, 2000),
      // Custom image alt / SEO text. When set, it's used verbatim for the
      // photo's alt text instead of the auto-generated one.
      alt: str(p.alt, 300),
      price: str(p.price, 60),
      buyUrl: str(p.buyUrl, 500),
      stripePriceId: str(p.stripePriceId, 200),
      status: ALLOWED_STATUS.has(p.status) ? p.status : 'available',
      // Prints & downloads (see api/_prints.js). Only that a hi-res scan
      // exists and its pixel size are stored here — never its address, since
      // this manifest is public and the scan is what download buyers pay for.
      hasMaster: p.hasMaster === true,
      masterW: Number.isInteger(p.masterW) && p.masterW > 0 ? Math.min(p.masterW, 100000) : 0,
      masterH: Number.isInteger(p.masterH) && p.masterH > 0 ? Math.min(p.masterH, 100000) : 0,
      prints: (Array.isArray(p.prints) ? p.prints : [])
        .filter((id) => typeof id === 'string' && /^[a-z0-9-]{1,40}$/.test(id))
        .slice(0, 10),
      download: p.download === true,
      // Per-format print crops from the print-prep editor: { formatId: { x, y,
      // w, h } } as fractions of the scan. Harmless to publish.
      printCrops: sanitizeCrops(p.printCrops),
    }));

  // Caps are only a sanity bound. New pieces go FIRST, so a cap the admin can
  // reach would silently drop the oldest piece on save. Over it, refuse.
  const MAX_PIECES = 200;
  for (const key of ['paintings', 'sculptures']) {
    if (Array.isArray(body[key]) && body[key].length > MAX_PIECES) {
      res.status(400).json({ error: `Too many ${key} (${body[key].length}); the limit is ${MAX_PIECES}.` });
      return;
    }
  }
  const paintings = sanitizePieces(body.paintings, MAX_PIECES);
  const sculptures = sanitizePieces(body.sculptures, MAX_PIECES);

  // Hero "Current Projects" slides — photo plus overlay text and a button.
  // Button links are limited to web/mail/phone links, on-page #anchors, and
  // same-site paths, so a saved slide can never carry a script URL.
  const safeLink = (v) => {
    const s = str(v, 500).trim();
    if (!s) return '';
    if (/^(https?:|mailto:|tel:)/i.test(s) || s.startsWith('#') || (s.startsWith('/') && !s.startsWith('//'))) return s;
    return '';
  };
  const projects = (Array.isArray(body.projects) ? body.projects : [])
    .filter((p) => p && typeof p.url === 'string' && /^(https?:\/\/|\/(?!\/))/i.test(p.url))
    .slice(0, 8)
    .map((p) => ({
      id: (typeof p.id === 'string' && p.id) ? p.id.slice(0, 64) : newId(),
      url: p.url,
      alt: str(p.alt, 300),
      tag: str(p.tag, 60),
      title: str(p.title, 140),
      blurb: str(p.blurb, 400),
      ctaLabel: str(p.ctaLabel, 60),
      ctaUrl: safeLink(p.ctaUrl),
    }));

  const collab = body.collaborator || {};
  const collaborator = {
    photo: typeof collab.photo === 'string' ? collab.photo : '',
    headline: typeof collab.headline === 'string' ? collab.headline.slice(0, 200) : '',
    bio: typeof collab.bio === 'string' ? collab.bio.slice(0, 2000) : '',
  };

  const bioIn = body.bio || {};
  const bio = { photo: typeof bioIn.photo === 'string' ? bioIn.photo : '' };

  // The /window page's opening photo must be one of the photos saved above, so
  // removing that photo from the site also drops it there (back to the default).
  const onSite = new Set([
    ...Object.values(galleries).flat(),
    ...background,
    ...paintings.map((p) => p.url),
    ...sculptures.map((p) => p.url),
  ]);
  const windowHero = typeof body.windowHero === 'string' && onSite.has(body.windowHero) ? body.windowHero : '';

  // Never overwrite something newer than what this admin page loaded: a sale
  // that marked a piece Sold, a save from another phone or computer, or a
  // price change. The page sends back the revision it loaded (baseRev); if
  // the stored one has moved on, the save is refused and nothing changes.
  // The write itself is conditional on the blob's ETag, so two saves landing
  // in the same instant can't both win either.
  const cur = await readManifestForWrite();
  if (!cur) {
    res.status(503).json({ error: 'Couldn’t read the current listings, so nothing was saved (saving now could wipe them). Try again in a minute.' });
    return;
  }
  const baseRev = Number.isInteger(body.baseRev) ? body.baseRev : null;
  if (baseRev === null) {
    res.status(409).json({ error: 'This admin page is out of date. Reload it, then make your change again.', reload: true });
    return;
  }
  if (baseRev !== cur.manifest.rev) {
    res.status(409).json({ error: 'Something changed since you opened this page (a sale, or a save from another device). Nothing was saved, so nothing was overwritten. Reload to get the latest, then make your change again.', reload: true, rev: cur.manifest.rev });
    return;
  }

  let manifest = { galleries, background, paintings, sculptures, projects, collaborator, bio, windowHero, rev: cur.manifest.rev };

  // A helper's save keeps what only the owner may change (api/_helpers.js).
  let helperNote = '';
  if (who.role === 'helper') {
    const limited = limitHelperSave(manifest, cur.manifest, who);
    if (limited.error) { res.status(403).json({ error: limited.error }); return; }
    manifest = limited.manifest;
    helperNote = limited.summary;
  }

  // Sales bookkeeping for originals (api/_claims.js). The listing round
  // comes from the STORED copy, never the browser: relisting a sold piece
  // starts a fresh round (so it can be sold again), and marking a piece Sold
  // by hand (sold in person) takes that round's sale claim, so an online
  // payment for it arriving at the same moment is refunded, not a second sale.
  const prevById = new Map([...(cur.manifest.paintings || []), ...(cur.manifest.sculptures || [])].map((p) => [p.id, p]));
  const manualClaims = [];
  const stamp = (list) => (list || []).map((p) => {
    const prev = prevById.get(p.id);
    let listing = prev && Number.isInteger(prev.listing) ? prev.listing : 0;
    const was = prev ? (prev.status || 'available') : 'available';
    const now = p.status || 'available';
    if (prev && was === 'sold' && now !== 'sold') listing += 1;
    if (now === 'sold' && was !== 'sold') manualClaims.push({ id: p.id, round: listing });
    const next = { ...p };
    if (listing) next.listing = listing; else delete next.listing;
    return next;
  });
  manifest = { ...manifest, paintings: stamp(manifest.paintings), sculptures: stamp(manifest.sculptures) };
  // Each by-hand claim carries this save's own token, so if the save fails it
  // gives back ONLY the claims it took (never one another save holds). If
  // taking any claim fails partway, the ones already taken are given back
  // and nothing is saved.
  const token = crypto.randomBytes(12).toString('hex');
  const by = who.role === 'helper' ? `helper:${who.id}` : 'owner';
  const taken = [];
  const giveBack = async () => { for (const c of taken) await releaseManualSale(c.id, c.round, token).catch(() => {}); };
  try {
    for (const c of manualClaims) {
      const { won } = await claimSale(c.id, c.round, { manual: true, token, by });
      if (won) taken.push(c);
    }
  } catch (err) {
    await giveBack();
    res.status(503).json({ error: 'Couldn’t record the sale(s) just now, so nothing was saved. Try again in a minute.', detail: String((err && err.message) || err) });
    return;
  }

  try {
    const rev = await writeManifest(manifest, { etag: cur.etag });
    if (helperNote) await logHelper(who, helperNote);
    res.status(200).json({ ok: true, rev });
  } catch (err) {
    // Nothing was saved: give back any by-hand sale claims taken above.
    await giveBack();
    if (err.conflict) { res.status(409).json({ error: 'Another save landed at the same moment. Nothing was saved. Reload and try again.', reload: true }); return; }
    res.status(500).json({ error: 'Save failed', detail: String(err && err.message || err) });
  }
}
