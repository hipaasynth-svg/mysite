// Connections: the keys and logins that hook the site up to outside services,
// filled in on the admin's Connections screen instead of in Vercel.
//
// getSetting(NAME) is what the rest of the site uses. It returns, in order:
//   1. a Vercel environment variable of that name (how the live site has
//      always been set up, so nothing already working changes), then
//   2. the value saved on the Connections screen (stored encrypted, see
//      _sealed.js).
// Secrets saved on the screen are never sent back to the browser; the screen
// only shows that one is set and its last 4 characters.
import { siteInfo } from './_config.js';
import { readSealed, updateSealed } from './_sealed.js';

// Zoho's data centres. The region is put into the address the Zoho secrets
// are sent to (accounts.zoho.<region>), so only these exact values are used:
// anything else could send them to another server.
export const ZOHO_DC_PATTERN = '^(com|eu|in|com\\.au|jp|com\\.cn|ca|sa|uk)$';
export function zohoDc(value) {
  const v = String(value || '').trim().toLowerCase() || 'com';
  if (!new RegExp(ZOHO_DC_PATTERN).test(v)) {
    const e = new Error('The Zoho region setting isn’t a Zoho region (use com, eu, in, com.au, jp, com.cn, ca, sa or uk).');
    e.userFacing = true;
    throw e;
  }
  return v;
}

const SITE = siteInfo().url;
const EMAIL_EXAMPLE = siteInfo().email || 'you@yourdomain.com';

// Every card on the Connections screen. `what` says what it hooks up and
// `uses` what the site does with it, in plain words; `steps` say where each
// blank comes from. A blueprint buyer reads these, so keep them literal.
export const CONNECTIONS = [
  {
    id: 'payments', name: 'Payments', service: 'Stripe', required: true,
    what: 'Your Stripe account: the company that takes card, Apple Pay, Klarna and Affirm payments and pays the money out to your bank.',
    uses: 'Every sale on the site: originals, prints, downloads, gift certificates and the price-tag QR codes. Stripe also works out sales tax and keeps the record of every sale, so the Sales screen reads from it.',
    steps: [
      'Sign in at dashboard.stripe.com and make sure “Test mode” is OFF.',
      'Developers → API keys → Secret key → Reveal, and copy it (starts with sk_live_).',
      `Developers → Webhooks → Add endpoint. Endpoint URL: ${SITE}/api/webhook. Events: checkout.session.completed, checkout.session.async_payment_succeeded, charge.refunded and charge.dispute.created. Save, then copy its Signing secret (starts with whsec_).`,
    ],
    fields: [
      { key: 'STRIPE_SECRET_KEY', label: 'Secret key', secret: true, placeholder: 'sk_live_…', pattern: '^(sk|rk)_(live|test)_' },
      { key: 'STRIPE_WEBHOOK_SECRET', label: 'Webhook signing secret', secret: true, placeholder: 'whsec_…', pattern: '^whsec_', help: 'Lets the site mark a piece Sold the moment it’s paid for.' },
    ],
  },
  {
    id: 'email', name: 'Email', service: 'Zoho Mail',
    what: 'Your studio mailbox at Zoho, so the website can send email as you.',
    uses: 'Tells you about every sale, gift certificate, commission inquiry and signup, and sends the morning alert email. Inquiries arrive with the customer as the reply-to, so you just hit Reply.',
    steps: [
      'Sign in at mail.zoho.com as the mailbox the site should send from.',
      'Click your profile picture → My Account → Security → App Passwords → Generate New Password. Name it “website” and copy it. (This isn’t your login password, and you can revoke it any time.)',
      'Type that mailbox address and the app password below.',
    ],
    fields: [
      { key: 'ZOHO_SMTP_USER', label: 'Mailbox that signs in', placeholder: EMAIL_EXAMPLE, type: 'email' },
      { key: 'ZOHO_SMTP_PASSWORD', label: 'App password', secret: true, placeholder: '12 characters from Zoho' },
      { key: 'MAIL_FROM', label: 'Send emails from', placeholder: EMAIL_EXAMPLE, type: 'email', help: 'Usually the same mailbox. It can be an alias that mailbox owns.' },
      { key: 'STUDIO_EMAIL', label: 'Send notices to', placeholder: EMAIL_EXAMPLE, type: 'email' },
      { key: 'ZOHO_SMTP_HOST', label: 'Zoho mail server', placeholder: 'smtppro.zoho.com', help: 'Leave blank for an address on your own domain. Use smtp.zoho.com for a free @zoho.com address.' },
    ],
  },
  {
    id: 'list', name: 'Mailing list', service: 'Zoho Campaigns',
    what: 'A list in Zoho Campaigns, Zoho’s newsletter service (free up to 2,000 contacts).',
    uses: 'Everyone who taps “Get updates” on the site goes onto this list. Zoho emails them to confirm first and handles unsubscribes, which keeps you within anti-spam law. You write and send the newsletters from Zoho Campaigns.',
    steps: [
      'At campaigns.zoho.com, create a list (Contacts → Lists → Create List), e.g. “Studio updates”. Open it and copy its List key (in the list’s settings / API details).',
      'At api-console.zoho.com, Add Client → Self Client → Create. Copy the Client ID and Client Secret.',
      'Still in that Self Client, open “Generate Code”. Scope: ZohoCampaigns.contact.CREATE. Time: 10 minutes. Description: website. Copy the code and paste it below within 10 minutes; the site trades it for a lasting sign-in when you press Save.',
    ],
    fields: [
      { key: 'ZOHO_CAMPAIGNS_LIST_KEY', label: 'List key' },
      { key: 'ZOHO_CAMPAIGNS_CLIENT_ID', label: 'Client ID', placeholder: '1000.…' },
      { key: 'ZOHO_CAMPAIGNS_CLIENT_SECRET', label: 'Client secret', secret: true },
      { key: 'ZOHO_CAMPAIGNS_GRANT_CODE', label: 'One-time code from Zoho', secret: true, transient: true, placeholder: '1000.…', help: 'Used once on Save. Leave blank once the card shows Connected.' },
      { key: 'ZOHO_CAMPAIGNS_REFRESH_TOKEN', label: 'Lasting sign-in (filled in for you)', secret: true, readOnly: true },
      { key: 'ZOHO_DC', label: 'Zoho region', placeholder: 'com', pattern: ZOHO_DC_PATTERN, help: 'com for the US. eu, in, com.au, jp if your Zoho address ends that way.' },
    ],
  },
  {
    id: 'prints', name: 'Prints', service: 'Printful',
    what: 'Your Printful account: the print shop that makes paper, framed and canvas prints of your paintings and ships them to the buyer.',
    uses: 'When someone buys a print, the site places the order with Printful automatically, with your hi-res scan and the crop you chose. Printful bills your card on file for the print and shipping; the buyer already paid you through Stripe.',
    steps: [
      'Sign in at printful.com and add a card under Billing.',
      'Go to developers.printful.com → Your tokens → Create token. Give it access to all stores, then copy it.',
    ],
    fields: [
      { key: 'PRINTFUL_API_KEY', label: 'Printful token', secret: true },
    ],
  },
  {
    id: 'ai', name: 'Writing assistant', service: 'Grok, Claude or ChatGPT',
    what: 'An AI service of your choice: Grok (xAI), Claude (Anthropic) or ChatGPT (OpenAI). Any one is enough.',
    uses: 'When you add a piece, it looks at the photo and drafts the title, description and image text for you to edit. Nothing is published until you read it and save. Each draft costs a fraction of a cent on your AI account.',
    steps: [
      'Pick one: console.x.ai (Grok), console.anthropic.com (Claude) or platform.openai.com (ChatGPT). Add a small amount of credit.',
      'Create an API key there and copy it.',
      'Choose the same service below and paste the key. The model name is filled in for you; change it only if that service tells you to.',
    ],
    fields: [
      { key: 'AI_PROVIDER', label: 'Service', options: [['grok', 'Grok (xAI)'], ['claude', 'Claude (Anthropic)'], ['openai', 'ChatGPT (OpenAI)']] },
      { key: 'AI_API_KEY', label: 'API key', secret: true },
      { key: 'AI_MODEL', label: 'Model', placeholder: 'leave blank for the default', help: 'Defaults: grok-4, claude-sonnet-5-5. For ChatGPT, type the model name from your OpenAI dashboard.' },
    ],
  },
  {
    id: 'ads', name: 'Ads', service: 'Meta (Facebook & Instagram)', soon: true,
    what: 'Your Meta business account, which runs Facebook and Instagram ads.',
    uses: 'Not used yet. The next step will count which ads lead to real sales, and let you set up an ad by describing it, with a spending cap and your approval before anything runs. You can save these now; nothing is sent to Meta until that’s built.',
    steps: [
      'At business.facebook.com → Events Manager, create a Pixel (Data source → Web) and copy its ID.',
      'In that Pixel’s Settings → Conversions API → Generate access token, and copy it.',
    ],
    fields: [
      { key: 'META_PIXEL_ID', label: 'Pixel ID' },
      { key: 'META_ACCESS_TOKEN', label: 'Access token', secret: true },
    ],
  },
];

const FIELDS = new Map(CONNECTIONS.flatMap((c) => c.fields.map((f) => [f.key, f])));
export const AI_DEFAULT_MODEL = { grok: 'grok-4', claude: 'claude-sonnet-5-5', openai: '' };

// ------------------------------------------------------------ storage
let cache = { at: 0, values: null };
// For writes: the exact stored values, read fresh (not this instance's
// 30-second cache, which another instance's save may have outdated). Throws
// if they can't be read, so a write never replaces real settings with {}.
async function savedForWrite() {
  return (await readSealed('settings')) || {};
}

async function saved() {
  if (cache.values && Date.now() - cache.at < 30000) return cache.values;
  let values = {};
  try { values = (await readSealed('settings')) || {}; } catch { values = {}; }
  cache = { at: Date.now(), values };
  return values;
}

/** Vercel environment variable first, then the Connections screen. */
// A preview copy of the site (VERCEL_ENV=preview) must never touch real
// money: a buyer paying on a preview would be charged, and the real site's
// webhook would ignore the order (it isn't tagged for production), so it
// would never ship. Previews only use TEST-mode Stripe keys; a live key is
// treated as not set there.
const LIVE_STRIPE = /^(sk|rk)_live_/;
export const isPreviewEnv = () => process.env.VERCEL_ENV === 'preview';
const previewSafe = (name, v) => (name === 'STRIPE_SECRET_KEY' && isPreviewEnv() && LIVE_STRIPE.test(v) ? '' : v);

export async function getSetting(name) {
  return previewSafe(name, await rawSetting(name));
}

async function rawSetting(name) {
  const fromEnv = (process.env[name] || '').trim();
  if (fromEnv) return fromEnv;
  // Older setups named the Grok key XAI_API_KEY.
  if (name === 'AI_API_KEY' && (process.env.XAI_API_KEY || '').trim()) return process.env.XAI_API_KEY.trim();
  if (name === 'AI_MODEL' && (process.env.XAI_MODEL || '').trim() && !(process.env.AI_PROVIDER || '')) return process.env.XAI_MODEL.trim();
  const v = (await saved())[name];
  if (v) return String(v);
  if (name === 'AI_PROVIDER' && (process.env.XAI_API_KEY || '').trim()) return 'grok';
  return '';
}

/** Synchronous read of an already-loaded saved setting (see _gift.js). */
export function getSettingCached(name) {
  return previewSafe(name, (cache.values && cache.values[name]) ? String(cache.values[name]) : '');
}

/** What the Connections screen may show: never a saved secret's value. */
export async function settingsView() {
  const values = await saved();
  return CONNECTIONS.map((c) => ({
    id: c.id, name: c.name, service: c.service, required: !!c.required, soon: !!c.soon,
    what: c.what, uses: c.uses, steps: c.steps,
    fields: c.fields.map((f) => {
      const env = (process.env[f.key] || '').trim();
      const val = env || String(values[f.key] || '');
      return {
        key: f.key, label: f.label, secret: !!f.secret, placeholder: f.placeholder || '', help: f.help || '',
        type: f.type || 'text', options: f.options || null, readOnly: !!f.readOnly,
        source: env ? 'vercel' : (val ? 'saved' : ''),
        value: f.secret ? '' : val,
        hint: f.secret && val ? `•••• ${val.slice(-4)}` : '',
      };
    }),
  }));
}

// Apply a change to the stored settings atomically (updateSealed): only the
// keys in `patch.set` / `patch.del` change, on top of whatever is stored at
// that moment, so two saves at once (a card, a webhook secret, the digest
// time) can't erase each other. Nothing with an outside effect happens in
// here: updateSealed may run it more than once if it loses a race.
async function applyPatch({ set = {}, del = [] }) {
  const values = await updateSealed('settings', (cur) => {
    const next = { ...(cur || {}) };
    del.forEach((k) => { delete next[k]; });
    Object.assign(next, set);
    return next;
  });
  cache = { at: Date.now(), values };
  return values;
}

export function forgetSettingsCache() { cache = { at: 0, values: null }; }

/**
 * Save the blanks of one card. A secret left blank keeps what's saved;
 * `clear: [KEY]` removes one. Fields set in Vercel can't be changed here.
 */
export async function saveSettings(id, input, clear = []) {
  const card = CONNECTIONS.find((c) => c.id === id);
  if (!card) throw new Error('Unknown connection');
  const values = { ...(await savedForWrite()) };
  const set = {};
  const del = [];
  const errors = [];
  card.fields.forEach((f) => {
    if ((process.env[f.key] || '').trim()) return; // set in Vercel: that wins
    if (f.transient || f.readOnly) return;
    if (clear.includes(f.key)) { del.push(f.key); return; }
    const raw = input && typeof input[f.key] === 'string' ? input[f.key].trim().slice(0, 4000) : undefined;
    if (raw === undefined) return;
    if (!raw) { if (!f.secret) del.push(f.key); return; }
    if (/[\r\n]/.test(raw)) { errors.push(`${f.label}: one line only`); return; }
    if (f.pattern && !new RegExp(f.pattern).test(raw)) { errors.push(`${f.label} doesn’t look right (expected ${f.placeholder})`); return; }
    if (f.type === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(raw)) { errors.push(`${f.label} isn’t an email address`); return; }
    if (f.options && !f.options.some((o) => o[0] === raw)) { errors.push(`${f.label}: pick one of the options`); return; }
    set[f.key] = raw;
  });
  // Zoho's one-time code becomes a lasting refresh token now, while it's
  // valid. Exchanged exactly once, BEFORE the (retryable) write.
  const code = input && typeof input.ZOHO_CAMPAIGNS_GRANT_CODE === 'string' ? input.ZOHO_CAMPAIGNS_GRANT_CODE.trim() : '';
  if (id === 'list' && code && !errors.length) {
    const pick = (k) => (process.env[k] || '').trim() || set[k] || values[k] || '';
    const params = new URLSearchParams({
      grant_type: 'authorization_code', code,
      client_id: pick('ZOHO_CAMPAIGNS_CLIENT_ID'), client_secret: pick('ZOHO_CAMPAIGNS_CLIENT_SECRET'),
    });
    const r = await fetch(`https://accounts.zoho.${zohoDc(pick('ZOHO_DC'))}/oauth/v2/token?${params}`, { method: 'POST' });
    const d = await r.json().catch(() => ({}));
    if (!d.refresh_token) errors.push(`Zoho didn’t accept the one-time code (${d.error || r.status}). Codes last 10 minutes and work once: make a new one and try again`);
    else set.ZOHO_CAMPAIGNS_REFRESH_TOKEN = d.refresh_token;
  }
  if (errors.length) { const e = new Error(errors.join('. ')); e.userFacing = true; throw e; }
  await applyPatch({ set, del });
  return settingsView();
}

/** Save one setting the site obtained itself (e.g. a webhook secret Stripe returned). */
export async function saveSettingValue(name, value) {
  if (!FIELDS.has(name)) throw new Error('Unknown setting');
  await applyPatch({ set: { [name]: String(value) } });
}

/**
 * Change one remembered value from its CURRENT stored value, atomically:
 * fn(current) returns the new value. For values built up from parts (the
 * setup ticks), so two changes at once can't erase each other.
 */
export async function updateInternal(name, fn) {
  const key = `_${name}`;
  let next;
  const set = {};
  const values = await updateSealed('settings', (cur) => {
    next = fn(cur ? cur[key] : undefined);
    set[key] = next;
    return { ...(cur || {}), [key]: next };
  });
  cache = { at: Date.now(), values };
  return next;
}

/** Record something small the site needs to remember (e.g. last digest time). */
export async function setInternal(name, value) {
  await applyPatch({ set: { [`_${name}`]: value } });
}
export async function getInternal(name) { return (await saved())[`_${name}`]; }

export function isKnownSetting(name) { return FIELDS.has(name); }
