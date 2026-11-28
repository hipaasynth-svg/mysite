// Server-rendered homepage. The site's hero, bio, and pricing are STATIC text
// (from js/config.js) but were only injected client-side, so a crawler or AI
// engine that doesn't run JavaScript saw empty placeholders. This function bakes
// that text — plus real contact links — into the HTML the server sends, so the
// front page is first-class indexable content, not a <noscript> fallback. The
// client script still runs and re-fills the same nodes idempotently, so real
// visitors see no change.
//
// A Vercel rewrite maps / (and /index.html) to this function; vercel.json's
// `functions.includeFiles` bundles home.html and js/config.js alongside it.
//
// The template is deliberately NOT named index.html: on Vercel a real file
// always wins over a rewrite, so an index.html at the root was served as-is
// and this function never ran for the homepage.
import fs from 'node:fs';
import { readManifest } from './_manifest.js';
import { loadConfig, brand, siteInfo } from './_config.js';
import { siteIsNamed, sendBlueprint } from './_blueprint-page.js';
import {
  prerender, renderHero, renderFeaturedGallery, loadHeroProjects, loadSiteGallery,
} from './_prerender.js';

const INDEX_URL = new URL('../home.html', import.meta.url);

// Read the admin manifest, but never let a slow Blob request hold up the
// page: after `ms` we render with the config fallback slides and the client
// swaps in the live ones once its own manifest request returns.
async function readManifestFast(ms = 1200) {
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms); });
  try {
    return await Promise.race([readManifest(), timeout]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req, res) {
  // A brand-new site (no business name yet) opens on its blueprint, not on
  // an empty home page.
  if (!siteIsNamed()) { sendBlueprint(res); return; }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  // The prerendered HTML doesn't vary by request, so cache it at the edge like
  // the other routes; it changes when config.js is deployed or the admin
  // saves new hero projects (picked up within the cache window).
  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');

  let html = '';
  try {
    html = fs.readFileSync(INDEX_URL, 'utf8');
  } catch (err) {
    // Can't read the template — nothing to serve.
    res.status(500).send(brand('<!doctype html><meta charset="utf-8"><title>{{site.name}}</title>Temporarily unavailable.'));
    return;
  }

  try {
    const cfg = loadConfig();
    const manifest = await readManifestFast();
    let heroHtml = null;
    let galleryHtml = '';
    try {
      heroHtml = renderHero(cfg, manifest, loadHeroProjects());
    } catch {
      // Hero prerender is optional — the client renders the slides itself.
    }
    try {
      galleryHtml = renderFeaturedGallery(cfg, manifest, loadSiteGallery());
    } catch {
      // Optional too — home.html already holds a static gallery.
    }
    html = prerender(html, cfg, heroHtml, galleryHtml);
  } catch (err) {
    // Prerender failed — serve the template as-is. It already carries static
    // pricing, contact links, and a gallery, and the client script refreshes
    // them, so the page works either way.
  }

  // Fill the {{site.…}} placeholders (name, address, contact) from js/config.js.
  res.status(200).send(brand(html));
}

// Exported for tests.
export { prerender };
