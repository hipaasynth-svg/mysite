// Payment integrity (commercial-readiness PR 2): exactly one winning sale per
// original, webhook isolation between installations, gift certificates that
// can't be over-redeemed, trusted return addresses, and reconciliation.
// Races are lined up with the storage fake's barrier (hooks.beforePut), not
// with sleeps.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'correct-horse-battery-staple';
process.env.STUDIO_DATA_KEY = 'k'.repeat(48);
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
process.env.INSTALLATION_ID = 'in_testsite01';
const blob = await import('./fake-blob.mjs');
const stripe = await import('./fake-stripe.mjs');
const M = await import('../api/_manifest.js');
const { saleClaim, beginOnce } = await import('../api/_claims.js');
const { handler: webhook, sweepSales } = await import('../api/webhook.js');
const { default: checkout } = await import('../api/checkout.js');
const { default: save } = await import('../api/save.js');
const { findByCode, redeem, stampGift } = await import('../api/_gift.js');
const { forgetInstallationId } = await import('../api/_install.js');
const { call } = await import('./helpers.mjs');
const Stripe = (await import('stripe')).default;

let mail = [];
beforeEach(async () => {
  blob.reset(); stripe.reset(); mail = [];
  forgetInstallationId();
  globalThis.__testFetch = async (url, init) => {
    if (String(url).includes('formsubmit')) mail.push(JSON.parse(String((init && init.body) || '{}')));
    return new Response('{}', { status: 200 });
  };
  await M.writeManifest({
    ...M.EMPTY_MANIFEST,
    paintings: [{ id: 'p1', url: 'https://x.test/a.jpg', title: 'Fox', price: '308', status: 'available' }],
    rev: 0,
  });
});

const TAGS = { install: 'in_testsite01', install_env: 'development' };
function paid(id, pi, md, extra = {}) {
  stripe.state.sessions[id] = {
    id, status: 'complete', payment_status: 'paid', amount_total: 30800, amount_subtotal: 30800, total_details: {},
    customer_details: { email: 'buyer@x.test', name: 'Buyer' }, created: Math.floor(Date.now() / 1000),
    metadata: md, payment_intent: { id: pi, amount: 30800, status: 'succeeded', metadata: {}, created: 1 }, ...extra,
  };
  return stripe.state.sessions[id];
}
async function deliver(type, session) {
  const res = { code: 0, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  const payload = { type, data: { object: { ...session, payment_intent: session.payment_intent && session.payment_intent.id ? session.payment_intent.id : session.payment_intent } } };
  await webhook({ method: 'POST', headers: { 'stripe-signature': 'ok' }, body: Buffer.from(JSON.stringify(payload)) }, res);
  return res;
}
function raceNextPuts(n) {
  const b = blob.barrier(n);
  let seen = 0;
  blob.hooks.beforePut = async () => { if (seen < n) { seen += 1; await b.wait(); } };
}
const pieceStatus = async () => (await M.readManifestForWrite()).manifest.paintings[0].status;
const refundsFor = (pi) => stripe.state.refunds.filter((r) => r.refund.payment_intent === pi).length;
const meta = (pi) => (Object.values(stripe.state.sessions).find((s) => s.payment_intent.id === pi) || {}).payment_intent.metadata;

// --------------------------------------------------------------- originals

test('two payments for one original arriving together: one wins, the other is refunded once', async () => {
  const a = paid('cs_a', 'pi_a', { ...TAGS, kind: 'original', pieceId: 'p1' });
  const b = paid('cs_b', 'pi_b', { ...TAGS, kind: 'original', pieceId: 'p1' });
  await call(checkout, { method: 'GET', query: {} }).catch(() => {}); // warm nothing; claims race below
  raceNextPuts(2); // both have read "available" before either claims
  const [ra, rb] = await Promise.all([deliver('checkout.session.completed', a), deliver('checkout.session.completed', b)]);
  assert.equal(ra.code, 200, JSON.stringify(ra.body));
  assert.equal(rb.code, 200, JSON.stringify(rb.body));
  const winners = ['pi_a', 'pi_b'].filter((pi) => meta(pi).original_sale === 'won');
  const refunded = ['pi_a', 'pi_b'].filter((pi) => meta(pi).original_sale === 'refunded_duplicate');
  assert.equal(winners.length, 1, 'exactly one winning sale');
  assert.equal(refunded.length, 1, 'the other is refunded');
  assert.equal(refundsFor(refunded[0]), 1);
  assert.equal(refundsFor(winners[0]), 0, 'the winner is never refunded');
  assert.equal(await pieceStatus(), 'sold');
  assert.equal((await saleClaim('p1', 0)).pi, winners[0]);
});

test('retries and duplicate deliveries never refund the winner or double-email', async () => {
  const a = paid('cs_a', 'pi_a', { ...TAGS, kind: 'original', pieceId: 'p1' });
  raceNextPuts(2);
  await Promise.all([deliver('checkout.session.completed', a), deliver('checkout.session.completed', a)]);
  await deliver('checkout.session.completed', a); // and a late retry
  assert.equal(meta('pi_a').original_sale, 'won');
  assert.equal(stripe.state.refunds.length, 0);
  assert.equal(mail.filter((m) => /Original sold/.test(JSON.stringify(m))).length, 1, 'one sale email');
});

test('a failure after the claim is finished by the retry, not refunded', async () => {
  const a = paid('cs_a', 'pi_a', { ...TAGS, kind: 'original', pieceId: 'p1' });
  // The listing write fails (the claim already landed): Stripe gets a 500 and retries.
  blob.faults.putConflicts = 99;
  const first = await deliver('checkout.session.completed', a);
  blob.faults.putConflicts = 0;
  assert.equal(first.code, 500);
  assert.equal((await saleClaim('p1', 0)).pi, 'pi_a', 'the claim stands');
  const retry = await deliver('checkout.session.completed', a);
  assert.equal(retry.code, 200, JSON.stringify(retry.body));
  assert.equal(await pieceStatus(), 'sold');
  assert.equal(stripe.state.refunds.length, 0);
});

test('a piece marked Sold by hand refunds an online payment for it; relisting starts a fresh round', async () => {
  const cur = (await M.readManifestForWrite()).manifest;
  const marked = await call(save, { body: { ...cur, paintings: [{ ...cur.paintings[0], status: 'sold' }], baseRev: cur.rev } });
  assert.equal(marked.code, 200, JSON.stringify(marked.body));
  assert.equal((await saleClaim('p1', 0)).manual, true);
  await deliver('checkout.session.completed', paid('cs_a', 'pi_a', { ...TAGS, kind: 'original', pieceId: 'p1' }));
  assert.equal(meta('pi_a').original_sale, 'refunded_duplicate');
  assert.equal(refundsFor('pi_a'), 1);
  // The owner relists it: a new round, so the next buyer can win it.
  const sold = (await M.readManifestForWrite()).manifest;
  await call(save, { body: { ...sold, paintings: [{ ...sold.paintings[0], status: 'available' }], baseRev: sold.rev } });
  assert.equal((await M.readManifestForWrite()).manifest.paintings[0].listing, 1);
  await deliver('checkout.session.completed', paid('cs_b', 'pi_b', { ...TAGS, kind: 'original', pieceId: 'p1', listing: '1' }));
  assert.equal(meta('pi_b').original_sale, 'won');
  assert.equal(await pieceStatus(), 'sold');
});

test('a delayed payment reserves the piece, and a failed one releases it', async () => {
  const s = paid('cs_a', 'pi_a', { ...TAGS, kind: 'original', pieceId: 'p1' }, { payment_status: 'unpaid' });
  await deliver('checkout.session.completed', s);
  assert.equal(await pieceStatus(), 'reserved');
  // Someone else pays by card meanwhile: refunded, the bank debit holds it.
  await deliver('checkout.session.completed', paid('cs_b', 'pi_b', { ...TAGS, kind: 'original', pieceId: 'p1' }));
  assert.equal(meta('pi_b').original_sale, 'refunded_duplicate');
  await deliver('checkout.session.async_payment_failed', s);
  assert.equal(await pieceStatus(), 'available', 'free again');
  assert.equal(await saleClaim('p1', 0), null);
});

test('a delayed payment that clears completes the sale', async () => {
  const s = paid('cs_a', 'pi_a', { ...TAGS, kind: 'original', pieceId: 'p1' }, { payment_status: 'unpaid' });
  await deliver('checkout.session.completed', s);
  await deliver('checkout.session.async_payment_succeeded', { ...s, payment_status: 'paid' });
  assert.equal(await pieceStatus(), 'sold');
  assert.equal(meta('pi_a').original_sale, 'won');
});

// --------------------------------------------------------------- isolation

test('another installation’s payments never touch this site, even naming this piece', async () => {
  const foreign = { install: 'in_othersite9', install_env: 'development' };
  const r1 = await deliver('checkout.session.completed', paid('cs_f1', 'pi_f1', { ...foreign, kind: 'original', pieceId: 'p1' }));
  assert.equal(r1.body.ignored, 'not a checkout from this site');
  // A foreign print order used to fall through to original-sale handling.
  const r2 = await deliver('checkout.session.completed', paid('cs_f2', 'pi_f2', { site: 'someone-else.test', kind: 'print', pieceId: 'p1' }));
  assert.equal(r2.body.ignored, 'not a checkout from this site');
  // A preview deployment's test checkout isn't production's either.
  const r3 = await deliver('checkout.session.completed', paid('cs_f3', 'pi_f3', { install: 'in_testsite01', install_env: 'preview', kind: 'original', pieceId: 'p1' }));
  assert.equal(r3.body.ignored, 'not a checkout from this site');
  assert.equal(await pieceStatus(), 'available');
  assert.equal(stripe.state.refunds.length, 0);
});

test('an original bought before tagging (or by a Payment Link) still counts when it names a piece here', async () => {
  // Review 2026-12-05: a piece id alone isn't proof on a shared Stripe
  // account; the checkout must have started on this site (its return address).
  const { canonicalOrigin } = await import('../api/_origin.js');
  await deliver('checkout.session.completed', paid('cs_old', 'pi_old', { kind: 'original', pieceId: 'p1' }, { success_url: `${canonicalOrigin()}/?purchase=success` }));
  assert.equal(await pieceStatus(), 'sold');
  const other = await deliver('checkout.session.completed', paid('cs_x', 'pi_x', { kind: 'original', pieceId: 'not-here' }));
  assert.equal(other.body.matched, false);
});

test('new checkouts are tagged with this installation, on the session and the payment', async () => {
  const r = await call(checkout, { body: { pieceId: 'p1' }, headers: { host: 'evil.example', origin: 'https://evil.example', 'x-forwarded-host': 'evil.example' } });
  assert.equal(r.code, 200, JSON.stringify(r.body));
  const args = stripe.calls.find((c) => c[0] === 'sessions.create')[1];
  assert.equal(args.metadata.install, 'in_testsite01');
  assert.equal(args.payment_intent_data.metadata.install, 'in_testsite01');
  // Forged Origin/Host headers can't steer the buyer after paying.
  assert.match(args.success_url, /^https:\/\/www\.example\.test\//);
  assert.match(args.cancel_url, /^https:\/\/www\.example\.test\//);
});

// ------------------------------------------------------------------- gifts

function gift(pi, amount, md = {}, charge = {}) {
  stripe.state.pis[pi] = {
    id: pi, amount, status: 'succeeded', created: 1,
    metadata: { kind: 'gift', ...TAGS, gift_code: `CC-AAAA-BBBB-${pi.slice(-4).toUpperCase().replace(/[^2-9A-HJKMNP-Z]/g, 'C')}`, ...md },
    latest_charge: { amount_refunded: 0, disputed: false, ...charge },
  };
  return stripe.state.pis[pi].metadata.gift_code;
}
const client = () => new Stripe('sk_test_fake');

test('two redemptions at once can’t spend more than the balance', async () => {
  const code = gift('pi_g1aa', 5000);
  raceNextPuts(2);
  const out = await Promise.allSettled([
    redeem(client(), code, 3000, 'first', 'req-aaaaaaaa'),
    redeem(client(), code, 3000, 'second', 'req-bbbbbbbb'),
  ]);
  assert.equal(out.filter((r) => r.status === 'fulfilled').length, 1, 'only one fits');
  assert.match(out.find((r) => r.status === 'rejected').reason.message, /more than the remaining balance/);
  const cert = await findByCode(client(), code);
  assert.equal(cert.redeemedCents, 3000);
  assert.equal(cert.balanceCents, 2000);
});

test('a retried redemption is recorded once', async () => {
  const code = gift('pi_g2aa', 5000);
  await redeem(client(), code, 1000, 'gift shop', 'req-cccccccc');
  const again = await redeem(client(), code, 1000, 'gift shop', 'req-cccccccc');
  assert.equal(again.duplicate, true);
  assert.equal((await findByCode(client(), code)).balanceCents, 4000);
});

test('refunds shrink the balance and disputes block redeeming', async () => {
  const code = gift('pi_g3aa', 5000, {}, { amount_refunded: 2000 });
  await redeem(client(), code, 2500, '', 'req-dddddddd');
  await assert.rejects(redeem(client(), code, 600, '', 'req-eeeeeeee'), /more than the remaining balance/);
  const disputed = gift('pi_g4aa', 5000, {}, { disputed: true });
  await assert.rejects(redeem(client(), disputed, 100, '', 'req-ffffffff'), /disputed/);
});

test('a certificate redeemed before the ledger keeps its balance, and stamping can’t reset it', async () => {
  const code = gift('pi_g5aa', 5000, { gift_redeemed: '1500' });
  assert.equal((await findByCode(client(), code)).balanceCents, 3500);
  await redeem(client(), code, 500, '', 'req-gggggggg');
  assert.equal((await findByCode(client(), code)).balanceCents, 3000);
});

test('another installation’s gift code is not found here', async () => {
  const code = gift('pi_g6aa', 5000, { install: 'in_othersite9' });
  assert.equal(await findByCode(client(), code), null);
  await assert.rejects(redeem(client(), code, 100, '', 'req-hhhhhhhh'), /No gift certificate/);
});

test('a gift sale is announced once when the webhook and the success page race', async () => {
  const s = paid('cs_gift', 'pi_gift', { ...TAGS, kind: 'gift', to: 'Sam' });
  raceNextPuts(2);
  await Promise.all([stampGift(client(), 'cs_gift'), stampGift(client(), 'cs_gift')]);
  assert.equal(mail.filter((m) => /Gift certificate sold/.test(JSON.stringify(m))).length, 1);
  assert.ok(s.payment_intent.metadata.gift_code);
  assert.equal(s.payment_intent.metadata.gift_redeemed, undefined, 'stamping writes no balance');
});

// ---------------------------------------------------------- reconciliation

test('the daily sweep finishes a paid sale whose webhook never arrived, once', async () => {
  paid('cs_lost', 'pi_lost', { ...TAGS, kind: 'original', pieceId: 'p1' });
  const first = await sweepSales(client());
  assert.equal(first.finished, 1);
  assert.equal(await pieceStatus(), 'sold');
  const second = await sweepSales(client());
  assert.equal(second.finished, 0, 'already handled: only read');
  assert.equal(mail.filter((m) => /Original sold/.test(JSON.stringify(m))).length, 1);
  assert.equal(stripe.state.refunds.length, 0);
});

test('only one of two racing requests may start a one-time job', async () => {
  raceNextPuts(2);
  const got = await Promise.all([beginOnce('print-cs_x'), beginOnce('print-cs_x')]);
  // The winner gets its own lease token (fenced leases, review 2026-12-05).
  assert.equal(got.filter((g) => g === false).length, 1, 'one refused');
  assert.equal(got.filter((g) => typeof g === 'string' && g.length >= 16).length, 1, 'one holds a token');
});

test('a gift sold under the site’s old domain still works after a move (PREVIOUS_SITE_DOMAINS)', async () => {
  const code = gift('pi_g7aa', 5000, { install: undefined, install_env: undefined, site: 'old-name.test' });
  delete stripe.state.pis.pi_g7aa.metadata.install;
  delete stripe.state.pis.pi_g7aa.metadata.install_env;
  assert.equal(await findByCode(client(), code), null, 'unknown domain: not ours');
  process.env.PREVIOUS_SITE_DOMAINS = 'old-name.test';
  try {
    const cert = await findByCode(client(), code);
    assert.equal(cert.balanceCents, 5000);
    assert.equal(stripe.state.pis.pi_g7aa.metadata.install, 'in_testsite01', 'and it is tagged with this installation from now on');
  } finally { delete process.env.PREVIOUS_SITE_DOMAINS; }
});
