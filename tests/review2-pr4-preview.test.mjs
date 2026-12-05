// Second review (2026-12-05), PR 4 items 1-5: a PREVIEW deployment sharing the
// production Blob store must never modify, migrate, prune, overwrite or
// delete production media. The shared mock store is seeded with production
// objects; every preview operation runs; every production object must be
// byte-for-byte unchanged and nothing new may appear outside preview/.
process.env.VERCEL_ENV = 'preview'; // before any import: the code reads it at load
process.env.ADMIN_PASSWORD = 'correct-horse-battery-staple';
process.env.STUDIO_DATA_KEY = 'k'.repeat(48);
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
process.env.CRON_SECRET = 'preview-cron-secret-xx';
process.env.PRIVATE_BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_private_' + 'y'.repeat(30);
import { test } from 'node:test';
import assert from 'node:assert/strict';
const blob = await import('./fake-blob.mjs');
const stripe = await import('./fake-stripe.mjs');
const P = await import('../api/_prints.js');
const { assertWritable } = await import('../api/_media.js');
const { SITE_TAG } = await import('../api/_gift.js');
const { installTags } = await import('../api/_install.js');
const { call } = await import('./helpers.mjs');
const { default: upload } = await import('../api/upload.js');
const { default: checkout } = await import('../api/checkout.js');
const { default: studio } = await import('../api/studio.js');
const { default: sharp } = await import('sharp');

const jpeg = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#888' } }).jpeg().toBuffer();
const OLD = new Date(Date.now() - 30 * 86400e3);
async function seedProduction() {
  blob.reset(); stripe.reset();
  globalThis.__testFetch = async () => new Response('{}', { status: 200 });
  await blob.put('masters/p1/' + 'a'.repeat(64) + '.jpg', jpeg, { uploadedAt: OLD });
  await blob.put('masters/p1/' + 'c'.repeat(64) + '.jpg', jpeg, { uploadedAt: OLD });
  await blob.put('masters/p1/' + 'b'.repeat(64) + '.jpg', jpeg, { access: 'private', uploadedAt: OLD });
  await blob.put('gallery/paintings/live.jpg', jpeg, { uploadedAt: OLD });
  await blob.put('prints/p1/' + 'd'.repeat(48) + '.jpg', jpeg, { uploadedAt: OLD });
  await blob.put('downloads/' + 'e'.repeat(48) + '.jpg', jpeg, { uploadedAt: OLD });
  await blob.put('data/manifest.json', JSON.stringify({ rev: 3, paintings: [{ id: 'p1', status: 'available', download: true }] }), { uploadedAt: OLD });
  await blob.put('vault/' + 'f'.repeat(40) + '-settings.bin', Buffer.from('CCV1production-record'), { uploadedAt: OLD });
}
const snap = () => new Map([...blob.store, ...[...blob.privateStore].map(([k, v]) => [`private:${k}`, v])].map(([k, v]) => [k, `${v.etag}:${v.body.toString('base64')}`]));
function assertProductionUntouched(before) {
  const after = snap();
  for (const [k, v] of before) assert.equal(after.get(k), v, `production object changed or deleted: ${k}`);
  for (const k of after.keys()) {
    if (before.has(k)) continue;
    const p = k.replace(/^private:/, '');
    assert.ok(p.startsWith('preview/') || /-preview\.bin$/.test(p) || p === 'data/manifest-preview.json', `preview created an object outside its namespace: ${k}`);
  }
}

test('every preview operation leaves every production object unchanged', async () => {
  await seedProduction();
  const before = snap();

  // A scan upload: the path handed out is in the preview namespace.
  const tok = await call(upload, { body: { action: 'master-token', pieceId: 'p1', contentType: 'image/jpeg' } });
  assert.equal(tok.code, 200, JSON.stringify(tok.body));
  assert.ok(tok.body.pathname.startsWith('preview/masters/p1/'));
  await blob.put(tok.body.pathname, jpeg, { access: 'private' });
  const commit = await call(upload, { body: { action: 'master-prune', pieceId: 'p1', keep: tok.body.pathname } });
  assert.equal(commit.code, 200, JSON.stringify(commit.body));

  // Trying to make a PRODUCTION scan current, or prune with it, is refused.
  const prodPath = 'masters/p1/' + 'a'.repeat(64) + '.jpg';
  assert.notEqual((await call(upload, { body: { action: 'master-prune', pieceId: 'p1', keep: prodPath } })).code, 200);

  // A photo upload.
  const photo = await call(upload, { body: { folder: 'paintings', dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}` } });
  assert.equal(photo.code, 200, JSON.stringify(photo.body));
  assert.ok(String(photo.body.url || photo.body.pathname || '').includes('preview/'), JSON.stringify(photo.body));

  // Scan migration and all maintenance via the daily job.
  assert.deepEqual(await P.migrateMasters({ limit: 10 }), { moved: 0, failed: 0, conflicts: 0, left: 0 });
  await P.pruneDownloadCopies(0);
  const cron = await call(studio, { method: 'GET', query: { digest: '1' }, headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
  assert.ok([200, 401].includes(cron.code), JSON.stringify(cron.body));

  // A paid download on the preview (test mode) makes a preview-only copy.
  stripe.state.sessions.cs_test_prev12345678901 = {
    id: 'cs_test_prev12345678901', payment_status: 'paid', created: Math.floor(Date.now() / 1000),
    metadata: { ...(await installTags()), kind: 'download', pieceId: 'p1' },
    payment_intent: { id: 'pi_prev', metadata: {}, latest_charge: { refunded: false, disputed: false } },
  };
  await call(checkout, { method: 'GET', query: { download: 'cs_test_prev12345678901' } });

  // Direct attempts at production paths are refused before reaching storage.
  for (const p of [prodPath, 'gallery/paintings/live.jpg', 'prints/p1/x.jpg', 'downloads/x.jpg', 'data/manifest.json', 'vault/' + 'f'.repeat(40) + '-settings.bin']) {
    assert.throws(() => assertWritable(p), (e) => e.isolation === true, p);
  }
  assertProductionUntouched(before);
});
