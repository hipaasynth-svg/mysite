// Reads js/config.js (a plain browser script that assigns window.SITE_CONFIG)
// on the server, so config.js stays the single source of truth for both the
// browser and the API routes. Routes that use this must bundle the file via
// `includeFiles` in vercel.json.
import fs from 'node:fs';

// SITE_CONFIG_FILE points the tests at a made-up business (tests/fixtures).
const CONFIG_URL = process.env.SITE_CONFIG_FILE
  ? new URL(`file://${process.env.SITE_CONFIG_FILE}`)
  : new URL('../js/config.js', import.meta.url);

export function loadConfig() {
  const src = fs.readFileSync(CONFIG_URL, 'utf8');
  const win = {};
  // eslint-disable-next-line no-new-func
  new Function('window', src)(win);
  return win.SITE_CONFIG || {};
}

// The site's "pick up in town" option (js/config.js local.pickup): a buyer
// pays online and collects the piece in person.
export function localPickup() {
  try {
    const l = loadConfig().local || {};
    const p = l.pickup || {};
    return { enabled: p.enabled === true, label: p.label || `Pick up in ${l.city || 'town'}`, note: p.note || '' };
  } catch { return { enabled: false, label: '', note: '' }; }
}

// Where the business is (js/config.js local), for local search.
export function localPlace() {
  try {
    const l = loadConfig().local || {};
    return { city: String(l.city || ''), region: String(l.region || ''), country: String(l.country || 'US').toUpperCase().slice(0, 2) };
  } catch { return { city: '', region: '', country: 'US' }; }
}

// Who the site is for (js/config.js site + contact), with safe fallbacks so
// a half-filled settings file never breaks a page.
export function siteInfo(cfg = null) {
  let c = cfg;
  if (!c) { try { c = loadConfig(); } catch { c = {}; } }
  const s = c.site || {};
  const k = c.contact || {};
  const url = String(process.env.SITE_URL || s.url || '').replace(/\/+$/, '');
  return {
    name: String(s.name || 'My Studio'),
    owner: String(s.owner || s.name || 'us'),
    url,
    domain: String(s.domain || url.replace(/^https?:\/\/(www\.)?/, '')),
    place: String(s.place || ''),
    placeShort: String(s.placeShort || s.place || ''),
    blobHost: String(s.blobHost || ''),
    tagline: String(s.tagline || ''),
    description: String(s.description || ''),
    shortDescription: String(s.shortDescription || s.description || ''),
    about: String(s.about || s.description || ''),
    websiteDescription: String(s.websiteDescription || s.shortDescription || ''),
    role: String(s.role || ''),
    keywords: String(s.keywords || ''),
    skills: Array.isArray(s.skills) ? s.skills.map(String) : [],
    giftDescription: String(s.giftDescription || ''),
    initials: String(s.initials || String(s.name || 'S').slice(0, 1)).slice(0, 3),
    shareImage: String(s.shareImage || ''),
    shareImageAlt: String(s.shareImageAlt || ''),
    geoRegion: String(s.geoRegion || ''),
    city: String((c.local || {}).city || ''),
    region: String((c.local || {}).region || ''),
    country: String((c.local || {}).country || 'US'),
    windowEnabled: Boolean((c.window || {}).enabled),
    windowTitle: String((c.window || {}).title || s.name || ''),
    windowDescription: String((c.window || {}).description || s.shortDescription || ''),
    email: String(k.email || ''),
    phone: String(k.phone || ''),
    phoneDisplay: String(k.phoneDisplay || k.phone || ''),
    // +15035550123 -> +1-503-555-0123 (the form search-engine data uses).
    phoneIntl: (/^\+1(\d{3})(\d{3})(\d{4})$/.exec(String(k.phone || '')) || []).slice(1).length
      ? String(k.phone).replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '+1-$1-$2-$3') : String(k.phone || ''),
  };
}

// The page's fixed wording (buttons, form labels, section titles). Each can
// be changed in js/config.js `text`; anything left out keeps these words.
export const TEXT_DEFAULTS = {
  involveLabel: "Get involved",
  ctaCommission: "Commission a piece",
  ctaSeeWork: "See the work",
  ctaOfferings: "Book a demo",
  ctaGift: "Give a gift",
  ctaUpdates: "Get updates",
  pricingTitle: "Pricing",
  inquiryTitle: "Start a Commission Inquiry",
  inquiryIntro: "Tell me what you have in mind — a piece, a demo, or a project you want to be part of. I'll get back to you personally.",
  inquiryMessageLabel: "Tell me about your project",
  inquiryMessagePlaceholder: "Materials, size, timeline, inspiration — whatever you've got.",
  inquiryButton: "Send Inquiry",
  signupTitle: "Stay in Touch",
  signupIntro: "Hear when new pieces come available, plus shows and studio news — an occasional note from the studio, nothing more. No spam; unsubscribe anytime.",
  signupButton: "Keep me posted",
};
export function siteText(cfg = null) {
  let c = cfg;
  if (!c) { try { c = loadConfig(); } catch { c = {}; } }
  const t = c.text || {};
  const out = { ...TEXT_DEFAULTS };
  Object.keys(TEXT_DEFAULTS).forEach((k) => { if (typeof t[k] === 'string' && t[k].trim()) out[k] = t[k]; });
  return out;
}

// Fill {{site.name}}-style placeholders in a page. {{json:site.name}} is for
// placeholders inside a JSON block (search-engine data), where HTML entities
// would show literally.
const escHtml = (v) => String(v).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
export function brand(html, cfg = null) {
  const info = siteInfo(cfg);
  const text = siteText(cfg);
  const pick = (path) => {
    const [group, key] = path.split('.');
    if (group === 'site' || group === 'contact') return info[key];
    if (group === 'text') return text[key];
    return undefined;
  };
  return String(html).replace(/\{\{(json:|jsonlist:)?((?:site|contact|text)\.[A-Za-z]+)\}\}/g, (m, mode, path) => {
    const v = pick(path);
    if (v === undefined) return m;
    if (mode === 'jsonlist:') return (Array.isArray(v) ? v : [v]).map((x) => JSON.stringify(String(x)).replace(/</g, '\\u003c')).join(', ');
    return mode ? JSON.stringify(String(v)).slice(1, -1).replace(/</g, '\\u003c') : escHtml(v);
  });
}
