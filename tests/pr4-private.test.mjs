// PR 4: scans (what download buyers pay for) in a PRIVATE store when one is
// connected; buyers get a short-lived signed link; existing scans move over
// with verification and are never deleted before their copy is proven.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'correct-horse-battery-staple';
process.env.STUDIO_DATA_KEY = 'k'.repeat(48);
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_publicstore_' + 'x'.repeat(30);
const blob = await import('./fake-blob.mjs');
const stripe = await import('./fake-stripe.mjs');
const P = await import('../api/_prints.js');
const { buildAlerts } = await import('../api/_studio-ops.js');
const { SITE_TAG } = await import('../api/_gift.js');
const { call } = await import('./helpers.mjs');
const { default: checkout } = await import('../api/checkout.js');
const { default: upload } = await import('../api/upload.js');

const PRIV = 'vercel_blob_rw_privatestore_' + 'y'.repeat(30);
const MASTER = 'masters/p1/' + 'a'.repeat(64) + '.jpg';
const SID = 'cs_test_buyer1234567890';
beforeEach(() => {
  blob.reset(); stripe.reset();
  process.env.PRIVATE_BLOB_READ_WRITE_TOKEN = PRIV;
  globalThis.__testFetch = async () => new Response('{}', { status: 200 });
  stripe.state.sessions[SID] = {
    id: SID, payment_status: 'paid', created: Math.floor(Date.now() / 1000),
    metadata: { site: SITE_TAG, kind: 'download', pieceId: 'p1' },
    payment_intent: { id: 'pi_1', metadata: {}, latest_charge: { refunded: false, disputed: false } },
  };
});
afterEach(() => { delete process.env.PRIVATE_BLOB_READ_WRITE_TOKEN; });

test('a new scan is uploaded to the private store', async () => {
  const r = await call(upload, { body: { action: 'master-token', pieceId: 'p1', contentType: 'image/jpeg' } });
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(r.body.access, 'private');
  assert.ok(r.body.clientToken);
});

test('a buyer gets a signed link that expires within minutes; the scan itself is not public', async () => {
  await blob.put(MASTER, Buffer.from('the hi-res scan'), { access: 'private' });
  const r = await call(checkout, { method: 'GET', query: { download: SID } });
  const where = r.headers.location;
  assert.match(where, /^https:\/\/fake-private\.test\/masters\/p1\//);
  const exp = Number(new URL(where).searchParams.get('exp'));
  assert.ok(exp > Date.now() && exp <= Date.now() + 5 * 60 * 1000 + 1000, 'expires within 5 minutes');
  assert.equal((await fetch(where)).status, 200);
  assert.equal((await fetch(where.split('?')[0])).status, 403, 'unsigned: refused');
  assert.equal([...blob.store.keys()].filter((k) => k.startsWith('downloads/')).length, 0, 'no public copy made');
});

test('existing public scans move to the private store, verified before the public copy is deleted', async () => {
  await blob.put(MASTER, Buffer.from('the hi-res scan'));
  const out = await P.migrateMasters({ limit: 10 });
  assert.equal(out.moved, 1);
  assert.equal(blob.privateStore.get(MASTER).body.toString(), 'the hi-res scan');
  assert.equal(blob.store.has(MASTER), false);
});

test('a copy that doesn’t verify is never trusted: the public scan stays', async () => {
  await blob.put(MASTER, Buffer.from('the hi-res scan'));
  blob.hooks.truncatePut = (p, buf) => (p === MASTER ? buf.subarray(0, 4) : buf);
  const out = await P.migrateMasters({ limit: 10 });
  blob.hooks.truncatePut = null;
  assert.equal(out.moved, 0);
  assert.equal(out.failed, 1);
  assert.equal(blob.store.get(MASTER).body.toString(), 'the hi-res scan', 'original kept');
  assert.equal(blob.privateStore.has(MASTER), false, 'the bad copy is removed');
});

test('replacing a scan never deletes the old one unless the new one is really there', async () => {
  await blob.put(MASTER, Buffer.from('old scan'), { access: 'private' });
  const missing = 'masters/p1/' + 'b'.repeat(64) + '.jpg';
  const r = await call(upload, { body: { action: 'master-prune', pieceId: 'p1', keep: missing } });
  assert.notEqual(r.code, 200);
  assert.equal(blob.privateStore.has(MASTER), true);
});

test('without a private store, the admin is told plainly that paid files are only unguessable, not private', async () => {
  delete process.env.PRIVATE_BLOB_READ_WRITE_TOKEN;
  const alerts = buildAlerts({ vault: undefined, checks: [], manifest: { paintings: [{ id: 'p1', download: true, hasMaster: true }] } });
  assert.ok(alerts.some((a) => /private store/i.test(a.text)));
});
