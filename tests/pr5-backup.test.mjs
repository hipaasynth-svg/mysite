// PR 5 (rebuilt after the second review): backup and staged restore, and a
// complete recovery after TOTAL storage loss on a disposable installation,
// artwork files included.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.ADMIN_PASSWORD = 'correct-horse-battery-staple';
process.env.STUDIO_DATA_KEY = 'k'.repeat(48);
// Recovery tests run with the explicitly enabled deployment maintenance gate.
process.env.RESTORE_MAINTENANCE = '1';
const blob = await import('./fake-blob.mjs');
const M = await import('../api/_manifest.js');
const S = await import('../api/_settings.js');
const H = await import('../api/_helpers.js');
const T = await import('../api/_twofactor.js');
const L = await import('../api/_lockout.js');
const C = await import('../api/_claims.js');
const I = await import('../api/_install.js');
const P = await import('../api/_prints.js');
const ops = await import('../api/_studio-ops.js');
const media = await import('../scripts/media-backup.mjs');
const { call } = await import('./helpers.mjs');
const { default: studio } = await import('../api/studio.js');
const { default: sharp } = await import('sharp');

const jpeg = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#a52' } }).jpeg().toBuffer();
const forgetAll = () => { S.forgetSettingsCache(); H.forgetHelperCache(); T.forgetTwoFactorCache(); L.forgetLockoutCache(); I.forgetInstallationId(); };
beforeEach(() => { blob.reset(); forgetAll(); globalThis.__testFetch = async () => new Response('{}', { status: 200 }); });
const api = async (body) => (await call(studio, { body }));
const PW = process.env.ADMIN_PASSWORD;

async function fillInstall() {
  const photo = await blob.put('gallery/paintings/fox.jpg', jpeg);
  await blob.put('masters/p1/' + 'a'.repeat(64) + '.jpg', jpeg);
  await P.commitMaster('p1', 'masters/p1/' + 'a'.repeat(64) + '.jpg');
  const cur = await M.readManifestForWrite();
  await M.writeManifest({ ...M.EMPTY_MANIFEST, paintings: [{ id: 'p1', url: photo.url, title: 'Fox', price: '308', status: 'sold' }], rev: 0 }, { etag: cur.etag });
  await ops.saveVault({ expenses: [{ id: 'e1', date: '2026-12-01', amount: 42.5, category: 'materials', what: 'canvas' }] });
  await S.saveSettingValue('STRIPE_SECRET_KEY', 'sk_test_backup_check');
  await H.addHelper({ name: 'Sam', prices: true });
  await C.claimSale('p1', 0, { pi: 'pi_winner', session: 'cs_w' });
  return photo.url;
}
// What the admin page does: copy every file, re-check versions until stable, sign.
async function takeBackup() {
  const idx = (await api({ action: 'backup-index' })).body;
  let files = [];
  for (const f of idx.files) files.push((await api({ action: 'backup-file', path: f.path })).body);
  for (let round = 0; round < 5; round++) {
    const v = (await api({ action: 'backup-verify', files: files.map((f) => ({ path: f.path, etag: f.etag })) })).body;
    if (v.consistent) break;
    files = files.filter((f) => !v.removed.includes(f.path) && !v.changed.includes(f.path));
    for (const p of [...v.changed, ...v.added]) files.push((await api({ action: 'backup-file', path: p })).body);
  }
  const sig = (await api({ action: 'backup-sign', files })).body;
  return { ...sig, files };
}
async function restore(backup, extra = {}) {
  const begin = await api({ action: 'restore-begin', backup: { ...backup, files: backup.files.map(({ data, ...f }) => f) } });
  if (begin.code !== 200) return { begin };
  for (const f of backup.files) {
    const r = await api({ action: 'restore-stage', restoreId: begin.body.restoreId, path: f.path, data: f.data, sha256: f.sha256 });
    if (r.code !== 200) return { begin, stage: r };
  }
  const commit = await api({ action: 'restore-commit', restoreId: begin.body.restoreId, ...extra });
  return { begin, commit };
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mysite-media-'));

test('total storage loss: records AND artwork come back on a fresh install', async () => {
  const photoUrl = await fillInstall();
  const backup = JSON.parse(JSON.stringify(await takeBackup()));
  const dir = tmp();
  const mediaIndex = await media.backupMedia(dir);
  assert.equal(mediaIndex.files.length, 2, 'photo and scan');
  assert.ok(!JSON.stringify(backup).includes('sk_test_backup_check'), 'credentials stay encrypted');

  blob.reset(); forgetAll(); // everything is gone
  const m = await media.restoreMedia(dir);
  assert.ok(m.results.every((r) => r.result === 'restored'));
  const settingsPath = backup.files.map((f) => f.path).find((p) => p.endsWith('-settings.bin'));
  const { commit } = await restore(backup, { replace: [settingsPath], confirmPassword: PW });
  assert.equal(commit.code, 200, JSON.stringify(commit.body));
  forgetAll();
  assert.equal((await ops.loadVault()).expenses[0].amount, 42.5);
  assert.equal(await S.getSetting('STRIPE_SECRET_KEY'), 'sk_test_backup_check');
  assert.equal((await H.listHelpers()).helpers[0].name, 'Sam');
  assert.equal((await C.saleClaim('p1', 0)).pi, 'pi_winner');
  const listing = (await M.readManifestForWrite()).manifest.paintings[0];
  assert.equal(listing.url, photoUrl);
  assert.deepEqual(Buffer.from(await (await fetch(listing.url)).arrayBuffer()), jpeg, 'the artwork photo itself is back');
  const scan = await P.findMaster('p1');
  assert.equal(scan.pathname, 'masters/p1/' + 'a'.repeat(64) + '.jpg', 'the current-scan record points at the restored scan');
  assert.deepEqual(blob.store.get(scan.pathname).body, jpeg);
});

test('a tampered backup is refused before anything is written', async () => {
  await fillInstall();
  const backup = await takeBackup();
  blob.reset(); forgetAll();
  const bad = { ...backup, files: backup.files.map((f, i) => (i === 0 ? { ...f, sha256: 'f'.repeat(64) } : f)) };
  const before = blob.store.size;
  const { begin } = await restore(bad);
  assert.equal(begin.code, 400);
  assert.match(begin.body.error, /signature/);
  assert.ok(blob.store.size - before <= 1, 'at most the new site’s own id record');
});

test('preflight refuses another environment, duplicates and paths a backup may not hold', async () => {
  await fillInstall();
  const backup = await takeBackup();
  const r1 = await restore({ ...backup, env: 'preview' });
  assert.equal(r1.begin.code, 400);
  const r2 = await restore({ ...backup, files: [...backup.files, backup.files[0]] });
  assert.equal(r2.begin.code, 400);
  const r3 = await restore({ ...backup, files: [...backup.files, { path: 'gallery/x.jpg', sha256: 'a'.repeat(64), size: 3, data: 'eA==' }] });
  assert.equal(r3.begin.code, 400);
});

test('a file that doesn’t open with this site’s keys is refused at staging; nothing goes live', async () => {
  await fillInstall();
  const backup = await takeBackup();
  blob.reset(); forgetAll();
  const victim = backup.files.find((f) => f.path.endsWith('.bin'));
  const junk = Buffer.from('CCV1' + 'x'.repeat(80));
  const crypto = await import('node:crypto');
  const forged = { ...victim, data: junk.toString('base64'), sha256: crypto.createHash('sha256').update(junk).digest('hex'), size: junk.length };
  const files = backup.files.map((f) => (f === victim ? forged : f));
  const sig = (await api({ action: 'backup-sign', files })).body; // even correctly signed by this site
  const { stage, commit } = await restore({ ...backup, ...sig, files });
  assert.equal(stage.code, 400);
  assert.equal(commit, undefined);
  assert.equal([...blob.store.keys()].filter((k) => k.startsWith('vault/') && !k.includes('restore-') && !k.endsWith('-settings.bin')).length, 0, 'no record went live');
});

test('restore never overwrites newer records unless asked with the password; the replaced copy is kept', async () => {
  await fillInstall();
  const backup = await takeBackup();
  await ops.saveVault({ ...(await ops.loadVault()), expenses: [{ id: 'e2', date: '2026-12-02', amount: 7, category: 'materials', what: 'newer' }] });
  const vaultPath = backup.files.map((f) => f.path).find((p) => /vault\/[0-9a-f]{40}\.bin$/.test(p));
  const { commit } = await restore(backup);
  assert.ok(commit.body.conflicts.includes(vaultPath));
  forgetAll();
  assert.equal((await ops.loadVault()).expenses[0].what, 'newer');
  const denied = await restore(backup, { replace: [vaultPath], confirmPassword: 'wrong' });
  assert.equal(denied.commit.code, 400);
  const ok = await restore(backup, { replace: [vaultPath], confirmPassword: PW });
  assert.equal(ok.commit.code, 200);
  assert.ok([...blob.store.keys()].some((k) => k.startsWith('restore-replaced/') && k.endsWith(vaultPath)), 'the newer copy was saved first');
});

test('commit is ordered (sign-in state last) and resumable after a failure part-way', async () => {
  await fillInstall();
  await T.signOutEverywhere(); // makes a two-step file exist
  await new Promise((r) => setTimeout(r, 3)); // sessions made in the same ms are signed out too
  const backup = await takeBackup();
  blob.reset(); forgetAll();
  const begin = await api({ action: 'restore-begin', backup: { ...backup, files: backup.files.map(({ data, ...f }) => f) } });
  for (const f of backup.files) await api({ action: 'restore-stage', restoreId: begin.body.restoreId, path: f.path, data: f.data, sha256: f.sha256 });
  let writes = 0;
  blob.hooks.beforePut = async (p) => { if (!p.startsWith('restore-') && !p.includes('-restore-') && (writes += 1) === 3) throw new Error('storage hiccup'); };
  const first = await api({ action: 'restore-commit', restoreId: begin.body.restoreId });
  blob.hooks.beforePut = null;
  assert.notEqual(first.code, 200);
  const second = await api({ action: 'restore-commit', restoreId: begin.body.restoreId });
  assert.equal(second.code, 200, JSON.stringify(second.body));
  const phases = second.body.results.map((r) => r.phase);
  assert.deepEqual(phases, [...phases].sort((a, b) => a - b), 'records, then money state, then settings, then sign-in');
  assert.ok(second.body.results.some((r) => r.result === 'done-before'));
});

test('a fresh install keeps the two-step sign-in its owner just set up (no lockout)', async () => {
  await fillInstall();
  await T.signOutEverywhere();
  await new Promise((r) => setTimeout(r, 3));
  const backup = await takeBackup();
  blob.reset(); forgetAll();
  await T.signOutEverywhere(); // the new owner's own two-step state
  await new Promise((r) => setTimeout(r, 3));
  const mine = JSON.stringify(await T.readState());
  const { commit } = await restore(backup);
  assert.equal(commit.code, 200);
  T.forgetTwoFactorCache();
  assert.equal(JSON.stringify(await T.readState()), mine);
});

test('a backup taken while a sale lands is re-copied until consistent', async () => {
  await fillInstall();
  const idx = (await api({ action: 'backup-index' })).body;
  const files = [];
  for (const f of idx.files) files.push((await api({ action: 'backup-file', path: f.path })).body);
  await C.claimSale('p2', 0, { pi: 'pi_new', session: 'cs_n' }); // a sale lands mid-backup
  const v = (await api({ action: 'backup-verify', files: files.map((f) => ({ path: f.path, etag: f.etag })) })).body;
  assert.equal(v.consistent, false);
  assert.equal(v.added.length, 1);
});

test('a production backup never includes preview records', async () => {
  await fillInstall();
  await blob.put('vault/' + 'b'.repeat(40) + '-settings-preview.bin', Buffer.from('CCV1preview'));
  const idx = (await api({ action: 'backup-index' })).body;
  assert.ok(!idx.files.some((f) => f.path.includes('preview')));
  assert.equal((await api({ action: 'backup-file', path: 'vault/' + 'b'.repeat(40) + '-settings-preview.bin' })).code, 400);
});

test('a helper can’t back up or restore', async () => {
  const added = await H.addHelper({ name: 'Sam', prices: false });
  for (const action of ['backup-index', 'backup-file', 'backup-sign', 'restore-begin', 'restore-stage', 'restore-commit']) {
    const r = await call(studio, { body: { action, path: 'data/manifest.json' }, headers: { 'x-admin-password': added.key } });
    assert.notEqual(r.code, 200, action);
  }
});

test('after a commit that kept conflicts, replacing them (with the password) in the same restore works', async () => {
  await fillInstall();
  const backup = await takeBackup();
  await ops.saveVault({ ...(await ops.loadVault()), expenses: [{ id: 'e2', date: '2026-12-02', amount: 7, category: 'materials', what: 'newer' }] });
  const vaultPath = backup.files.map((f) => f.path).find((p) => /vault\/[0-9a-f]{40}\.bin$/.test(p));
  const { begin, commit } = await restore(backup);
  assert.ok(commit.body.conflicts.includes(vaultPath));
  const again = await api({ action: 'restore-commit', restoreId: begin.body.restoreId, replace: [vaultPath], confirmPassword: PW });
  assert.equal(again.code, 200, JSON.stringify(again.body));
  assert.equal(again.body.results.find((r) => r.path === vaultPath).result, 'replaced');
  forgetAll();
  assert.equal((await ops.loadVault()).expenses[0].what, 'canvas');
});


test('backup enumeration and direct export exclude an unrelated key in the same environment', async () => {
  await fillInstall();
  const foreign = 'vault/' + 'b'.repeat(40) + '-settings.bin';
  await blob.put(foreign, Buffer.from('CCV1foreign'));
  const idx = (await api({ action: 'backup-index' })).body;
  assert.ok(!idx.files.some((f) => f.path === foreign));
  assert.equal((await api({ action: 'backup-file', path: foreign })).code, 400);
  assert.ok(idx.files.some((f) => f.path.endsWith('-settings.bin')));
});

test('a staged restore cannot commit without maintenance mode', async () => {
  await fillInstall();
  const backup = await takeBackup();
  const begin = await api({ action: 'restore-begin', backup: { ...backup, files: backup.files.map(({ data, ...f }) => f) } });
  assert.equal(begin.code, 200);
  for (const f of backup.files) assert.equal((await api({ action: 'restore-stage', restoreId: begin.body.restoreId, path: f.path, data: f.data, sha256: f.sha256 })).code, 200);
  delete process.env.RESTORE_MAINTENANCE;
  try {
    const denied = await api({ action: 'restore-commit', restoreId: begin.body.restoreId });
    assert.equal(denied.code, 400);
    assert.match(denied.body.error, /RESTORE_MAINTENANCE/);
  } finally { process.env.RESTORE_MAINTENANCE = '1'; }
});
