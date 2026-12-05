// Independent review of PR 1 (2026-12-05): each defect reproduced first.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'correct-horse-battery-staple';
process.env.STUDIO_DATA_KEY = 'k'.repeat(48);
const blob = await import('./fake-blob.mjs');
const M = await import('../api/_manifest.js');
const S = await import('../api/_sealed.js');

beforeEach(() => blob.reset());

// --- Exact reads: a read is only "exact" when the version is proven -------

test('a read with no ETag header is not accepted as the version head() reported', async () => {
  await M.writeManifest({ ...M.EMPTY_MANIFEST, paintings: [{ id: 'p1', status: 'sold' }], rev: 0 });
  blob.faults.noEtag = 10;
  assert.equal(await M.readManifestForWrite(), null, 'unverifiable read → no read-modify-write');
});

test('head() reporting no ETag is not accepted either', async () => {
  await M.writeManifest({ ...M.EMPTY_MANIFEST, rev: 0 });
  blob.faults.headNoEtag = 10;
  assert.equal(await M.readManifestForWrite(), null);
});

test('a sealed update refuses to write when the version can’t be proven', async () => {
  await S.updateSealed('ledger', () => ({ n: 1 }));
  const before = blob.ops.put;
  blob.faults.noEtag = 10;
  await assert.rejects(() => S.updateSealed('ledger', (d) => ({ n: d.n + 1 })), (e) => e.unverified === true);
  assert.equal(blob.ops.put, before, 'nothing written');
});

// --- Legacy migration: failures are typed, never "absent" -----------------

async function legacyFile(name, obj) {
  const key = process.env.STUDIO_DATA_KEY;
  delete process.env.STUDIO_DATA_KEY; // written the old way: under the password
  try { await S.updateSealed(name, () => obj); } finally { process.env.STUDIO_DATA_KEY = key; }
}
const legacyPathOf = (name) => [...blob.store.keys()].find((p) => p.endsWith(`-${name}.bin`));

test('a storage outage on the legacy record is not read as "nothing saved", and no empty record replaces it', async () => {
  await legacyFile('expenses-x', { rows: [1, 2, 3] });
  const legacy = legacyPathOf('expenses-x');
  blob.faults.failGet = (p) => (p === legacy ? 503 : 0);
  let called = false;
  await assert.rejects(() => S.updateSealed('expenses-x', (d) => { called = true; return d || { rows: [] }; }), (e) => e.kind === 'unavailable');
  assert.equal(called, false, 'mutate never saw an empty record');
  assert.equal([...blob.store.keys()].filter((p) => p.endsWith('-expenses-x.bin')).length, 1, 'no replacement created');
  blob.faults.failGet = null;
  assert.deepEqual((await S.readSealed('expenses-x')).rows, [1, 2, 3], 'and it migrates once storage is back');
});

test('a permission failure on the legacy record is reported as such', async () => {
  await legacyFile('perm-x', { a: 1 });
  const legacy = legacyPathOf('perm-x');
  blob.faults.failHead = (p) => (p === legacy ? Object.assign(new blob.BlobError('Access denied, please provide a valid token'), { status: 403 }) : null);
  await assert.rejects(() => S.readSealed('perm-x'), (e) => e.kind === 'permission');
});

test('a legacy record that can’t be decrypted is reported, not treated as absent', async () => {
  await legacyFile('bad-x', { a: 1 });
  const legacy = legacyPathOf('bad-x');
  blob.store.get(legacy).body = Buffer.from('CCV1' + 'x'.repeat(60)); // corrupted
  await assert.rejects(() => S.readSealed('bad-x'), (e) => e.kind === 'undecryptable');
  await assert.rejects(() => S.updateSealed('bad-x', () => ({ fresh: true })), (e) => e.kind === 'undecryptable');
  assert.equal([...blob.store.keys()].filter((p) => p.endsWith('-bad-x.bin')).length, 1, 'no empty replacement');
});

test('confirmed absence (no current, no legacy) still reads as nothing saved', async () => {
  assert.equal(await S.readSealed('never-written'), null);
});
