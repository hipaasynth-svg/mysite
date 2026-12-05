// PR 4: the paid-download limit is enforced atomically, and storage trouble
// never hands out a file uncounted.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'correct-horse-battery-staple';
process.env.STUDIO_DATA_KEY = 'k'.repeat(48);
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
const blob = await import('./fake-blob.mjs');
const stripe = await import('./fake-stripe.mjs');
const { SITE_TAG } = await import('../api/_gift.js');
const { call } = await import('./helpers.mjs');
const { default: checkout } = await import('../api/checkout.js');

const SID = 'cs_test_buyer1234567890';
const MASTER = 'masters/p1/' + 'a'.repeat(64) + '.jpg';
function buy(downloads) {
  stripe.state.sessions[SID] = {
    id: SID, payment_status: 'paid', created: Math.floor(Date.now() / 1000),
    metadata: { site: SITE_TAG, kind: 'download', pieceId: 'p1' },
    payment_intent: { id: 'pi_1', metadata: downloads ? { downloads: String(downloads) } : {}, latest_charge: { refunded: false, disputed: false } },
  };
}
const get = async () => { const r = await call(checkout, { method: 'GET', query: { download: SID } }); r.code = r.statusCode || r.code; return r; };

beforeEach(async () => {
  blob.reset(); stripe.reset();
  globalThis.__testFetch = async () => new Response('{}', { status: 200 });
  await blob.put(MASTER, Buffer.from('the hi-res scan'));
});

test('ten clicks at the same moment hand out the file exactly five times', async () => {
  buy();
  const out = await Promise.all(Array.from({ length: 10 }, () => get()));
  assert.equal(out.filter((r) => r.code === 302).length, 5);
  assert.equal(out.filter((r) => r.code === 429).length, 5);
});

test('a count already kept on the Stripe payment (older sales) carries over', async () => {
  buy(4);
  assert.equal((await get()).code, 302);
  assert.equal((await get()).code, 429);
});

test('if the count can’t be recorded, no file is handed out', async () => {
  buy();
  blob.faults.failHead = (p) => (p.includes('-dl-') ? Object.assign(new blob.BlobError('Service unavailable'), { status: 503 }) : null);
  const r = await get();
  blob.faults.failHead = null;
  assert.notEqual(r.code, 302);
});
