// Shared manifest helpers. The manifest is a single small JSON file stored
// in Vercel Blob at a fixed path, holding which photo URLs belong to which
// gallery plus the collaborator section's content. It's the one thing the
// admin "Save" button writes, and the one thing the public site reads.
import { fetchExact } from './_blobread.js';
import { head, put, BlobNotFoundError, BlobPreconditionFailedError } from '@vercel/blob';
import { siteInfo } from './_config.js';

// Preview deployments (every branch, e.g. the v2 rebuild) share this
// project's Blob store with the live site. So a preview reads AND writes its
// own copy, data/manifest-preview.json, and until something is saved there it
// shows the live listings read-only. A test save on a preview can never change
// what visitors to the live site see.
export const IS_PREVIEW = process.env.VERCEL_ENV === 'preview';
const LIVE_PATH = 'data/manifest.json';
export const MANIFEST_PATH = IS_PREVIEW ? 'data/manifest-preview.json' : LIVE_PATH;

export const EMPTY_MANIFEST = {
  galleries: { featured: [], studio: [], stones: [], silverRings: [], process: [] },
  // Full-screen background slideshow images (array of photo URLs).
  background: [],
  // Finished paintings for sale — array of { url, title, medium, size, price,
  // buyUrl, stripePriceId, status } objects, managed from /admin.
  paintings: [],
  // Finished sculptures for sale — same object shape as paintings, managed
  // from /admin. Shown as its own carousel at the top of the page.
  sculptures: [],
  // Hero "Current Projects" slideshow — array of { id, url, alt, tag, title,
  // blurb, ctaLabel, ctaUrl } objects, managed from /admin.
  projects: [],
  collaborator: { photo: '', headline: '', bio: '' },
  bio: { photo: '' },
  // Opening photo of /window (the window QR code page): one URL already used
  // elsewhere in this manifest, or '' for the first Featured Work photo.
  windowHero: '',
};

// The manifest always lives at the same public URL (fixed pathname, no random
// suffix), so visitors' requests read it straight from that URL. That's a CDN
// read: a cache HIT is free on Vercel Blob. Calling head() first, as this code
// used to on every read, is billed as a Blob "simple operation" EVERY time —
// and with /api/gallery, /api/home, the piece pages, and the sitemap all
// reading the manifest, those calls blew through the Hobby plan's 10,000/month
// and Vercel blocked the store (every photo on the site went down).
// The store's public host comes from js/config.js (site.blobHost), or
// BLOB_MANIFEST_URL. A new site that hasn't filled it in finds it with one
// head() per server instance instead (see liveUrl below).
const BLOB_HOST = (() => { try { return siteInfo().blobHost; } catch { return ''; } })();
let LIVE_URL = process.env.BLOB_MANIFEST_URL || (BLOB_HOST ? `https://${BLOB_HOST}/data/manifest.json` : '');
const previewOf = (u) => u.replace(/manifest\.json$/, 'manifest-preview.json');
export let MANIFEST_URL = LIVE_URL ? (IS_PREVIEW ? previewOf(LIVE_URL) : LIVE_URL) : '';
async function liveUrl() {
  if (LIVE_URL) return LIVE_URL;
  try {
    const meta = await head(LIVE_PATH);
    LIVE_URL = meta.url.split('?')[0];
    MANIFEST_URL = IS_PREVIEW ? previewOf(LIVE_URL) : LIVE_URL;
  } catch { /* nothing saved yet */ }
  return LIVE_URL;
}

// Newest work first, everywhere the site lists it (owner's call, 2026-11-26).
// Every upload's file name starts with its upload time in milliseconds
// (api/upload.js: gallery/<folder>/<Date.now()>-<random>.<ext>), so sorting
// on that puts the latest painting, carving or photo first without anyone
// having to reorder anything. A photo with no time in its name (an old or
// hand-made link) keeps its place, after the timed ones.
function uploadedAt(url) {
  const m = /\/(\d{13})-[a-z0-9]+\.[a-z0-9]+(?:[?#].*)?$/i.exec(String(url || ''));
  return m ? Number(m[1]) : 0;
}
function newestFirst(list, urlOf = (x) => x) {
  return list
    .map((item, i) => ({ item, i, t: uploadedAt(urlOf(item)) }))
    .sort((a, b) => (b.t - a.t) || (a.i - b.i))
    .map((x) => x.item);
}

export function normalize(data) {
  const galleries = { ...EMPTY_MANIFEST.galleries, ...(data.galleries || {}) };
  Object.keys(galleries).forEach((k) => {
    galleries[k] = Array.isArray(galleries[k]) ? newestFirst(galleries[k]) : [];
  });
  const pieceUrl = (p) => (p && p.url) || '';
  return {
    galleries,
    background: Array.isArray(data.background) ? data.background : [],
    paintings: Array.isArray(data.paintings) ? newestFirst(data.paintings, pieceUrl) : [],
    sculptures: Array.isArray(data.sculptures) ? newestFirst(data.sculptures, pieceUrl) : [],
    projects: Array.isArray(data.projects) ? data.projects : [],
    collaborator: { ...EMPTY_MANIFEST.collaborator, ...(data.collaborator || {}) },
    bio: { ...EMPTY_MANIFEST.bio, ...(data.bio || {}) },
    windowHero: typeof data.windowHero === 'string' ? data.windowHero : '',
    // Revision: goes up by one on every write. The admin sends back the one
    // it loaded, and a save over a newer revision is refused (see save.js).
    rev: Number.isInteger(data.rev) && data.rev >= 0 ? data.rev : 0,
    savedAt: typeof data.savedAt === 'string' ? data.savedAt : '',
  };
}

// Exact latest copy, straight from the store (bypassing the CDN). Costs Blob
// operations, so it's only for rare, correctness-critical paths: the admin
// page, checkout (price + sold status), and the Stripe webhook (read-modify-
// write). Returns null on failure. Exported as readManifestExact for writers
// that must never mistake a failed read for an empty site (see set-prices in
// save.js): readManifest({ fresh: true }) falls back to EMPTY_MANIFEST, and
// writing that back would wipe every photo and piece.
export async function readManifestExact() {
  const cur = await readManifestForWrite();
  return cur ? cur.manifest : null;
}

// The exact latest copy plus its ETag, for a read-modify-write: pass the
// etag to writeManifest and the write only lands if nobody else wrote in
// between. A store with no manifest yet (a brand-new site) reads as empty
// with etag null, and writeManifest then only CREATES it (two first saves
// can't overwrite each other). Any other failure returns null: never write
// after that. The content is checked to be the same version head() reported
// (_blobread.js), so a minute-old CDN copy is never written back.
export async function readManifestForWrite() {
  for (let i = 0; i < 3; i += 1) {
    let meta;
    try {
      meta = await head(MANIFEST_PATH);
    } catch (err) {
      if (!(err instanceof BlobNotFoundError)) return null; // a failed read is not "empty"
      // A preview with nothing saved yet starts from the live listings; its
      // first save creates its own file (etag null → create only).
      if (IS_PREVIEW) {
        try {
          const res = await fetch(await liveUrl(), { cache: 'no-store' });
          return res.ok ? { manifest: normalize(await res.json()), etag: null } : null;
        } catch { return null; }
      }
      return { manifest: normalize({}), etag: null };
    }
    try {
      const res = await fetchExact(meta);
      return res.ok ? { manifest: normalize(await res.json()), etag: meta.etag || null } : null;
    } catch (err) {
      if (!err.stale) return null; // includes an unverifiable version: never write
      // Changed while being read: read again.
    }
  }
  return null;
}

// Read the manifest. Default: the cheap CDN read (may be up to ~1 minute
// behind a save). `{ fresh: true }`: the exact latest copy (see readManifestForWrite).
export async function readManifest({ fresh = false } = {}) {
  if (fresh) return (await readManifestExact()) || EMPTY_MANIFEST;
  try {
    await liveUrl();
    if (!MANIFEST_URL) return EMPTY_MANIFEST; // a new site with nothing saved yet
    let res = await fetch(MANIFEST_URL);
    if (!res.ok && IS_PREVIEW) res = await fetch(LIVE_URL);
    if (res.ok) return normalize(await res.json());
    // 404: nothing saved yet. Anything else (e.g. 403 "store is blocked"):
    // don't retry with paid calls; show the empty site until it recovers.
    return EMPTY_MANIFEST;
  } catch {
    return EMPTY_MANIFEST;
  }
}

// Write the manifest blob, one revision past `manifest.rev`.
//   { etag: "<etag>" } (from readManifestForWrite): only if the blob is still
//     that version.
//   { etag: null } (readManifestForWrite found nothing saved): only if the
//     blob still doesn't exist.
// Either way a lost race throws an error with .conflict = true and nothing is
// written. Called with no etag at all, the write is unconditional; that is
// only for seeding a store (tests, a restore into an empty store).
// Returns the new revision.
export async function writeManifest(manifest, opts = {}) {
  const rev = (Number.isInteger(manifest.rev) ? manifest.rev : 0) + 1;
  const conditional = Object.prototype.hasOwnProperty.call(opts, 'etag');
  const etag = opts.etag;
  try {
    await put(MANIFEST_PATH, JSON.stringify({ ...manifest, rev, savedAt: new Date().toISOString() }), {
      access: 'public',
      contentType: 'application/json',
      addRandomSuffix: false,
      ...(conditional && etag ? { allowOverwrite: true, ifMatch: etag }
        : conditional ? { allowOverwrite: false }
          : { allowOverwrite: true }),
      // Keep CDN copies short-lived so a save shows on the site within about a
      // minute (readManifest reads through the CDN). Default would be 1 month.
      cacheControlMaxAge: 60,
    });
  } catch (err) {
    const createRaced = conditional && !etag && /exist/i.test(String((err && err.message) || ''));
    if (err instanceof BlobPreconditionFailedError || createRaced) {
      const e = new Error('The listings changed while this was being saved.');
      e.conflict = true;
      throw e;
    }
    throw err;
  }
  return rev;
}

// Read, change, write, retrying if someone else wrote in between. `change`
// gets the current manifest and returns the new one, or null for "nothing to
// do". Used where a write must not be lost (marking a sale Sold).
export async function updateManifest(change, tries = 4) {
  for (let i = 0; i < tries; i += 1) {
    const cur = await readManifestForWrite();
    if (!cur) throw new Error('Could not read the listings.');
    const next = await change(cur.manifest);
    if (!next) return cur.manifest.rev;
    try {
      return await writeManifest({ ...next, rev: cur.manifest.rev }, { etag: cur.etag });
    } catch (err) {
      if (!err.conflict || i === tries - 1) throw err;
    }
  }
  return null;
}
