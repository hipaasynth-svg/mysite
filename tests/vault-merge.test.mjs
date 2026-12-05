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

// Review 2026-12-05: whole-record "this device wins" overwrote the other
// device's money figures. Now field by field; a field both changed keeps the
// saved value in the record and BOTH values in vault.conflicts.
test('a record edited on both devices: different fields both survive', () => {
  const base = V([e('a', 1, 'paint')]);
  const { vault, conflicts } = merge(base, V([e('a', 1, 'oil paint')]), V([e('a', 9, 'paint')]));
  assert.equal(vault.expenses[0].amount, 9, 'their amount');
  assert.equal(vault.expenses[0].what, 'oil paint', 'my description');
  assert.equal(conflicts.length, 0);
});

test('the same money field changed on both: neither value is lost, the owner must choose', () => {
  const base = V([e('a', 1)]);
  const { vault, conflicts } = merge(base, V([e('a', 5)]), V([e('a', 9)]));
  assert.equal(vault.expenses[0].amount, 9, 'the saved value stays until the owner picks');
  assert.equal(conflicts.length, 1);
  assert.deepEqual([conflicts[0].list, conflicts[0].recordId, conflicts[0].field, conflicts[0].mine, conflicts[0].theirs], ['expenses', 'a', 'amount', '5', '9']);
  assert.equal(vault.conflicts.length, 1, 'kept in the saved records until resolved');
  const mine = win.VaultMerge.resolve(vault, conflicts[0].id, 'mine');
  assert.equal(mine.expenses[0].amount, 5);
  assert.equal(mine.conflicts.length, 0);
  const theirs = win.VaultMerge.resolve(vault, conflicts[0].id, 'theirs');
  assert.equal(theirs.expenses[0].amount, 9);
  assert.equal(theirs.conflicts.length, 0);
});

test('edited here, deleted on the other device: the edit is never silently dropped', () => {
  const base = V([e('a', 1)]);
  const { vault, conflicts } = merge(base, V([e('a', 5)]), V([]));
  assert.deepEqual(vault.expenses.map((x) => [x.id, x.amount]), [['a', 5]]);
  assert.equal(conflicts[0].kind, 'deleted-there');
  assert.deepEqual(win.VaultMerge.resolve(vault, conflicts[0].id, 'theirs').expenses, [], 'owner can confirm the delete');
});

test('deleted here, edited on the other device: their edit is kept and flagged', () => {
  const base = V([e('a', 1)]);
  const { vault, conflicts } = merge(base, V([]), V([e('a', 4)]));
  assert.deepEqual(vault.expenses.map((x) => [x.id, x.amount]), [['a', 4]]);
  assert.equal(conflicts[0].kind, 'deleted-here');
  assert.deepEqual(win.VaultMerge.resolve(vault, conflicts[0].id, 'mine').expenses, [], 'owner can confirm my delete');
});

test('unresolved conflicts survive a save round-trip on the server', async () => {
  const base = V([e('a', 1)]);
  const { vault } = merge(base, V([e('a', 5)]), V([e('a', 9)]));
  const saved = await ops.saveVault({ ...vault, rev: undefined, updatedAt: undefined });
  assert.equal(saved.conflicts.length, 1);
  assert.equal(saved.conflicts[0].mine, '5');
});

test('a delete here goes through, unless the other device changed that record', () => {
  const base = V([e('a', 1), e('b', 1)]);
  const { vault, conflicts } = merge(base, V([]), V([e('a', 1), e('b', 4)]));
  assert.deepEqual(vault.expenses.map((x) => [x.id, x.amount]), [['b', 4]], 'a is deleted; b was changed there, so it stays');
  assert.equal(conflicts.length, 1, 'and the owner is asked about b');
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

test('a conflict survives a reload and shows on the other device until one of them resolves it', async () => {
  const start = await ops.saveVault({ expenses: [e('a', 1)] });
  await ops.saveVault({ ...start, expenses: [e('a', 9)] }); // device B saves first
  const mineEdit = { ...start, expenses: [e('a', 5)] }; // device A, stale
  let err;
  await assert.rejects(ops.saveVault(mineEdit), (x) => { err = x; return x.conflict; });
  const merged = merge(start, mineEdit, err.current).vault;
  await ops.saveVault(merged);
  const onB = await ops.loadVault(); // device B reloads
  assert.equal(onB.conflicts.length, 1);
  assert.equal(onB.expenses[0].amount, 9);
  const resolved = win.VaultMerge.resolve(onB, onB.conflicts[0].id, 'mine'); // B picks A's value
  await ops.saveVault(resolved);
  const onA = await ops.loadVault(); // device A reloads
  assert.equal(onA.conflicts.length, 0);
  assert.equal(onA.expenses[0].amount, 5);
});
