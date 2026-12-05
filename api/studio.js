// Admin-only studio tools, behind the /admin password:
//
//   POST { action: 'describe', url, title, medium, size, store }
//     Drafts a piece's story and alt text (and a title, if it has none) from
//     its photo with Grok (xAI).
//     The draft only fills the /admin form; nothing is published until the
//     owner reads it and clicks Save Changes.
//
//   POST { action: 'finance', year }
//     The year's sales on this site, read straight from Stripe (the only
//     ledger): price, shipping, sales tax, Stripe's fee, refunds and what was
//     deposited, per sale. Another site sharing the Stripe account has its sales
//     left out here (they're tagged metadata.orderType).
//
//   POST { action: 'print-quote', variantIds: [number, ...] }
//     Printful's real US shipping quote for one unit of each catalog variant,
//     to several addresses across the country, plus Printful's item cost.
//     Read-only: nothing is ordered or changed. It's how a new print size
//     gets real numbers before it goes in js/config.js. It also answers to
//     the narrow price key (ADMIN_API_TOKEN), which can only look prices up
//     here, never change anything.
import { refuseLarge, LIMITS } from './_limits.js';
import Stripe from 'stripe';
import crypto from 'node:crypto';
import { hasPriceToken, whoIs, matchesAdminPassword } from './_auth.js';
import { pruneDownloadCopies, migrateMasters } from './_prints.js';
import { backupIndex, backupFile, backupVerify, backupSign, restoreBegin, restoreStage, restoreCommit } from './_backup.js';
import { HELPER_STUDIO_ACTIONS, listHelpers, addHelper, updateHelper, removeHelper } from './_helpers.js';
import { readManifest } from './_manifest.js';
import { pieceEconomics, budgetReport, saveReceipt, readReceipt, setupStatus, setupConfirm, fixWebhook, loadVault, saveVault, connectionStatus, buildAlerts, vaultTotals, vaultKeySource, sendDigest, yearBounds } from './_studio-ops.js';
import { ownership } from './_install.js';
import { startedHere } from './_origin.js';
import { aiComplete, aiSearch } from './_ai.js';
import { localPlace, siteInfo } from './_config.js';
import { agentSystem, buildAgentData, summarizeSales, agentPrompt, searchRules, localAdsQuestion, DEFAULT_INSTRUCTIONS, MAX_INSTRUCTIONS } from './_agent.js';
import { sendToStudio } from './_email.js';
import { getSetting, settingsView, saveSettings, getInternal, setInternal, updateInternal } from './_settings.js';
import { sweepSales } from './webhook.js';

// The writing assistant can be Grok, Claude or ChatGPT (api/_ai.js); the
// service, key and model are set on the admin's Connections screen.

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// Vercel Cron calls GET /api/studio?digest=1 each morning, carrying
// "Authorization: Bearer <CRON_SECRET>" (Vercel adds it when CRON_SECRET is
// set in the project). CRON_SECRET is REQUIRED: without it the job refuses
// to run and the setup checklist says so. (It used to fall back to trusting
// a "vercel-cron" user agent, which anyone can send.)
function isCron(req) {
  const secret = (process.env.CRON_SECRET || '').trim();
  if (secret.length < 16) return false;
  const got = String(req.headers.authorization || '');
  const want = `Bearer ${secret}`;
  return got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

import { restoreMaintenance, refuseDuringRestore } from './_maintenance.js';

const RESTORE_ACTIONS = new Set(['backup-index', 'backup-file', 'backup-verify', 'backup-sign', 'restore-begin', 'restore-stage', 'restore-commit']);

export default async function handler(req, res) {
  // Keep the owner's authenticated recovery routes available. All other
  // studio operations (including cron, reconciliation and settings) pause.
  if (restoreMaintenance() && !(req.method === 'POST' && RESTORE_ACTIONS.has(req.body && req.body.action))) {
    refuseDuringRestore(res);
    return;
  }
  if (req.method === 'POST' && refuseLarge(req, res, LIMITS.records)) return;
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method === 'GET' && req.query && req.query.digest) {
    if (!isCron(req)) {
      res.status(401).json({ error: (process.env.CRON_SECRET || '').trim().length < 16 ? 'CRON_SECRET (16+ characters) is not set, so the daily job is off.' : 'Unauthorized' });
      return;
    }
    // Every morning: finish any paid order whose webhook never arrived or
    // stopped partway (webhook.js sweepSales; idempotent), then delete
    // paid-download copies past their week (_prints.js).
    const secret = await getSetting('STRIPE_SECRET_KEY');
    const sweep = secret ? await sweepSales(new Stripe(secret)).catch((err) => ({ error: String((err && err.message) || err) })) : { skipped: 'Stripe not connected' };
    await pruneDownloadCopies().catch((err) => console.error('download cleanup failed:', err && err.message));
    // Move a few public scans into the private store, if one is connected
    // (each verified before the public copy is deleted; api/_prints.js).
    await migrateMasters({ limit: 3 }).catch((err) => console.error('scan move failed:', err && err.message));
    try {
      // Claimed atomically, so two overlapping runs can't both send it.
      let mine = false;
      await updateInternal('lastDigest', (cur) => {
        mine = false; // reset on every run: a lost race re-runs this function
        const last = Number(cur) || 0;
        if (Date.now() - last < 20 * 3600 * 1000) return cur;
        mine = true;
        return Date.now();
      });
      if (!mine) { res.status(200).json({ sent: false, reason: 'already sent today', sweep }); return; }
      res.status(200).json({ ...(await sendDigest()), sweep });
    } catch (err) { res.status(500).json({ error: String(err.message || err), sweep }); }
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const body = req.body || {};
  // The read-only quote also accepts the narrow price key.
  if (body.action === 'print-quote' && hasPriceToken(req)) return printQuote(body, res);
  // Everyone signs in through whoIs (with its lockout). A helper may use
  // only the actions listed in api/_helpers.js (drafting a piece's story);
  // money, records and settings are the owner's.
  const who = await whoIs(req);
  if (!who || (who.role !== 'owner' && !HELPER_STUDIO_ACTIONS.has(body.action))) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  if (body.action === 'print-quote') return printQuote(body, res);
  if (body.action === 'describe') return describe(body, res);
  if (body.action === 'helpers') return res.status(200).json(await listHelpers());
  if (body.action === 'helper-add' || body.action === 'helper-update' || body.action === 'helper-remove') {
    try {
      if (body.action === 'helper-add') return res.status(200).json(await addHelper({ name: body.name, prices: body.prices === true }));
      if (body.action === 'helper-update') return res.status(200).json({ helper: await updateHelper(str(body.id, 20), { prices: body.prices === true }) });
      return res.status(200).json({ removed: await removeHelper(str(body.id, 20)) });
    } catch (err) { return res.status(400).json({ error: String((err && err.message) || err).slice(0, 200) }); }
  }
  if (body.action === 'finance') return finance(body, res);
  if (body.action === 'ops') return ops(res);
  if (body.action === 'connections') return res.status(200).json({ cards: await settingsView() });
  if (body.action === 'connection-save') return connectionSave(body, res, req);
  if (body.action === 'connection-test') return res.status(200).json({ checks: await connectionStatus(str(body.id, 40)) });
  if (body.action === 'stripe-fix-webhook') {
    try { const r = await fixWebhook(); return res.status(200).json({ ok: true, ...r, checks: await connectionStatus('payments') }); }
    catch (err) { return res.status(400).json({ error: String((err && err.message) || err).slice(0, 400) }); }
  }
  if (body.action === 'vault-save') return vaultSave(body, res);
  if (body.action === 'agent') return agent(body, res);
  if (body.action === 'budget') return budget(body, res);
  if (body.action === 'piece-economics') return economics(res);
  if (body.action === 'receipt-upload') {
    try { return res.status(200).json({ receipt: await saveReceipt(body.data) }); }
    catch (err) { return res.status(400).json({ error: String((err && err.message) || err).slice(0, 200) }); }
  }
  if (body.action === 'receipt-get') {
    try { return res.status(200).json(await readReceipt(str(body.id, 60))); }
    catch (err) { return res.status(404).json({ error: String((err && err.message) || err).slice(0, 200) }); }
  }
  // The owner's editable instructions for the assistant. Never saved = the
  // five defaults. Saving the defaults unchanged stores nothing special.
  if (body.action === 'agent-instructions') {
    const saved = await getInternal('agentInstructions');
    return res.status(200).json({ text: typeof saved === 'string' ? saved : DEFAULT_INSTRUCTIONS, isDefault: typeof saved !== 'string', defaultText: DEFAULT_INSTRUCTIONS, max: MAX_INSTRUCTIONS });
  }
  if (body.action === 'agent-instructions-save') {
    if (body.reset === true) { await setInternal('agentInstructions', null); return res.status(200).json({ text: DEFAULT_INSTRUCTIONS, isDefault: true }); }
    const text = typeof body.text === 'string' ? body.text.slice(0, MAX_INSTRUCTIONS) : '';
    await setInternal('agentInstructions', text);
    return res.status(200).json({ text, isDefault: false });
  }
  // Backup and restore (api/_backup.js): owner only; restore never overwrites.
  if (['backup-index', 'backup-file', 'backup-verify', 'backup-sign', 'restore-begin', 'restore-stage', 'restore-commit'].includes(body.action)) {
    try {
      if (body.action === 'backup-index') return res.status(200).json(await backupIndex());
      if (body.action === 'backup-file') return res.status(200).json(await backupFile(str(body.path, 200)));
      const list = (a) => (Array.isArray(a) ? a.slice(0, 5000) : []);
      if (body.action === 'backup-verify') return res.status(200).json(await backupVerify(list(body.files).map((f) => ({ path: str(f && f.path, 200), etag: str(f && f.etag, 200) }))));
      if (body.action === 'backup-sign') return res.status(200).json(await backupSign(list(body.files).map((f) => ({ path: str(f && f.path, 200), sha256: str(f && f.sha256, 64), size: Number(f && f.size) || 0 }))));
      if (body.action === 'restore-begin') return res.status(200).json(await restoreBegin(body.backup && typeof body.backup === 'object' ? body.backup : {}));
      if (body.action === 'restore-stage') return res.status(200).json(await restoreStage(str(body.restoreId, 40), { path: str(body.path, 200), data: typeof body.data === 'string' ? body.data : '', sha256: str(body.sha256, 64) }));
      const replace = list(body.replace).map((p) => str(p, 200));
      const allowReplace = replace.length > 0 && matchesAdminPassword(body.confirmPassword);
      const mediaHost = body.mediaHost && typeof body.mediaHost === 'object' ? { from: str(body.mediaHost.from, 200), to: str(body.mediaHost.to, 200) } : null;
      return res.status(200).json(await restoreCommit(str(body.restoreId, 40), { replace, allowReplace, mediaHost }));
    } catch (err) {
      return res.status(err.userFacing ? 400 : 503).json({ error: String((err && err.message) || err), problems: err.problems });
    }
  }
  if (body.action === 'setup-status') return res.status(200).json(await setupStatus());
  if (body.action === 'setup-confirm') {
    try { await setupConfirm(str(body.item, 40), body.value !== false); return res.status(200).json(await setupStatus()); }
    catch (err) { return res.status(400).json({ error: String((err && err.message) || err).slice(0, 200) }); }
  }
  res.status(400).json({ error: 'Unknown action' });
}

// ---------------------------------------------------------------- describe

// The house style, taken from a real story on the site. The rules keep the
// draft honest: it may only say what the photo shows and what the owner typed.
const SITE = siteInfo();
const MADE_IN = SITE.place ? ` in ${SITE.place}` : '';
const SYSTEM = `You write short descriptions of ${SITE.name}'s original artwork for the website${SITE.domain ? `, ${SITE.domain}` : ''}, and for the printed price tags beside each piece. ${SITE.owner} makes each piece by hand${MADE_IN}.

Rules:
- Describe only what is visible in the photo and the facts you are given (title, medium, size). Never invent a material, wood or stone species, technique, date, place, story, meaning or award that isn't given or plainly visible.
- Plain, warm, specific language. No hype words (masterpiece, stunning, breathtaking, museum-quality, investment).
- "story": 2 to 3 sentences, at most 420 characters. Say what the piece depicts and what you can see of its colour, texture or brushwork/carving, then who it would suit.${SITE.place ? ` End with "Hand-painted${MADE_IN}." for a painting or "Hand-carved${MADE_IN}." for a carving (or "Handmade${MADE_IN}." for anything else).` : ''}
- "alt": one line, at most 200 characters, describing the photo for search and screen readers, naming the medium and subject and "${SITE.name}".
- "title": if a title is given, repeat it exactly. If none is given, suggest a plain 2 to 5 word title naming what's shown (for example "White Cat Asleep"), never a poetic or invented name; ${SITE.owner} will rename it.
- Reply with JSON only: {"title": "...", "story": "...", "alt": "..."}

Example story: "Close-up original acrylic painting of a white cat asleep against rose-pink fabric. Soft muzzle, rust ear, and loose brushwork on canvas. Small original pet portrait for bedroom, nursery, or cat-lover wall.${SITE.place ? ` Hand-painted${MADE_IN}.` : ''}"`;

async function describe(body, res) {
  const url = str(body.url, 1000);
  if (!/^https:\/\//i.test(url)) {
    res.status(400).json({ error: 'Add a photo first.' });
    return;
  }
  const kind = body.store === 'sculptures' ? 'carving' : 'painting';
  const facts = [
    `Kind: ${kind}`,
    `Title: ${str(body.title, 200) || '(none given)'}`,
    `Medium: ${str(body.medium, 100) || '(none given)'}`,
    `Size: ${str(body.size, 60) || '(none given)'}`,
  ].join('\n');

  let reply;
  let label = 'The writing assistant';
  try {
    const out = await aiComplete({ system: SYSTEM, text: `${facts}\n\nWrite the story and alt text for this piece.`, imageUrl: url });
    reply = out.text;
    label = out.label;
  } catch (err) {
    const notSetUp = /isn’t connected|Type the/.test(String(err.message));
    res.status(notSetUp ? 501 : 502).json({ error: String((err && err.message) || err).slice(0, 300) });
    return;
  }

  const parsed = parseJson(typeof reply === 'string' ? reply : '');
  const story = parsed && str(parsed.story, 2000);
  const alt = parsed && str(parsed.alt, 300);
  const given = str(body.title, 200);
  const title = given || (parsed && str(parsed.title, 120)) || '';
  if (!story) {
    res.status(502).json({ error: `${label}’s answer couldn’t be read. Try again.` });
    return;
  }
  res.status(200).json({ title, story, alt: alt || '' });
}

// The model is asked for bare JSON but may wrap it in prose or a code fence.
function parseJson(text) {
  try { return JSON.parse(text); } catch { /* fall through */ }
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

// ----------------------------------------------------------------- finance

// What kind of sale a completed Checkout Session was.
function kindOf(session) {
  const md = session.metadata || {};
  if (md.kind === 'gift') return 'gift';
  if (md.kind === 'print') return 'print';
  if (md.kind === 'download') return 'download';
  if (md.kind === 'original' || md.pieceId) return 'original';
  if (session.payment_link) return 'payment-link';
  return 'other';
}

async function finance(body, res) {
  const secret = await getSetting('STRIPE_SECRET_KEY');
  if (!secret) {
    res.status(501).json({ error: 'Stripe isn’t configured (STRIPE_SECRET_KEY).' });
    return;
  }
  const thisYear = new Date().getUTCFullYear();
  const year = Number.isInteger(body.year) && body.year >= 2020 && body.year <= thisYear ? body.year : thisYear;
  try {
    res.status(200).json(await readSales(secret, year));
  } catch (err) {
    res.status(502).json({ error: `Couldn’t read Stripe: ${String((err && err.message) || err).slice(0, 300)}` });
  }
}

// One year of this site's sales, read from Stripe. Used by the Sales screen
// and by the personal agent.
async function readSales(secret, year) {
  // Calendar year in the owner's time zone (TIME_ZONE; default Central).
  const { start, end } = yearBounds(year);

  const stripe = new Stripe(secret);
  const sales = [];
  let skippedOtherSites = 0;
  let truncated = false;
  const unverified = [];
  {
    const list = stripe.checkout.sessions.list({
      status: 'complete',
      created: { gte: start, lt: end },
      limit: 100,
      expand: ['data.payment_intent.latest_charge.balance_transaction'],
    });
    for await (const s of list) {
      if (sales.length + skippedOtherSites >= 2000) { truncated = true; break; }
      const md = s.metadata || {};
      // Only this installation's sales (api/_install.js): a Stripe account
      // shared with another site must not add its sales to this one's income.
      // Untagged sales (Payment Links, sales from before tagging) still count.
      const owner = await ownership(md);
      if (owner === 'foreign') { skippedOtherSites += 1; continue; }
      // An untagged payment counts only with evidence it is this site's (its
      // checkout started here). Others (a Payment Link, or another site on a
      // shared account) are listed for the owner, never added to income.
      if (owner === 'untagged' && !startedHere(s)) {
        if (s.payment_status === 'paid') unverified.push({ id: s.id, date: new Date(s.created * 1000).toISOString(), total: s.amount_total || 0, link: Boolean(s.payment_link) });
        continue;
      }
      if (s.payment_status !== 'paid') continue;
      const pi = s.payment_intent && typeof s.payment_intent === 'object' ? s.payment_intent : null;
      const charge = pi && pi.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
      const bt = charge && charge.balance_transaction && typeof charge.balance_transaction === 'object' ? charge.balance_transaction : null;
      const t = s.total_details || {};
      const refunded = (charge && charge.amount_refunded) || 0;
      const fee = bt ? bt.fee : null;
      sales.push({
        id: s.id,
        date: new Date(s.created * 1000).toISOString(),
        kind: kindOf(s),
        pieceId: md.pieceId || '',
        item: md.piece || (md.kind === 'gift' ? 'Gift certificate' : '') || md.pieceId || '',
        detail: md.printLabel || (md.fulfillment === 'pickup' ? 'Taken home in person' : ''),
        buyer: (s.customer_details && (s.customer_details.name || s.customer_details.email)) || '',
        subtotal: s.amount_subtotal || 0,
        shipping: t.amount_shipping || 0,
        tax: t.amount_tax || 0,
        total: s.amount_total || 0,
        fee,
        refunded,
        // What reached the bank for this sale, less any refund. Stripe keeps
        // its fee on a refunded charge.
        net: bt ? bt.net - refunded : null,
        disputed: Boolean(charge && charge.disputed),
      });
    }
  }
  sales.sort((a, b) => a.date.localeCompare(b.date));
  return { year, sales, skippedOtherSites, truncated, unverified };
}

// ----------------------------------------------------------------- budget
// POST { action: 'budget', month: 'YYYY-MM' } → that month's budget against
// spending, plus income from Stripe and the tax set-aside.
async function budget(body, res) {
  const month = /^\d{4}-\d{2}$/.test(str(body.month, 7)) ? str(body.month, 7) : new Date().toISOString().slice(0, 7);
  let vault;
  try { vault = await loadVault(); } catch (err) { res.status(503).json({ error: String(err.message || err) }); return; }
  const secret = await getSetting('STRIPE_SECRET_KEY');
  const sales = secret ? await readSales(secret, Number(month.slice(0, 4))).catch(() => null) : null;
  res.status(200).json({ ...budgetReport(vault, month, sales), stripe: secret ? (sales ? 'ok' : 'unreachable') : 'not-connected' });
}

// POST { action: 'piece-economics' } → each piece's cost and profit
// (api/_studio-ops.js pieceEconomics), from this year's and last year's sales.
async function economics(res) {
  let vault;
  try { vault = await loadVault(); } catch (err) { res.status(503).json({ error: String(err.message || err) }); return; }
  const manifest = await readManifest({ fresh: true }).catch(() => null);
  const secret = await getSetting('STRIPE_SECRET_KEY');
  const y = new Date().getUTCFullYear();
  const sales = secret ? await Promise.all([readSales(secret, y), readSales(secret, y - 1)])
    .then(([a, b]) => ({ sales: [...b.sales, ...a.sales] })).catch(() => null) : null;
  res.status(200).json({ ...pieceEconomics(vault, manifest, sales), stripe: secret ? (sales ? 'ok' : 'unreachable') : 'not-connected' });
}

// ------------------------------------------------------------------ agent
// POST { action: 'agent', question, history: [{ role: 'owner'|'agent', text }] }
// The personal agent (api/_agent.js). Read-only: it answers from a snapshot
// of the owner's records and can't change anything.
async function agent(body, res) {
  const place = localPlace();
  // command: 'local-ads' = "find local ways to advertise" (searches the web).
  const command = body.command === 'local-ads' ? 'local-ads' : '';
  const question = command ? localAdsQuestion(place) : str(body.question, 2000);
  const search = command === 'local-ads' || body.search === true;
  if (!question) { res.status(400).json({ error: 'Ask something first.' }); return; }
  const secret = await getSetting('STRIPE_SECRET_KEY');
  const year = new Date().getUTCFullYear();
  const [checks, manifest, vault, salesResult, instructions] = await Promise.all([
    connectionStatus().catch(() => []),
    readManifest().catch(() => null),
    loadVault().catch(() => null),
    secret ? readSales(secret, year).catch(() => null) : Promise.resolve(null),
    getInternal('agentInstructions').catch(() => undefined),
  ]);
  const setup = await setupStatus({ checks, manifest }).catch(() => null);
  const data = buildAgentData({
    vault, totals: vault ? vaultTotals(vault) : null,
    alerts: buildAlerts({ vault, checks, manifest }),
    manifest, setup, sales: summarizeSales(salesResult),
    budget: vault ? budgetReport(vault, new Date().toISOString().slice(0, 7), salesResult) : null,
    economics: vault ? pieceEconomics(vault, manifest, salesResult) : null,
  });
  try {
    if (search) {
      const out = await aiSearch({ system: `${agentSystem(instructions)}\n\n${searchRules(place)}`, text: agentPrompt(data, body.history, question), place, maxTokens: 2000 });
      res.status(200).json({ text: out.text.trim(), sources: out.sources, searched: true, label: out.label, model: out.model, asked: question });
      return;
    }
    const out = await aiComplete({ system: agentSystem(instructions), text: agentPrompt(data, body.history, question), maxTokens: 900, temperature: 0.3 });
    res.status(200).json({ text: out.text.trim(), label: out.label, model: out.model });
  } catch (err) {
    res.status(502).json({ error: String((err && err.message) || err).slice(0, 400) });
  }
}

// ------------------------------------------------------------- print-quote

// One address per region, so a quote is the most it costs to send anywhere
// in the lower 48 (shipping is charged to the buyer at one flat amount).
const QUOTE_ADDRESSES = [
  { label: 'Fargo, ND', address1: '1 Main St', city: 'Fargo', state_code: 'ND', country_code: 'US', zip: '58102' },
  { label: 'Los Angeles, CA', address1: '200 N Spring St', city: 'Los Angeles', state_code: 'CA', country_code: 'US', zip: '90012' },
  { label: 'New York, NY', address1: '1 Centre St', city: 'New York', state_code: 'NY', country_code: 'US', zip: '10007' },
  { label: 'Miami, FL', address1: '111 NW 1st St', city: 'Miami', state_code: 'FL', country_code: 'US', zip: '33128' },
];

async function printQuote(body, res) {
  const key = await getSetting('PRINTFUL_API_KEY');
  if (!key) {
    res.status(501).json({ error: 'PRINTFUL_API_KEY is not set on this project.' });
    return;
  }
  const ids = (Array.isArray(body.variantIds) ? body.variantIds : [])
    .map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 12);
  if (!ids.length) {
    res.status(400).json({ error: 'Give variantIds: Printful catalog variant ids.' });
    return;
  }
  const pf = async (path, init) => {
    const r = await fetch(`https://api.printful.com${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...((init && init.headers) || {}) },
    });
    const data = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data };
  };
  const quotes = [];
  for (const id of ids) {
    const v = await pf(`/products/variant/${id}`);
    const variant = v.ok && v.data && v.data.result && v.data.result.variant;
    const rates = [];
    for (const a of QUOTE_ADDRESSES) {
      const { label, ...recipient } = a;
      const r = await pf('/shipping/rates', {
        method: 'POST',
        body: JSON.stringify({ recipient, items: [{ variant_id: id, quantity: 1 }], currency: 'USD', locale: 'en_US' }),
      });
      const list = (r.ok && r.data && Array.isArray(r.data.result)) ? r.data.result : [];
      const std = list.find((x) => x.id === 'STANDARD') || list[0];
      rates.push({ to: label, rate: std ? Number(std.rate) : null, name: std ? std.name : null, error: r.ok ? null : `HTTP ${r.status}: ${JSON.stringify(r.data && r.data.error || r.data).slice(0, 200)}` });
    }
    const known = rates.map((x) => x.rate).filter((x) => typeof x === 'number' && isFinite(x));
    quotes.push({
      variantId: id,
      name: variant ? variant.name : null,
      size: variant ? variant.size : null,
      cost: variant ? Number(variant.price) : null,
      inStock: variant ? variant.in_stock !== false : null,
      shippingMax: known.length === rates.length ? Math.max(...known) : null,
      rates,
    });
  }
  res.status(200).json({ quotedAt: new Date().toISOString(), quotes });
}

// ------------------------------------------------------------------- ops
//
//   POST { action: 'ops' }
//     Everything the admin's top bar shows: each connection's state (read-only
//     checks), the private records (subscriptions, bills, logins, supplies),
//     totals, and the alerts built from all of it.
//   POST { action: 'vault-save', vault }
//     Saves the private records (encrypted; see api/_studio-ops.js).

async function ops(res) {
  const [checks, manifest, vaultResult] = await Promise.all([
    connectionStatus(),
    readManifest().catch(() => null),
    loadVault().then((v) => ({ v })).catch((err) => ({ err })),
  ]);
  const vault = vaultResult.v || null;
  const alerts = buildAlerts({ vault, checks, manifest });
  if (vaultResult.err) alerts.unshift({ level: 'critical', text: vaultResult.err.message, section: 'status' });
  res.status(200).json({
    checks, alerts, vault, vaultError: vaultResult.err ? vaultResult.err.message : '',
    totals: vault ? vaultTotals(vault) : null, keySource: vaultKeySource(), checkedAt: new Date().toISOString(),
  });
}

async function vaultSave(body, res) {
  try {
    const vault = await saveVault(body.vault);
    res.status(200).json({ ok: true, vault, totals: vaultTotals(vault), alerts: buildAlerts({ vault, checks: [], manifest: null }) });
  } catch (err) {
    if (err.conflict) { res.status(409).json({ error: err.message, conflict: true, current: err.current || null }); return; }
    if (err.tooLarge) { res.status(413).json({ error: err.message, tooLarge: true }); return; }
    res.status(500).json({ error: 'Couldn’t save', detail: String(err.message || err) });
  }
}

//   POST { action: 'connections' } → the Connections cards (no secret values)
//   POST { action: 'connection-save', id, values, clear } → save one card
//   POST { action: 'connection-test', id } → run that card's check now
// Where the money goes and where the owner hears about it: changing these
// takes the admin password typed again, and the owner is emailed first.
const GUARDED_CARDS = new Set(['payments', 'email']);

async function connectionSave(body, res, req) {
  const id = str(body.id, 40);
  if (GUARDED_CARDS.has(id) && !matchesAdminPassword(body.confirmPassword)) {
    res.status(403).json({ error: 'Type your admin password to confirm a change to payments or email.', confirm: true });
    return;
  }
  const keys = Object.keys(body.values || {}).filter((k) => String(body.values[k] || '').trim()).slice(0, 20);
  const cleared = Array.isArray(body.clear) ? body.clear.map((k) => str(k, 60)) : [];
  if (keys.length || cleared.length) {
    // Sent BEFORE the change, with the settings as they are now, to the
    // address in js/config.js (which can't be changed from the admin), so a
    // change to the email settings can't hide itself.
    const ip = String((req.headers && req.headers['x-forwarded-for']) || '').split(',')[0].trim() || 'unknown';
    await sendToStudio(`Your site's ${id} settings are being changed`, {
      Card: id,
      Changed: [...keys, ...cleared.map((k) => `${k} (cleared)`)].join(', '),
      When: new Date().toISOString(),
      From_address: ip,
      If_this_wasnt_you: 'Change your ADMIN_PASSWORD in Vercel now, then check this card and your Stripe account.',
    }, { toOwner: true }).catch(() => false);
  }
  try {
    const cards = await saveSettings(id, body.values || {}, cleared);
    res.status(200).json({ ok: true, cards });
  } catch (err) {
    res.status(err.userFacing ? 400 : 500).json({ error: String((err && err.message) || err).slice(0, 500) });
  }
}
