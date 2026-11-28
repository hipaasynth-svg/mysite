// Bakes the homepage content from js/config.js into home.html, so the page
// works fully even when JavaScript or the server function doesn't run
// (pricing, Call/Email links, footer links, the gallery, …).
//
//   npm run sync-static          rewrite home.html
//   npm run sync-static -- --check   exit 1 if home.html is out of date
//
// Uses the same prerender as api/home.js, with no /admin manifest, so the
// static copy shows the config.js content (and the gallery's "photos coming
// soon" note); on the live site api/home.js and js/main.js fill in the
// current /admin photos.
import fs from 'node:fs';
import { loadConfig } from '../api/_config.js';
import {
  prerender, renderHero, renderFeaturedGallery, loadHeroProjects, loadSiteGallery,
} from '../api/_prerender.js';

const INDEX = new URL('../home.html', import.meta.url);
const check = process.argv.includes('--check');

const cfg = loadConfig();
const html = fs.readFileSync(INDEX, 'utf8');
const heroHtml = renderHero(cfg, null, loadHeroProjects());
const galleryHtml = renderFeaturedGallery(cfg, null, loadSiteGallery());
// The footer year is filled per request/visit; keep the static copy stable.
const out = prerender(html, cfg, heroHtml, galleryHtml)
  .replace(/(id="footer-year"[^>]*>)[^<]*(<\/)/, '$1$2');

if (check) {
  if (out !== html) {
    console.error('home.html is out of date with js/config.js — run: npm run sync-static');
    process.exit(1);
  }
  console.log('home.html is in sync with js/config.js');
} else if (out === html) {
  console.log('home.html already up to date');
} else {
  fs.writeFileSync(INDEX, out);
  console.log('home.html updated from js/config.js');
}
