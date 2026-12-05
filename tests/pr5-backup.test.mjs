// PR 5: backup and restore, demonstrated on a disposable installation.
// "Install A" is filled with real records through the real code, backed up
// through the admin API, its storage wiped (a brand-new install with the same
// keys), restored through the API, and every record checked.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'correct-horse-battery-staple';
process.env.STUDIO_DATA_KEY = 'k'.repeat(48);
const blob = await import('./fake-blob.mjs');
const M = await import('../api/_manifest.js');
const S = await import('../api/_settings.js');
const H = await import('../api/_helpers.js');
const T = await import('../api/_twofactor.js');
const L = await import('../api/_lockout.js');
const C = await import('../api/_claims.js');
const ops = await import('../api/_studio-ops.js');
const { call } = await import('./helpers.mjs');
const { default: studio } = await import('../api/studio.js');

const forgetAll = () => { S.forgetSettingsCache(); H.forgetHelperCache(); T.forgetTwoFactorCache(); L.forgetLockoutCache(); };
beforeEach(() => { blob.reset(); forgetAll(); globalThis.__testFetch = async () => new Response('{}', { status: 200 }); });
const api = (body) => call(studio, { body });

async function fillInstall() {
  await M.writeManifest({ ...M.EMPTY_MANIFEST, paintings: [{ id: 'p1', url: 'https://x.test/a.jpg', title: 'Fox', price: '308', status: 'sold' }], rev: 0 });
  await ops.saveVault({ expenses: [{ id: 'e1', date: '2026-12-01', amount: 42.5, category: 'materials', what: 'canvas' }], bills: [{ id: 'b1', name: 'Rent', amount: 900, due: '2026-12-31' }] });
  await S.saveSettingValue('STRIPE_SECRET_KEY', 'sk_test_backup_check');
  await H.addHelper({ name: 'Sam', prices: true });
  await C.claimSale('p1', 0, { pi: 'pi_winner', session: 'cs_w' });
}
async function takeBackup() {
  const idx = await api({ action: 'backup-index' });
  assert.equal(idx.code, 200, JSON.stringify(idx.body));
  const files = [];
  for (const f of idx.body.files) {
    const r = await api({ action: 'backup-file', path: f.path });
    assert.equal(r.code, 200, JSON.stringify(r.body));
    files.push(r.body);
  }
  return { ...idx.body, files };
}
async function restore(backup) {
  const results = [];
  for (const f of backup.files) results.push((await api({ action: 'restore-file', path: f.path, data: f.data, sha256: f.sha256 })).body);
  return results;
}

test('back up, wipe to a brand-new install, restore: every record comes back', async () => {
  await fillInstall();
  const backup = JSON.parse(JSON.stringify(await takeBackup())); // as a downloaded file would be
  assert.ok(backup.files.length >= 5, `${backup.files.length} files`);
  assert.ok(!JSON.stringify(backup).includes('sk_test_backup_check'), 'credentials stay encrypted inside the backup');

  blob.reset(); forgetAll(); // the disposable install's storage is gone
  assert.equal((await ops.loadVault()).expenses.length, 0, 'really empty');

  const results = await restore(backup);
  assert.ok(results.every((r) => r.result === 'restored'), JSON.stringify(results));
  assert.equal((await api({ action: 'restore-check', paths: backup.files.map((f) => f.path) })).body.ok, true);
  forgetAll();
  const v = await ops.loadVault();
  assert.equal(v.expenses[0].amount, 42.5);
  assert.equal(v.bills[0].amount, 900);
  assert.equal(await S.getSetting('STRIPE_SECRET_KEY'), 'sk_test_backup_check');
  assert.equal((await H.listHelpers()).helpers[0].name, 'Sam');
  assert.equal((await C.saleClaim('p1', 0)).pi, 'pi_winner');
  assert.equal((await M.readManifestForWrite()).manifest.paintings[0].status, 'sold');

  const again = await restore(backup);
  assert.ok(again.every((r) => r.result === 'same'), 'running it twice is harmless');
});

test('restore never overwrites newer records on the site', async () => {
  await fillInstall();
  const backup = await takeBackup();
  await ops.saveVault({ ...(await ops.loadVault()), expenses: [{ id: 'e2', date: '2026-12-02', amount: 7, category: 'materials', what: 'newer' }] });
  const results = await restore(backup);
  assert.ok(results.some((r) => r.result === 'kept-existing'));
  forgetAll();
  assert.equal((await ops.loadVault()).expenses[0].what, 'newer');
});

test('a damaged backup file is refused and nothing is written', async () => {
  await fillInstall();
  const backup = await takeBackup();
  blob.reset(); forgetAll();
  const f = backup.files[0];
  const r = await api({ action: 'restore-file', path: f.path, data: Buffer.from('tampered').toString('base64'), sha256: f.sha256 });
  assert.equal(r.code, 400);
  assert.equal(blob.store.size, 0);
});

test('restoring under a different data key is caught before anyone relies on it', async () => {
  await fillInstall();
  const backup = await takeBackup();
  blob.reset(); forgetAll();
  const key = process.env.STUDIO_DATA_KEY;
  process.env.STUDIO_DATA_KEY = 'z'.repeat(48);
  try {
    await restore(backup);
    const chk = await api({ action: 'restore-check', paths: backup.files.map((f) => f.path) });
    assert.equal(chk.body.ok, false);
  } finally { process.env.STUDIO_DATA_KEY = key; }
});

test('only files a backup holds can be read or written through it', async () => {
  await blob.put('masters/p1/' + 'a'.repeat(64) + '.jpg', Buffer.from('scan'));
  assert.equal((await api({ action: 'backup-file', path: 'masters/p1/' + 'a'.repeat(64) + '.jpg' })).code, 400);
  assert.equal((await api({ action: 'restore-file', path: '../x', data: 'eA==', sha256: 'x' })).code, 400);
});

test('a helper can’t make or restore a backup', async () => {
  const added = await H.addHelper({ name: 'Sam', prices: false });
  const key = added.key;
  assert.ok(key, 'helper key issued');
  for (const action of ['backup-index', 'backup-file', 'restore-file', 'restore-check']) {
    const r = await call(studio, { body: { action, path: 'data/manifest.json' }, headers: { 'x-admin-password': key } });
    assert.notEqual(r.code, 200, action);
  }
});
