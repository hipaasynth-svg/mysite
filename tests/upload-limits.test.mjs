// Committing a new hi-res scan reads and fully decodes it in api/upload.js
// (up to 120 MP / 200 MiB; measured ~3.6 s and ~360 MB locally for 108 MP).
// Give that function the same time limit as the other heavy routes, so a
// large scan isn't cut off by a short platform default.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('the upload function has an explicit time limit for decoding large scans', () => {
  const cfg = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.ok(cfg.functions['api/upload.js'].maxDuration >= 60);
});
