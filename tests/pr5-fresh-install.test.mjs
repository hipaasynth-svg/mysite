// PR 5: a fresh installation, end to end, in Stripe TEST mode, against empty
// storage, using only what docs/INSTALL.md tells a new owner to set. Every
// step goes through the real route handlers. (Stripe, Printful and email are
// the test fakes: nothing real is charged or sent.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'a-long-new-owner-password';
process.env.STUDIO_DATA_KEY = 'fresh-install-data-key-' + 'q'.repeat(24);
process.env.CRON_SECRET = 'fresh-install-cron-secret';
process.env.STRIPE_SECRET_KEY = 'sk_test_fresh';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
const blob = await import('./fake-blob.mjs');
const stripe = await import('./fake-stripe.mjs');
const M = await import('../api/_manifest.js');
const { codeFor, windowOf } = await import('../api/_totp.js');
const { call } = await import('./helpers.mjs');
const { default: verify } = await import('../api/verify.js');
const { default: save } = await import('../api/save.js');
const { default: checkout } = await import('../api/checkout.js');
const { default: studio } = await import('../api/studio.js');
const { handler: webhook } = await import('../api/webhook.js');

test('fresh install: sign in, set up two-step, list a painting, sell it in test mode, daily job, backup', async () => {
  blob.reset(); stripe.reset();
  const mail = [];
  globalThis.__testFetch = async (url, init) => { mail.push(JSON.parse(String((init && init.body) || '{}'))); return new Response('{}', { status: 200 }); };
  assert.equal(blob.store.size, 0, 'storage starts empty');
  const ip = { 'x-forwarded-for': '203.0.113.40', 'x-admin-password': undefined };

  // 1. First sign-in: password only, then two-step setup (code emailed).
  const first = await call(verify, { body: { password: process.env.ADMIN_PASSWORD }, headers: ip });
  assert.equal(first.body.role, 'enroll', JSON.stringify(first.body));
  const h = { ...ip, 'x-admin-session': first.body.token };
  const start = await call(verify, { body: { action: 'enroll-start' }, headers: h });
  const setupCode = mail.find((m) => m.Setup_code).Setup_code;
  const done = await call(verify, { body: { action: 'enroll-finish', setupCode, code: codeFor(start.body.secret, windowOf()) }, headers: h });
  assert.equal(done.code, 200, JSON.stringify(done.body));
  const owner = await call(verify, { body: { password: process.env.ADMIN_PASSWORD, code: codeFor(start.body.secret, windowOf() + 1) }, headers: ip });
  assert.equal(owner.body.role, 'owner', JSON.stringify(owner.body));
  const session = { ...ip, 'x-admin-session': owner.body.token };

  // 2. The setup checklist knows what's done.
  const status = await call(studio, { body: { action: 'setup-status' }, headers: session });
  assert.equal(status.code, 200);

  // 3. List the first painting on an empty site.
  const empty = (await M.readManifestForWrite()).manifest;
  const saved = await call(save, { body: { ...empty, paintings: [{ id: 'first', url: 'https://x.public.blob.vercel-storage.com/first.jpg', title: 'First Light', price: '400', status: 'available' }], baseRev: empty.rev }, headers: session });
  assert.equal(saved.code, 200, JSON.stringify(saved.body));

  // 4. A buyer checks out (Stripe test mode) and pays.
  const co = await call(checkout, { body: { pieceId: 'first' }, headers: { host: 'example.test' } });
  assert.equal(co.code, 200, JSON.stringify(co.body));
  const created = stripe.calls.find((c) => c[0] === 'sessions.create')[1];
  stripe.state.sessions.cs_first = {
    id: 'cs_first', status: 'complete', payment_status: 'paid', amount_total: 40000, amount_subtotal: 40000, total_details: {},
    customer_details: { email: 'buyer@x.test', name: 'Buyer' }, created: Math.floor(Date.now() / 1000), metadata: created.metadata,
    payment_intent: { id: 'pi_first', amount: 40000, status: 'succeeded', metadata: {}, created: 1 },
  };
  const res = { code: 0, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await webhook({ method: 'POST', headers: { 'stripe-signature': 'ok' }, body: Buffer.from(JSON.stringify({ type: 'checkout.session.completed', data: { object: { ...stripe.state.sessions.cs_first, payment_intent: 'pi_first' } } })) }, res);
  assert.equal(res.code, 200, JSON.stringify(res.body));
  assert.equal((await M.readManifestForWrite()).manifest.paintings[0].status, 'sold');

  // 5. The daily job runs with CRON_SECRET (and refuses without it).
  assert.equal((await call(studio, { method: 'GET', query: { digest: '1' }, headers: { authorization: 'Bearer wrong' } })).code, 401);
  const cron = await call(studio, { method: 'GET', query: { digest: '1' }, headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
  assert.equal(cron.code, 200, JSON.stringify(cron.body));

  // 6. A backup can be made.
  const idx = await call(studio, { body: { action: 'backup-index' }, headers: session });
  assert.ok(idx.body.files.length >= 3, JSON.stringify(idx.body));
});
