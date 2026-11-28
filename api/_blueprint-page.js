// The blueprint page: the first screen of a brand-new site. Until js/config.js
// has a business name, "/" shows this instead of an empty home page: a map of
// every part of the site (js/blueprint-data.js) and a live "is it hooked up?"
// list at the top, so the owner can see where the site begins and what's next.
//
// The live list only says whether each piece EXISTS (true/false), never a
// value: storage connected, admin password set, name filled in. Once the site
// has a name, the list is left off and /blueprint is just the map.
import fs from 'node:fs';
import { brand, loadConfig } from './_config.js';

let template = null;

export function siteIsNamed(cfg = null) {
  let c = cfg;
  if (!c) { try { c = loadConfig(); } catch { c = {}; } }
  return Boolean(String((c.site && c.site.name) || '').trim());
}

export function startStatus() {
  const named = siteIsNamed();
  if (named) return { named: true };
  return {
    named: false,
    live: true, // this page answered, so the site is on the web
    storage: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
    // Set, and long enough for sign-in to accept it (16+ characters).
    password: String(process.env.ADMIN_PASSWORD || '').length >= 16,
  };
}

export function renderBlueprintPage() {
  if (!template) {
    template = brand(fs.readFileSync(new URL('../templates/blueprint.html', import.meta.url), 'utf8'));
  }
  // JSON in a script tag: escape "<" so no value can close the tag.
  const json = JSON.stringify(startStatus()).replace(/</g, '\\u003c');
  return template.replace('/*START_STATUS*/null', json);
}

export function sendBlueprint(res) {
  let html;
  try {
    html = renderBlueprintPage();
  } catch {
    res.status(500).send('Temporarily unavailable.');
    return;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  // The live list changes the moment a setting is added, so don't cache it.
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.status(200).send(html);
}
