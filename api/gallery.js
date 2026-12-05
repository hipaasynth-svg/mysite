// Public, read-only endpoint the live site polls on load to find out which
// photos exist right now. No password needed — this is what visitors see.
import { readManifest, readManifestExact } from './_manifest.js';
import { whoIs } from './_auth.js';
import { withSlugs } from './_pieces.js';

export default async function handler(req, res) {
  // Cache the manifest at Vercel's edge so most visitors get it instantly
  // without spinning up this function. It changes only when the admin saves;
  // It's cached for 15 seconds, then stale-while-revalidate serves the old
  // copy once while a fresh one is fetched in the background, so a save shows
  // within about a minute (the manifest blob itself is cached up to 60s). The admin page bypasses this with
  // a cache-busting query plus its password, and gets the exact latest copy
  // (which costs a Blob operation, so only the signed-in admin can ask).
  const h = req.headers || {};
  const fresh = Boolean((h['x-admin-session'] || h['x-admin-password']) && await whoIs(req, { count: false }));
  res.setHeader('Cache-Control', fresh ? 'private, no-store' : 'public, s-maxage=15, stale-while-revalidate=120');
  let manifest;
  if (fresh) {
    // The admin gets the exact copy or an error, never an empty stand-in:
    // an admin page that loaded "nothing" and then saved would wipe the site.
    manifest = await readManifestExact();
    if (!manifest) { res.status(503).json({ error: 'Couldn’t read your listings right now.' }); return; }
  } else {
    manifest = await readManifest();
  }

  // Attach each for-sale piece's derived slug so the homepage links to exactly
  // the same /piece/<slug> URL the piece route resolves. Slugs are derived, not
  // stored — computed here from the live titles.
  const slugById = new Map(withSlugs(manifest).map((p) => [p.id, p.slug]));
  const attach = (list) => (Array.isArray(list) ? list : []).map((p) => (
    p && slugById.has(p.id) ? { ...p, slug: slugById.get(p.id) } : p
  ));

  res.status(200).json({
    ...manifest,
    paintings: attach(manifest.paintings),
    sculptures: attach(manifest.sculptures),
  });
}
