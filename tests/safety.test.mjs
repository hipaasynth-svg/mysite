// The checks that keep the site from overwriting itself: revision-locked
// saves, conditional writes, and failed reads that refuse instead of wiping.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'test-pw';
const blob = await import('./fake-blob.mjs');
const M = await import('../api/_manifest.js');
const { default: save } = await import('../api/save.js');
const { default: gallery } = await import('../api/gallery.js');
const { call } = await import('./helpers.mjs');

const piece = (id, extra = {}) => ({ id, url: `https://x.test/${id}.jpg`, title: id, price: '100', status: 'available', ...extra });
beforeEach(() => blob.reset());

test('a brand-new site reads as empty, revision 0, and its first save is revision 1', async () => {
  const cur = await M.readManifestForWrite();
  assert.equal(cur.manifest.rev, 0);
  assert.deepEqual(cur.manifest.paintings, []);
  const r = await call(save, { body: { baseRev: 0, paintings: [piece('a')] } });
  assert.equal(r.code, 200);
  assert.equal(r.body.rev, 1);
  assert.equal((await M.readManifestExact()).paintings.length, 1);
});

test('a save without a revision (an out-of-date admin page) is refused', async () => {
  const r = await call(save, { body: { paintings: [] } });
  assert.equal(r.code, 409);
  assert.equal(r.body.reload, true);
});

test('a save from a page loaded before a sale cannot flip the piece back to Available', async () => {
  await call(save, { body: { baseRev: 0, paintings: [piece('a')] } }); // rev 1
  // The Stripe webhook marks it sold (rev 2) while the admin page sits on rev 1.
  await M.updateManifest((m) => ({ ...m, paintings: m.paintings.map((p) => ({ ...p, status: 'sold' })) }));
  const r = await call(save, { body: { baseRev: 1, paintings: [piece('a')] } });
  assert.equal(r.code, 409);
  assert.equal((await M.readManifestExact()).paintings[0].status, 'sold');
});

test('two devices: the second save is refused, the first one stands', async () => {
  await call(save, { body: { baseRev: 0, paintings: [piece('a')] } });
  const phone = await call(save, { body: { baseRev: 1, paintings: [piece('a'), piece('b')] } });
  const laptop = await call(save, { body: { baseRev: 1, paintings: [] } });
  assert.equal(phone.code, 200);
  assert.equal(laptop.code, 409);
  assert.equal((await M.readManifestExact()).paintings.length, 2);
});

test('two saves landing in the same instant: the conditional write stops the loser', async () => {
  await call(save, { body: { baseRev: 0, paintings: [piece('a')] } });
  blob.faults.putConflicts = 1;
  const r = await call(save, { body: { baseRev: 1, paintings: [] } });
  assert.equal(r.code, 409);
  assert.equal((await M.readManifestExact()).paintings.length, 1);
});

test('when the listings can’t be read, Save refuses instead of wiping the site', async () => {
  await call(save, { body: { baseRev: 0, paintings: [piece('a')] } });
  blob.faults.headErrors = 1;
  const r = await call(save, { body: { baseRev: 1, paintings: [] } });
  assert.equal(r.code, 503);
  assert.equal((await M.readManifestExact()).paintings.length, 1);
});

test('the admin load reports a failed read as an error, never as an empty site', async () => {
  await call(save, { body: { baseRev: 0, paintings: [piece('a')] } });
  blob.faults.headErrors = 1;
  const r = await call(gallery, { method: 'GET' });
  assert.equal(r.code, 503);
  const ok = await call(gallery, { method: 'GET' });
  assert.equal(ok.code, 200);
  assert.equal(ok.body.rev, 1);
});

test('marking a sale retries through a concurrent save instead of losing it', async () => {
  await call(save, { body: { baseRev: 0, paintings: [piece('a')] } });
  blob.faults.putConflicts = 2;
  const rev = await M.updateManifest((m) => ({ ...m, paintings: m.paintings.map((p) => ({ ...p, status: 'sold' })) }));
  assert.equal(rev, 2);
  assert.equal((await M.readManifestExact()).paintings[0].status, 'sold');
});

test('set-prices changes only prices, and is refused on a failed read', async () => {
  await call(save, { body: { baseRev: 0, paintings: [piece('a'), piece('b')] } });
  const r = await call(save, { body: { action: 'set-prices', prices: [{ id: 'a', price: 250 }] } });
  assert.equal(r.code, 200);
  const m = await M.readManifestExact();
  assert.deepEqual(m.paintings.map((p) => p.price), ['250', '100']);
  blob.faults.headErrors = 1;
  const bad = await call(save, { body: { action: 'set-prices', prices: [{ id: 'a', price: 300 }] } });
  assert.equal(bad.code, 503);
});
