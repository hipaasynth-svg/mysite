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
  assert.equal((await send('image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]))).code, 200);
  assert.equal((await send('image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).code, 200);
  assert.equal((await send('image/webp', Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 0, 0, 0]), Buffer.from('WEBPVP8 ')]))).code, 200);
});
