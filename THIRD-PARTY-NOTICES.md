# Third-party notices

This project's own license is in LICENSE.md (unchanged by this file). It
uses the open-source packages below. Their licenses travel with them in
`node_modules/<name>/LICENSE*` when installed; this file is the inventory and
the notices for code that is copied into this repository.

## Code copied into this repository

### `js/vendor/blob-client.js`

A browser bundle (esbuild, minified) of the `@vercel/blob@2.9.0` client
(`put`, `uploadPresigned`) and the packages it pulls in, so /admin can upload
large scans straight to Blob storage.

Verified 2026-12-05 by rebuilding the bundle with esbuild's metafile from
the locked dependencies (same embedded copyright lines; size within 0.5%).
The bundle contains:

- `@vercel/blob` 2.9.0: Apache License 2.0, Copyright Vercel, Inc.
  https://github.com/vercel/storage (full text: https://www.apache.org/licenses/LICENSE-2.0).
  Its distributed code includes a copy of `bytes` (MIT, Copyright (c)
  2012-2014 TJ Holowaychuk, Copyright (c) 2015 Jed Watson).
- `@vercel/oidc` 3.8.10: Apache License 2.0, Copyright Vercel, Inc.
- `jose` 5.10.0: MIT, Copyright (c) 2018 Filip Skokan.
- `async-retry` 1.3.3: MIT, Copyright (c) 2021 Vercel, Inc.
- `retry` 0.13.1: MIT, Copyright (c) 2011 Tim Koschützki, Felix Geisendörfer.
- `throttleit` 2.1.0: MIT, Copyright (c) Sindre Sorhus and TJ Holowaychuk.
- `is-buffer` 2.0.5: MIT, Copyright (c) Feross Aboukhadijeh.
- `is-node-process` 1.2.0: MIT (as declared in its package.json; the package ships no license file or copyright line).

MIT License text (applies to the MIT items above, with their own copyright
lines):

> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions: The above copyright
> notice and this permission notice shall be included in all copies or
> substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS",
> WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO
> THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
> NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE
> FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
> TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR
> THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## LGPL component (image processing)

`sharp` (Apache-2.0) uses prebuilt **libvips** binaries published as the
separate packages `@img/sharp-libvips-*`, licensed **LGPL-3.0-or-later**.
They are installed unmodified from npm and loaded as a shared library, so
they can be replaced by any compatible build. Source:
https://github.com/lovell/sharp-libvips (and https://github.com/libvips/libvips).
Anyone redistributing this product should keep this notice and that source
pointer. (Not legal advice; the owner handles commercial licensing.)

## Inventory of production packages

Generated from the installed tree (`npm ls --omit=dev --all`) on 2026-12-05,
after the security overrides in package.json (`zod` 4.6.7, `cross-spawn`
7.1.2). Totals: MIT 45, Apache-2.0 9, ISC 4, LGPL-3.0-or-later 2 (platform
binaries; one is installed per platform), BSD-3-Clause 1, MIT-0 1.

| Package | Version | License |
|---|---|---|
| @img/colour | 1.1.0 | MIT |
| @img/sharp-libvips-linux-x64 | 1.3.4 | LGPL-3.0-or-later |
| @img/sharp-libvips-linuxmusl-x64 | 1.3.4 | LGPL-3.0-or-later |
| @img/sharp-linux-x64 | 0.35.5 | Apache-2.0 |
| @img/sharp-linuxmusl-x64 | 0.35.5 | Apache-2.0 |
| @types/node | 26.6.6 | MIT |
| @vercel/blob | 2.9.0 | Apache-2.0 |
| @vercel/cli-config | 0.3.1 | Apache-2.0 |
| @vercel/cli-exec | 1.0.1 | Apache-2.0 |
| @vercel/oidc | 3.8.10 | Apache-2.0 |
| async-retry | 1.3.3 | MIT |
| call-bind-apply-helpers | 1.0.2 | MIT |
| call-bound | 1.0.4 | MIT |
| cross-spawn | 7.1.2 | MIT |
| detect-libc | 2.1.2 | Apache-2.0 |
| dunder-proto | 1.0.1 | MIT |
| es-define-property | 1.0.1 | MIT |
| es-errors | 1.3.0 | MIT |
| es-object-atoms | 1.1.2 | MIT |
| execa | 5.1.1 | MIT |
| function-bind | 1.1.2 | MIT |
| get-intrinsic | 1.3.0 | MIT |
| get-proto | 1.0.1 | MIT |
| get-stream | 6.0.1 | MIT |
| gopd | 1.2.0 | MIT |
| has-symbols | 1.1.0 | MIT |
| hasown | 2.0.4 | MIT |
| human-signals | 2.1.0 | Apache-2.0 |
| is-buffer | 2.0.5 | MIT |
| is-node-process | 1.2.0 | MIT |
| is-stream | 2.0.1 | MIT |
| isexe | 2.0.0 | ISC |
| jose | 5.10.0 | MIT |
| math-intrinsics | 1.1.0 | MIT |
| merge-stream | 2.0.0 | MIT |
| mimic-fn | 2.1.0 | MIT |
| nodemailer | 10.5.0 | MIT-0 |
| npm-run-path | 4.0.1 | MIT |
| object-inspect | 1.13.4 | MIT |
| onetime | 5.1.2 | MIT |
| os-paths | 4.4.0 | MIT |
| path-key | 3.1.1 | MIT |
| qs | 6.17.1 | BSD-3-Clause |
| retry | 0.13.1 | MIT |
| semver | 7.8.6 | ISC |
| sharp | 0.35.5 | Apache-2.0 |
| shebang-command | 2.0.0 | MIT |
| shebang-regex | 3.0.0 | MIT |
| side-channel | 1.1.1 | MIT |
| side-channel-list | 1.0.1 | MIT |
| side-channel-map | 1.0.1 | MIT |
| side-channel-weakmap | 1.0.2 | MIT |
| signal-exit | 3.0.7 | ISC |
| strip-final-newline | 2.0.0 | MIT |
| stripe | 17.7.0 | MIT |
| throttleit | 2.1.0 | MIT |
| undici | 6.29.1 | MIT |
| undici-types | 8.9.0 | MIT |
| which | 2.0.2 | ISC |
| xdg-app-paths | 5.5.1 | MIT |
| xdg-portable | 7.3.0 | MIT |
| zod | 4.6.7 | MIT |
