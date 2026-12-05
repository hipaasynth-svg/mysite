// Environment isolation for media files (photos, scans, print files,
// download copies), second review 2026-12-05.
//
// A preview deployment usually shares the production Blob store (the same
// BLOB_READ_WRITE_TOKEN). Records and the listings file already have their
// own preview copies (…-preview.bin, data/manifest-preview.json); media now
// does too:
//   • everything a preview WRITES goes under `preview/` (mediaPath);
//   • a preview may only DELETE or overwrite paths under `preview/`, its own
//     preview records, or its preview listings file (assertWritable). Any
//     other path is refused with err.isolation, before any call to storage;
//   • scheduled maintenance (pruning, scan migration) never runs outside
//     production.
// Reading production media from a preview is allowed (to show the same
// photos), never changing it.
//
// Strongest setup (recommended): give the Preview environment its own Blob
// store in Vercel (connect a second store to Preview only), so a preview
// can't even reach production's files. This guard holds either way.
import { IS_PREVIEW } from './_manifest.js';

export const PREVIEW_PREFIX = 'preview/';
export const isPreview = () => IS_PREVIEW;
export const mediaPath = (p) => (IS_PREVIEW ? `${PREVIEW_PREFIX}${String(p).replace(/^preview\//, '')}` : String(p));

const pathOf = (u) => {
  const s = String(u || '');
  if (!/^https?:\/\//.test(s)) return s.replace(/^\/+/, '');
  try { return decodeURIComponent(new URL(s).pathname.replace(/^\/+/, '')); } catch { return s; }
};

/** May this deployment change (write over / delete) the object at `urlOrPath`? */
export function mayChange(urlOrPath) {
  if (!IS_PREVIEW) return true;
  const p = pathOf(urlOrPath);
  return p.startsWith(PREVIEW_PREFIX) || /^vault\/[0-9a-f]{40}[\w-]*-preview\.bin$/.test(p) || p === 'data/manifest-preview.json';
}

export function assertWritable(urlsOrPaths) {
  for (const u of [].concat(urlsOrPaths || [])) {
    if (!mayChange(u)) {
      throw Object.assign(new Error(`A preview copy of the site can’t change the live site’s files (${pathOf(u)}). Nothing was changed.`), { isolation: true, userFacing: true });
    }
  }
}

/** Production-only maintenance (pruning, migrations): never from a preview. */
export const maintenanceAllowed = () => !IS_PREVIEW && process.env.VERCEL_ENV !== 'development';
