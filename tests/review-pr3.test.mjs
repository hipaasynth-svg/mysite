// Independent review of PR 3 (2026-12-05): each defect reproduced first.
// "Another server instance" = the same modules with their in-memory state
// cleared (L.forgetLockoutCache / T.forgetTwoFactorCache): that is exactly
// what a fresh serverless instance has, while storage is shared.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'correct-horse-battery-staple';
process.env.STUDIO_DATA_KEY = 'k'.repeat(48);
const PW = process.env.ADMIN_PASSWORD;
const blob = await import('./fake-blob.mjs');
const L = await import('../api/_lockout.js');
const T = await import('../api/_twofactor.js');
const H = await import('../api/_helpers.js');
const S = await import('../api/_settings.js');
const ops = await import('../api/_studio-ops.js');
const { codeFor, windowOf } = await import('../api/_totp.js');
const { issueSession } = await import('../api/_session.js');
const { call } = await import('./helpers.mjs');
const { default: verify } = await import('../api/verify.js');
const { default: studio } = await import('../api/studio.js');

let mail = [];
beforeEach(() => {
  blob.reset(); L.forgetLockoutCache(); T.forgetTwoFactorCache(); H.forgetHelperCache(); S.forgetSettingsCache(); mail = [];
  globalThis.__testFetch = async (url, init) => { mail.push(JSON.parse(String((init && init.body) || '{}'))); return new Response('{}', { status: 200 }); };
});
const newInstance = () => { L.forgetLockoutCache(); T.forgetTwoFactorCache(); };
const signIn = (password, code, ip = '203.0.113.5') => call(verify, { body: { password, code }, headers: { 'x-forwarded-for': ip, 'x-admin-password': undefined } });
async function enrol(ip = '203.0.113.5') {
  const first = await signIn(PW, '', ip);
  const h = { 'x-forwarded-for': ip, 'x-admin-session': first.body.token };
  const start = await call(verify, { body: { action: 'enroll-start' }, headers: h });
  const emailed = mail.find((m) => m.Setup_code);
  const done = await call(verify, { body: { action: 'enroll-finish', setupCode: emailed.Setup_code, code: codeFor(start.body.secret, windowOf()) }, headers: h });
  assert.equal(done.code, 200, JSON.stringify(done.body));
  return { secret: start.body.secret };
}

// 1/2. Shared accounting across instances ------------------------------------
test('five wrong tries spread over five server instances still lock the address', async () => {
  for (let i = 0; i < 5; i++) { newInstance(); await signIn(`wrong-${i}-xxxxxxxxxxxx`, '', '198.51.100.20'); }
  newInstance();
  assert.equal((await signIn(PW, '', '198.51.100.20')).code, 429);
});
test('a spread-out attack across instances still pauses the site', async () => {
  for (let i = 0; i < 52; i++) { if (i % 3 === 0) newInstance(); await signIn(`atk-${i}-xxxxxxxxxxxx`, '', `198.18.2.${i}`); }
  newInstance();
  assert.equal((await signIn(PW, '', '192.0.2.200')).code, 429);
});
test('storage cost stays bounded under a large attack', async () => {
  const before = blob.ops.put;
  for (let a = 0; a < 1000; a++) { if (a % 50 === 0) newInstance(); await signIn(`w-${a}-xxxxxxxxxxxx`, '', `198.19.${Math.floor(a / 250)}.${a % 250}`); }
  const writes = blob.ops.put - before;
  assert.ok(writes <= L.SITE_MAX + 25, `${writes} writes for 1,000 wrong tries (bound: the site pause stops counting)`);
});

// 4. Storage failures don't switch protection off ---------------------------
// Second review (2026-12-05): instance memory is not distributed protection,
// so an outage now FAILS CLOSED (it used to keep counting per instance).
test('when the attempt records can’t be read, sign-in fails closed, and the owner is told', async () => {
  blob.faults.failGet = (p) => (p.includes('signin-attempts') ? 503 : 0);
  blob.faults.failHead = (p) => (p.includes('signin-attempts') ? Object.assign(new blob.BlobError('Service unavailable'), { status: 503 }) : null);
  const r = await signIn(PW, '', '198.51.100.30');
  assert.equal(r.code, 503, 'refused, even with the right password, from an unknown address');
  newInstance();
  assert.equal((await signIn(PW, '', '198.51.100.31')).code, 503, 'on every instance');
  assert.ok(mail.some((m) => /sign-in protection/i.test(JSON.stringify(m))), 'owner alerted');
  blob.faults.failGet = null; blob.faults.failHead = null;
  newInstance();
  assert.notEqual((await signIn(PW, '', '198.51.100.30')).code, 503, 'back once storage is');
});

test('a wrong try that can’t be recorded stops further tries on that instance', async () => {
  blob.faults.failHead = (p) => (p.includes('signin-attempts') ? Object.assign(new blob.BlobError('Service unavailable'), { status: 503 }) : null);
  await signIn('wrong-xxxxxxxxxxxxxxxx', '', '198.51.100.32');
  assert.equal((await signIn('wrong-yyyyyyyyyyyyyyy', '', '198.51.100.32')).code, 503);
  blob.faults.failHead = null;
});

// 5. Generic failures ---------------------------------------------------------
test('with two-step on, a wrong password and a wrong code get the same answer', async () => {
  await enrol('203.0.113.9');
  const wrongPw = await signIn('not-the-password-at-all', '123456', '203.0.113.9');
  const wrongCode = await signIn(PW, '000000', '203.0.113.9');
  assert.equal(wrongPw.code, wrongCode.code);
  assert.equal(wrongPw.body.error, wrongCode.body.error);
  const noCodeWrongPw = await signIn('not-the-password-at-all', '', '203.0.113.9');
  const noCodeRightPw = await signIn(PW, '', '203.0.113.9');
  assert.deepEqual(noCodeWrongPw.body, noCodeRightPw.body, 'an empty code reveals nothing about the password');
  assert.equal(noCodeRightPw.body.needCode, true);
});

// 6. Revocation across instances, including storage failures ----------------
test('“sign out everywhere” on one instance ends the session on another', async () => {
  const s = issueSession('owner').token;
  const finance = (t) => call(studio, { body: { action: 'finance', year: 2026 }, headers: { 'x-admin-session': t } });
  assert.notEqual((await finance(s)).code, 401);
  await T.signOutEverywhere(); // instance A
  newInstance(); // instance B
  await new Promise((r) => setTimeout(r, 2));
  assert.equal((await finance(s)).code, 401);
});
test('if the revocation record can’t be read, an older session is refused, not waved through', async () => {
  const s = issueSession('owner').token;
  newInstance();
  blob.faults.failHead = (p) => (p.includes('twofactor') ? Object.assign(new blob.BlobError('Service unavailable'), { status: 503 }) : null);
  const r = await call(studio, { body: { action: 'finance', year: 2026 }, headers: { 'x-admin-session': s } });
  blob.faults.failHead = null;
  assert.equal(r.code, 401);
});

// 7. Key rotation with real records and credentials --------------------------
test('rotating the data key keeps money records, saved credentials, helpers and two-step', async () => {
  await ops.saveVault({ expenses: [{ id: 'e1', date: '2026-12-01', amount: 42.5, category: 'materials', what: 'canvas' }] });
  await S.saveSettingValue('STRIPE_SECRET_KEY', 'sk_test_rotation_check');
  await H.addHelper({ name: 'Sam', prices: false });
  await enrol('203.0.113.11');
  const oldKey = process.env.STUDIO_DATA_KEY;
  process.env.STUDIO_DATA_KEY_PREVIOUS = oldKey;
  process.env.STUDIO_DATA_KEY = 'n'.repeat(48);
  try {
    newInstance(); S.forgetSettingsCache(); H.forgetHelperCache();
    assert.equal((await ops.loadVault()).expenses[0].amount, 42.5);
    assert.equal(await S.getSetting('STRIPE_SECRET_KEY'), 'sk_test_rotation_check');
    assert.equal((await H.listHelpers()).helpers.length, 1);
    assert.ok(T.isEnrolled(await T.readState()), 'two-step still on');
  } finally { process.env.STUDIO_DATA_KEY = oldKey; delete process.env.STUDIO_DATA_KEY_PREVIOUS; }
});
test('a storage outage during key migration fails clearly and never writes an empty vault', async () => {
  await ops.saveVault({ expenses: [{ id: 'e1', date: '2026-12-01', amount: 42.5, category: 'materials', what: 'canvas' }] });
  const oldPath = [...blob.store.keys()].find((p) => p.startsWith('vault/') && !p.includes('-'));
  const oldKey = process.env.STUDIO_DATA_KEY;
  process.env.STUDIO_DATA_KEY_PREVIOUS = oldKey;
  process.env.STUDIO_DATA_KEY = 'n'.repeat(48);
  try {
    blob.faults.failGet = (p) => (p === oldPath ? 503 : 0);
    await assert.rejects(() => ops.loadVault(), (e) => e.kind === 'unavailable');
    await assert.rejects(() => ops.saveVault({ expenses: [] }), (e) => e.kind === 'unavailable');
    assert.equal([...blob.store.keys()].filter((p) => p.startsWith('vault/') && !p.includes('-')).length, 1, 'no new empty vault under the new key');
    blob.faults.failGet = null;
    assert.equal((await ops.loadVault()).expenses[0].amount, 42.5, 'and it migrates once storage is back');
  } finally { process.env.STUDIO_DATA_KEY = oldKey; delete process.env.STUDIO_DATA_KEY_PREVIOUS; blob.faults.failGet = null; }
});

test('setup: selling downloads makes a private store required; the firewall rule is a recommendation', async () => {
  const M = await import('../api/_manifest.js');
  await M.writeManifest({ ...M.EMPTY_MANIFEST, paintings: [{ id: 'p1', title: 'Fox', status: 'available', download: true }], rev: 0 });
  delete process.env.PRIVATE_BLOB_READ_WRITE_TOKEN;
  const st = await ops.setupStatus();
  const step = st.steps.find((s) => s.id === 'private-files');
  assert.equal(step.required, true);
  assert.equal(step.done, false);
  assert.equal(st.ready, false);
  assert.equal(st.steps.find((s) => s.id === 'firewall').required, false);
});
