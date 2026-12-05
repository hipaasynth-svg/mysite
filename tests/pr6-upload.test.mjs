// PR 6: an uploaded "photo" must really be one (checked by its first bytes,
// not by the type the browser claims).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ADMIN_PASSWORD = 'correct-horse-battery-staple';
process.env.STUDIO_DATA_KEY = 'k'.repeat(48);
const blob = await import('./fake-blob.mjs');
const { call } = await import('./helpers.mjs');
const { default: upload } = await import('../api/upload.js');
beforeEach(() => blob.reset());
const send = (type, bytes) => call(upload, { body: { folder: 'paintings', dataUrl: `data:${type};base64,${Buffer.from(bytes).toString('base64')}` } });

test('HTML or script dressed up as a photo is refused', async () => {
  assert.equal((await send('image/jpeg', '<html><script>alert(1)</script></html>')).code, 400);
  assert.equal((await send('image/png', '<svg onload="alert(1)"/>')).code, 400);
  assert.equal(blob.store.size, 0);
});

test('real JPEG, PNG and WebP photos are accepted', async () => {
  // Real images (the first version of this test sent only each format's
  // first bytes; uploads are now decoded, second review 2026-12-05).
  const { default: sharp } = await import('sharp');
  const img = sharp({ create: { width: 16, height: 12, channels: 3, background: '#468' } });
  assert.equal((await send('image/jpeg', await img.clone().jpeg().toBuffer())).code, 200);
  assert.equal((await send('image/png', await img.clone().png().toBuffer())).code, 200);
  assert.equal((await send('image/webp', await img.clone().webp().toBuffer())).code, 200);
});

// Second review (2026-12-05): decoded contents, not only the first bytes.
test('a file with a photo’s first bytes but corrupt contents is refused', async () => {
  const corrupt = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('garbage that is not a jpeg at all '.repeat(20))]);
  assert.equal((await send('image/jpeg', corrupt)).code, 400);
});
test('an image whose header claims enormous dimensions (a decompression bomb) is refused quickly', async () => {
  const { default: sharp } = await import('sharp');
  const bomb = await sharp({ create: { width: 1, height: 1, channels: 3, background: '#000' } }).png().toBuffer();
  bomb.writeUInt32BE(50000, 16); bomb.writeUInt32BE(50000, 20);
  const t = Date.now();
  assert.equal((await send('image/png', bomb)).code, 400);
  assert.ok(Date.now() - t < 2000, 'refused from the header, without decoding');
});
test('a real photo whose bytes don’t match the claimed type is refused', async () => {
  const { default: sharp } = await import('sharp');
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#123' } }).png().toBuffer();
  assert.equal((await send('image/jpeg', png)).code, 400);
});
