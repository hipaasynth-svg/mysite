// Two-step sign-in for the owner (api/verify.js, api/_twofactor.js,
// api/_session.js), each test trying something an attacker would.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'correct-horse-battery-staple';
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
process.env.ADMIN_API_TOKEN = 'p'.repeat(40);
process.env.CRON_SECRET = 'cron-secret-value';
const PW = process.env.ADMIN_PASSWORD;
const blob = await import('./fake-blob.mjs');
const stripe = await import('./fake-stripe.mjs');
const M = await import('../api/_manifest.js');
const H = await import('../api/_helpers.js');
const L = await import('../api/_lockout.js');
const T = await import('../api/_twofactor.js');
const { codeFor, windowOf } = await import('../api/_totp.js');
const { issueSession } = await import('../api/_session.js');
const { SITE_TAG } = await import('../api/_gift.js');
const { call } = await import('./helpers.mjs');
const { default: verify } = await import('../api/verify.js');
const { default: studio } = await import('../api/studio.js');
const { default: save } = await import('../api/save.js');
const { default: checkout } = await import('../api/checkout.js');
const { handler: webhook } = await import('../api/webhook.js');

let mail = [];
let ip = 0;
const nextIp = () => `198.51.100.${(ip += 1)}`;
const as = (headers) => ({ 'x-forwarded-for': '203.0.113.200', ...headers });
const signIn = (password, code, at = '203.0.113.200') => call(verify, { body: { password, code }, headers: { 'x-forwarded-for': at, 'x-admin-password': undefined } });
const withSession = (token, at = '203.0.113.200') => ({ 'x-forwarded-for': at, 'x-admin-session': token });
const ownerOnly = (token) => call(studio, { body: { action: 'finance', year: 2026 }, headers: withSession(token) });

beforeEach(async () => {
  blob.reset(); stripe.reset();
  H.forgetHelperCache(); L.forgetLockoutCache(); T.forgetTwoFactorCache();
  delete process.env.RESET_2FA; delete process.env.TOTP_SETUP_CODE;
  mail = [];
  globalThis.__testFetch = async (url, init) => { mail.push(JSON.parse(String((init && init.body) || '{}'))); return new Response('{}', { status: 200 }); };
  await M.writeManifest({ ...M.EMPTY_MANIFEST, paintings: [{ id: 'p1', url: 'https://x.test/a.jpg', title: 'Fox', price: '308', status: 'available' }], rev: 0 });
});

/** Sign in, set up the app with the emailed setup code; returns the secret and codes. */
async function enrol(at = '203.0.113.200') {
  const first = await signIn(PW, '', at);
  assert.equal(first.code, 200);
  assert.equal(first.body.role, 'enroll');
  const start = await call(verify, { body: { action: 'enroll-start' }, headers: withSession(first.body.token, at) });
  assert.equal(start.code, 200, JSON.stringify(start.body));
  const emailed = mail.find((m) => m.Setup_code);
  assert.ok(emailed, 'the setup code is emailed');
  const w = windowOf();
  const done = await call(verify, { body: { action: 'enroll-finish', setupCode: emailed.Setup_code, code: codeFor(start.body.secret, w) }, headers: withSession(first.body.token, at) });
  assert.equal(done.code, 200, JSON.stringify(done.body));
  return { secret: start.body.secret, recovery: done.body.recoveryCodes, token: done.body.token, enrolToken: first.body.token, w };
}

test('once two-step is on, the password alone can’t reach any owner action', async () => {
  const { secret, w } = await enrol();
  const noCode = await signIn(PW, '');
  assert.equal(noCode.code, 401);
  assert.equal(noCode.body.token, undefined);
  const wrong = await signIn(PW, '000000');
  assert.equal(wrong.code, 401);
  // The raw password on an owner route gets nothing either.
  const raw = await call(studio, { body: { action: 'finance' }, headers: { 'x-admin-password': PW } });
  assert.equal(raw.code, 401);
  const ok = await signIn(PW, codeFor(secret, w + 1));
  assert.equal(ok.code, 200);
  assert.notEqual((await ownerOnly(ok.body.token)).code, 401);
});

test('the setup-only session can do nothing but set up two-step', async () => {
  const first = await signIn(PW, '');
  assert.equal(first.body.role, 'enroll');
  for (const action of ['finance', 'connections', 'vault-save', 'helper-add', 'setup-status']) {
    const r = await call(studio, { body: { action }, headers: withSession(first.body.token) });
    assert.equal(r.code, 401, action);
  }
  assert.equal((await call(save, { body: { baseRev: 0 }, headers: withSession(first.body.token) })).code, 401);
});

test('setting up fails without the emailed setup code', async () => {
  const first = await signIn(PW, '');
  const start = await call(verify, { body: { action: 'enroll-start' }, headers: withSession(first.body.token) });
  const good = codeFor(start.body.secret, windowOf());
  for (const setupCode of ['', '12345678', '00000000']) {
    const r = await call(verify, { body: { action: 'enroll-finish', setupCode, code: good }, headers: withSession(first.body.token, nextIp()) });
    assert.equal(r.code, 400);
    assert.equal(r.body.why, 'setup');
  }
  assert.equal(T.isEnrolled(await T.readState()), false);
  // The emailed code is never sent to the browser.
  assert.doesNotMatch(JSON.stringify(start.body), new RegExp(mail.find((m) => m.Setup_code).Setup_code));
});

test('TOTP_SETUP_CODE in Vercel works when email doesn’t', async () => {
  process.env.TOTP_SETUP_CODE = '9182736455';
  const first = await signIn(PW, '');
  const start = await call(verify, { body: { action: 'enroll-start' }, headers: withSession(first.body.token) });
  assert.equal(start.body.envCode, true);
  const r = await call(verify, { body: { action: 'enroll-finish', setupCode: '9182736455', code: codeFor(start.body.secret, windowOf()) }, headers: withSession(first.body.token) });
  assert.equal(r.code, 200);
});

test('a used code is refused when replayed', async () => {
  const { secret, w } = await enrol();
  const code = codeFor(secret, w + 1);
  assert.equal((await signIn(PW, code)).code, 200);
  assert.equal((await signIn(PW, code, nextIp())).code, 401, 'same code again');
  assert.equal((await signIn(PW, codeFor(secret, w), nextIp())).code, 401, 'an older window too');
});

test('each recovery code works once, and the owner is emailed', async () => {
  const { recovery } = await enrol();
  assert.equal(recovery.length, 10);
  mail = [];
  const r = await signIn(PW, recovery[0].toLowerCase());
  assert.equal(r.code, 200);
  assert.equal(r.body.recoveryLeft, 9);
  assert.ok(mail.some((m) => /recovery code/i.test(m._subject || '')), 'owner told');
  assert.equal((await signIn(PW, recovery[0], nextIp())).code, 401, 'used up');
  assert.equal((await signIn(PW, recovery[1], nextIp())).code, 200, 'another still works');
  // Stored only as hashes.
  assert.doesNotMatch(JSON.stringify(await T.readState()), new RegExp(recovery[2].replace('-', '')));
});

test('an expired session, or one from before “sign out everywhere”, is refused', async () => {
  const expired = issueSession('owner', -1000).token;
  assert.equal((await ownerOnly(expired)).code, 401);
  const { token } = await enrol();
  assert.notEqual((await ownerOnly(token)).code, 401);
  const out = await call(verify, { body: { action: 'signout-everywhere' }, headers: withSession(token) });
  assert.equal(out.code, 200);
  await new Promise((r) => setTimeout(r, 2));
  assert.equal((await ownerOnly(token)).code, 401, 'old session refused after sign out everywhere');
});

test('20 wrong sign-ins at the same moment end with the address locked', async () => {
  await Promise.all(Array.from({ length: 20 }, (_, i) => signIn(`wrong-password-number-${i}`, '', '203.0.113.77')));
  L.forgetLockoutCache();
  const r = await signIn(PW, '', '203.0.113.77');
  assert.equal(r.code, 429);
});

test('more than 50 wrong sign-ins site-wide pause all sign-in and email the owner', async () => {
  for (let i = 0; i < 51; i++) await signIn('wrong-password-xxxx', '', `10.0.${Math.floor(i / 4)}.${i}`);
  L.forgetLockoutCache();
  assert.equal((await signIn(PW, '', '192.0.2.1')).code, 429, 'even a brand-new address');
  assert.ok(mail.some((m) => /paused/i.test(m._subject || '')));
});

test('a password shorter than 16 characters is refused, with how to fix it', async () => {
  process.env.ADMIN_PASSWORD = 'short-pass';
  try {
    const r = await signIn('short-pass', '');
    assert.equal(r.code, 403);
    assert.equal(r.body.weakPassword, true);
    assert.match(r.body.error, /Vercel/);
    const setup = await call(studio, { body: { action: 'setup-status' }, headers: withSession(issueSession('owner').token) });
    assert.equal(setup.body.steps.find((s) => s.id === 'security').done, false);
  } finally {
    process.env.ADMIN_PASSWORD = PW;
  }
});

test('helper keys, the price key and the cron secret still work', async () => {
  const key = (await call(studio, { body: { action: 'helper-add', name: 'Sam' } })).body.key;
  assert.equal((await signIn(key, '')).body.role, 'helper');
  const cur = (await M.readManifestForWrite()).manifest;
  const helperSave = await call(save, { body: { ...cur, baseRev: cur.rev }, headers: { 'x-admin-password': key } });
  assert.equal(helperSave.code, 200, JSON.stringify(helperSave.body));

  const priced = await call(save, { body: { action: 'set-prices', prices: [{ id: 'p1', price: 350 }] }, headers: { authorization: `Bearer ${'p'.repeat(40)}`, 'x-admin-password': undefined } });
  assert.equal(priced.code, 200, JSON.stringify(priced.body));
  assert.equal((await M.readManifestForWrite()).manifest.paintings[0].price, '350');

  const cronNo = await call(studio, { method: 'GET', query: { digest: '1' }, headers: { authorization: 'Bearer nope', 'x-admin-password': undefined } });
  assert.equal(cronNo.code, 401);
  const cronYes = await call(studio, { method: 'GET', query: { digest: '1' }, headers: { authorization: 'Bearer cron-secret-value', 'x-admin-password': undefined } });
  assert.notEqual(cronYes.code, 401);
});

test('RESET_2FA sends the next sign-in back to setup, which still needs the setup code', async () => {
  await enrol();
  process.env.RESET_2FA = '1';
  const r = await signIn(PW, '');
  assert.equal(r.body.role, 'enroll');
  const alerts = (await import('../api/_studio-ops.js')).buildAlerts({ vault: null, checks: [], manifest: null });
  assert.ok(alerts.some((a) => a.level === 'critical' && /RESET_2FA/.test(a.text)));
});

test('a refund or dispute deletes the buyer’s download copy', async () => {
  const MASTER = 'masters/p1/' + 'a'.repeat(64) + '.jpg';
  await blob.put(MASTER, Buffer.from('scan'));
  const sid = 'cs_test_dl1234567890';
  stripe.state.sessions[sid] = {
    id: sid, payment_status: 'paid', created: Math.floor(Date.now() / 1000),
    metadata: { site: SITE_TAG, kind: 'download', pieceId: 'p1' },
    payment_intent: { id: 'pi_dl', metadata: {}, latest_charge: { refunded: false, disputed: false } },
  };
  const got = await call(checkout, { method: 'GET', query: { download: sid } });
  assert.equal(got.statusCode, 302);
  const copies = () => [...blob.store.keys()].filter((k) => k.startsWith('downloads/'));
  assert.equal(copies().length, 1);
  for (const type of ['charge.refunded', 'charge.dispute.created']) {
    if (!copies().length) await call(checkout, { method: 'GET', query: { download: sid } });
    const event = { type, data: { object: { payment_intent: 'pi_dl' } } };
    const res = { code: 0, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await webhook({ method: 'POST', headers: { 'stripe-signature': 'ok' }, body: Buffer.from(JSON.stringify(event)) }, res);
    assert.equal(res.code, 200, JSON.stringify(res.body));
    assert.equal(copies().length, 0, `${type} removed the copy`);
    assert.ok(blob.store.has(MASTER), 'the scan itself stays');
  }
});

test('codes match the RFC 6238 test vectors, and one step of clock drift is allowed', async () => {
  const { base32Encode, matchWindow } = await import('../api/_totp.js');
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  // RFC 6238 Appendix B (SHA-1), last 6 digits.
  assert.equal(codeFor(secret, windowOf(59 * 1000)), '287082');
  assert.equal(codeFor(secret, windowOf(1111111109 * 1000)), '081804');
  assert.equal(codeFor(secret, windowOf(1234567890 * 1000)), '005924');
  const now = 1234567890 * 1000;
  const w = windowOf(now);
  for (const d of [-1, 0, 1]) assert.ok(matchWindow(secret, codeFor(secret, w + d), { now }) !== null, `drift ${d}`);
  for (const d of [-2, 2]) assert.ok(!matchWindow(secret, codeFor(secret, w + d), { now }), `drift ${d} refused`);
});

test('a session made in the same millisecond as “sign out everywhere” is ended too', async () => {
  const { token } = await enrol();
  const realNow = Date.now;
  const frozen = realNow();
  Date.now = () => frozen; // deterministic: sign-in and sign-out in one millisecond
  try {
    const same = issueSession('owner', 60000).token;
    const out = await call(verify, { body: { action: 'signout-everywhere' }, headers: withSession(token) });
    assert.equal(out.code, 200);
    assert.equal((await ownerOnly(same)).code, 401);
  } finally { Date.now = realNow; }
});
