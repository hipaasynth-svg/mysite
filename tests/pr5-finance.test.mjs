// PR 5: financial accuracy (finding M1).
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'correct-horse-battery-staple';
process.env.STUDIO_DATA_KEY = 'k'.repeat(48);
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
process.env.INSTALLATION_ID = 'in_testsite01';
const blob = await import('./fake-blob.mjs');
const stripe = await import('./fake-stripe.mjs');
const { forgetInstallationId } = await import('../api/_install.js');
const { yearBounds } = await import('../api/_studio-ops.js');
const { call } = await import('./helpers.mjs');
const { default: studio } = await import('../api/studio.js');

beforeEach(() => { blob.reset(); stripe.reset(); forgetInstallationId(); });
afterEach(() => { delete process.env.TIME_ZONE; });
const sale = (id, md, at = Date.parse('2026-06-01T12:00:00Z')) => {
  stripe.state.sessions[id] = {
    id, status: 'complete', payment_status: 'paid', created: Math.floor(at / 1000), metadata: md,
    amount_subtotal: 10000, amount_total: 10000, total_details: {}, customer_details: { email: 'b@x.test' },
    payment_intent: { id: `pi_${id}`, latest_charge: { amount_refunded: 0, disputed: false, balance_transaction: { fee: 320, net: 9680 } } },
  };
};
const year = async (y = 2026) => (await call(studio, { body: { action: 'finance', year: y } })).body;

test('another site’s sales on a shared Stripe account are not counted as this site’s income', async () => {
  sale('cs_mine', { install: 'in_testsite01', install_env: 'development', kind: 'original', pieceId: 'p1' });
  sale('cs_other', { install: 'in_someoneelse', install_env: 'production', kind: 'original', pieceId: 'p1' });
  sale('cs_oldsite', { site: 'another-shop.example', kind: 'print' });
  const r = await year();
  assert.deepEqual(r.sales.map((s) => s.id), ['cs_mine']);
  assert.equal(r.skippedOtherSites, 2);
});

test('the year starts at midnight in the owner’s time zone, not a fixed offset', () => {
  process.env.TIME_ZONE = 'America/Los_Angeles';
  assert.equal(new Date(yearBounds(2026).start * 1000).toISOString(), '2026-01-01T08:00:00.000Z');
  process.env.TIME_ZONE = 'Australia/Sydney'; // summer time on 1 January
  assert.equal(new Date(yearBounds(2026).start * 1000).toISOString(), '2025-12-31T13:00:00.000Z');
  delete process.env.TIME_ZONE; // default: the studio's Central time, as before
  assert.equal(new Date(yearBounds(2026).start * 1000).toISOString(), '2026-01-01T06:00:00.000Z');
});

test('a sale at 11 pm on 31 December local time counts in that year', async () => {
  process.env.TIME_ZONE = 'America/Los_Angeles';
  sale('cs_nye', { install: 'in_testsite01', install_env: 'development', kind: 'original' }, Date.parse('2027-01-01T07:00:00Z')); // 11 pm PST, 31 Dec 2026
  assert.deepEqual((await year(2026)).sales.map((s) => s.id), ['cs_nye']);
});

test('an untagged payment with no sign it came from this site is listed, never counted as income', async () => {
  const { canonicalOrigin } = await import('../api/_origin.js');
  sale('cs_untagged_here', { kind: 'original', pieceId: 'p1' });
  stripe.state.sessions.cs_untagged_here.success_url = `${canonicalOrigin()}/?purchase=success`;
  sale('cs_untagged_elsewhere', { kind: 'original', pieceId: 'p1' });
  stripe.state.sessions.cs_untagged_elsewhere.success_url = 'https://another-shop.example/thanks';
  const r = await year();
  assert.deepEqual(r.sales.map((s) => s.id), ['cs_untagged_here']);
  assert.deepEqual(r.unverified.map((s) => s.id), ['cs_untagged_elsewhere']);
});
