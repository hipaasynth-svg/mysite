// The budget numbers the owner acts on. Each expected value is worked out by
// hand in the comment beside it.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'test-pw';
const blob = await import('./fake-blob.mjs');
const OPS = await import('../api/_studio-ops.js');
const A = await import('../api/_agent.js');
beforeEach(() => blob.reset());

const vault = {
  budget: { taxRate: 25, categories: [
    { id: 'materials', name: 'Materials', monthly: 200 },
    { id: 'software', name: 'Software', monthly: 50 },
    { id: 'studio', name: 'Studio', monthly: 0 },
  ] },
  expenses: [
    { date: '2026-11-03', amount: 120, category: 'materials', what: 'Basswood' },
    { date: '2026-11-20', amount: 95.5, category: 'materials', what: 'Paint' },
    { date: '2026-10-30', amount: 999, category: 'materials', what: 'Last month' }, // not November
    { date: '2026-11-10', amount: 10, category: '', what: 'Coffee for a client' },
  ],
  subscriptions: [
    { name: 'Hosting', cost: 20, cycle: 'monthly', category: 'software' },
    { name: 'Domain', cost: 36, cycle: 'yearly', category: 'software' }, // 3/month
    { name: 'Weekly ad', cost: 12, cycle: 'weekly', category: 'software' }, // 12*52/12 = 52
  ],
  bills: [
    { name: 'Rent', amount: 500, due: '2026-12-01', repeats: 'monthly', paid: false, category: 'studio' }, // monthly, counts
    { name: 'Kiln repair', amount: 300, due: '2026-11-15', repeats: 'once', paid: true, category: 'studio' }, // once, due in Nov
    { name: 'Show fee', amount: 80, due: '2026-12-05', repeats: 'once', paid: false, category: 'studio' }, // once, December
  ],
};
const sales = { year: 2026, sales: [
  // cents. net is what reached the bank (Stripe's fee already off, refunds off).
  { date: '2026-11-05T00:00:00Z', total: 33000, tax: 2200, net: 31730 },
  { date: '2026-11-25T00:00:00Z', total: 7900, tax: 0, net: 7641 },
  { date: '2026-11-27T00:00:00Z', total: 5000, tax: 0, net: null }, // not settled
  { date: '2026-10-01T00:00:00Z', total: 99999, tax: 0, net: 99999 }, // October
] };

test('spending per category, counted the documented way', () => {
  const r = OPS.budgetReport(vault, '2026-11', sales);
  const by = Object.fromEntries(r.categories.map((c) => [c.id, c]));
  assert.equal(by.materials.spent, 215.5);          // 120 + 95.5
  assert.equal(by.materials.left, -15.5);
  assert.equal(by.materials.over, true);
  assert.equal(by.software.spent, 75);               // 20 + 3 + 52
  assert.equal(by.software.over, true);
  assert.equal(by.studio.spent, 800);                // 500 rent + 300 kiln; show fee is December
  assert.equal(by.studio.left, null);                // no budget set = tracked only
  assert.equal(by[''].spent, 10);                    // uncategorised
  assert.equal(r.spent, 1100.5);                     // 215.5 + 75 + 800 + 10
  assert.equal(r.budgeted, 250);
});

test('income leaves out sales tax and unsettled sales; set-aside is the chosen percent', () => {
  const r = OPS.budgetReport(vault, '2026-11', sales);
  // (31730 - 2200) + 7641 = 37171 cents
  assert.equal(r.income.earned, 371.71);
  assert.equal(r.income.salesTax, 22);
  assert.equal(r.income.unknown, 1);
  assert.equal(r.setAside, 92.93);                   // 25% of 371.71 = 92.9275
  assert.equal(r.keep, -821.72);                     // 371.71 - 1100.5 - 92.93
});

test('no Stripe: spending still works, income is marked unknown', () => {
  const r = OPS.budgetReport(vault, '2026-11', null);
  assert.equal(r.income, null);
  assert.equal(r.setAside, null);
  assert.equal(r.spent, 1100.5);
});

test('an existing vault from before budgets keeps its records and gets the starting categories', async () => {
  const old = { bills: [{ name: 'Rent', amount: 500, due: '2026-12-01', repeats: 'monthly' }], subscriptions: [], accounts: [], supplies: [] };
  const clean = OPS.cleanVault(old);
  assert.equal(clean.bills.length, 1);
  assert.deepEqual(clean.expenses, []);
  assert.equal(clean.budget.categories.length, OPS.DEFAULT_CATEGORIES.length);
  assert.equal(clean.budget.taxRate, 25);
});

test('tax rate is capped and categories can’t duplicate', () => {
  const c = OPS.cleanVault({ budget: { taxRate: 400, categories: [{ id: 'a', name: 'A' }, { id: 'a', name: 'dup' }] } });
  assert.equal(c.budget.taxRate, 60);
  assert.equal(c.budget.categories.length, 1);
});

test('over-budget categories raise an alert', () => {
  const a = OPS.buildAlerts({ vault: OPS.cleanVault(vault), checks: [], manifest: null, now: Date.parse('2026-11-28T12:00:00Z') });
  assert.ok(a.some((x) => x.section === 'budget' && /Materials is over budget/.test(x.text)));
});

test('receipts: stored encrypted, read back exactly, junk refused', async () => {
  const data = 'data:image/jpeg;base64,' + Buffer.from('fake jpeg bytes').toString('base64');
  const id = await OPS.saveReceipt(data);
  assert.match(id, /^rc_/);
  const back = await OPS.readReceipt(id);
  assert.equal(back.type, 'image/jpeg');
  assert.equal(Buffer.from(back.data, 'base64').toString(), 'fake jpeg bytes');
  const stored = [...blob.store.values()].map((b) => b.body.toString('latin1')).join('');
  assert.doesNotMatch(stored, /fake jpeg bytes/);   // not readable in storage
  await assert.rejects(OPS.saveReceipt('data:text/html;base64,PHNjcmlwdD4='));
  await assert.rejects(OPS.readReceipt('../vault'));
});

test('the assistant sees the month’s budget', () => {
  const b = OPS.budgetReport(vault, '2026-11', sales);
  const d = A.buildAgentData({ vault: OPS.cleanVault(vault), alerts: [], sales: '', budget: b });
  assert.match(d, /Budget 2026-11: \$250\.00 budgeted, \$1100\.50 spent/);
  assert.match(d, /Materials \$215\.50 of \$200\.00 OVER/);
  assert.match(d, /Set aside for income tax \(25%\): \$92\.93/);
});
