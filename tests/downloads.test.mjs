// Paid downloads and the public forms, from the 2026-11-28 security audit:
// a buyer gets their own copy of the scan (never the scan's own address), the
// link runs out, and one address can't flood the forms.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'test-pw';
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
const blob = await import('./fake-blob.mjs');
const stripe = await import('./fake-stripe.mjs');
const P = await import('../api/_prints.js');
const { SITE_TAG } = await import('../api/_gift.js');
const { call } = await import('./helpers.mjs');
const { default: checkout } = await import('../api/checkout.js');
const { default: subscribe } = await import('../api/subscribe.js');

const SID = 'cs_test_buyer1234567890';
const MASTER = 'masters/p1/' + 'a'.repeat(64) + '.jpg';
function buy({ daysAgo = 0, refunded = false, downloads } = {}) {
  stripe.state.sessions[SID] = {
    id: SID, payment_status: 'paid', created: Math.floor((Date.now() - daysAgo * 86400e3) / 1000),
    metadata: { site: SITE_TAG, kind: 'download', pieceId: 'p1' },
    payment_intent: { id: 'pi_1', metadata: downloads ? { downloads: String(downloads) } : {}, latest_charge: { refunded, disputed: false } },
  };
}
const get = async (sid = SID) => {
  const r = await call(checkout, { method: 'GET', query: { download: sid } });
  r.code = r.statusCode || r.code; // the route sets res.statusCode for its redirect
  return r;
};

beforeEach(async () => {
  blob.reset(); stripe.reset();
  globalThis.__testFetch = async () => new Response('{}', { status: 200 });
  await blob.put(MASTER, Buffer.from('the hi-res scan'));
});

test('a buyer is sent to their own copy, never to the scan itself', async () => {
  buy();
  const r = await get();
  assert.equal(r.code, 302);
  const where = r.headers.location;
  assert.match(where, /\/downloads\/[0-9a-f]{48}\.jpg/);
  assert.doesNotMatch(where, /masters\//);
  // Same purchase, same copy; the count is kept on the payment.
  const again = await get();
  assert.equal(again.headers.location, where);
  assert.equal(stripe.state.sessions[SID].payment_intent.metadata.downloads, '2');
});

test('the link stops after 5 downloads, after 30 days, and on a refund', async () => {
  buy({ downloads: 5 });
  assert.equal((await get()).code, 429);
  buy({ daysAgo: 31 });
  assert.equal((await get()).code, 410);
  buy({ refunded: true });
  assert.equal((await get()).code, 410);
  assert.equal([...blob.store.keys()].filter((k) => k.startsWith('downloads/')).length, 0, 'no copy was made for any of them');
});

test('the daily clean-up deletes copies after a week and keeps the scan', async () => {
  buy();
  await get();
  const copyPath = [...blob.store.keys()].find((k) => k.startsWith('downloads/'));
  assert.equal(await P.pruneDownloadCopies(), 0, 'a fresh copy stays');
  blob.store.get(copyPath).at = new Date(Date.now() - 8 * 86400e3);
  assert.equal(await P.pruneDownloadCopies(), 1);
  assert.ok(!blob.store.has(copyPath));
  assert.ok(blob.store.has(MASTER), 'the scan itself is never touched');
  // The buyer's link (still within its limits) makes a fresh copy.
  assert.equal((await get()).code, 302);
});

test('one address can send only a few inquiries an hour', async () => {
  const send = () => call(subscribe, { body: { email: 'a@b.test', name: 'A', message: 'hi' }, query: { kind: 'inquiry' }, headers: { 'x-forwarded-for': '203.0.113.50' } });
  for (let i = 0; i < 5; i++) assert.equal((await send()).code, 200, `inquiry ${i + 1}`);
  const sixth = await send();
  assert.equal(sixth.code, 429);
  // Someone else is unaffected.
  const other = await call(subscribe, { body: { email: 'c@d.test', name: 'C' }, query: { kind: 'inquiry' }, headers: { 'x-forwarded-for': '198.51.100.20' } });
  assert.equal(other.code, 200);
});

test('signups are capped per address too', async () => {
  const sign = () => call(subscribe, { body: { email: 'x@y.test' }, headers: { 'x-forwarded-for': '203.0.113.60' } });
  for (let i = 0; i < 3; i++) assert.equal((await sign()).code, 200);
  assert.equal((await sign()).code, 429);
});
