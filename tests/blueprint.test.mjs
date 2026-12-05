// The blueprint: a new site (no name yet) opens on it; a named site keeps its
// home page. The live "is it hooked up?" list only ever says yes/no.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
const { call } = await import('./helpers.mjs');
const { default: page } = await import('../api/page.js');
const { default: home } = await import('../api/home.js');
await import('../js/blueprint-data.js');
const BP = globalThis.BLUEPRINT;

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('a named site keeps its home page, and /blueprint leaves the live list off', async () => {
  const h = await call(home, { method: 'GET' });
  assert.equal(h.code, 200);
  assert.doesNotMatch(h.body, /Site Blueprint/);
  const b = await call(page, { method: 'GET', query: { p: 'blueprint' } });
  assert.equal(b.code, 200);
  assert.match(b.body, /Site Blueprint/);
  assert.match(b.body, /<script type="application\/json" id="bp-start">\{"named":true\}<\/script>/);
  assert.doesNotMatch(b.body, /<script>/, "no inline script: the CSP forbids them");
  assert.equal(b.headers['x-robots-tag'], 'noindex');
});

test('a site with no name opens on the blueprint, and the list never leaks a value', () => {
  const script = `
    process.env.ADMIN_PASSWORD = 'super-secret-value';
    process.env.BLOB_READ_WRITE_TOKEN = '';
    const { call } = await import('./tests/helpers.mjs');
    const { default: home } = await import('./api/home.js');
    const r = await call(home, { method: 'GET' });
    process.stdout.write(JSON.stringify({ code: r.code, body: r.body, cache: r.headers['cache-control'] }));
  `;
  const out = spawnSync(process.execPath, ['--import', './tests/register.mjs', '--input-type=module', '-e', script], {
    cwd: ROOT,
    env: { ...process.env, SITE_CONFIG_FILE: fileURLToPath(new URL('../blueprint/config.js', import.meta.url)) },
    encoding: 'utf8',
  });
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.equal(r.code, 200);
  assert.match(r.body, /Site Blueprint/);
  assert.match(r.body, /"named":false/);
  assert.match(r.body, /"storage":false/);
  assert.match(r.body, /"password":true/);
  assert.doesNotMatch(r.body, /super-secret-value/);
  assert.equal(r.cache, 'no-cache');
});

test('the blueprint data is complete: every row has all five parts and a known source', () => {
  assert.ok(BP.steps.length >= 5);
  assert.ok(BP.layout.length >= 8);
  let rows = 0;
  for (const p of BP.pages) {
    assert.equal(p.length, 4, p[0]);
    for (const r of p[3]) {
      rows++;
      assert.equal(r.length, 5, r[0]);
      assert.ok(['cfg', 'adm', 'auto'].includes(r[3][0]), r[0]);
      assert.ok(r[0] && r[1] && r[2] && r[4], r[0]);
    }
  }
  assert.ok(rows > 50, `only ${rows} rows`);
});

test('the setup steps on the blueprint match the ones the admin checks', () => {
  const ops = fs.readFileSync(new URL('../api/_studio-ops.js', import.meta.url), 'utf8');
  for (const s of BP.steps) assert.match(ops, new RegExp(`id: '${s.id}'`), s.id);
});

test('the first screen says what the site costs to run', () => {
  const C = BP.costs;
  assert.ok(C && C.asOf && C.summary, 'costs block');
  const names = C.rows.map((r) => r[0]).join(' ');
  for (const must of ['Hosting', 'Card payments', 'domain']) assert.match(names, new RegExp(must, 'i'), must);
  for (const r of C.rows) {
    assert.equal(r.length, 4, r[0]);
    assert.ok(['required', 'optional', 'per-sale'].includes(r[3]), r[0]);
  }
});
