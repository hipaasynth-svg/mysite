// PR 4: a preview copy of the site (VERCEL_ENV=preview) can't touch real
// money, customers or the print lab.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'correct-horse-battery-staple';
process.env.STUDIO_DATA_KEY = 'k'.repeat(48);
process.env.INSTALLATION_ID = 'in_testsite01';
const blob = await import('./fake-blob.mjs');
const stripe = await import('./fake-stripe.mjs');
const S = await import('../api/_settings.js');
const E = await import('../api/_email.js');
const { fulfillPrint } = await import('../api/_prints.js');
const { installTags, forgetInstallationId } = await import('../api/_install.js');
const { loadConfig } = await import('../api/_config.js');
const Stripe = (await import('stripe')).default;

let sent = [];
beforeEach(() => {
  blob.reset(); stripe.reset(); sent = []; S.forgetSettingsCache(); forgetInstallationId();
  globalThis.__testFetch = async (url, init = {}) => { sent.push([String(url), init.method || 'GET', String(init.body || '')]); return new Response('{"result":{"id":1}}', { status: 200 }); };
});
afterEach(() => { delete process.env.VERCEL_ENV; delete process.env.STRIPE_SECRET_KEY; delete process.env.PRINTFUL_API_KEY; });

test('a preview never uses a LIVE Stripe key (a real charge it could never fulfil)', async () => {
  process.env.VERCEL_ENV = 'preview';
  process.env.STRIPE_SECRET_KEY = 'sk_live_realmoney';
  assert.equal(await S.getSetting('STRIPE_SECRET_KEY'), '');
  process.env.STRIPE_SECRET_KEY = 'rk_live_realmoney';
  assert.equal(await S.getSetting('STRIPE_SECRET_KEY'), '');
  process.env.STRIPE_SECRET_KEY = 'sk_test_fine';
  assert.equal(await S.getSetting('STRIPE_SECRET_KEY'), 'sk_test_fine', 'test keys work on previews');
  process.env.VERCEL_ENV = 'production';
  process.env.STRIPE_SECRET_KEY = 'sk_live_realmoney';
  assert.equal(await S.getSetting('STRIPE_SECRET_KEY'), 'sk_live_realmoney', 'production unchanged');
});

test('a preview never places a Printful order and never writes a print file', async () => {
  process.env.VERCEL_ENV = 'preview';
  process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
  process.env.PRINTFUL_API_KEY = 'pf';
  const tags = await installTags();
  await blob.put('masters/p1/' + 'a'.repeat(64) + '.jpg', Buffer.from('x'), { access: 'public' });
  stripe.state.sessions.cs_p = {
    id: 'cs_p', payment_status: 'paid', amount_total: 2900, metadata: { ...tags, kind: 'print', pieceId: 'p1', printId: 'poster-12x16' },
    shipping_details: { name: 'B', address: { line1: '1', city: 'X', state: 'CA', country: 'US', postal_code: '9' } },
    payment_intent: { id: 'pi_p', status: 'succeeded', metadata: {} },
  };
  const before = blob.ops.put;
  const r = await fulfillPrint(new Stripe('sk_test_fake'), 'cs_p', loadConfig());
  assert.match(String(r.skipped), /preview/);
  assert.equal(sent.filter(([u, m]) => u.includes('printful') && m === 'POST').length, 0);
  assert.equal(blob.ops.put - before, 2, 'only the lease start and finish, no print file');
});

test('a preview never adds a real person to the mailing list, and its notices say [Preview]', async () => {
  process.env.VERCEL_ENV = 'preview';
  assert.deepEqual(await E.addToList('person@example.com'), { listed: false, provider: 'preview' });
  await E.sendToStudio('New inquiry', { a: 1 });
  const mail = sent.find(([u]) => u.includes('formsubmit'));
  assert.ok(mail && /\[Preview\] New inquiry/.test(mail[2]));
});
