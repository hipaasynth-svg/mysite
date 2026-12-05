// The business side of /admin: subscriptions, bills, logins and supplies,
// plus "what's hooked up and running" and the alerts built from both.
//
// PRIVATE DATA, ENCRYPTED. These records are business data, and the Blob
// store is public, so they are saved AES-256-GCM encrypted under a key that
// only the server has:
//   STUDIO_DATA_KEY   (set this once in Vercel, any long random text), or,
//   until it's set, the ADMIN_PASSWORD. Changing whichever is in use makes
//   older saves unreadable, so set STUDIO_DATA_KEY before changing the
//   admin password.
// The file's address is derived from the key too, so it can't be guessed.
//
// NO PASSWORDS ARE STORED. A "login" card records which account it is, where
// its password is kept (a password manager) and whether two-step login is on.
// One admin password must never unlock every account the business has.
import crypto from 'node:crypto';
import { readSealed, writeSealed, updateSealed } from './_sealed.js';
import { readManifest } from './_manifest.js';
import { mailProvider, listProvider, sendToStudio, zohoTransport, zohoAccessToken } from './_email.js';
import { getSetting, getInternal, updateInternal } from './_settings.js';
import { aiComplete } from './_ai.js';
import { siteInfo, loadConfig } from './_config.js';

const env = (k) => (process.env[k] || '').trim();
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0; };
const date = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
const pick = (v, allowed, dflt) => (allowed.includes(v) ? v : dflt);
const newId = () => `r_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
const id = (v) => (typeof v === 'string' && /^[\w-]{1,64}$/.test(v) ? v : newId());

// ------------------------------------------------------------- the vault
// Encryption and storage live in _sealed.js (shared with Connections).
export { sealKeySource as vaultKeySource } from './_sealed.js';

// Budget categories a new site starts with. The owner renames, removes or
// adds their own; a budget of 0 means "track it, no limit".
export const DEFAULT_CATEGORIES = [
  ['materials', 'Materials'], ['shipping', 'Shipping & packaging'], ['marketing', 'Marketing'],
  ['software', 'Software & subscriptions'], ['studio', 'Studio & rent'], ['fees', 'Fees'], ['other', 'Other'],
].map(([cid, name]) => ({ id: cid, name, monthly: 0 }));
// A common starting point for a self-employed person's income-tax set-aside.
// Shown with a note to confirm it with a tax preparer.
export const DEFAULT_TAX_RATE = 25;

export const EMPTY_VAULT = {
  subscriptions: [], bills: [], accounts: [], supplies: [], expenses: [],
  budget: { categories: DEFAULT_CATEGORIES, taxRate: DEFAULT_TAX_RATE, hourlyRate: 0 }, pieceCosts: {}, conflicts: [], updatedAt: '', rev: 0,
};

// The most a list may hold. A save past a limit is REFUSED with a clear
// message (err.tooLarge); records are never dropped to fit. Sized so the
// whole set of records stays well inside a request (Vercel caps a request
// body at 4.5 MB): 10,000 expenses is roughly 2.5 MB.
export const VAULT_LIMITS = {
  subscriptions: 1000, bills: 1000, expenses: 10000, accounts: 1000, supplies: 2000,
  pieceCosts: 5000, materialsPerPiece: 200, categories: 100, conflicts: 200,
};
const CYCLES = ['monthly', 'yearly', 'weekly', 'once'];
const KEEPERS = ['Apple Passwords', 'Google Password Manager', '1Password', 'Bitwarden', 'Written down', 'Other'];

// What went into each piece, keyed by the piece's id: supplies used (by
// supply id and quantity), hours, and any other cost. Private: the piece
// listing itself is public, so costs live here, never on it. `applied` means
// its supplies have been taken off the Supplies counts.
function cleanPieceCosts(m) {
  const out = {};
  if (!m || typeof m !== 'object' || Array.isArray(m)) return out;
  Object.keys(m).forEach((pid) => {
    if (!/^[\w-]{1,64}$/.test(pid)) return;
    const r = m[pid] || {};
    out[pid] = {
      materials: (Array.isArray(r.materials) ? r.materials : [])
        .map((x) => ({ supply: typeof (x && x.supply) === 'string' && /^[\w-]{1,64}$/.test(x.supply) ? x.supply : '', qty: Math.max(0, num(x && x.qty)) }))
        .filter((x) => x.supply),
      hours: Math.max(0, num(r.hours)),
      other: Math.max(0, num(r.other)),
      applied: r.applied === true,
    };
  });
  return out;
}
const catId = (v) => (typeof v === 'string' && /^[a-z0-9_-]{1,40}$/.test(v) ? v : '');
function cleanBudget(b) {
  if (!b || typeof b !== 'object') b = {};
  const seen = new Set();
  const categories = (Array.isArray(b.categories) ? b.categories : DEFAULT_CATEGORIES).map((c) => ({
    id: catId(c && c.id) || `c_${crypto.randomBytes(3).toString('hex')}`,
    name: str(c && c.name, 60) || 'Unnamed',
    monthly: Math.max(0, num(c && c.monthly)),
  })).filter((c) => (seen.has(c.id) ? false : seen.add(c.id)));
  const t = Number(b.taxRate);
  return {
    categories,
    taxRate: b.taxRate != null && Number.isFinite(t) ? Math.min(60, Math.max(0, Math.round(t * 10) / 10)) : DEFAULT_TAX_RATE,
    // What the owner's time is worth an hour, for "profit after paying
    // yourself". 0 = don't count time.
    hourlyRate: Math.min(1000, Math.max(0, num(b.hourlyRate))),
  };
}

// Over-limit lists in `v`, as plain sentences (empty when within limits).
export function vaultLimitProblems(v) {
  const src = v || {};
  const out = [];
  const count = (a) => (Array.isArray(a) ? a.length : 0);
  ['subscriptions', 'bills', 'expenses', 'accounts', 'supplies'].forEach((k) => {
    if (count(src[k]) > VAULT_LIMITS[k]) out.push(`${count(src[k]).toLocaleString('en-US')} ${k} (the most is ${VAULT_LIMITS[k].toLocaleString('en-US')})`);
  });
  const pc = src.pieceCosts && typeof src.pieceCosts === 'object' ? src.pieceCosts : {};
  if (Object.keys(pc).length > VAULT_LIMITS.pieceCosts) out.push(`costs for ${Object.keys(pc).length} pieces (the most is ${VAULT_LIMITS.pieceCosts})`);
  if (Object.values(pc).some((r) => count(r && r.materials) > VAULT_LIMITS.materialsPerPiece)) out.push(`a piece with more than ${VAULT_LIMITS.materialsPerPiece} materials`);
  if (count(src.budget && src.budget.categories) > VAULT_LIMITS.categories) out.push(`more than ${VAULT_LIMITS.categories} budget categories`);
  if (count(src.conflicts) > VAULT_LIMITS.conflicts) out.push(`${count(src.conflicts)} undecided edits from two devices (decide some first; the most is ${VAULT_LIMITS.conflicts})`);
  return out;
}

// Normalizes every field. It never drops records: limits are enforced by
// saveVault (refusing), so a set of records saved under older, higher limits
// still loads in full.
export function cleanVault(v) {
  const list = (a, max, fn) => (Array.isArray(a) ? a : []).map(fn);
  const src = v || {};
  return {
    subscriptions: list(src.subscriptions, 200, (r) => ({
      id: id(r.id), name: str(r.name, 120), cost: num(r.cost), cycle: pick(r.cycle, CYCLES, 'monthly'),
      renews: date(r.renews), url: str(r.url, 300), login: str(r.login, 200), notes: str(r.notes, 1000),
      category: catId(r.category),
    })),
    bills: list(src.bills, 200, (r) => ({
      id: id(r.id), name: str(r.name, 120), amount: num(r.amount), due: date(r.due),
      repeats: pick(r.repeats, CYCLES, 'once'), paid: r.paid === true, notes: str(r.notes, 1000),
      category: catId(r.category),
    })),
    expenses: list(src.expenses, 3000, (r) => ({
      id: id(r.id), date: date(r.date), amount: num(r.amount), category: catId(r.category),
      what: str(r.what, 160), notes: str(r.notes, 1000),
      // A receipt photo is stored encrypted on its own (saveReceipt); this is its id.
      receipt: typeof r.receipt === 'string' && /^rc_[a-z0-9]{6,40}$/.test(r.receipt) ? r.receipt : '',
    })),
    budget: cleanBudget(src.budget),
    pieceCosts: cleanPieceCosts(src.pieceCosts),
    accounts: list(src.accounts, 200, (r) => ({
      id: id(r.id), name: str(r.name, 120), url: str(r.url, 300), login: str(r.login, 200),
      keptIn: pick(r.keptIn, KEEPERS, 'Apple Passwords'), twoFactor: r.twoFactor === true, notes: str(r.notes, 1000),
    })),
    supplies: list(src.supplies, 300, (r) => ({
      id: id(r.id), name: str(r.name, 120), onHand: num(r.onHand), reorderAt: num(r.reorderAt),
      unit: str(r.unit, 30), unitCost: num(r.unitCost), source: str(r.source, 300), notes: str(r.notes, 1000),
    })),
    // Edits made on two devices at once that the owner hasn't decided yet
    // (js/vault-merge.js): both values kept, as JSON text, until resolved.
    conflicts: list(src.conflicts, 200, (c) => ({
      id: typeof c.id === 'string' && /^cf_[a-z0-9]{4,40}$/.test(c.id) ? c.id : '',
      kind: pick(c.kind, ['field', 'deleted-here', 'deleted-there'], 'field'),
      list: pick(c.list, ['subscriptions', 'bills', 'expenses', 'accounts', 'supplies', 'pieceCosts', 'budget'], 'expenses'),
      recordId: str(c.recordId, 80), field: str(c.field, 60),
      mine: str(c.mine, 8000), theirs: str(c.theirs, 8000),
    })).filter((c) => c.id),
    updatedAt: str(src.updatedAt, 40),
    rev: Number.isInteger(src.rev) && src.rev >= 0 ? src.rev : 0,
  };
}

export async function loadVault() {
  const found = await readSealed('');
  return found ? cleanVault(found) : { ...EMPTY_VAULT };
}

// Saves the whole set of records, atomically: the write only lands if the
// stored copy is still the one the page loaded. `input.rev` (a counter
// bumped on every save) is the version it loaded; records saved before
// revisions existed are matched on `updatedAt` instead. On a mismatch
// nothing is written and err.conflict is set, with err.current holding the
// latest copy so the page can merge its unsaved changes onto it
// (js/vault-merge.js). The check and the write are one conditional write
// (updateSealed), so two devices can't both pass the check. A failed read
// throws. Past a limit: err.tooLarge, nothing written.
export async function saveVault(input) {
  const problems = vaultLimitProblems(input);
  if (problems.length) {
    const e = new Error(`Too many records to save: ${problems.join('; ')}. Nothing was saved and nothing was removed. Export your records, then archive older ones.`);
    e.tooLarge = true;
    throw e;
  }
  const baseRev = input && Number.isInteger(input.rev) ? input.rev : null;
  const baseAt = (input && typeof input.updatedAt === 'string') ? input.updatedAt : '';
  let saved = null;
  await updateSealed('', (current) => {
    if (current) {
      const haveRev = Number.isInteger(current.rev) ? current.rev : 0;
      const haveAt = typeof current.updatedAt === 'string' ? current.updatedAt : '';
      const same = haveRev > 0 && baseRev !== null ? haveRev === baseRev : haveAt === baseAt;
      if (!same) {
        const e = new Error('Your records were changed on another device since this page loaded. Nothing was saved yet: your changes are kept on this page, ready to merge.');
        e.conflict = true;
        e.current = cleanVault(current);
        throw e;
      }
    }
    const clean = cleanVault(input);
    clean.rev = (current && Number.isInteger(current.rev) ? current.rev : 0) + 1;
    clean.updatedAt = new Date().toISOString();
    saved = clean;
    return clean;
  });
  return saved;
}

// ------------------------------------------------------- what's running

function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timed out')), ms))]);
}

// Each check: { id, name, state: ok | warn | off | error, detail, card }.
// `card` is the Connections card that fixes it. Only read-only calls:
// nothing is sent, charged or changed. Pass `only` to run one check (the
// Test button on a Connections card).
export async function connectionStatus(only) {
  const checks = [];
  const add = (c) => checks.push(c);
  const want = (id) => !only || only === id;
  const set = getSetting;

  if (want('payments')) {
    for (const c of await paymentChecks()) add(c);
  }

  if (want('prints')) {
    const key = await set('PRINTFUL_API_KEY');
    if (!key) add({ id: 'printful', card: 'prints', name: 'Prints (Printful)', state: 'off', detail: 'Not connected: prints can’t be ordered.' });
    else {
      try {
        const r = await withTimeout(fetch('https://api.printful.com/stores', { headers: { Authorization: `Bearer ${key}` } }), 6000);
        add({ id: 'printful', card: 'prints', name: 'Prints (Printful)', state: r.ok ? 'ok' : 'error', detail: r.ok ? 'Connected.' : `Printful refused the token (${r.status}).` });
      } catch (err) {
        add({ id: 'printful', card: 'prints', name: 'Prints (Printful)', state: 'error', detail: `Printful didn’t answer: ${err.message}` });
      }
    }
  }

  if (want('email')) {
    if ((await mailProvider()) === 'zoho') {
      try {
        await withTimeout((await zohoTransport()).verify(), 9000);
        const to = (await set('STUDIO_EMAIL')) || siteInfo().email;
        const from = (await set('MAIL_FROM')) || siteInfo().email;
        if (only === 'email') {
          // The Test button sends a real email, so "connected" means it arrives.
          const sent = await sendToStudio('Test from your website', {
            message: 'If you’re reading this, the website can email you. Sales, inquiries, signups and the morning alerts will arrive here.',
            sent_at: new Date().toUTCString(),
          });
          add({ id: 'email', card: 'email', name: 'Email (Zoho)', state: sent ? 'ok' : 'error',
            detail: sent ? `Signed in, and a test email was just sent to ${to}. Check that inbox (and spam) to be sure it arrived.` : 'Signed in, but the test email didn’t send.' });
        } else {
          add({ id: 'email', card: 'email', name: 'Email (Zoho)', state: 'ok',
            detail: `Signed in as ${await set('ZOHO_SMTP_USER')}; sends from ${from}, notices go to ${to}.` });
        }
      } catch (err) {
        add({ id: 'email', card: 'email', name: 'Email (Zoho)', state: 'error', detail: `Zoho wouldn’t sign in (${err.message}). Check the mailbox and app password; FormSubmit is used meanwhile.` });
      }
    } else {
      add({ id: 'email', card: 'email', name: 'Email', state: 'warn', detail: 'Not connected: using FormSubmit, which delivers nothing until its activation email is clicked.' });
    }
  }

  if (want('list')) {
    if ((await listProvider()) === 'zoho-campaigns') {
      try {
        await withTimeout(zohoAccessToken(), 6000);
        add({ id: 'list', card: 'list', name: 'Mailing list (Zoho Campaigns)', state: 'ok', detail: 'Signed in. Signups go onto your list.' });
      } catch (err) {
        add({ id: 'list', card: 'list', name: 'Mailing list (Zoho Campaigns)', state: 'error', detail: err.message });
      }
    } else {
      add({ id: 'list', card: 'list', name: 'Mailing list', state: 'off', detail: 'Not connected: signups are only emailed to you.' });
    }
  }

  if (want('ai')) {
    const provider = await set('AI_PROVIDER');
    const key = await set('AI_API_KEY');
    if (!provider || !key) add({ id: 'ai', card: 'ai', name: 'Writing assistant', state: 'off', detail: 'Not connected: descriptions are written by hand.' });
    else if (only !== 'ai') add({ id: 'ai', card: 'ai', name: 'Writing assistant', state: 'ok', detail: `${provider === 'claude' ? 'Claude' : provider === 'openai' ? 'ChatGPT' : 'Grok'} is set up. Use Test on its card to try it.` });
    else {
      try {
        const out = await withTimeout(aiComplete({ system: 'Reply with the single word OK.', text: 'Test', maxTokens: 5 }), 20000);
        add({ id: 'ai', card: 'ai', name: 'Writing assistant', state: 'ok', detail: `${out.label} answered (${out.model}).` });
      } catch (err) {
        add({ id: 'ai', card: 'ai', name: 'Writing assistant', state: 'error', detail: err.message });
      }
    }
  }

  if (!only) {
    try {
      const m = await withTimeout(readManifest(), 5000);
      const n = (m.paintings || []).length + (m.sculptures || []).length;
      add({ id: 'storage', name: 'Photos & listings', state: n ? 'ok' : 'warn', detail: `${n} pieces listed.` });
    } catch (err) {
      add({ id: 'storage', name: 'Photos & listings', state: 'error', detail: err.message });
    }
    add({ id: 'digest', name: 'Morning alert email', state: (await mailProvider()) === 'zoho' ? 'ok' : 'warn',
      detail: (await mailProvider()) === 'zoho' ? 'Sent around 7:30am Central when something needs you.' : 'Runs each morning, but connect Email so it actually reaches you.' });
  }
  if (want('ads')) {
    const pixel = await set('META_PIXEL_ID');
    add({ id: 'ads', card: 'ads', name: 'Ads (Meta)', state: 'off', detail: pixel ? 'Saved. Not used until the ads step is built.' : 'Not connected yet.' });
  }
  return checks;
}

// ------------------------------------------------------- budget
// One month's budget: for each category, what was planned and what went
// out. "Spent" counts:
//   • expenses logged that month;
//   • subscriptions, at their monthly cost (yearly ÷ 12, weekly × 52 ÷ 12);
//   • repeating bills the same way, and one-time bills in the month they're
//     due. (Marking a repeating bill paid moves its due date on, so counting
//     it by due date would drop it from the month it was paid in.)
// A bill or subscription with no category counts under "Not categorised".
// Income comes from Stripe: what reached the bank, less refunds and the
// sales tax collected (that belongs to the state). The tax set-aside is the
// owner's chosen percentage of that.
const monthlyOf = (amount, cycle) => (cycle === 'yearly' ? amount / 12 : cycle === 'weekly' ? (amount * 52) / 12 : cycle === 'once' ? 0 : amount);
const r2 = (n) => Math.round(n * 100) / 100;

export function budgetReport(vault, month, sales) {
  const v = cleanVault(vault || {});
  const ym = /^\d{4}-\d{2}$/.test(month || '') ? month : new Date().toISOString().slice(0, 7);
  const cats = v.budget.categories;
  const rows = new Map(cats.map((c) => [c.id, { id: c.id, name: c.name, budget: c.monthly, spent: 0, lines: [] }]));
  const none = { id: '', name: 'Not categorised', budget: 0, spent: 0, lines: [] };
  const add = (cat, amount, label) => {
    if (!amount) return;
    const row = rows.get(cat) || none;
    row.spent += amount;
    row.lines.push({ label, amount: r2(amount) });
  };
  v.expenses.filter((e) => e.date.slice(0, 7) === ym).forEach((e) => add(e.category, e.amount, `${e.date} ${e.what || 'Expense'}`));
  v.subscriptions.forEach((x) => add(x.category, monthlyOf(x.cost, x.cycle), `${x.name || 'Subscription'} (${x.cycle})`));
  v.bills.forEach((b) => {
    if (b.repeats === 'once') { if (b.due.slice(0, 7) === ym) add(b.category, b.amount, `${b.name || 'Bill'} (due ${b.due})`); }
    else add(b.category, monthlyOf(b.amount, b.repeats), `${b.name || 'Bill'} (${b.repeats})`);
  });
  const list = [...rows.values(), ...(none.lines.length ? [none] : [])].map((row) => ({
    ...row, spent: r2(row.spent), left: row.budget ? r2(row.budget - row.spent) : null,
    over: Boolean(row.budget && row.spent > row.budget),
  }));
  const budgeted = r2(cats.reduce((sum, c) => sum + c.monthly, 0));
  const spent = r2(list.reduce((sum, row) => sum + row.spent, 0));

  let income = null;
  if (sales && Array.isArray(sales.sales)) {
    const inMonth = sales.sales.filter((x) => String(x.date).slice(0, 7) === ym);
    const known = inMonth.filter((x) => x.net != null);
    const earned = known.reduce((sum, x) => sum + (x.net - (x.tax || 0)), 0) / 100;
    income = {
      orders: inMonth.length,
      charged: r2(inMonth.reduce((sum, x) => sum + (x.total || 0), 0) / 100),
      salesTax: r2(inMonth.reduce((sum, x) => sum + (x.tax || 0), 0) / 100),
      earned: r2(earned),
      unknown: inMonth.length - known.length,
    };
  }
  const setAside = income ? r2(Math.max(0, income.earned) * v.budget.taxRate / 100) : null;
  return {
    month: ym, categories: list, budgeted, spent,
    leftOfBudget: budgeted ? r2(budgeted - spent) : null,
    taxRate: v.budget.taxRate, income, setAside,
    keep: income ? r2(income.earned - spent - setAside) : null,
  };
}

// ------------------------------------------------------- piece costs
// What each piece cost to make and what it made, worked out from the
// owner's records, so nobody does this math by hand:
//   cost     = Σ (supply quantity × that supply's cost each) + other costs
//   time     = hours × the owner's hourly rate (shown apart from cost)
//   at list price, before a sale: price − estimated card fee − cost
//   once sold: what Stripe actually paid out for it (after its fee and
//     refunds, less the sales tax collected) − cost
// "after paying yourself" takes the time off too. The card fee estimate is
// Stripe's standard US card rate; the real fee replaces it once sold.
export const CARD_FEE = { pct: 2.9, fixed: 0.3 };
const priceOf = (p) => { const n = Number(String(p || '').replace(/[$,\s]/g, '')); return Number.isFinite(n) && n > 0 ? n : 0; };

export function pieceEconomics(vault, manifest, sales) {
  const v = cleanVault(vault || {});
  const supplies = new Map(v.supplies.map((s) => [s.id, s]));
  const rate = v.budget.hourlyRate;
  const soldBy = new Map();
  (sales && Array.isArray(sales.sales) ? sales.sales : []).forEach((x) => {
    if (x.pieceId && x.kind === 'original' && x.net != null) soldBy.set(x.pieceId, x);
  });
  const pieces = manifest ? [
    ...(manifest.paintings || []).map((p) => ({ ...p, store: 'paintings' })),
    ...(manifest.sculptures || []).map((p) => ({ ...p, store: 'sculptures' })),
  ] : [];
  const rows = pieces.filter((p) => p && p.id).map((p) => {
    const c = v.pieceCosts[p.id] || { materials: [], hours: 0, other: 0, applied: false };
    const missing = [];
    const lines = c.materials.map((m) => {
      const s = supplies.get(m.supply);
      if (!s) { missing.push(m.supply); return { supply: m.supply, name: 'A deleted supply', qty: m.qty, each: 0, cost: 0 }; }
      return { supply: s.id, name: s.name || 'Supply', unit: s.unit, qty: m.qty, each: s.unitCost, cost: r2(m.qty * s.unitCost) };
    });
    const materials = r2(lines.reduce((sum, l) => sum + l.cost, 0));
    const cost = r2(materials + c.other);
    const time = r2(c.hours * rate);
    const price = priceOf(p.price);
    const fee = price ? r2(price * CARD_FEE.pct / 100 + CARD_FEE.fixed) : 0;
    const status = p.status || 'available';
    const sale = soldBy.get(p.id);
    const received = sale ? r2((sale.net - (sale.tax || 0)) / 100) : null;
    const tracked = c.materials.length > 0 || c.hours > 0 || c.other > 0;
    const atPrice = price ? r2(price - fee - cost) : null;
    const profit = received != null ? r2(received - cost) : null;
    return {
      id: p.id, title: p.title || 'Untitled', store: p.store, status, price, tracked,
      materials: lines, materialsCost: materials, other: c.other, hours: c.hours, applied: c.applied, missing,
      cost, time, fee,
      atPrice, atPriceAfterTime: atPrice != null ? r2(atPrice - time) : null,
      marginPct: price && atPrice != null ? Math.round((atPrice / price) * 1000) / 10 : null,
      sold: Boolean(sale), received, profit, profitAfterTime: profit != null ? r2(profit - time) : null,
      underCost: Boolean(tracked && price && atPrice < 0),
    };
  });
  const sold = rows.filter((r) => r.sold);
  const unsold = rows.filter((r) => r.status !== 'sold');
  return {
    hourlyRate: rate,
    pieces: rows,
    totals: {
      soldCount: sold.length,
      received: r2(sold.reduce((s, r) => s + r.received, 0)),
      profit: r2(sold.reduce((s, r) => s + r.profit, 0)),
      profitAfterTime: r2(sold.reduce((s, r) => s + r.profitAfterTime, 0)),
      // Money tied up in work that hasn't sold yet.
      inStock: r2(unsold.reduce((s, r) => s + r.cost, 0)),
      untracked: rows.filter((r) => !r.tracked).length,
    },
  };
}

// Receipt photos: each stored encrypted on its own, by id, never as a public
// link. The client shrinks the photo first (about 1600px JPEG).
const MAX_RECEIPT = 1_500_000; // bytes of base64
export async function saveReceipt(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) throw new Error('That isn’t a photo.');
  if (m[2].length > MAX_RECEIPT) throw new Error('That photo is too large. Try again; it’s shrunk automatically on most phones.');
  const rid = `rc_${Date.now().toString(36)}${crypto.randomBytes(5).toString('hex')}`;
  await writeSealed(`receipt-${rid}`, { type: m[1], data: m[2] });
  return rid;
}
export async function readReceipt(rid) {
  if (!/^rc_[a-z0-9]{6,40}$/.test(String(rid || ''))) throw new Error('Unknown receipt');
  const r = await readSealed(`receipt-${rid}`);
  if (!r) throw new Error('That receipt wasn’t found.');
  return r;
}

// ------------------------------------------------------- setup wizard
// The setup checklist the admin's Setup screen walks through. Every step's
// state comes from a real check (the same ones Test runs), except the two
// only a person can know: that the test email actually arrived, and that a
// real purchase went through end to end. Those are the owner's own ticks.
export const SETUP_CONFIRMS = ['email', 'test-purchase'];

export async function setupConfirm(item, value) {
  if (!SETUP_CONFIRMS.includes(item)) throw new Error('Unknown item');
  return updateInternal('setup', (cur) => ({ ...(cur || {}), [item]: value ? new Date().toISOString() : '' }));
}

export async function setupStatus(known = {}) {
  const [checks, manifest, confirmed] = await Promise.all([
    known.checks || connectionStatus(),
    known.manifest || withTimeout(readManifest(), 5000).catch(() => null),
    getInternal('setup').then((v) => v || {}).catch(() => ({})),
  ]);
  const by = (id) => checks.find((c) => c.id === id);
  const stripe = by('stripe');
  const webhook = by('webhook');
  const email = by('email');
  const desc = by('stripe-desc');

  const pieces = manifest ? [...(manifest.paintings || []), ...(manifest.sculptures || [])] : [];
  const forSale = pieces.filter((p) => (p.status || 'available') === 'available' && String(p.price || '').trim());

  const payOk = stripe && stripe.state === 'ok' && webhook && webhook.state === 'ok';
  // Your details: the settings file has to say who the site is for.
  let cfg = {};
  try { cfg = loadConfig(); } catch { /* reported below */ }
  const need = [];
  if (!String((cfg.site || {}).name || '').trim()) need.push('site.name (your business name)');
  if (!/^https:\/\//.test(String((cfg.site || {}).url || ''))) need.push('site.url (your web address, starting https://)');
  if (!/@/.test(String((cfg.contact || {}).email || ''))) need.push('contact.email (where customers write to you)');
  const tooShort = String(process.env.ADMIN_PASSWORD || '').length < 16;
  const cronOff = String(process.env.CRON_SECRET || '').trim().length < 16;
  const keyWeak = String(process.env.STUDIO_DATA_KEY || '').trim().length < 32;
  let twoStep = false;
  try { const { readState, isEnrolled } = await import('./_twofactor.js'); twoStep = isEnrolled(await readState()); } catch { /* reported as not done */ }
  const steps = [
    {
      id: 'security', required: true, card: '', title: 'Lock your sign-in',
      why: 'Your admin controls where the money goes. A long password plus a code from your phone keeps anyone else out, even if they guess the password.',
      done: !tooShort && twoStep && !cronOff && !keyWeak,
      detail: [
        tooShort ? 'Your admin password is shorter than 16 characters. In Vercel, open Settings → Environment Variables, change ADMIN_PASSWORD to at least 16 characters (a few unrelated words in a row works well), then Redeploy.' : 'Password: long enough.',
        twoStep ? 'Two-step sign-in: on.' : 'Two-step sign-in: not on yet. You set it up the next time you sign in.',
        keyWeak ? `Data key: ${String(process.env.STUDIO_DATA_KEY || '').trim() ? 'too short' : 'missing'}. Add STUDIO_DATA_KEY in Vercel: a random value of 32+ characters from your password manager, saved there too. It encrypts your records; without it they're locked with your admin password, so changing the password would lock them away. Redeploy; your records move over on their own. See docs/KEYS.md.` : 'Data key: set.',
        cronOff ? 'Daily job: OFF. Add CRON_SECRET in Vercel (a random value of 16+ characters, e.g. from your password manager) and Redeploy. Without it there is no morning email, no clean-up of old download copies, and no daily check that every paid order was finished.' : 'Daily job: on.',
      ].join(' '),
      note: 'If you lose your phone: sign in with your password and one of your 10 recovery codes in the code box. Each one works once. If you lost the recovery codes too: in Vercel add RESET_2FA with the value 1, Redeploy, sign in, and set up the app again with the setup code we email you. Then delete RESET_2FA and Redeploy.',
    },
    {
      id: 'details', required: true, card: '', title: 'Your details',
      why: 'Your name, web address and email appear on every page, receipt, email and price tag.',
      done: need.length === 0,
      detail: need.length ? `Fill in, in js/config.js: ${need.join('; ')}. On GitHub, open the file, click the pencil, fill in the blanks, and Commit; the site updates in about a minute.` : `Set up as ${(cfg.site || {}).name}.`,
    },
    {
      id: 'payments', required: true, card: 'payments', title: 'Take payments',
      why: 'Stripe takes the card, Apple Pay or Klarna, and tells the site each sale so the piece flips to Sold.',
      done: Boolean(payOk),
      detail: [stripe, webhook].filter(Boolean).map((c) => c.detail).join(' '),
      note: desc ? desc.detail : '',
      fix: (webhook && webhook.fix) || '',
    },
    {
      id: 'email', required: true, card: 'email', title: 'Get emails from the site',
      why: 'Sales, inquiries, signups and the morning alert all arrive by email.',
      done: Boolean(email && email.state === 'ok' && confirmed.email),
      connected: Boolean(email && email.state === 'ok'),
      confirm: 'email', confirmed: Boolean(confirmed.email),
      detail: email ? email.detail : '',
    },
    {
      id: 'piece', required: true, card: '', title: 'List something for sale',
      why: 'At least one piece with a photo and a price, so there is something to buy.',
      done: forSale.length > 0,
      detail: manifest ? `${forSale.length} piece${forSale.length === 1 ? '' : 's'} for sale out of ${pieces.length} listed.` : 'Couldn’t read your listings just now.',
    },
    {
      id: 'test-purchase', required: true, card: '', title: 'Buy one thing yourself',
      why: 'The only proof the whole path works: pay for something real with your own card, see the sale email arrive and the piece show Sold, then refund it in Stripe (you lose only Stripe’s fee).',
      done: Boolean(confirmed['test-purchase']),
      confirm: 'test-purchase', confirmed: Boolean(confirmed['test-purchase']),
      locked: !payOk,
      detail: payOk ? '' : 'Finish “Take payments” first.',
    },
  ];
  // Selling paid downloads makes a private store REQUIRED (second review,
  // 2026-12-05): a public address isn't protection for what buyers pay for.
  let sellsFiles = false;
  try {
    const { readManifest } = await import('./_manifest.js');
    const m = await readManifest();
    sellsFiles = [...(m.paintings || []), ...(m.sculptures || [])].some((p) => p && p.download);
  } catch { /* unknown: not required yet */ }
  if (sellsFiles) {
    const privateOn = Boolean(String(process.env.PRIVATE_BLOB_READ_WRITE_TOKEN || '').trim());
    steps.push({
      id: 'private-files', required: true, card: '', title: 'Protect paid downloads',
      why: 'You sell downloads. The files buyers pay for must be in a private store, so only a paying buyer’s short-lived link opens them.',
      done: privateOn,
      detail: privateOn ? 'Private store: connected.' : 'Not connected. In Vercel → Storage → Create → Blob, choose access Private and connect it with the variable prefix PRIVATE_BLOB, then Redeploy. Check Vercel’s Blob pricing for your plan first. Until then, paid downloads can’t be bought.',
    });
  }
  steps.push({
    id: 'firewall', required: false, card: '', title: 'Sign-in rate limit in Vercel (recommended)',
    why: 'A Vercel Firewall rule stops floods of sign-in attempts before they reach the site. The site already limits and pauses sign-in on its own; this is a second layer.',
    done: false,
    detail: 'Vercel → your project → Firewall → New rule: path equals /api/verify, method POST, action Rate limit, 10 requests per 60 seconds per IP, then Deny. Whether your plan includes rate-limit rules is shown there.',
  });
  for (const [id, title, why] of [
    ['printful', 'Sell prints (optional)', 'Printful prints and ships paper and canvas prints when one is bought. Skip it if you only sell originals.'],
    ['list', 'Grow a mailing list (optional)', 'Signups go straight onto a Zoho Campaigns list you can email. Without it, each signup is just emailed to you.'],
    ['ai', 'Writing assistant (optional)', 'Drafts a piece’s description from its photo. Without it you write them yourself.'],
  ]) {
    const c = by(id);
    steps.push({ id, required: false, card: c ? c.card : id, title, why, done: Boolean(c && c.state === 'ok'), detail: c ? c.detail : '' });
  }
  const req = steps.filter((s) => s.required);
  return { steps, required: req.length, done: req.filter((s) => s.done).length, ready: req.every((s) => s.done) };
}

// ------------------------------------------------------- payments
// The three ways the site can look fine and still not take real money:
//   1. a TEST key on the live site (real cards are declined),
//   2. no webhook, or one pointed at an address that redirects (Stripe won't
//      follow a redirect, so sold pieces stay for sale and no sale email
//      arrives),
//   3. a Stripe business description that doesn't match what's sold (can
//      lead Stripe to hold payouts).
const IS_PRODUCTION = process.env.VERCEL_ENV === 'production';
export const SITE_BASE = siteInfo().url;
export const WEBHOOK_URL = `${SITE_BASE}/api/webhook`;
// The refund and dispute events delete a paid download's copy (api/webhook.js).
export const WEBHOOK_EVENTS = ['checkout.session.completed', 'checkout.session.async_payment_succeeded', 'charge.refunded', 'charge.dispute.created'];

async function stripeClient() {
  const key = await getSetting('STRIPE_SECRET_KEY');
  if (!key) return null;
  const { default: Stripe } = await import('stripe');
  return { stripe: new Stripe(key), key };
}

// Our webhook among the account's endpoints: an exact match, or one aimed at
// this site at another address (e.g. without "www"), which redirects.
export function findOurWebhook(endpoints) {
  const host = new URL(SITE_BASE).hostname.replace(/^www\./, '');
  const exact = endpoints.find((e) => e.url === WEBHOOK_URL);
  const near = endpoints.find((e) => {
    try { const u = new URL(e.url); return u.hostname.replace(/^www\./, '') === host && u.pathname.replace(/\/+$/, '') === '/api/webhook'; } catch { return false; }
  });
  return { exact, near: exact ? null : near };
}

async function paymentChecks() {
  const out = [];
  const conn = await stripeClient();
  if (!conn) {
    out.push({ id: 'stripe', card: 'payments', name: 'Payments (Stripe)', state: 'error', detail: 'Not connected: nothing can be sold.' });
    out.push({ id: 'webhook', card: 'payments', name: 'Sold-marking (Stripe webhook)', state: 'off', detail: 'Connect Stripe first.' });
    return out;
  }
  const { stripe, key } = conn;
  const testKey = /^(sk|rk)_test_/.test(key);
  try {
    const [bal, acct] = await Promise.all([
      withTimeout(stripe.balance.retrieve(), 6000),
      withTimeout(stripe.accounts.retrieve(), 6000).catch(() => null),
    ]);
    const sum = (list) => (list || []).filter((b) => b.currency === 'usd').reduce((t, b) => t + b.amount, 0);
    const money = `$${(sum(bal.available) / 100).toFixed(2)} available, $${(sum(bal.pending) / 100).toFixed(2)} on the way`;
    if (testKey || !bal.livemode) {
      out.push({ id: 'stripe', card: 'payments', name: 'Payments (Stripe)', state: IS_PRODUCTION ? 'error' : 'warn',
        detail: 'TEST key: the site can’t take real money. Real cards are declined at checkout. Put your live secret key (sk_live_…) in, and the live webhook’s signing secret.' });
    } else if (acct && acct.charges_enabled === false) {
      out.push({ id: 'stripe', card: 'payments', name: 'Payments (Stripe)', state: 'error', detail: 'Stripe has payments switched off on your account. Open dashboard.stripe.com to see what it needs.' });
    } else {
      out.push({ id: 'stripe', card: 'payments', name: 'Payments (Stripe)', state: 'ok', detail: `Live · ${money}` });
    }
    const desc = acct && acct.business_profile && acct.business_profile.product_description;
    if (desc) out.push({ id: 'stripe-desc', card: 'payments', name: 'Stripe business description', state: 'info',
      detail: `Stripe describes your business as: “${String(desc).slice(0, 200)}”. If that isn’t what you sell, change it in Stripe → Settings → Business → Public details, or Stripe may hold payouts.` });
  } catch (err) {
    out.push({ id: 'stripe', card: 'payments', name: 'Payments (Stripe)', state: 'error', detail: `Stripe refused the key: ${err.message}` });
    return out;
  }

  const secret = await getSetting('STRIPE_WEBHOOK_SECRET');
  try {
    const list = await withTimeout(stripe.webhookEndpoints.list({ limit: 100 }), 6000);
    const { exact, near } = findOurWebhook(list.data || []);
    const events = (e) => WEBHOOK_EVENTS.every((ev) => (e.enabled_events || []).includes(ev) || (e.enabled_events || []).includes('*'));
    if (exact && exact.status === 'enabled' && events(exact) && secret) {
      out.push({ id: 'webhook', card: 'payments', name: 'Sold-marking (Stripe webhook)', state: 'ok', detail: `Stripe tells ${WEBHOOK_URL} about each sale, so pieces flip to Sold.` });
    } else if (near) {
      out.push({ id: 'webhook', card: 'payments', name: 'Sold-marking (Stripe webhook)', state: 'error', fix: 'webhook-url',
        detail: `Stripe sends sale notices to ${near.url}, which redirects, and Stripe doesn’t follow redirects: sold pieces would stay for sale and no sale email would arrive. Press “Fix webhook” to point it at ${WEBHOOK_URL} (same signing secret).` });
    } else if (exact && (exact.status !== 'enabled' || !events(exact))) {
      out.push({ id: 'webhook', card: 'payments', name: 'Sold-marking (Stripe webhook)', state: 'error', fix: 'webhook-url',
        detail: 'The webhook exists but is disabled or missing the sale events. Press “Fix webhook”.' });
    } else if (exact && !secret) {
      out.push({ id: 'webhook', card: 'payments', name: 'Sold-marking (Stripe webhook)', state: 'error',
        detail: 'The webhook is set up in Stripe, but its signing secret isn’t saved here. Copy it from Stripe → Developers → Webhooks → this endpoint → Signing secret.' });
    } else {
      out.push({ id: 'webhook', card: 'payments', name: 'Sold-marking (Stripe webhook)', state: 'error', fix: 'webhook-create',
        detail: `No webhook for this site in this Stripe ${testKey ? 'test' : 'live'} account, so sold pieces wouldn’t flip to Sold. Press “Set up webhook” and the site creates it and saves its secret.` });
    }
  } catch (err) {
    out.push({ id: 'webhook', card: 'payments', name: 'Sold-marking (Stripe webhook)', state: secret ? 'warn' : 'error',
      detail: secret ? `Secret saved, but the webhook couldn’t be checked (${err.message}).` : 'Missing: a sold piece would stay for sale.' });
  }
  return out;
}

// "Fix webhook": point the existing endpoint at this site's exact address and
// make sure it has the sale events. Its signing secret doesn't change.
// "Set up webhook": create it and save the secret Stripe returns (only
// possible when the secret isn't pinned in Vercel, since Vercel's would win).
export async function fixWebhook() {
  const conn = await stripeClient();
  if (!conn) throw new Error('Connect Stripe first.');
  const { stripe } = conn;
  const list = await stripe.webhookEndpoints.list({ limit: 100 });
  const { exact, near } = findOurWebhook(list.data || []);
  const target = exact || near;
  if (target) {
    const enabled = Array.from(new Set([...(target.enabled_events || []).filter((e) => e !== '*'), ...WEBHOOK_EVENTS]));
    await stripe.webhookEndpoints.update(target.id, { url: WEBHOOK_URL, enabled_events: enabled, disabled: false });
    return { updated: true, url: WEBHOOK_URL };
  }
  if ((process.env.STRIPE_WEBHOOK_SECRET || '').trim()) {
    throw new Error('A webhook signing secret is set in Vercel, and a new webhook would get a different one. Create the webhook in Stripe and put its secret in Vercel instead.');
  }
  const created = await stripe.webhookEndpoints.create({ url: WEBHOOK_URL, enabled_events: WEBHOOK_EVENTS, description: 'Website: mark pieces Sold, order prints, email the studio' });
  const { saveSettingValue } = await import('./_settings.js');
  await saveSettingValue('STRIPE_WEBHOOK_SECRET', created.secret);
  return { created: true, url: WEBHOOK_URL };
}

// ------------------------------------------------------------- alerts

const DAY = 86400000;
function daysUntil(iso, now) {
  if (!iso) return null;
  const t = Date.parse(`${iso}T12:00:00Z`);
  return Math.round((t - now) / DAY);
}
const money = (n) => `$${Number(n || 0).toFixed(2).replace(/\.00$/, '')}`;
// Accounts where a stolen password costs real money or the whole site.
const CRITICAL = /stripe|vercel|github|zoho|porkbun|google|gmail|apple|icloud|bank|paypal|meta|facebook|instagram|printful|domain/i;

// Each alert: { level: critical | warn | info, text, section }
export function buildAlerts({ vault, checks, manifest, now = Date.now() }) {
  const out = [];
  if (String(process.env.STUDIO_DATA_KEY || '').trim().length < 32) {
    out.push({ level: 'critical', text: 'Your records need their own encryption key: add STUDIO_DATA_KEY (32+ random characters, kept in your password manager) in Vercel and Redeploy. Until then they are locked with your admin password, and changing the password would lock them away. See docs/KEYS.md.', section: 'status' });
  }
  if (String(process.env.CRON_SECRET || '').trim().length < 16) {
    out.push({ level: 'critical', text: 'The daily job is off: add CRON_SECRET (16+ random characters) in Vercel → Settings → Environment Variables and Redeploy. It sends the morning email, cleans up old download copies and finishes any paid order whose notice from Stripe went missing.', section: 'status' });
  }
  // Paid files (hi-res scans sold as downloads) without a private store are
  // only at unguessable public addresses: say so plainly (api/_private.js).
  const sellsFiles = manifest && [...(manifest.paintings || []), ...(manifest.sculptures || [])].some((p) => p && p.download && p.hasMaster);
  if (sellsFiles && !String(process.env.PRIVATE_BLOB_READ_WRITE_TOKEN || '').trim()) {
    out.push({ level: 'warn', text: 'Your paid download files are at secret but public web addresses: anyone given an address can open it. Connect a private store (Vercel → Storage → Create → Blob, access Private, variable prefix PRIVATE_BLOB) and existing scans move there on their own. Check Vercel’s Blob pricing for your plan first.', section: 'status' });
  }
  if (String(process.env.RESET_2FA || '').trim() === '1') {
    out.push({ level: 'critical', text: 'RESET_2FA is set in Vercel. Once you have set up your authenticator app again, delete RESET_2FA in Vercel (Settings → Environment Variables) and Redeploy.', section: 'status' });
  }
  (checks || []).forEach((c) => {
    if (c.state === 'error') out.push({ level: 'critical', text: `${c.name}: ${c.detail}`, section: 'status' });
    else if (c.state === 'warn') out.push({ level: 'warn', text: `${c.name}: ${c.detail}`, section: 'status' });
  });
  const v = vault || EMPTY_VAULT;
  v.bills.forEach((b) => {
    if (b.paid || !b.due) return;
    const d = daysUntil(b.due, now);
    if (d < 0) out.push({ level: 'critical', text: `${b.name || 'A bill'} (${money(b.amount)}) is ${-d} day${d === -1 ? '' : 's'} overdue`, section: 'bills' });
    else if (d <= 7) out.push({ level: 'warn', text: `${b.name || 'A bill'} (${money(b.amount)}) is due ${d === 0 ? 'today' : `in ${d} day${d === 1 ? '' : 's'}`}`, section: 'bills' });
  });
  v.subscriptions.forEach((s) => {
    const d = daysUntil(s.renews, now);
    if (d !== null && d >= 0 && d <= 7) out.push({ level: 'info', text: `${s.name || 'A subscription'} renews ${d === 0 ? 'today' : `in ${d} day${d === 1 ? '' : 's'}`} (${money(s.cost)})`, section: 'subscriptions' });
    if (d !== null && d < 0) out.push({ level: 'info', text: `${s.name || 'A subscription'}: renewal date has passed, update it`, section: 'subscriptions' });
  });
  v.accounts.forEach((a) => {
    if (!a.twoFactor && CRITICAL.test(`${a.name} ${a.url}`)) out.push({ level: 'warn', text: `${a.name}: turn on two-step login`, section: 'accounts' });
  });
  v.supplies.forEach((s) => {
    if (s.reorderAt > 0 && s.onHand <= s.reorderAt) out.push({ level: 'warn', text: `Low on ${s.name || 'a supply'}: ${s.onHand}${s.unit ? ` ${s.unit}` : ''} left`, section: 'supplies' });
  });
  if (vault) {
    budgetReport(v, new Date(now).toISOString().slice(0, 7), null).categories.forEach((c) => {
      if (c.over) out.push({ level: 'warn', text: `${c.name} is over budget this month: $${c.spent.toFixed(2)} of $${c.budget.toFixed(2)}`, section: 'budget' });
    });
  }
  if (vault && manifest) {
    pieceEconomics(v, manifest, null).pieces.forEach((r) => {
      if (r.underCost && r.status === 'available') out.push({ level: 'warn', text: `“${r.title}” is priced below what it cost to make (cost $${r.cost.toFixed(2)}, price $${r.price.toFixed(2)})`, section: 'costs' });
    });
  }
  if (manifest) {
    [...(manifest.paintings || []), ...(manifest.sculptures || [])].forEach((p) => {
      if ((p.status || 'available') === 'available' && !String(p.price || '').trim()) out.push({ level: 'warn', text: `“${p.title || 'Untitled'}” has no price, so it can’t be bought`, section: 'store' });
    });
  }
  const rank = { critical: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

export function vaultTotals(vault, now = Date.now()) {
  const v = vault || EMPTY_VAULT;
  const perMonth = v.subscriptions.reduce((s, x) => s + (x.cycle === 'yearly' ? x.cost / 12 : x.cycle === 'weekly' ? x.cost * 52 / 12 : x.cycle === 'once' ? 0 : x.cost), 0);
  const in30 = v.bills.filter((b) => !b.paid && b.due && daysUntil(b.due, now) <= 30).reduce((s, b) => s + b.amount, 0);
  const supplyValue = v.supplies.reduce((s, x) => s + x.onHand * x.unitCost, 0);
  return { subscriptionsPerMonth: Math.round(perMonth * 100) / 100, billsNext30: Math.round(in30 * 100) / 100, supplyValue: Math.round(supplyValue * 100) / 100 };
}

// Daily digest (Vercel Cron): one email when anything needs attention.
export async function sendDigest() {
  const [vault, checks, manifest] = await Promise.all([
    loadVault().catch(() => ({ ...EMPTY_VAULT })), connectionStatus(), readManifest().catch(() => null),
  ]);
  const alerts = buildAlerts({ vault, checks, manifest }).filter((a) => a.level !== 'info' || /renews (today|in 1 day)/.test(a.text));
  if (!alerts.length) return { sent: false, alerts: 0 };
  const fields = {};
  alerts.slice(0, 30).forEach((a, i) => { fields[`${i + 1}. ${a.level === 'critical' ? 'URGENT' : a.level === 'warn' ? 'Soon' : 'FYI'}`] = a.text; });
  fields.open = `${SITE_BASE}/admin`;
  const urgent = alerts.filter((a) => a.level === 'critical').length;
  const sent = await sendToStudio(`Studio: ${alerts.length} thing${alerts.length === 1 ? '' : 's'} need${alerts.length === 1 ? 's' : ''} you${urgent ? ` (${urgent} urgent)` : ''}`, fields);
  return { sent, alerts: alerts.length };
}

// The owner's calendar year as Unix seconds [start, end), in their time zone
// (TIME_ZONE in Vercel, an IANA name like "America/Los_Angeles"; default
// the studio's Central time). Daylight saving is handled by Intl, so a sale
// at 11 pm on 31 December counts in that year wherever the owner is.
export function yearBounds(year) {
  const tz = String(process.env.TIME_ZONE || '').trim() || 'America/Chicago';
  return { start: localMidnightUtc(year, tz), end: localMidnightUtc(year + 1, tz), timeZone: tz };
}
function offsetMs(utcMs, tz) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(utcMs)).reduce((o, p) => { o[p.type] = p.value; return o; }, {});
  return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - utcMs;
}
function localMidnightUtc(year, tz) {
  let guess = Date.UTC(year, 0, 1);
  try {
    for (let i = 0; i < 2; i += 1) guess = Date.UTC(year, 0, 1) - offsetMs(guess, tz);
  } catch { guess = Date.UTC(year, 0, 1, 6); } // unknown zone: Central, as before
  return Math.floor(guess / 1000);
}
