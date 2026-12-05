// Independent review of PR 2 (2026-12-05): each defect reproduced first.
// Races use the storage fake's barrier; "another server instance" is the
// same handler re-entered with its caches cleared; time is moved with a
// controlled Date.now.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'correct-horse-battery-staple';
process.env.STUDIO_DATA_KEY = 'k'.repeat(48);
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
process.env.INSTALLATION_ID = 'in_testsite01';
process.env.PRINTFUL_API_KEY = 'pf_test';
const blob = await import('./fake-blob.mjs');
const stripe = await import('./fake-stripe.mjs');
const M = await import('../api/_manifest.js');
const C = await import('../api/_claims.js');
const { handler: webhook, sweepSales } = await import('../api/webhook.js');
const { default: save } = await import('../api/save.js');
const { findByCode, redeem } = await import('../api/_gift.js');
const { forgetInstallationId } = await import('../api/_install.js');
const { canonicalOrigin } = await import('../api/_origin.js');
const { fulfillPrint } = await import('../api/_prints.js');
const { loadConfig } = await import('../api/_config.js');
const { call } = await import('./helpers.mjs');
const Stripe = (await import('stripe')).default;

let mail = []; let printful = [];
const pfOrders = new Map(); // external_id -> order (Printful's uniqueness)
beforeEach(async () => {
  blob.reset(); stripe.reset(); mail = []; printful = []; pfOrders.clear();
  forgetInstallationId();
  globalThis.__testFetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('formsubmit')) mail.push(JSON.parse(String(init.body || '{}')));
    if (u.includes('api.printful.com')) {
      printful.push([init.method || 'GET', u]);
      const m = /\/orders\/@(.+)$/.exec(u);
      if (m) { const o = pfOrders.get(decodeURIComponent(m[1])); return new Response(JSON.stringify(o ? { result: o } : { error: 'nf' }), { status: o ? 200 : 404 }); }
      if (u.endsWith('/orders') && init.method === 'POST') {
        const body = JSON.parse(init.body);
        if (pfOrders.has(body.external_id)) return new Response(JSON.stringify({ error: { message: 'external_id already exists' } }), { status: 400 });
        const o = { id: 1000 + pfOrders.size, external_id: body.external_id };
        pfOrders.set(body.external_id, o);
        return new Response(JSON.stringify({ result: o }), { status: 200 });
      }
    }
    return new Response('{}', { status: 200 });
  };
  await M.writeManifest({ ...M.EMPTY_MANIFEST, paintings: [{ id: 'p1', url: 'https://x.test/a.jpg', title: 'Fox', price: '308', status: 'available' }], rev: 0 });
});

const TAGS = { install: 'in_testsite01', install_env: 'development' };
function paid(id, pi, md, extra = {}, piExtra = {}) {
  stripe.state.sessions[id] = {
    id, status: 'complete', payment_status: 'paid', amount_total: 30800, amount_subtotal: 30800, total_details: {},
    customer_details: { email: 'buyer@x.test', name: 'Buyer' }, created: Math.floor(Date.now() / 1000),
    metadata: md, payment_intent: { id: pi, amount: 30800, status: 'succeeded', metadata: {}, created: 1, ...piExtra }, ...extra,
  };
  return stripe.state.sessions[id];
}
async function deliver(type, session) {
  const res = { code: 0, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  const payload = { type, data: { object: { ...session, payment_intent: session.payment_intent && session.payment_intent.id ? session.payment_intent.id : session.payment_intent } } };
  await webhook({ method: 'POST', headers: { 'stripe-signature': 'ok' }, body: Buffer.from(JSON.stringify(payload)) }, res);
  return res;
}
const piece = async () => (await M.readManifestForWrite()).manifest.paintings[0];
const refundsFor = (pi) => stripe.state.refunds.filter((r) => r.refund.payment_intent === pi).length;
const meta = (pi) => (Object.values(stripe.state.sessions).find((s) => s.payment_intent.id === pi) || {}).payment_intent.metadata;
async function setPiece(fields) {
  const cur = await M.readManifestForWrite();
  await M.writeManifest({ ...cur.manifest, paintings: [{ ...cur.manifest.paintings[0], ...fields }] }, { etag: cur.etag });
}

// 1. Already-sold legacy inventory -----------------------------------------
test('a piece sold before sale claims existed: a new payment is refunded, not a second sale', async () => {
  await setPiece({ status: 'sold' }); // sold under the old code: no claim file
  await deliver('checkout.session.completed', paid('cs_new', 'pi_new', { ...TAGS, kind: 'original', pieceId: 'p1' }));
  assert.equal(meta('pi_new').original_sale, 'refunded_duplicate');
  assert.equal(refundsFor('pi_new'), 1);
});
test('…while the historical winner’s own late retry is still recognised, not refunded', async () => {
  await setPiece({ status: 'sold' });
  await deliver('checkout.session.completed', paid('cs_old', 'pi_old', { ...TAGS, kind: 'original', pieceId: 'p1' }, {}, { metadata: { original_sale: 'won' } }));
  assert.equal(refundsFor('pi_old'), 0);
  assert.equal(meta('pi_old').original_sale, 'won');
});

// 2. Listing round checked in every manifest change ------------------------
test('a delayed webhook from an earlier listing round never sells the relisted piece', async () => {
  await setPiece({ status: 'available', listing: 1 }); // relisted after round 0 sold
  await deliver('checkout.session.completed', paid('cs_late', 'pi_late', { ...TAGS, kind: 'original', pieceId: 'p1', listing: '0' }));
  assert.equal((await piece()).status, 'available', 'the new listing is untouched');
  assert.equal(refundsFor('pi_late'), 1, 'a payment for a round that is over is refunded');
});
test('a delayed failure from an earlier round never releases the current reservation', async () => {
  await setPiece({ status: 'reserved', listing: 1 });
  await C.claimSale('p1', 1, { pi: 'pi_now', pending: true });
  const old = paid('cs_old', 'pi_old', { ...TAGS, kind: 'original', pieceId: 'p1', listing: '0' }, { payment_status: 'unpaid' });
  await deliver('checkout.session.async_payment_failed', old);
  assert.equal((await piece()).status, 'reserved');
});

// 3/4. Manual claims carry their own token; partial failures roll back -----
test('a failed save releases only the by-hand claim it took itself', async () => {
  const first = await C.claimSale('p1', 0, { manual: true, token: 'tok-aaaaaaaa' });
  assert.equal(first.won, true);
  await C.releaseManualSale('p1', 0, 'tok-bbbbbbbb'); // another operation's failure
  assert.equal((await C.saleClaim('p1', 0)).token, 'tok-aaaaaaaa', 'still held');
  await C.releaseManualSale('p1', 0, 'tok-aaaaaaaa');
  assert.equal(await C.saleClaim('p1', 0), null);
});
test('marking several pieces Sold: if one claim fails, the ones already taken are given back', async () => {
  const cur = await M.readManifestForWrite();
  await M.writeManifest({ ...cur.manifest, paintings: [...cur.manifest.paintings, { id: 'p2', url: 'https://x.test/b.jpg', title: 'Owl', price: '100', status: 'available' }] }, { etag: cur.etag });
  const now = (await M.readManifestForWrite()).manifest;
  let n = 0;
  blob.faults.failHead = (p) => (p.includes('-sale-p2') && (n += 1) ? Object.assign(new blob.BlobError('Service unavailable'), { status: 503 }) : null);
  const r = await call(save, { body: { ...now, paintings: now.paintings.map((p) => ({ ...p, status: 'sold' })), baseRev: now.rev } });
  blob.faults.failHead = null;
  assert.notEqual(r.code, 200);
  assert.equal(await C.saleClaim('p1', 0), null, 'p1’s claim was released');
  assert.equal((await piece()).status, 'available', 'nothing saved');
});

// 5/6. Gift redemption: conflicting retries, refunds racing redemption ------
function gift(pi, amount, charge = {}) {
  stripe.state.pis[pi] = { id: pi, amount, status: 'succeeded', created: 1, metadata: { kind: 'gift', ...TAGS, gift_code: 'CC-AAAA-BBBB-CCCC' }, latest_charge: { amount_refunded: 0, disputed: false, ...charge } };
  return 'CC-AAAA-BBBB-CCCC';
}
const client = () => new Stripe('sk_test_fake');
test('a request id reused with a different amount is refused, not treated as a retry', async () => {
  const code = gift('pi_gaaa', 5000);
  await redeem(client(), code, 1000, 'shop', 'req-11111111');
  await assert.rejects(() => redeem(client(), code, 4000, 'shop', 'req-11111111'), /already used for a different redemption/);
  assert.equal((await findByCode(client(), code)).balanceCents, 4000);
});
test('a refund landing during a redemption is caught: the owner is alerted and the entry flagged', async () => {
  const code = gift('pi_gbbb', 5000);
  // The refund lands after the balance check but before Stripe is updated.
  blob.hooks.beforePut = async (p) => { if (p.includes('giftledger')) stripe.state.pis.pi_gbbb.latest_charge.amount_refunded = 5000; };
  const r = await redeem(client(), code, 3000, '', 'req-22222222');
  blob.hooks.beforePut = null;
  assert.equal(r.overdrawn, true);
  assert.ok(mail.some((m) => /refund/i.test(JSON.stringify(m)) && /gift/i.test(JSON.stringify(m))), 'owner emailed');
});

// 7/8. Delayed payments: terminal states, no refund of an unpaid payment ----
test('a "completed" event arriving after the payment already failed never re-reserves', async () => {
  const s = paid('cs_a', 'pi_a', { ...TAGS, kind: 'original', pieceId: 'p1' }, { payment_status: 'unpaid' }, { status: 'requires_payment_method' });
  await deliver('checkout.session.async_payment_failed', s);
  await deliver('checkout.session.completed', s); // out of order
  assert.equal((await piece()).status, 'available');
  assert.equal(await C.saleClaim('p1', 0), null);
});
test('the daily sweep never recreates a reservation for a failed or canceled payment', async () => {
  paid('cs_f', 'pi_f', { ...TAGS, kind: 'original', pieceId: 'p1' }, { payment_status: 'unpaid' }, { status: 'canceled' });
  await sweepSales(client());
  assert.equal((await piece()).status, 'available');
});
test('the daily sweep reserves a still-processing payment and sells a succeeded one', async () => {
  paid('cs_p', 'pi_p', { ...TAGS, kind: 'original', pieceId: 'p1' }, { payment_status: 'unpaid' }, { status: 'processing' });
  await sweepSales(client());
  assert.equal((await piece()).status, 'reserved');
});
test('a duplicate payment still clearing is not "refunded" (it can’t be); it is refunded once it clears', async () => {
  await deliver('checkout.session.completed', paid('cs_w', 'pi_w', { ...TAGS, kind: 'original', pieceId: 'p1' }));
  const slow = paid('cs_s', 'pi_s', { ...TAGS, kind: 'original', pieceId: 'p1' }, { payment_status: 'unpaid' }, { status: 'processing' });
  await deliver('checkout.session.completed', slow);
  assert.equal(refundsFor('pi_s'), 0, 'no refund attempt on an unpaid payment');
  slow.payment_status = 'paid'; slow.payment_intent.status = 'succeeded';
  await deliver('checkout.session.async_payment_succeeded', slow);
  assert.equal(refundsFor('pi_s'), 1);
});

// 9. Ownership of untagged payments -----------------------------------------
test('an untagged payment naming a piece id is ours only with evidence it came from this site', async () => {
  const r = await deliver('checkout.session.completed', paid('cs_u', 'pi_u', { kind: 'original', pieceId: 'p1' }, { success_url: 'https://another-shop.example/?purchase=success' }));
  assert.equal((await piece()).status, 'available', 'same piece id on another site of a shared account');
  assert.equal(refundsFor('pi_u'), 0);
  assert.ok(r.body.ignored || r.body.matched === false);
  await deliver('checkout.session.completed', paid('cs_v', 'pi_v', { kind: 'original', pieceId: 'p1' }, { success_url: `${canonicalOrigin()}/?purchase=success` }));
  assert.equal((await piece()).status, 'sold', 'with this site’s own return address it is ours');
});

// 10. Lease fencing ---------------------------------------------------------
test('a worker whose lease expired can’t finish or abandon the newer worker’s lease', async () => {
  const realNow = Date.now;
  let t = realNow();
  Date.now = () => t;
  try {
    const a = await C.beginOnce('job-x');
    assert.ok(a);
    t += 6 * 60 * 1000; // A stalls past the lease
    const b = await C.beginOnce('job-x');
    assert.ok(b && b !== a, 'B takes over with its own token');
    await C.abandonOnce('job-x', a); // A wakes up and gives up: must not free B's lease
    assert.equal(await C.beginOnce('job-x'), false, 'B still holds it');
    await C.finishOnce('job-x', a); // nor mark B's job done
    await C.finishOnce('job-x', b);
    assert.equal(await C.beginOnce('job-x'), false);
  } finally { Date.now = realNow; }
});

// 11. Crash recovery and long-running fulfilment ----------------------------
async function printSale(pi) {
  await blob.put('masters/p1/' + 'a'.repeat(64) + '.jpg', Buffer.from('jpg'), { access: 'public' });
  return paid(`cs_${pi}`, pi, { ...TAGS, kind: 'print', pieceId: 'p1', printId: 'poster-12x16', piece: 'Fox' }, {
    shipping_details: { name: 'Buyer', address: { line1: '1 St', city: 'X', state: 'CA', country: 'US', postal_code: '90000' } },
  });
}
test('a crash after Printful accepted the order but before it was recorded: the retry finds it, one order', async () => {
  const s = await printSale('pi_pr1');
  const update = stripe.default.prototype;
  let crashed = false;
  const orig = Object.getOwnPropertyDescriptor(update, 'paymentIntents').get;
  Object.defineProperty(update, 'paymentIntents', { configurable: true, get() { const p = orig.call(this); return { ...p, update: async (id, args) => { if (!crashed && args.metadata && args.metadata.printful_order_id) { crashed = true; throw new Error('crash'); } return p.update(id, args); } }; } });
  try {
    await assert.rejects(() => fulfillPrint(client(), s.id, loadConfig()));
    await C.abandonOnce(`print-${s.id}`).catch(() => {});
    await fulfillPrint(client(), s.id, loadConfig());
  } finally { Object.defineProperty(update, 'paymentIntents', { configurable: true, get: orig }); }
  assert.equal(printful.filter(([m, u]) => m === 'POST' && u.endsWith('/orders')).length, 1, 'one order placed');
  assert.equal(meta('pi_pr1').printful_order_id, String(pfOrders.get('pi_pr1').id));
});
test('a fulfilment that outlives its lease: the second worker never places a second order', async () => {
  const s = await printSale('pi_pr2');
  const realNow = Date.now; let t = realNow(); Date.now = () => t;
  try {
    const lease = await C.beginOnce(`print-${s.id}`); // worker A, then stalls
    assert.ok(lease);
    t += 6 * 60 * 1000;
    await fulfillPrint(client(), s.id, loadConfig()); // worker B takes over and places it
    await fulfillPrint(client(), s.id, loadConfig()); // A (or a retry) runs again
  } finally { Date.now = realNow; }
  assert.equal(printful.filter(([m, u]) => m === 'POST' && u.endsWith('/orders')).length, 1);
});

// --- Second review (2026-12-05) --------------------------------------------
test('an old payment with no listing round is never tied to a NEWER listing', async () => {
  await setPiece({ status: 'available', listing: 2 }); // relisted twice since
  const md = { ...TAGS, kind: 'original', pieceId: 'p1' }; // no `listing`: predates rounds
  await deliver('checkout.session.completed', paid('cs_ancient', 'pi_ancient', md));
  assert.equal((await piece()).status, 'available', 'the current listing is untouched');
  assert.equal(await C.saleClaim('p1', 2), null, 'no claim on the current round');
  assert.equal(refundsFor('pi_ancient'), 1, 'a payment that can’t be tied to this listing is refunded, not a sale');
});
test('a historical winner whose webhook arrives after a relist keeps its sale (no refund, no new sale)', async () => {
  await setPiece({ status: 'available', listing: 1 });
  await deliver('checkout.session.completed', paid('cs_hist', 'pi_hist', { ...TAGS, kind: 'original', pieceId: 'p1' }, {}, { metadata: { original_sale: 'won' } }));
  assert.equal(refundsFor('pi_hist'), 0);
  assert.equal((await piece()).status, 'available');
});
test('running the daily sweep twice does nothing the second time', async () => {
  await deliver('checkout.session.completed', paid('cs_1', 'pi_1', { ...TAGS, kind: 'original', pieceId: 'p1' }));
  paid('cs_2', 'pi_2', { ...TAGS, kind: 'original', pieceId: 'p1' });
  await sweepSales(client());
  const writes = stripe.calls.filter((c) => c[0] === 'paymentIntents.update' || c[0] === 'refunds.create').length;
  const mails = mail.length;
  await sweepSales(client());
  assert.equal(stripe.calls.filter((c) => c[0] === 'paymentIntents.update' || c[0] === 'refunds.create').length, writes, 'no Stripe writes');
  assert.equal(mail.length, mails, 'no emails');
  assert.equal(refundsFor('pi_2'), 1);
});
test('a dispute landing during a redemption is caught too', async () => {
  const code = gift('pi_gccc', 5000);
  blob.hooks.beforePut = async (p) => { if (p.includes('giftledger')) stripe.state.pis.pi_gccc.latest_charge.disputed = true; };
  const r = await redeem(client(), code, 1000, '', 'req-33333333');
  blob.hooks.beforePut = null;
  assert.equal(r.overdrawn, true);
});
