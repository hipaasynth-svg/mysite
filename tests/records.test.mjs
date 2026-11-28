// The encrypted records (bills, subscriptions, supplies, logins) and the
// Connections settings: a failed read must never turn into an empty save.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'test-pw';
const blob = await import('./fake-blob.mjs');
const OPS = await import('../api/_studio-ops.js');
const S = await import('../api/_settings.js');
beforeEach(() => blob.reset());

test('records: first save works, then a save from a stale page is refused', async () => {
  const first = await OPS.saveVault({ bills: [{ name: 'Rent', amount: 600, due: '2026-12-01' }] });
  assert.ok(first.updatedAt);
  const again = await OPS.saveVault({ ...first, bills: [...first.bills, { name: 'Power', amount: 80 }] });
  assert.equal(again.bills.length, 2);
  await assert.rejects(OPS.saveVault({ ...first, bills: [] }), (e) => e.conflict === true);
  assert.equal((await OPS.loadVault()).bills.length, 2);
});

test('records: a page that loaded nothing can’t overwrite saved records', async () => {
  await OPS.saveVault({ bills: [{ name: 'Rent', amount: 600 }] });
  await assert.rejects(OPS.saveVault({ bills: [] }), (e) => e.conflict === true);
});

test('records: a failed read is an error, not an empty list', async () => {
  await OPS.saveVault({ bills: [{ name: 'Rent', amount: 600 }] });
  blob.faults.headErrors = 1;
  await assert.rejects(OPS.loadVault());
  assert.equal((await OPS.loadVault()).bills.length, 1);
});

test('settings: the morning job’s note can’t wipe saved keys after a read failure', async () => {
  await S.saveSettings('ai', { AI_PROVIDER: 'claude', AI_API_KEY: 'sk-ant-test-1234' });
  blob.faults.headErrors = 1;
  await assert.rejects(S.setInternal('lastDigest', 123));
  await S.setInternal('lastDigest', 456);
  assert.equal(await S.getSetting('AI_API_KEY'), 'sk-ant-test-1234');
  assert.equal(await S.getInternal('lastDigest'), 456);
});
