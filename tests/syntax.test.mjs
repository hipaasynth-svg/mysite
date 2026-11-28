// Every JavaScript file must at least parse.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
const dirs = ['api', 'js', 'js/vendor', 'scripts'];
for (const d of dirs) {
  let files = [];
  try { files = readdirSync(new URL(`../${d}/`, import.meta.url)).filter((f) => /\.(m?js)$/.test(f)); } catch { continue; }
  for (const f of files) {
    test(`parses: ${d}/${f}`, () => {
      assert.doesNotThrow(() => execFileSync(process.execPath, ['--check', `${d}/${f}`], { stdio: 'pipe' }));
    });
  }
}
