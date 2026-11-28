// Serves the site's other pages (/admin, /gift, /tag, /window, /blueprint,
// /robots.txt) from
// templates/, with their {{site.…}} placeholders filled from js/config.js, so
// one copy of the code works for any business. Each page is built once per
// server instance and cached at the edge.
//
//   /window answers only when js/config.js window.enabled is true; otherwise
//   it sends visitors to the home page (a new site starts with it off).
import fs from 'node:fs';
import { brand, siteInfo } from './_config.js';
import { sendBlueprint } from './_blueprint-page.js';

const PAGES = new Set(['admin', 'gift', 'tag', 'window', 'robots', 'blueprint']);
const FILE = (n) => (n === 'robots' ? 'robots.txt' : `${n}.html`);
const cache = new Map();

export default function handler(req, res) {
  const name = String((req.query && req.query.p) || '');
  if (!PAGES.has(name)) { res.status(404).send('Not found'); return; }
  if (name === 'blueprint') { sendBlueprint(res); return; }
  if (name === 'window' && !siteInfo().windowEnabled) {
    res.statusCode = 302;
    res.setHeader('Location', '/');
    res.end();
    return;
  }
  let html = cache.get(name);
  if (!html) {
    try {
      html = brand(fs.readFileSync(new URL(`../templates/${FILE(name)}`, import.meta.url), 'utf8'));
      cache.set(name, html);
    } catch {
      res.status(500).send('Temporarily unavailable.');
      return;
    }
  }
  res.setHeader('Content-Type', name === 'robots' ? 'text/plain; charset=utf-8' : 'text/html; charset=utf-8');
  // The admin page is the same for everyone (it holds no data until signed
  // in), but don't let a shared cache keep an old copy after a deploy.
  res.setHeader('Cache-Control', name === 'admin' ? 'no-cache' : 'public, s-maxage=300, stale-while-revalidate=3600');
  if (name === 'admin' || name === 'tag') res.setHeader('X-Robots-Tag', 'noindex');
  res.status(200).send(html);
}
