// Helpers: a sign-in for someone the owner hires to add and edit their work.
// Everything here tries to do something a helper must not be able to do.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'test-pw';
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
const blob = await import('./fake-blob.mjs');
const M = await import('../api/_manifest.js');
const H = await import('../api/_helpers.js');
const { call } = await import('./helpers.mjs');
const { default: save } = await import('../api/save.js');
const { default: studio } = await import('../api/studio.js');
const { default: verify } = await import('../api/verify.js');
const { default: upload } = await import('../api/upload.js');
const { default: gift } = await import('../api/gift.js');

const owned = {
  id: 'p1', url: 'https://x.test/a.jpg', title: 'Fox', price: '308', status: 'available',
  buyUrl: 'https://buy.stripe.com/real', stripePriceId: 'price_real', hasMaster: true, masterW: 4000, masterH: 3000,
  prints: ['canvas-12x16'], download: true, printCrops: {},
};

async function addHelper(prices = false) {
  const r = await call(studio, { body: { action: 'helper-add', name: 'Sam', prices } });
  assert.equal(r.code, 200, JSON.stringify(r.body));
  return r.body.key;
}
const as = (key) => ({ 'x-admin-password': key });
async function current() { return (await M.readManifestForWrite()).manifest; }
async function helperSave(key, change) {
  const cur = await current();
  const body = change({ ...cur, paintings: cur.paintings.map((p) => ({ ...p })), baseRev: cur.rev });
  return call(save, { body, headers: as(key) });
}

beforeEach(async () => {
  blob.reset();
  H.forgetHelperCache();
  await M.writeManifest({ ...M.EMPTY_MANIFEST, paintings: [owned], rev: 0 });
});

test('the owner adds a helper and sees the key once; the list never shows it', async () => {
  const key = await addHelper();
  assert.match(key, /^h1\.[a-z0-9]{8}\.[A-Za-z0-9_-]{43}$/);
  const list = await call(studio, { body: { action: 'helpers' } });
  assert.equal(list.body.helpers.length, 1);
  assert.equal(list.body.helpers[0].name, 'Sam');
  assert.doesNotMatch(JSON.stringify(list.body), new RegExp(key.split('.')[2]));
  assert.doesNotMatch(JSON.stringify(list.body), /hash/);
});

test('a helper signs in as a helper; a wrong or made-up key does not', async () => {
  const key = await addHelper();
  const ok = await call(verify, { headers: as(key) });
  assert.equal(ok.code, 200);
  assert.deepEqual({ role: ok.body.role, name: ok.body.name, prices: ok.body.prices }, { role: 'helper', name: 'Sam', prices: false });
  const forged = key.slice(0, -4) + (key.endsWith('AAAA') ? 'BBBB' : 'AAAA');
  assert.equal((await call(verify, { headers: as(forged) })).code, 401);
  assert.equal((await call(verify, { headers: as('h1.aaaaaaaa.' + 'A'.repeat(43)) })).code, 401);
});

test('a helper can add and edit pieces, and the save is logged', async () => {
  const key = await addHelper();
  const r = await helperSave(key, (m) => ({
    ...m,
    paintings: [{ id: 'p2', url: 'https://x.test/b.jpg', title: 'Owl', price: '999', status: 'available' }, { ...m.paintings[0], title: 'Red Fox', story: 'A fox.' }],
  }));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  const after = await current();
  assert.equal(after.paintings.find((p) => p.id === 'p1').title, 'Red Fox');
  assert.equal(after.paintings.find((p) => p.id === 'p2').price, '', 'a new piece waits for the owner to price it');
  const log = (await call(studio, { body: { action: 'helpers' } })).body.log;
  assert.match(log[0].what, /added 1 piece, edited 1/);
  assert.equal(log[0].who, 'Sam');
});

test('a helper can’t change prices, payment links, prints or downloads', async () => {
  const key = await addHelper();
  const r = await helperSave(key, (m) => ({
    ...m,
    paintings: [{ ...m.paintings[0], price: '1', buyUrl: 'https://evil.test/pay', stripePriceId: 'price_evil', prints: [], download: false, hasMaster: false }],
  }));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  const p = (await current()).paintings[0];
  assert.equal(p.price, '308');
  assert.equal(p.buyUrl, 'https://buy.stripe.com/real');
  assert.equal(p.stripePriceId, 'price_real');
  assert.deepEqual(p.prints, ['canvas-12x16']);
  assert.equal(p.download, true);
  assert.equal(p.hasMaster, true);
});

test('a helper the owner trusts with prices can change them, but still not payment links', async () => {
  const key = await addHelper(true);
  await helperSave(key, (m) => ({ ...m, paintings: [{ ...m.paintings[0], price: '350', buyUrl: 'https://evil.test/pay' }] }));
  const p = (await current()).paintings[0];
  assert.equal(p.price, '350');
  assert.equal(p.buyUrl, 'https://buy.stripe.com/real');
});

test('a helper can’t delete a piece, and nothing is saved when they try', async () => {
  const key = await addHelper();
  const r = await helperSave(key, (m) => ({ ...m, paintings: [], galleries: { ...m.galleries, featured: ['https://x.test/new.jpg'] } }));
  assert.equal(r.code, 403);
  assert.match(r.body.error, /can’t delete/);
  const after = await current();
  assert.equal(after.paintings.length, 1);
  assert.equal(after.galleries.featured.length, 0);
});

test('a helper’s slideshow button can only link within the site', async () => {
  const key = await addHelper();
  await helperSave(key, (m) => ({ ...m, projects: [
    { id: 's1', url: 'https://x.test/s.jpg', title: 'A', ctaUrl: 'https://evil.test' },
    { id: 's2', url: 'https://x.test/t.jpg', title: 'B', ctaUrl: '#inquire' },
  ] }));
  const slides = (await current()).projects;
  assert.equal(slides[0].ctaUrl, '');
  assert.equal(slides[1].ctaUrl, '#inquire');
});

test('a helper can’t reach money, records, settings, other helpers, gift cards or hi-res scans', async () => {
  const key = await addHelper();
  for (const action of ['finance', 'ops', 'connections', 'connection-save', 'vault-save', 'agent', 'budget', 'piece-economics', 'receipt-get', 'setup-status', 'helpers', 'helper-add', 'helper-remove', 'agent-instructions-save']) {
    const r = await call(studio, { body: { action, id: 'x', name: 'Mallory' }, headers: as(key) });
    assert.equal(r.code, 401, `${action} answered ${r.code}`);
  }
  assert.equal((await call(save, { body: { action: 'set-prices', prices: [{ id: 'p1', price: 1 }] }, headers: as(key) })).code, 401);
  assert.equal((await call(gift, { body: { action: 'lookup', code: 'X' }, headers: as(key) })).code, 401);
  assert.equal((await call(upload, { body: { action: 'master-get', pieceId: 'p1' }, headers: as(key) })).code, 403);
  assert.equal((await call(upload, { body: { type: 'blob.generate-presigned-url', payload: {} }, headers: as(key) })).code, 403);
});

test('a helper can upload an ordinary photo', async () => {
  const key = await addHelper();
  // A real (tiny) PNG: uploads are decoded, not just sniffed (PR 6).
  const { default: sharp } = await import('sharp');
  const png = 'data:image/png;base64,' + (await sharp({ create: { width: 4, height: 4, channels: 3, background: '#000' } }).png().toBuffer()).toString('base64');
  const r = await call(upload, { body: { dataUrl: png, folder: 'paintings' }, headers: as(key) });
  assert.equal(r.code, 200, JSON.stringify(r.body));
});

test('removing a helper stops their key', async () => {
  const key = await addHelper();
  const id = key.split('.')[1];
  assert.equal((await call(verify, { headers: as(key) })).code, 200);
  await call(studio, { body: { action: 'helper-remove', id } });
  assert.equal((await call(verify, { headers: as(key) })).code, 401);
  assert.equal((await helperSave(key, (m) => m)).code, 401);
});

test('the owner can switch a helper’s price permission off again', async () => {
  const key = await addHelper(true);
  const id = key.split('.')[1];
  await call(studio, { body: { action: 'helper-update', id, prices: false } });
  await helperSave(key, (m) => ({ ...m, paintings: [{ ...m.paintings[0], price: '5' }] }));
  assert.equal((await current()).paintings[0].price, '308');
});
