// js/vault-merge.js: merging this device's unsaved edits onto records another
// device saved first, so a save conflict never loses anything anyone typed.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
process.env.ADMIN_PASSWORD = 'correct-horse-battery-staple';
process.env.STUDIO_DATA_KEY = 'k'.repeat(48);
const blob = await import('./fake-blob.mjs');
const ops = await import('../api/_studio-ops.js');

const win = {};
// eslint-disable-next-line no-new-func
new Function('window', fs.readFileSync(new URL('../js/vault-merge.js', import.meta.url), 'utf8'))(win);
const { merge } = win.VaultMerge;

const e = (id, amount = 10, what = id) => ({ id, date: '2026-12-01', amount, category: 'materials', what });
const V = (expenses, extra = {}) => ({ subscriptions: [], bills: [], accounts: [], supplies: [], expenses, budget: { taxRate: 25 }, pieceCosts: {}, rev: 1, updatedAt: 't1', ...extra });

beforeEach(() => blob.reset());

test('records each device added are all kept', () => {
  const base = V([e('a')]);
  const { vault, bothChanged } = merge(base, V([e('a'), e('mine')]), V([e('a'), e('theirs')], { rev: 2, updatedAt: 't2' }));
  assert.deepEqual(vault.expenses.map((x) => x.id).sort(), ['a', 'mine', 'theirs']);
  assert.equal(bothChanged.length, 0);
  assert.equal(vault.rev, 2, 'the merge is checked against the copy it was merged onto');
});

test('each side’s edit to a different record survives', () => {
  const base = V([e('a', 1), e('b', 1)]);
  const { vault } = merge(base, V([e('a', 5), e('b', 1)]), V([e('a', 1), e('b', 7)]));
  assert.deepEqual(vault.expenses.map((x) => [x.id, x.amount]), [['a', 5], ['b', 7]]);
});

test('a record edited on both devices keeps this device’s version and says so', () => {
  const base = V([e('a', 1)]);
  const { vault, bothChanged } = merge(base, V([e('a', 5)]), V([e('a', 9)]));
  assert.equal(vault.expenses[0].amount, 5);
  assert.deepEqual(bothChanged, [{ list: 'expenses', id: 'a' }]);
});

test('a delete here goes through, unless the other device changed that record', () => {
  const base = V([e('a', 1), e('b', 1)]);
  const { vault } = merge(base, V([]), V([e('a', 1), e('b', 4)]));
  assert.deepEqual(vault.expenses.map((x) => [x.id, x.amount]), [['b', 4]], 'a is deleted; b was changed there, so it stays');
});

test('piece costs and the budget merge the same way', () => {
  const base = V([], { pieceCosts: { p1: { hours: 1 }, p2: { hours: 1 } }, budget: { taxRate: 25 } });
  const mine = V([], { pieceCosts: { p1: { hours: 3 }, p2: { hours: 1 } }, budget: { taxRate: 30 } });
  const theirs = V([], { pieceCosts: { p1: { hours: 1 }, p2: { hours: 8 }, p3: { hours: 2 } }, budget: { taxRate: 25 } });
  const { vault } = merge(base, mine, theirs);
  assert.deepEqual(vault.pieceCosts, { p1: { hours: 3 }, p2: { hours: 8 }, p3: { hours: 2 } });
  assert.equal(vault.budget.taxRate, 30);
});

test('end to end: two devices save at once, the loser merges, and both devices’ work is saved', async () => {
  const loaded = await ops.saveVault({ expenses: [e('start')] });
  const phone = await ops.saveVault({ ...loaded, expenses: [...loaded.expenses, e('phone-expense')] });
  // The laptop still has the copy it loaded; its save is refused...
  const laptop = { ...loaded, expenses: [...loaded.expenses, e('laptop-expense')] };
  let conflict;
  await assert.rejects(ops.saveVault(laptop), (err) => { conflict = err; return err.conflict === true; });
  // ...so it merges onto the copy that came back, and saves again.
  const merged = merge(loaded, laptop, conflict.current).vault;
  await ops.saveVault(merged);
  const final = await ops.loadVault();
  assert.deepEqual(final.expenses.map((x) => x.id).sort(), ['laptop-expense', 'phone-expense', 'start']);
  assert.equal(final.rev, phone.rev + 1);
});
