// Fixes from the 2026-11-28 security audit, each tried the way an attacker
// would: guessing the password, relisting a sold piece, swapping payment
// keys, uploading a web page.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'correct-horse-battery-staple';
const PW = process.env.ADMIN_PASSWORD;
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
const blob = await import('./fake-blob.mjs');
const M = await import('../api/_manifest.js');
const H = await import('../api/_helpers.js');
const L = await import('../api/_lockout.js');
const { call } = await import('./helpers.mjs');
const { default: verify } = await import('../api/verify.js');
const { default: studio } = await import('../api/studio.js');
const { default: save } = await import('../api/save.js');
const { default: upload } = await import('../api/upload.js');
const { matchesAdminPassword } = await import('../api/_auth.js');
const { issueSession } = await import('../api/_session.js');

const from = (ip, extra = {}) => ({ 'x-forwarded-for': ip, ...extra });

beforeEach(async () => {
  blob.reset();
  H.forgetHelperCache();
  L.forgetLockoutCache();
  globalThis.__testFetch = null;
  await M.writeManifest({ ...M.EMPTY_MANIFEST, paintings: [{ id: 'p1', url: 'https://x.test/a.jpg', title: 'Fox', price: '308', status: 'sold' }], rev: 0 });
});

const signIn = (ip, password) => call(verify, { body: { password }, headers: from(ip, { 'x-admin-password': undefined }) });

test('5 wrong passwords lock that address out, even with the right password', async () => {
  for (let i = 0; i < 5; i++) {
    const r = await signIn('203.0.113.9', `guess-number-${i}-xxxxxxxx`);
    assert.equal(r.code, 401);
  }
  const right = await signIn('203.0.113.9', PW);
  assert.equal(right.code, 429, 'a locked address learns nothing, even from the right password');
  assert.equal(right.body.locked, true);
  // Every admin route shares the lock, not only sign-in.
  const viaStudio = await call(studio, { body: { action: 'finance' }, headers: from('203.0.113.9', { 'x-admin-session': issueSession('owner').token }) });
  assert.equal(viaStudio.code, 401);
  // Another address (the owner at home) still gets in.
  assert.equal((await signIn('198.51.100.7', PW)).code, 200);
});

test('made-up session tokens on any route count as guesses', async () => {
  for (let i = 0; i < 5; i++) await call(save, { body: { baseRev: 0 }, headers: from('203.0.113.10', { 'x-admin-session': `s1.${'a'.repeat(20)}.${'b'.repeat(43)}${i}` }) });
  assert.equal((await signIn('203.0.113.10', PW)).code, 429);
});

test('the password alone (before two-step is on) doesn’t wipe earlier wrong tries', async () => {
  for (let i = 0; i < 4; i++) await signIn('203.0.113.11', 'typo-typo-typo-typo');
  assert.equal((await signIn('203.0.113.11', PW)).code, 200, 'gets the setup-only session');
  await signIn('203.0.113.11', 'typo-typo-typo-typo');
  assert.equal((await signIn('203.0.113.11', PW)).code, 429, 'the 5th wrong try still locks');
});

test('the password check compares safely and fails closed', () => {
  assert.equal(matchesAdminPassword(PW), true);
  assert.equal(matchesAdminPassword(PW.slice(0, -1)), false);
  assert.equal(matchesAdminPassword(undefined), false);
  const saved = process.env.ADMIN_PASSWORD;
  delete process.env.ADMIN_PASSWORD;
  assert.equal(matchesAdminPassword(''), false);
  process.env.ADMIN_PASSWORD = saved;
});

test('a helper can’t relist a sold piece', async () => {
  const key = (await call(studio, { body: { action: 'helper-add', name: 'Sam' } })).body.key;
  const cur = (await M.readManifestForWrite()).manifest;
  const r = await call(save, { body: { ...cur, paintings: [{ ...cur.paintings[0], status: 'available' }], baseRev: cur.rev }, headers: { 'x-admin-password': key } });
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal((await M.readManifestForWrite()).manifest.paintings[0].status, 'sold');
});

test('the owner can still relist a sold piece', async () => {
  const cur = (await M.readManifestForWrite()).manifest;
  await call(save, { body: { ...cur, paintings: [{ ...cur.paintings[0], status: 'available' }], baseRev: cur.rev } });
  assert.equal((await M.readManifestForWrite()).manifest.paintings[0].status, 'available');
});

test('payment and email settings need the password typed again, and email the owner first', async () => {
  const sent = [];
  globalThis.__testFetch = async (url, opts) => { sent.push({ url: String(url), body: String((opts && opts.body) || '') }); return new Response('{}', { status: 200 }); };
  const no = await call(studio, { body: { action: 'connection-save', id: 'payments', values: { STRIPE_SECRET_KEY: 'sk_live_attacker' } } });
  assert.equal(no.code, 403);
  assert.equal(no.body.confirm, true);
  const wrong = await call(studio, { body: { action: 'connection-save', id: 'email', values: { STUDIO_EMAIL: 'evil@x.test' }, confirmPassword: 'nope' } });
  assert.equal(wrong.code, 403);
  assert.equal(sent.length, 0, 'nothing is sent or changed without the password');
  const ok = await call(studio, { body: { action: 'connection-save', id: 'ai', values: { AI_PROVIDER: 'claude' } } });
  assert.equal(ok.code, 200, 'other cards save as before: ' + JSON.stringify(ok.body));
  assert.ok(sent.some((s) => /settings are being changed/.test(s.body)), 'the owner is told about the change');
});

test('only photos can be uploaded', async () => {
  const html = 'data:text/html;base64,' + Buffer.from('<script>alert(1)</script>').toString('base64');
  const svg = 'data:image/svg+xml;base64,' + Buffer.from('<svg onload="alert(1)"/>').toString('base64');
  for (const dataUrl of [html, svg]) {
    const r = await call(upload, { body: { dataUrl, folder: 'paintings' } });
    assert.equal(r.code, 400);
  }
  // A real (tiny) PNG: uploads are decoded, not just sniffed (PR 6).
  const { default: sharp } = await import('sharp');
  const png = 'data:image/png;base64,' + (await sharp({ create: { width: 4, height: 4, channels: 3, background: '#000' } }).png().toBuffer()).toString('base64');
  const r = await call(upload, { body: { dataUrl: png, folder: 'paintings' } });
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.match(r.body.url, /\.png$/);
});
