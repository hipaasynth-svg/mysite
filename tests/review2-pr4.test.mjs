// Second review (2026-12-05), PR 4 items 6-12.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'correct-horse-battery-staple';
process.env.STUDIO_DATA_KEY = 'k'.repeat(48);
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
const blob = await import('./fake-blob.mjs');
const stripe = await import('./fake-stripe.mjs');
const P = await import('../api/_prints.js');
const M = await import('../api/_manifest.js');
const { SITE_TAG } = await import('../api/_gift.js');
const { call } = await import('./helpers.mjs');
const { default: upload } = await import('../api/upload.js');
const { default: checkout } = await import('../api/checkout.js');
const { default: sharp } = await import('sharp');

const jpeg = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#888' } }).jpeg().toBuffer();
const OLD = new Date(Date.now() - 30 * 86400e3);
const path = (c) => 'masters/p1/' + c.repeat(64) + '.jpg';
const PRIV = 'vercel_blob_rw_private_' + 'y'.repeat(30);
beforeEach(() => { blob.reset(); stripe.reset(); globalThis.__testFetch = async () => new Response('{}', { status: 200 }); });
afterEach(() => { delete process.env.PRIVATE_BLOB_READ_WRITE_TOKEN; delete process.env.ALLOW_PUBLIC_DOWNLOADS; });

test('two replacements at once: neither deletes the other’s file; the last committed is current', async () => {
  await blob.put(path('a'), jpeg, { uploadedAt: OLD });
  await P.commitMaster('p1', path('a'));
  await blob.put(path('b'), jpeg); // replacement A
  await blob.put(path('c'), jpeg); // replacement B, at the same time
  await P.commitMaster('p1', path('b'));
  await P.commitMaster('p1', path('c'));
  await P.pruneMasters('p1'); // A's prune runs after B committed
  assert.ok(blob.store.has(path('b')), 'B’s sibling upload is still within the grace period');
  assert.ok(blob.store.has(path('c')), 'the current scan is never pruned');
  assert.equal(blob.store.has(path('a')), false, 'the old, superseded scan is removed');
  assert.equal((await P.findMaster('p1')).pathname, path('c'));
});

test('a newer but uncommitted (half-finished) upload never becomes current', async () => {
  await blob.put(path('a'), jpeg, { uploadedAt: OLD });
  await P.commitMaster('p1', path('a'));
  await blob.put(path('b'), Buffer.from('partial')); // newest file, never committed
  assert.equal((await P.findMaster('p1')).pathname, path('a'));
});

test('a corrupt, non-image or gigantic scan is refused and the current one stays', async () => {
  await blob.put(path('a'), jpeg, { uploadedAt: OLD });
  await P.commitMaster('p1', path('a'));
  await blob.put(path('b'), Buffer.from('<html>not an image</html>'));
  await assert.rejects(() => P.commitMaster('p1', path('b')), (e) => e.userFacing);
  const bomb = await sharp({ create: { width: 1, height: 1, channels: 3, background: '#000' } }).png().toBuffer();
  bomb.writeUInt32BE(60000, 16); bomb.writeUInt32BE(60000, 20); // header claims 60000 × 60000
  await blob.put(path('c'), bomb);
  await assert.rejects(() => P.commitMaster('p1', path('c')), (e) => e.userFacing);
  assert.equal((await P.findMaster('p1')).pathname, path('a'));
  assert.equal(await P.pruneMasters('p1'), 0);
  assert.ok(blob.store.has(path('a')));
});

test('pruning without a committed scan deletes nothing', async () => {
  await blob.put(path('a'), jpeg, { uploadedAt: OLD });
  await blob.put(path('b'), jpeg, { uploadedAt: OLD });
  await assert.rejects(() => P.pruneMasters('p1'));
  assert.equal([...blob.store.keys()].filter((k) => k.startsWith('masters/')).length, 2);
});

test('migration never deletes or overwrites a different file already in the private store', async () => {
  process.env.PRIVATE_BLOB_READ_WRITE_TOKEN = PRIV;
  await blob.put(path('a'), jpeg, { uploadedAt: OLD });
  await blob.put(path('a'), Buffer.from('a different, valid private file'), { access: 'private' });
  const out = await P.migrateMasters({ limit: 10 });
  assert.equal(out.conflicts, 1);
  assert.equal(blob.privateStore.get(path('a')).body.toString(), 'a different, valid private file', 'private kept');
  assert.ok(blob.store.has(path('a')), 'public kept');
});

function buyDownload() {
  stripe.state.sessions.cs_test_buyer1234567890 = {
    id: 'cs_test_buyer1234567890', payment_status: 'paid', created: Math.floor(Date.now() / 1000),
    metadata: { site: SITE_TAG, kind: 'download', pieceId: 'p1' },
    payment_intent: { id: 'pi_1', metadata: {}, latest_charge: { refunded: false, disputed: false } },
  };
}
test('a delivery that fails does not use up one of the buyer’s 5 downloads', async () => {
  process.env.PRIVATE_BLOB_READ_WRITE_TOKEN = PRIV;
  await blob.put(path('a'), jpeg, { access: 'private' });
  buyDownload();
  const get = async () => { const r = await call(checkout, { method: 'GET', query: { download: 'cs_test_buyer1234567890' } }); return r.statusCode || r.code; };
  blob.hooks.signFails = 1; // the storage service refuses to sign the link once
  assert.equal(await get(), 503);
  for (let i = 0; i < 5; i++) assert.equal(await get(), 302, `download ${i + 1} of 5 still available`);
  assert.equal(await get(), 429);
});

test('new download sales need the private store (or an explicit opt-in)', async () => {
  const cur = await M.readManifestForWrite();
  await M.writeManifest({ ...M.EMPTY_MANIFEST, paintings: [{ id: 'p1', title: 'Fox', price: '308', status: 'available', download: true, hasMaster: true }], rev: 0 }, { etag: cur.etag });
  await blob.put(path('a'), jpeg);
  const r = await call(checkout, { body: { pieceId: 'p1', kind: 'download' }, headers: { host: 'example.test' } });
  assert.equal(r.code, 503, JSON.stringify(r.body));
});


test('a scan with a valid header but truncated image data cannot replace a verified master', async () => {
  await blob.put(path('a'), jpeg, { uploadedAt: OLD });
  await P.commitMaster('p1', path('a'));
  const full = await sharp({ create: { width: 256, height: 256, channels: 3, background: '#abc' } }).jpeg().toBuffer();
  const truncated = full.subarray(0, full.length - 20);
  const header = await P.inspectImage(truncated);
  assert.equal(header.width, 256, 'the header alone still looks valid');
  await blob.put(path('b'), truncated);
  await assert.rejects(() => P.commitMaster('p1', path('b')), (e) => e.userFacing);
  assert.equal((await P.findMaster('p1')).pathname, path('a'));
});
