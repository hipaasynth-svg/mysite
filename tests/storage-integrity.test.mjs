// Storage integrity under concurrency (commercial-readiness PR 1). Every race
// here is lined up deterministically with a barrier in the storage fake
// (tests/fake-blob.mjs → hooks.beforePut), not with sleeps: both writers have
// read the same version before either writes.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'correct-horse-battery-staple';
process.env.STUDIO_DATA_KEY = 'k'.repeat(48);
const blob = await import('./fake-blob.mjs');
const M = await import('../api/_manifest.js');
const ops = await import('../api/_studio-ops.js');
const S = await import('../api/_settings.js');
const H = await import('../api/_helpers.js');
const { call } = await import('./helpers.mjs');
const { default: studio } = await import('../api/studio.js');

beforeEach(() => {
  blob.reset();
  H.forgetHelperCache();
  globalThis.__testFetch = null;
});

/** Pause the first `n` puts until all n have arrived, then let them race. */
function raceNextPuts(n) {
  const b = blob.barrier(n);
  let seen = 0;
  blob.hooks.beforePut = async () => { if (seen < n) { seen += 1; await b.wait(); } };
}
const settle = (ps) => Promise.allSettled(ps);

// ------------------------------------------------------------- manifest

test('two first-ever saves of the listings can’t overwrite each other', async () => {
  const a = await M.readManifestForWrite();
  const b = await M.readManifestForWrite();
  assert.equal(a.etag, null, 'nothing saved yet');
  raceNextPuts(2);
  const out = await settle([
    M.writeManifest({ ...a.manifest, paintings: [{ id: 'A', title: 'From device A' }] }, { etag: a.etag }),
    M.writeManifest({ ...b.manifest, paintings: [{ id: 'B', title: 'From device B' }] }, { etag: b.etag }),
  ]);
  assert.equal(out.filter((r) => r.status === 'fulfilled').length, 1, 'exactly one first save lands');
  const loser = out.find((r) => r.status === 'rejected');
  assert.equal(loser.reason.conflict, true, 'the other is told to reload, not silently lost');
});

test('a stale cached copy can’t be written back over a newer one (a Sold mark survives)', async () => {
  await M.writeManifest({ ...M.EMPTY_MANIFEST, paintings: [{ id: 'A', title: 'Fox', status: 'available' }] });
  await M.updateManifest((m) => ({ ...m, paintings: m.paintings.map((p) => ({ ...p, status: 'sold' })) }));
  // The next read of the listings' URL gets the copy from before the sale.
  blob.faults.staleReads = 1;
  await M.updateManifest((m) => ({ ...m, paintings: [...m.paintings, { id: 'B', title: 'New piece', status: 'available' }] }));
  const now = (await M.readManifestForWrite()).manifest;
  assert.equal(now.paintings.find((p) => p.id === 'A').status, 'sold', 'the sale was not undone');
  assert.ok(now.paintings.some((p) => p.id === 'B'), 'and the new piece was still added');
});

test('a failed read is never mistaken for an empty store', async () => {
  await M.writeManifest({ ...M.EMPTY_MANIFEST, paintings: [{ id: 'A', title: 'Fox' }] });
  blob.faults.headErrors = 1;
  assert.equal(await M.readManifestForWrite(), null);
});

// ------------------------------------------------------- financial records

const expense = (id, amount = 10) => ({ id, date: '2026-12-01', amount, category: 'materials', what: id });

test('two devices saving the records at the same moment: one saves, the other gets a conflict, nothing is lost silently', async () => {
  const first = await ops.saveVault({ expenses: [expense('e1')] });
  raceNextPuts(2);
  const out = await settle([
    ops.saveVault({ ...first, expenses: [...first.expenses, expense('phone')] }),
    ops.saveVault({ ...first, expenses: [...first.expenses, expense('laptop')] }),
  ]);
  assert.equal(out.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(out.find((r) => r.status === 'rejected').reason.conflict, true);
  const saved = await ops.loadVault();
  assert.equal(saved.expenses.length, 2, 'the winner’s expense is there, and the loser was told');
});

test('the records API answers a conflict with 409 and the current copy to merge with', async () => {
  const first = await ops.saveVault({ expenses: [expense('e1')] });
  await ops.saveVault({ ...first, expenses: [...first.expenses, expense('other-device')] });
  const r = await call(studio, { body: { action: 'vault-save', vault: { ...first, expenses: [...first.expenses, expense('mine')] } } });
  assert.equal(r.code, 409);
  assert.equal(r.body.conflict, true);
  assert.ok(r.body.current && r.body.current.expenses.some((e) => e.id === 'other-device'), 'the latest copy comes back');
});

test('records beyond a list’s limit are refused out loud, never dropped', async () => {
  const many = Array.from({ length: 3001 }, (_, i) => expense(`e${i}`, 1));
  const saved = await ops.saveVault({ expenses: many });
  assert.equal(saved.expenses.length, 3001, '3,001 expenses are all kept');
  const before = await ops.loadVault();
  const tooMany = Array.from({ length: ops.VAULT_LIMITS.expenses + 1 }, (_, i) => expense(`x${i}`, 1));
  await assert.rejects(ops.saveVault({ ...before, expenses: tooMany }), (err) => err.tooLarge === true && /expenses/.test(err.message));
  assert.equal((await ops.loadVault()).expenses.length, 3001, 'and nothing already saved was touched');
});

// ---------------------------------------------------------------- settings

test('two settings changes at the same moment both stick', async () => {
  raceNextPuts(2);
  await Promise.all([
    S.saveSettings('ai', { AI_PROVIDER: 'claude' }),
    S.setInternal('lastDigest', 12345),
  ]);
  S.forgetSettingsCache();
  assert.equal(await S.getSetting('AI_PROVIDER'), 'claude');
  assert.equal(await S.getInternal('lastDigest'), 12345);
});

test('Zoho’s one-time code is exchanged once, even when the save has to retry', async () => {
  let exchanges = 0;
  globalThis.__testFetch = async (url) => {
    if (String(url).includes('/oauth/v2/token')) { exchanges += 1; return new Response(JSON.stringify({ refresh_token: 'rt_1' }), { status: 200 }); }
    return new Response('{}', { status: 200 });
  };
  await S.saveSettings('list', { ZOHO_CAMPAIGNS_CLIENT_ID: 'cid', ZOHO_CAMPAIGNS_CLIENT_SECRET: 'sec' });
  blob.faults.putConflicts = 2; // the next two conditional writes lose a race
  await S.saveSettings('list', { ZOHO_CAMPAIGNS_GRANT_CODE: '1000.abc' });
  assert.equal(exchanges, 1);
  S.forgetSettingsCache();
  assert.equal(await S.getSetting('ZOHO_CAMPAIGNS_REFRESH_TOKEN'), 'rt_1');
});

// ----------------------------------------------------------------- helpers

test('adding two helpers at the same moment keeps both', async () => {
  await H.listHelpers();
  raceNextPuts(2);
  await Promise.all([H.addHelper({ name: 'Sam' }), H.addHelper({ name: 'Alex' })]);
  H.forgetHelperCache();
  const names = (await H.listHelpers()).helpers.map((h) => h.name).sort();
  assert.deepEqual(names, ['Alex', 'Sam']);
});

test('two setup ticks at the same moment both stick', async () => {
  raceNextPuts(2);
  await Promise.all([ops.setupConfirm('email', true), ops.setupConfirm('test-purchase', true)]);
  S.forgetSettingsCache();
  const setup = await S.getInternal('setup');
  assert.ok(setup.email && setup['test-purchase'], JSON.stringify(setup));
});

test('a legacy file is moved under the data key without overwriting a newer copy', async () => {
  // Saved before STUDIO_DATA_KEY existed (locked with the admin password).
  const saved = process.env.STUDIO_DATA_KEY;
  delete process.env.STUDIO_DATA_KEY;
  await S.setInternal('legacy', 'old');
  process.env.STUDIO_DATA_KEY = saved;
  S.forgetSettingsCache();
  // Two first reads at once both try to move it; neither may clobber the other.
  raceNextPuts(2);
  await Promise.all([S.setInternal('a', 1), S.setInternal('b', 2)]);
  S.forgetSettingsCache();
  assert.equal(await S.getInternal('legacy'), 'old', 'the legacy value came across');
  assert.equal(await S.getInternal('a'), 1);
  assert.equal(await S.getInternal('b'), 2);
});
