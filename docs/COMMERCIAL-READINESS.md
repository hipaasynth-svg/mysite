# mysite: commercial readiness

A living record of the commercial-release hardening work: what was audited,
what was found, what is fixed (with the test that proves it), and what still
stands between this codebase and a commercial release. Each hardening PR
updates it.

**Recommendation (2026-12-05, after the second independent review): NO-GO.**
Every defect both reviews confirmed is fixed on the stacked branches with a
regression test, and the full suite passes (298 tests). It stays NO-GO
because the real-environment release gate (end of this document) has not
been run: there is no mysite Vercel project yet, this sandbox cannot reach
Vercel Blob, and running the gate needs the owner's accounts (a disposable
Vercel project, Stripe test keys). The release candidate designation
(2.0.0-rc.1) stays until the gate passes.

## Audited baseline

| | |
|---|---|
| Repository | `hipaasynth-svg/mysite` |
| Audited commit | `9e1118de7517c9f4e81e1e264b3bc92f7025bb0e` (v1.13.0; still `main` when the work began, 2026-12-05) |
| Runtime | Node.js 24.22.1, npm 11.19.1 |
| `npm ci` | clean install from the lockfile |
| `npm run check-static` | pass (home.html in sync with js/config.js) |
| `npm test` | **147 pass, 0 fail** |
| `npm run check` | pass |
| `npm audit --omit=dev` | **5 findings: 1 critical, 4 high** (below) |

Source of truth: from 2026-12-05 this repository is its own product and is
changed directly. The old copy-from-codycarlson.art export must not be run
over it again (it would erase these fixes).

## Architecture summary

- **Hosting:** Vercel serverless functions (`api/*.js`, 13 functions) plus static
  pages; Vercel Cron runs a daily job (`api/studio.js?digest=1`).
- **Storage:** Vercel Blob. Public files: photos, the listings manifest
  (`data/manifest.json`, CDN-cached 60 s). Private records: AES-256-GCM
  "sealed" files (`api/_sealed.js`) keyed from `STUDIO_DATA_KEY` (or, on older
  installs, the admin password) at unguessable paths. Every read-modify-write
  goes through a conditional write (ETag / create-only) since PR 1.
- **Payments:** Stripe Checkout (originals, prints, downloads, gift
  certificates); Stripe is the ledger for payments; the webhook
  (`api/webhook.js`, raw-body signature check) marks sales, triggers Printful
  print orders and gift stamping.
- **Fulfilment:** Printful API for prints, with the PaymentIntent id as the
  order's `external_id`.
- **Auth:** owner password + mandatory TOTP two-step (`api/_twofactor.js`),
  HMAC-signed 12-hour sessions, helper keys with a restricted action set, a
  narrow price key, a per-address and site-wide sign-in lockout.
- **Email:** Zoho SMTP or FormSubmit fallback (`api/_email.js`).
- **AI assistant:** read-only Q&A over business data via the owner's own
  provider key (`api/_agent.js`, `api/_ai.js`).

## Dependency and license review (baseline)

| Package | Severity | Path | Assessment |
|---|---|---|---|
| cross-spawn 7.0.6 | critical (3 advisories) | `@vercel/blob → @vercel/oidc → @vercel/cli-exec → execa` | Windows-only command/argument injection when spawning processes. Not reachable from request handling on Vercel's Linux runtime; a non-breaking fix exists (`npm audit fix`). **Fixed in PR 6** (package.json `overrides`: cross-spawn 7.1.2). |
| zod 4.1.11 | high | `@vercel/blob → @vercel/oidc → @vercel/cli-config` | Memory exhaustion on oversized constrained collections; used to parse local CLI config, not request data. The only fix is a breaking `@vercel/blob` upgrade. **Fixed in PR 6** without the breaking upgrade: `overrides` pins zod 4.6.7 (same major). The audit's own suggestion, `@vercel/blob` 2.4.0, would remove the signed-URL API the private store uses. `npm audit` after PR 6: 0 vulnerabilities. |

Production licenses (from `package-lock.json`): MIT 46, Apache-2.0 19,
LGPL-3.0-or-later 10 (sharp's libvips binaries, fetched by npm at install, not
committed), ISC 4, BSD-3-Clause 1, 0BSD 1, MIT-0 1, mixed 4.
Bundled vendor files: `js/vendor/qrcode.js` (MIT, notice present);
`js/vendor/blob-client.js` (a minified bundle of `@vercel/blob/client`,
Apache-2.0, and its dependencies) **carried no third-party notices; fixed in PR 6**: THIRD-PARTY-NOTICES.md
(inventory of all 62 production packages as installed, the bundle's notices,
and the LGPL notice and source pointer for sharp's libvips). This is an engineering inventory,
not legal advice.

## Findings

Severity: **Critical** = money or data can be lost or misdirected in normal
operation; **High** = exploitable or likely under realistic conditions;
**Medium** = needs unusual conditions or limits impact; **Low** = hardening.
Status: Fixed (PR, test) / Open / Accepted limitation.

### Verified and fixed

| ID | Finding | Sev. | Root cause | Fix | Regression test |
|---|---|---|---|---|---|
| S1 | First-ever listings save: two concurrent saves both "succeed", one lost | High | unconditional write when no ETag | create-only write; "exists" → conflict (PR 1) | `storage-integrity` "two first-ever saves…" |
| S2 | **A read-for-save could get a CDN copy up to 60 s old under a current ETag and write it back: a Sold mark reverted to Available** (new finding) | Critical | ETag from `head()`, content from cached URL | `fetchExact`: cache-busting read, ETag header must match (PR 1) | "a stale cached copy can't be written back…" |
| S3 | Financial records: two devices both pass the version check; one device's entries lost | Critical | check-then-unconditional-write | one conditional write with a revision counter; 409 returns the latest copy; the admin merges unsaved edits (PR 1) | "two devices saving the records…", `vault-merge` (6) |
| S4 | Records silently deleted past list limits (3,000 expenses, 200 bills…) | High | `slice(0, max)` on save | limits raised; over-limit saves refused out loud; loads never truncate (PR 1) | "records beyond a list's limit…" |
| S5 | Settings, helper list, setup ticks: concurrent changes erase each other | High | read-modify-unconditional-write | patch-based conditional writes; Zoho code exchanged once outside retries (PR 1) | settings / Zoho / helpers / setup-tick tests |
| S6 | Legacy key migration could overwrite a newer copy | Medium | unconditional migration write | create-only move (PR 1) | "a legacy file is moved…" |
| P1 | **Two simultaneous payments for one original both recorded as the winning sale; neither refunded** | Critical | decision by read-then-metadata-write | durable sale claim (one conditional write); losers refunded once (PR 2) | `payment-integrity` "two payments for one original…" |
| P2 | Open checkout handed to whoever asked next (one buyer's checkout shown to a stranger) | High | reuse by piece id | per-buyer holds; others get 409 (PR 2) | `local` (rewritten), checkout tests |
| P3 | Foreign print/download events fell through to original-sale handling; originals untagged | High | domain tag only, not on originals | installation id + environment on every new payment; ownership gate before every side effect (PR 2) | "another installation's payments…" |
| P4 | Payment return URLs and receipt links built from Origin/Host/X-Forwarded headers | High | `originOf()` | canonical origin only (PR 2) | "new checkouts are tagged… forged headers" |
| P5 | Delayed payments: piece stayed buyable while a bank debit cleared | Medium | only paid sessions handled | reserve on completion, release on failure (PR 2) | delayed-payment tests |
| P6 | A crash between Stripe and listing updates left a sale half-recorded until (if) Stripe retried | High | no reconciliation | idempotent steps + daily `sweepSales` (PR 2) | "the daily sweep finishes…" |
| G1 | **Concurrent gift redemptions could exceed the balance** | Critical | read-add-write of Stripe metadata | atomic ledger with per-request ids (PR 2) | "two redemptions at once…" |
| G2 | Gift codes looked up across the whole Stripe account | High | no ownership check | ownership gate; legacy tagged on first touch (PR 2) | "another installation's gift code…" |
| G3 | Gift codes signed with the Stripe secret key | Medium | key reuse | `GIFT_CODE_SECRET` or derived from `STUDIO_DATA_KEY` (PR 2) | (stamped codes unaffected) |
| G4 | Gift-sold email sent twice when webhook and success page race | Low | metadata flag after send | lease (PR 2) | "a gift sale is announced once…" |
| C1 | Daily job callable by anyone with a `vercel-cron` user agent when `CRON_SECRET` unset | High | user-agent fallback | `CRON_SECRET` required; setup + alerts say so (PR 2) | existing cron-secret test |
| F1 | Two simultaneous print-order attempts could both pass the "already placed?" checks | Medium | no lease (Printful `external_id` was a second guard) | lease around placement (PR 2) | "only one of two racing requests…" (mock only) |
| A1 | Every wrong sign-in wrote a billed storage operation anyone could trigger | **Superseded by R3.1–R3.4** (memory-only counting was not shared across instances). High | per-failure conditional write | in-memory counting; only a pause start is written, throttled (PR 3) | `security-hardening` "a bot hammering sign-in…" |
| A2 | Password compare didn't trim: a pasted space/newline locked the owner out | Medium | exact compare | trimmed both sides (PR 3) | "a stray space…" |
| A3 | Same error for a wrong password and a missing/wrong two-step code | **Superseded by R3.5** (distinct messages disclosed password validity). Medium | one message | distinct messages; empty code not counted (PR 3) | "sign-in says whether…" |
| A4 | A deliberate site-wide pause locked the owner out | Medium | pause applied to everyone | known owner addresses (30 days) exempt from the site pause only (PR 3) | "a deliberate site-wide pause…" |
| A7 | No request-body limits below Vercel's 4.5 MB | Medium | none | per-route limits, 413 (PR 3) | "oversized requests are refused…" |
| A8 | Recovery codes single-use under concurrency | (verified, no defect) | updateSealed already removes the hash atomically | test added (PR 3) | "a recovery code used twice at the same moment…" |
| A5 | Records encrypted with the admin password when `STUDIO_DATA_KEY` is unset (a password change locks them away); no rotation path; scrypt re-derived on every operation | High | password doubles as key | critical alert + checklist until a 32+ character data key is set; `STUDIO_DATA_KEY_PREVIOUS` / `ADMIN_PASSWORD_PREVIOUS` migrate files on read (create-only); derived keys cached; docs/KEYS.md (backup, recovery, rotation) (PR 3). Not a hard requirement on upgrade: refusing writes would stop older sites recording sales | "rotating the data key…", "an older site without a data key can recover…" |
| A6 | CSP was `frame-ancestors` only | Medium | none | the 4 inline scripts moved to files (blueprint data now a JSON block); strict policy **enforced**: `script-src 'self'`, no inline script, `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'self'`, connect limited to self + Vercel Blob, forms to self + Stripe. Images/media from any https host so linked photos keep working (PR 3) | Chromium with the enforced header: 0 violations on /, /blueprint, /piece, /gift, /admin, /tag, /window; buy button, photo fallback and blueprint verified; "no page has an inline script…", "the strict policy is enforced…" |
| A9 | Stored XSS: the piece page's search-engine JSON block didn't escape `<`, so a title containing `</script>` (typed by the owner **or a helper**) ran script on the public piece page, same origin as /admin | High | `JSON.stringify` inside `<script>` without escaping | `<` escaped as `\u003c` (PR 3); the enforced CSP is a second layer | "a piece title can’t break out…" (fails on the old code) |
| A10 | A session created in the same millisecond as "sign out everywhere" survived it | Low | `iat < epoch` | `iat <= epoch` (fail closed) (PR 3); also removed an intermittent test failure | "a session made in the same millisecond…" (fails on the old code) |
| A11 | The Zoho region setting was put into the host the Zoho client secret and refresh token are sent to (`accounts.zoho.<region>`); a value like `evil.com/x?` sends them elsewhere | Low (owner-set; env or settings) | free text in a hostname | only Zoho's regions accepted, at save and at use (PR 3) | "the Zoho region can’t point…" |
| A12 | AI assistant: a record containing `</DATA>` could close the data block and pose as the owner | Low | delimiter not neutralised | markers in records replaced (PR 3). Verified: owner-only endpoint, no tools, answers shown as plain text (no auto-loaded images or links), sources are click-only http(s) links, buyer names/emails and keys not sent | "a record can’t close the assistant’s DATA block…" |
| A13 | Admin finance table inserted a sale's kind unescaped | Low | missing escape | escaped (PR 3) | code review |
| Q1 | My own first draft of the claims kept a stale "won" flag across retried mutations (both racers "won") | High (caught pre-merge) | flag not reset per run | reset on every run, 4 places (PR 2) | deterministic race tests |

### Verified, open

| ID | Finding | Sev. | Planned |
|---|---|---|---|
| D1 | Paid downloads: count read-modify-written in Stripe metadata, failures swallowed, buyer redirected to a reusable public Blob URL | High | **Fixed in PR 4**: a use is taken in one conditional write before any file is given (storage failure → 503, nothing given); older Stripe counts carry over; with a private store the buyer gets a 5-minute signed link (no copy). Tests: "ten clicks at the same moment hand out the file exactly five times", "a buyer gets a signed link that expires within minutes" |
| D2 | High-resolution masters live in public storage at random paths (obscurity, not access control) | High | **Fixed in PR 4 when a private store is connected** (owner decision 2026-12-05: private storage, after a price check). New scans upload privately; existing ones move a few per day, each copy compared byte for byte (SHA-256) before the public one is deleted; a scan is never pruned unless its replacement is confirmed. Without a private store: unchanged, with a plain-language admin warning. Not covered: the print file sent to Printful stays at an unguessable public URL (Printful fetches by URL). Receipts were already encrypted. **Not verified against a real private store** (unreachable from here): the signed-link calls follow `@vercel/blob` 2.9.0's types and docs |
| E1 | Previews could take live payments, send notices or create Printful orders | High | **Fixed in PR 4**: on a preview, a live Stripe key reads as unset (test keys work), no Printful order or print file is made, nobody is added to the mailing list, and every notice is marked [Preview]. Notices go only to the studio inbox, never to customers. Tests: tests/pr4-isolation.test.mjs (all fail on the old code) |
| B1 | No authenticated export or backup/restore of business records | High | **Fixed in PR 5**: owner-only backup (every encrypted record file as stored + listings, SHA-256 per file) and create-only restore (never overwrites; safe to repeat; damaged files refused; key mismatch reported). Demonstrated on a disposable install in `tests/pr5-backup.test.mjs` (fill → back up → wipe → restore → every record checked). Not included: photo/scan files (listed with counts and sizes). Limit: one file per request, max 2.8 MB (the records file is ~2.5 MB at the 10,000-expense limit). Not run on a real Vercel project from here |
| I1 | Fresh installation not yet verified end to end in a disposable environment | High | **Covered in PR 5 in-process**: `tests/pr5-fresh-install.test.mjs` runs empty storage → first sign-in → two-step setup → first listing → Stripe test-mode checkout → webhook → Sold → daily job (and its refusal without CRON_SECRET) → backup, through the real handlers with the fakes. **Still owed:** the same on a real new Vercel project in Stripe test mode (needs the owner's accounts; no spending). docs/INSTALL.md: every setting, costs, first-run checklist, upgrade and rollback |
| M1 | Financial reports | Medium | **PR 5**: fixed — sales from another installation on a shared Stripe account were counted as income (only the legacy `orderType` marker was excluded; now `ownership()`); the year was cut at a fixed Central offset (now the owner's `TIME_ZONE`, DST-aware). Tests: `tests/pr5-finance.test.mjs` (the ownership test fails on the old rule). **Documented, not changed (owner/accountant decisions):** gift-certificate sales are counted as income when sold (cash basis), not as a liability until redeemed; dispute amounts and the bank's dispute fee are not subtracted (shown flagged "disputed"); a year with more than 2,000 checkouts is truncated and says so; fees are Stripe's actual fees, and unknown (blank) until the charge settles |
| L1 | Bundled `blob-client.js` lacked third-party notices | Medium | **Fixed in PR 6** (THIRD-PARTY-NOTICES.md; pointer at the top of the bundle) |
| L2 | cross-spawn / zod advisories | Medium (not request-reachable) | **Fixed in PR 6** (overrides; `npm audit`: 0) |
| U1 | Photo uploads trusted the type the browser claimed; any bytes could be stored as an "image" | Medium | **Fixed in PR 6**: the first bytes must match JPEG, PNG or WebP. Test: `tests/pr6-upload.test.mjs` (HTML/SVG dressed as a photo refused; failed before). Scans (masters) are already limited to JPEG/PNG and size by the upload token and decoded by sharp before printing |

### Not yet audited

Mobile layout and accessibility of the admin (not part of this hardening
scope). Until audited, these are unknown, not "fine".

### Reviewed, no defect found (PR 3)

- **XSS:** every `innerHTML` in js/ was read. Public pages (main.js, gallery,
  projects, gift) escape record text; the pricing grid inserts js/config.js
  text unescaped, which is deploy-time code the owner controls, not stored
  data. Server pages use `escapeHtml`/`brand()`; the one gap is A9.
- **SSRF:** server fetches go to fixed hosts (Stripe, Printful, Anthropic,
  OpenAI, xAI, FormSubmit, Zoho) or to Blob URLs from the store's own
  listing (print masters, the manifest). The one gap is A11. AI image URLs
  are passed to the AI service, not fetched by the site.

## Independent review, 2026-12-05

Every item was first reproduced by a failing test (unless noted "already
correct", where the test now guards it), then fixed on the PR's own branch and
merged forward into the later stacked branches. Tests:
`tests/review-pr1.test.mjs`, `tests/vault-merge.test.mjs`,
`tests/review-pr2.test.mjs`, `tests/review-pr3.test.mjs`. Concurrency uses
the storage fake's barrier; "another server instance" is the same modules
with their in-memory state cleared; time is moved with a controlled
`Date.now`; faults (stale reads, missing ETags, 403/503 on chosen files)
are injected per file.

### PR 1 (storage)

| # | Finding | Before | Fix | Test (failed before) |
|---|---|---|---|---|
| R1.1 | Vault merge was whole-record "this device wins" | the other device's money figures overwritten | field-level three-way merge; a field both changed keeps the saved value in the record and BOTH values in `vault.conflicts` (persisted, sanitised, max 200) until the owner picks one in the admin banner | "the same money field changed on both…" |
| R1.2 | Edit-vs-delete | an edit here to a record deleted elsewhere was **silently dropped** | kept and flagged; a delete here of a record edited elsewhere keeps their edit and is flagged; the admin warns before leaving with unsaved changes | "edited here, deleted on the other device…", "deleted here, edited…" |
| R1.3 | A read with no ETag was accepted as exact | missing response/head ETag passed | `fetchExact` refuses (`err.unverified`) unless head() and the response both carry the same ETag; no read-modify-write happens. Evidence the store sends it: `@vercel/blob` 2.9.0's own `get()` reads `response.headers.get("etag")`. **Not verified against the live store from here** (blocked by the network policy): a store that stopped sending ETags would make saves fail loudly, not corrupt data | "a read with no ETag header…", "head() reporting no ETag…", "a sealed update refuses…" |
| R1.4 | Legacy record migration turned every error into "nothing saved" | `.catch(() => null)` | typed errors: `permission`, `unavailable`, `undecryptable`, `unverified`; only a confirmed not-found reads as absent | "a permission failure…", "a legacy record that can’t be decrypted…" |
| R1.5 | Migration failure could create an empty replacement | an outage on the old copy → empty record written under the new key | no write unless the old copy is confirmed absent; migrates once storage is back | "a storage outage on the legacy record…", "a storage outage during key migration…" |

### PR 2 (payments)

| # | Finding | Fix | Test |
|---|---|---|---|
| R2.1 | Pieces Sold before claims existed could be sold again | no claim + Sold in this round: only the historical winner (old code stamped `original_sale=won`) gets it; any other payment finds a `legacy` claim and is refunded | "a piece sold before sale claims existed…", "…historical winner’s own late retry…" |
| R2.2 | Listing round not checked in manifest changes | every status change checks `listing`; a payment for an ended round never touches the current listing and is refunded unless it was that round's winner | "a delayed webhook from an earlier listing round…", "a delayed failure from an earlier round…" (already correct) |
| R2.3 | Manual claims had no owner | per-save token; `releaseManualSale` releases only that token's claim | "a failed save releases only the by-hand claim it took itself" |
| R2.4 | Partial failure taking several manual claims left claims stuck (and the error escaped) | taken claims are given back; 503, nothing saved | "marking several pieces Sold: if one claim fails…" |
| R2.5 | Gift redemption vs refund/dispute race | after each redemption and on every refund/dispute webhook the ledger is compared with Stripe; an overdrawn certificate is flagged and the owner emailed once per state. **Limit:** Stripe and the ledger can't change in one atomic step; this detects and alerts, it can't prevent a refund made in the Stripe Dashboard mid-redemption | "a refund landing during a redemption is caught…" |
| R2.6 | A reused request id with a different amount was reported as done | refused with a conflict error | "a request id reused with a different amount…" |
| R2.7 | Delayed payments: failed/canceled could be re-reserved | handled by PaymentIntent state (succeeded → sold; processing → reserved; canceled / requires_payment_method → released and remembered per piece as failed, so a late "completed" or the sweep never re-reserves) | "a "completed" event arriving after the payment already failed…", "the daily sweep never recreates a reservation…", "…reserves a still-processing payment" (already correct) |
| R2.8 | Refund attempted on an unpaid PaymentIntent | a duplicate still clearing is marked `duplicate_pending` and refunded when it succeeds | "a duplicate payment still clearing is not refunded…" |
| R2.9 | Untagged payments matched by piece id alone | also requires the checkout's `success_url` host to be this site's (current or previous domain); a Stripe Price ID match is still enough | "an untagged payment naming a piece id is ours only with evidence…" |
| R2.10 | Leases not fenced | `beginOnce` returns a token; finish/abandon act only for the holder; a retry after an order is placed returns "already" | "a worker whose lease expired can’t finish or abandon…", "a fulfilment that outlives its lease…" |
| R2.11 | Crash recovery untested | crash after Printful accepted but before Stripe was stamped: the retry finds the order by `external_id`; one order (the fake Printful refuses a duplicate `external_id`, as Printful does) | "a crash after Printful accepted the order…" (already correct) |

### PR 3 (authentication)

| # | Finding | Fix | Test |
|---|---|---|---|
| R3.1/2 | Sign-in limits were per server instance | every wrong try is counted in shared encrypted storage (and in memory); 5 per address and 50 site-wide hold across instances | "five wrong tries spread over five server instances…", "a spread-out attack across instances…" |
| R3.3 | Bounded cost / firewall | cost bound: once the site pause starts, unknown addresses are refused before their password is checked, so at most about 51 writes per 15 minutes plus the owner's known addresses; each instance also has a hard budget of 60 writes per window (past it, that instance pauses unknown addresses). **Hosting dependency:** on the Hobby plan this is still a noticeable share of monthly storage operations under sustained attack. Recommended owner action (not done: production change): a Vercel Firewall rate-limit rule on `POST /api/verify`, e.g. 10 requests per 60 s per IP, action deny. The CLI and dashboard support `rate_limit` rules; which plans include them, and how many, couldn't be confirmed from the documentation available here, so check the Firewall tab | "storage cost stays bounded under a large attack" (≤ SITE_MAX + 25 writes for 1,000 tries) |
| R3.4 | Storage failure disabled protection silently | counts still enforced from memory, stricter (3 per address) while storage can't be read; the owner is emailed at most hourly that protection is degraded | "when the attempt records can’t be read…" |
| R3.5 | Password validity disclosed | with two-step on, a wrong password and a wrong code get the same answer; an empty code gets the same "type both" answer for any password (not checked, not counted); if the two-step setting can't be read, sign-in answers 503 rather than falling back to password-only. Before two-step is set up the password is the only factor, so "wrong password" reveals nothing more | "with two-step on, a wrong password and a wrong code get the same answer" |
| R3.6 | Revocation across instances | each instance re-reads the sign-out time at most every 10 s; if it can't be read, owner sessions are refused (fail closed) | "“sign out everywhere” on one instance…" (already correct), "if the revocation record can’t be read…" |
| R3.7 | Key-rotation migration failures | as R1.4/R1.5; tested with real records: vault expenses, a saved Stripe key, a helper and two-step state all readable after rotation; an outage mid-migration fails clearly and writes nothing | "rotating the data key keeps money records…", "a storage outage during key migration…" (already correct after R1.4) |

Tests changed because the requirement changed (not to fit a defect):
"a record edited on both devices…" (now field-level with kept conflicts);
"sign-in says whether…" → "never says which part failed"; the 1,000-tries
storage bound (≤5 → ≤ SITE_MAX + 5, because counts are now shared);
the site-pause attack now sends a code (an empty-code guess is no longer a
guess); `beginOnce` returns a token instead of `true`; the untagged-sale test
carries this site's `success_url`.

Remaining limitations: nothing here was run against the real Vercel Blob,
Stripe or Printful; cross-instance behaviour is simulated in one process;
the 5-second read cache means two instances can each accept a guess or two
past the limit within that window; the 10-second sign-out cache bounds how
fast "sign out everywhere" reaches other instances.

## Second independent review, 2026-12-05

Reviewed heads: PR 1 15b915a, PR 2 aa5623d, PR 3 020c4bc, PR 4 2df2567, PR 5
1441ddf, PR 6 4bb3c27. Each confirmed defect was reproduced by a failing test
first; "verified" marks items that already behaved correctly and now have a
guarding test. Tests: `review-pr1`, `vault-merge`, `review-pr2`,
`review-pr3`, `review2-pr4`, `review2-pr4-preview`, `pr5-backup`,
`pr5-finance`, `pr6-upload`.

| Item | Result |
|---|---|
| PR1.1 ETag semantics on real Blob | **Not verified (no access)**: gate step G2. Evidence so far: `@vercel/blob` 2.9.0's own `get()` reads the ETag from the response header |
| PR1.2 head OK, read 404 / other version | **Fixed**: a 404 after head was read as "nothing saved" (empty record could overwrite). Now retried, then `unavailable`. Version disagreeing on every read: verified refused |
| PR1.3 ambiguous failures vs absence | Fixed with PR1.2; typed errors (R1.4) cover the rest |
| PR1.4 conflicts across reload/devices | Verified: kept after save, visible on another device, resolved on one and gone on the other |
| PR2.1 payments without a listing round | **Fixed**: they were tied to the CURRENT round; now always round 0 (they predate rounds), so never a newer listing |
| PR2.2 historical winners | **Fixed**: a winner stamped by the old code arriving after a relist was refunded; now kept, no new sale |
| PR2.3 legacy ownership | Untagged payments need this site's `success_url` (or a listing's Price ID). Migration: none needed; old domains via `PREVIOUS_SITE_DOMAINS`; unproven untagged payments are listed for the owner, never acted on or counted |
| PR2.4 sweep re-processing | Verified: a second sweep makes no Stripe writes, refunds or emails |
| PR2.5 refund/dispute during redemption | Verified for both (detected, flagged, owner emailed) |
| PR2.6 consistency limits | Documented accurately: Stripe and this site's storage are never updated atomically together. Every cross-system step is idempotent (Stripe idempotency keys, Printful `external_id`, durable claims) and reconciled (daily sweep, refund/dispute webhooks, overdrawn-gift alerts). A refund issued in the Stripe Dashboard at the same moment as a redemption is detected afterwards, not prevented |
| PR3.1/3.2 distributed limiting in outages | **Fixed: fails closed.** While the shared sign-in records can't be read or written, sign-in is refused (503) except from owner addresses this instance already knows; the owner is emailed. Instance memory is no longer used as protection |
| PR3.3 Vercel Firewall | Checked read-only: the team has no mysite project; codycarlson-art (same team) has no custom firewall rules (default firewall only). Plan availability of rate-limit rules isn't exposed by the API: owner checks the Firewall tab (gate G9). Listed as a recommended setup step, not required, because sign-in protection no longer depends on it |
| PR3.4 CSP in browsers | Chromium with desktop, iPhone 15 and Pixel 7 emulation: 0 violations on all 7 pages. **Real Mobile Safari and desktop Safari/Firefox not run** (only Chromium is available here): gate G8 |
| PR3.5 revocation / key rotation on real storage | Simulated across instances and with outages (tests). Real storage: gate G6 |
| PR3.6 setup accuracy | Required: password 16+, two-step, `STUDIO_DATA_KEY` 32+, `CRON_SECRET`, details, payments, email, a listing, a test purchase, and (when downloads are sold) the private store. Recommended (not required): the firewall rule |
| PR4.1–4.5 preview isolation | **Fixed (critical)**: previews pruned/migrated/overwrote production scans (old prune deleted every other scan of a piece). Now every write and delete goes through `api/_media.js`: previews write only under `preview/` and may change only their own namespace; maintenance never runs outside production. Test seeds a shared store with production objects, runs every preview operation, asserts each is byte-for-byte unchanged |
| PR4.6–4.8 current scan | **Fixed**: "newest file" replaced by a durable `master-<piece>` record set only after the upload exists and decodes; pruning keeps the committed scan and anything under an hour old, so racing replacements can't delete each other; nothing pruned without a committed scan |
| PR4.9 migration collision | **Fixed**: a different, pre-existing private file was deleted; now both kept and reported |
| PR4.10/4.11 download allowance | **Fixed**: a failed delivery consumed a use; now given back. Count documented as links handed out (authorizations), not completed downloads |
| PR4.12 private store required | **Fixed**: new download sales refused without it (`ALLOW_PUBLIC_DOWNLOADS=1` for an existing site); setup step required when downloads are offered |
| PR4.13 signed links | Documented (INSTALL.md): 5-minute links, 5 uses, 30 days; downloaded files can't be revoked |
| PR4.14 limits | Measured locally: a 108 MP / 42 MB scan's header check 1 ms; print file 5.1 s, +274 MB RSS (well inside a 2 GB function). Downloads never pass through a function (signed link). Real Vercel timing: gate G4 |
| PR5.1/5.2/5.13 disaster recovery incl. images | **Fixed**: `scripts/media-backup.mjs` backs up and restores photos, scans and print files file by file with checksums (preflight before any write); total-loss test restores records and artwork and checks the bytes |
| PR5.3/5.4 installation/environment scope | **Fixed**: backups hold only this environment's records; restore refuses another environment or installation (a fresh site may take its own earlier installation's backup unless `INSTALLATION_ID` pins another) |
| PR5.5–5.8 preflight, authenticity, staged | **Fixed**: begin (version, HMAC signature, env, installation, paths, duplicates, sizes) → stage (checksum + opens with this site's keys via AES-GCM, object, belongs at its path; listings parse) → commit only when all staged; resumable |
| PR5.9 partial activation | Ordered commit: records, then money state, then settings, then two-step last; create-only; staging never live |
| PR5.10 consistent backup | **Fixed**: per-file versions re-checked after copying; changed files re-copied until a clean pass |
| PR5.11 fresh-install restore auth | The owner must sign in and set up two-step (a fresh site requires it); the backup never replaces that two-step state unless named; settings replace needs the password re-typed, previous copy kept |
| PR5.12 untagged foreign transactions | **Fixed**: counted only with evidence they started here; otherwise listed as unverified |
| PR6.1/6.2 clean audit | Verified on a clean `npm ci`: 0 vulnerabilities; overrides in place; `@vercel/oidc` and `@vercel/cli-config` load with zod 4.6.7; 298 tests pass |
| PR6.3 notices vs bundle | **Fixed**: rebuilding the bundle with a metafile showed `@vercel/oidc`, `jose`, `async-retry`, `retry`, `throttleit`, `is-node-process` were missing from the notices; added with their stated licenses |
| PR6.4–6.6 image validation | **Fixed**: photos are decoded (format must match the claim, ≤60 MP / 20000 px, full decode catches a corrupt body); scans are checked from their header before they can become current (≤300 MP / 40000 px). Tests: corrupt body, decompression-bomb header (refused in < 2 s), mismatched type |
| PR6.7/6.8 | LICENSE.md unchanged; version stays 2.0.0-rc.1 |

## Pull requests

| PR | Scope | Status |
|---|---|---|
| hipaasynth-svg/mysite#1 | Storage integrity | open, CI green |
| hipaasynth-svg/mysite#2 | Payment integrity (stacked on #1) | open |
| PR 3 (this branch) | Authentication and security hardening; this document | in progress |
| PR 4 (stacked on #3) | Private storage, downloads, environment isolation | open (draft) |
| PR 5 (stacked on #4) | Backup, restore, installation, financial accuracy | open (draft) |
| PR 6 (stacked on #5) | Dependencies, licenses, upload check, release notes, version 2.0.0-rc.1, final recommendation | open (draft) |

## Test results

| Point | `npm run check` (Node 24.22.1) |
|---|---|
| Baseline 9e1118d | 147 pass, 0 fail |
| PR 1 | 166 pass, 0 fail |
| PR 2 | 187 pass, 0 fail |
| PR 3 (before review) | 206 pass, 0 fail |
| After review fixes: PR 1 / PR 2 / PR 3 | 177 / 214 / 242 pass, 0 fail (PR 3: 3 consecutive full runs) |
| PR 4 / PR 5 / PR 6 | 255 / 267 / 269 pass, 0 fail (`npm run check`, PR 6 twice) |
| After the second review: PR 1 / 2 / 3 / 4 / 5 / 6 | 181 / 222 / 252 / 274 / 293 / 298 pass, 0 fail (PR 6: clean `npm ci`, two runs) |

CI passing is not a security verification: the tests cover the behaviours
listed, with mocks of Stripe, Printful, email and Blob storage that model
conditional writes and idempotency keys. No real payment, refund, print order
or email was made in testing.

## Decisions needed from the owner

1. ~~Private storage (D2)~~ Decided: private Blob store (see 3). Original options: Options:
   (a) keep public Blob with unguessable paths, short-lived copies and honest
   wording (lowest cost, weakest); (b) private Blob storage served only through
   an authenticated function (if available on the account's plan: verify
   pricing first); (c) encrypt masters at rest and decrypt in a function
   (no new service; CPU and bandwidth cost per download). Recommendation
   pending a cost check.
2. ~~Sign-in pause length~~ Decided 2026-12-05: 15 minutes.
3. Decided 2026-12-05: private storage for paid files and scans (after a
   price check), and previews blocked from customer email and print orders.

## Installation requirements (so far)

Required in Vercel: `ADMIN_PASSWORD` (16+), `STUDIO_DATA_KEY` (long random),
`CRON_SECRET` (16+ random), a connected Blob store, `site.url` in
`js/config.js` (or `SITE_URL`), Stripe keys and webhook. Recommended:
`INSTALLATION_ID`. Optional: `GIFT_CODE_SECRET`, `PREVIOUS_SITE_DOMAINS`,
Printful token, email, AI key. Recommended for anyone selling downloads:
a private Blob store connected with the variable prefix `PRIVATE_BLOB`
(`PRIVATE_BLOB_READ_WRITE_TOKEN`); check Vercel's Blob pricing for the plan
first. Full list and costs: PR 5.

## Commercial release checklist

- [x] Baseline recorded on Node 24
- [x] Concurrent writes can't silently lose records (PR 1, pending merge)
- [x] One winning sale per original; duplicates refunded once (PR 2, pending merge)
- [x] Gift balances can't be over-redeemed (PR 2, pending merge)
- [x] Retries can't create duplicate print orders (PR 2, pending merge; mock-verified)
- [x] Installations can't act on each other's payments (PR 2, pending merge)
- [x] Preview environments can't cause production side effects (PR 4)
- [x] Purchased files protected once a private store is connected (PR 4; owner creates the store after a price check); download limit atomic
- [x] Security hardening: A1–A13 fixed; strict CSP enforced; XSS/SSRF review and AI assistant audit done (PR 3)
- [x] Backup and restore demonstrated on a disposable installation (PR 5, in-process; a real-project run is still owed)
- [~] Fresh installation tested end to end in Stripe test mode (PR 5 in-process with fakes; real new Vercel project still owed)
- [x] Financial accuracy audit (PR 5: two defects fixed, four accounting choices documented)
- [x] AI assistant, XSS, SSRF (PR 3) and upload (PR 6) audits
- [x] Dependencies, notices, release notes, upgrade and rollback docs (PR 6; docs/INSTALL.md, CHANGELOG 2.0.0-rc.1)
- [ ] Release gate on a real preview deployment (below)
- [ ] Owner has reviewed and merged the required PRs

**Recommendation: NO-GO** until every box above is checked.

## Real-environment release gate (NOT RUN)

Automated tests use stand-ins for Vercel Blob, Stripe, Printful and email.
None of the steps below has been run: there is no mysite Vercel project, this
sandbox can't reach Vercel Blob (network policy), and they need the owner's
accounts. Nothing here may use production data, live Stripe keys, real
customer addresses or live Printful.

**Owner setup (once, no spending beyond Vercel's normal storage use):**
create a disposable Vercel project `mysite-gate` from the PR 6 branch (Hobby
or the team's plan), connect TWO new Blob stores (public; private with prefix
`PRIVATE_BLOB`), set `ADMIN_PASSWORD`, `STUDIO_DATA_KEY`, `CRON_SECRET`,
`SITE_URL` (the project's URL), Stripe **test** keys, and a Stripe **test**
webhook to `https://<project>/api/webhook`. Printful: leave unset (prints
are then refused) or use a Printful sandbox if available. Delete the project
afterwards.

| # | Check | How | Pass when |
|---|---|---|---|
| G1 | Fresh installation | Open `/admin`, sign in, set up two-step, follow the checklist | every required step can be completed as written |
| G2 | Real Blob reads and conditional writes | Save a price in two tabs without reloading | second save is merged or refused; never "version couldn't be confirmed" on a normal save |
| G3 | Private upload and signed download | Upload a scan, offer a download, buy it (test card 4242…) | link works ≤5 min, then 403; 5 uses then "used up" |
| G4 | Hi-res handling | Upload a ~100 MB scan; buy a print in test mode with Printful sandbox (or watch the print-file step in logs) | commit succeeds; print file cut within the function limits |
| G5 | Payments | Two simultaneous test checkouts of one original; a refund; a delayed (ACH test) payment that fails and one that succeeds; a gift certificate sold and redeemed | one winner, one refund; failed payment releases; gift balance correct |
| G6 | Auth | Wrong tries from two devices; "sign out everywhere"; rotate `STUDIO_DATA_KEY` per docs/KEYS.md; change the password | limits shared; sessions end on all devices within 10 s; records readable after rotation |
| G7 | Backup and restore with images | Records backup + `scripts/media-backup.mjs backup`; delete the stores' contents (or new stores); restore media then records | every record and image back; no lockout |
| G8 | Browsers and CSP | Mobile Safari (iPhone), desktop Safari, Firefox, Chrome: home, piece, gift, admin, checkout | no CSP errors in the console; flows work |
| G9 | Cron and isolation | Run the cron from Vercel; open a PREVIEW deployment of the same project and upload/prune there | cron 200; production store unchanged by the preview |
| G10 | Docs and costs | Follow docs/INSTALL.md only; compare Vercel usage after a week | no step missing; costs as stated |

## Owner decisions

- Create the private store after checking Vercel's Blob pricing (D2).
- Add the Vercel Firewall rate-limit rule if the plan includes it (R3.3).
- Commercial license terms (LICENSE.md is untouched, as instructed).
- Whether gift-certificate sales should be reported as a liability until
  redeemed (M1; currently cash basis).


## Final independent review — proposed follow-up PR

- Backup path filtering now requires a recognized current or configured older encryption-key tag, as well as the correct environment. Ambiguous vault reads during restore preflight propagate rather than treating an installation as empty.
- Restore commit requires the explicit deployment maintenance switch; payment, webhook, cron, media and normal admin mutation routes reject requests while it is enabled. Pending staged objects are revalidated before live writes. The operator must isolate old deployments, drain existing writers, and disable external checkout links. This is not atomic activation across Blob objects.
- New master uploads must fully decode and pass a version/size check before becoming current. A 120 MP / 200 MiB ceiling is a conservative resource guard for this validation path, not a measured production limit.
- Regression tests added for maintenance interlock, unrelated encryption-key tags, and truncated image data. GitHub Actions and the real-environment gate must be checked; no live services or production data were used by this review.
- Commercial release remains NO-GO until the isolated deployment gate passes and the owner reviews the full stack.
