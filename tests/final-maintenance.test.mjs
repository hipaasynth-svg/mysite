import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'final-review-test-password';
process.env.STUDIO_DATA_KEY = 'final-review-test-key-' + 'x'.repeat(32);
const { call } = await import('./helpers.mjs');
const blob = await import('./fake-blob.mjs');
const stripe = await import('./fake-stripe.mjs');
const { default: checkout } = await import('../api/checkout.js');
const { default: gift } = await import('../api/gift.js');
const { default: save } = await import('../api/save.js');
const { default: upload } = await import('../api/upload.js');
const { default: subscribe } = await import('../api/subscribe.js');
const { default: studio } = await import('../api/studio.js');
const { handler: webhook } = await import('../api/webhook.js');

test('restore maintenance blocks checkout, gift, webhook, cron and admin mutation routes before side effects', async () => {
  blob.reset(); stripe.reset();
  process.env.RESTORE_MAINTENANCE = '1';
  try {
    for (const [handler, args] of [
      [checkout, { body: { pieceId: 'p1' } }],
      [checkout, { method: 'GET', query: { download: 'cs_test_fake' } }],
      [checkout, { method: 'GET', query: { buy: 'p1' } }],
      [gift, { body: { action: 'redeem' } }],
      [gift, { method: 'GET', query: { session_id: 'cs_test_fake' } }],
      [save, {}], [upload, {}], [subscribe, {}], [webhook, {}],
      [studio, { method: 'GET', query: { digest: '1' } }],
      [studio, { body: { action: 'vault-save' } }],
      [studio, { body: { action: 'connection-save' } }],
    ]) {
      const r = await call(handler, args);
      assert.equal(r.code, 503);
      assert.match(r.body.error, /recovery/);
    }
    assert.equal(blob.store.size, 0);
    assert.equal(stripe.calls.length, 0);
  } finally { delete process.env.RESTORE_MAINTENANCE; }
});
