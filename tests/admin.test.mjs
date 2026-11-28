// The admin page must know every gallery the site defines. On 2026-11-27 a
// new gallery ("process") was added to js/config.js but not to js/admin.js,
// and the admin crashed after login: Save silently did nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const ctx = { window: {} };
vm.runInNewContext(readFileSync(new URL('js/config.js', root), 'utf8'), ctx);
const cfg = ctx.window.SITE_CONFIG;

test('admin state lists every gallery in js/config.js', () => {
  const admin = readFileSync(new URL('js/admin.js', root), 'utf8');
  const m = /galleries:\s*\{([^}]*)\}/.exec(admin);
  assert.ok(m, 'admin.js state.galleries not found');
  const inAdmin = new Set([...m[1].matchAll(/(\w+):/g)].map((x) => x[1]));
  for (const key of Object.keys(cfg.galleries)) assert.ok(inAdmin.has(key), `js/admin.js state.galleries is missing "${key}"`);
});

test('the save route accepts every gallery in js/config.js', async () => {
  const { EMPTY_MANIFEST } = await import('../api/_manifest.js');
  for (const key of Object.keys(cfg.galleries)) assert.ok(key in EMPTY_MANIFEST.galleries, `api/_manifest.js EMPTY_MANIFEST.galleries is missing "${key}"`);
});
