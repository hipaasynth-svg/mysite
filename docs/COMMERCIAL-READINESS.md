# mysite: commercial readiness

A living record of the commercial-release hardening work: what was audited,
what was found, what is fixed (with the test that proves it), and what still
stands between this codebase and a commercial release. Each hardening PR
updates it.

**Current recommendation: NO-GO.** Payment and storage integrity blockers are
fixed in PRs awaiting review; security, private storage, backup/restore and a
verified fresh installation are not done yet (see the checklist at the end).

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
| cross-spawn 7.0.6 | critical (3 advisories) | `@vercel/blob → @vercel/oidc → @vercel/cli-exec → execa` | Windows-only command/argument injection when spawning processes. Not reachable from request handling on Vercel's Linux runtime; a non-breaking fix exists (`npm audit fix`). **Open: PR 6.** |
| zod 4.1.11 | high | `@vercel/blob → @vercel/oidc → @vercel/cli-config` | Memory exhaustion on oversized constrained collections; used to parse local CLI config, not request data. The only fix is a breaking `@vercel/blob` upgrade. **Open: PR 6 (evaluate the upgrade with tests).** |

Production licenses (from `package-lock.json`): MIT 46, Apache-2.0 19,
LGPL-3.0-or-later 10 (sharp's libvips binaries, fetched by npm at install, not
committed), ISC 4, BSD-3-Clause 1, 0BSD 1, MIT-0 1, mixed 4.
Bundled vendor files: `js/vendor/qrcode.js` (MIT, notice present);
`js/vendor/blob-client.js` (a minified bundle of `@vercel/blob/client`,
Apache-2.0, and its dependencies) **carries no third-party notices: open,
PR 6** (add a THIRD-PARTY-NOTICES file). This is an engineering inventory,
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
| A1 | Every wrong sign-in wrote a billed storage operation anyone could trigger | High | per-failure conditional write | in-memory counting; only a pause start is written, throttled (PR 3) | `security-hardening` "a bot hammering sign-in…" |
| A2 | Password compare didn't trim: a pasted space/newline locked the owner out | Medium | exact compare | trimmed both sides (PR 3) | "a stray space…" |
| A3 | Same error for a wrong password and a missing/wrong two-step code | Medium | one message | distinct messages; empty code not counted (PR 3) | "sign-in says whether…" |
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
| D1 | Paid downloads: count read-modify-written in Stripe metadata, failures swallowed, buyer redirected to a reusable public Blob URL | High | PR 4 |
| D2 | High-resolution masters and receipts live in public storage at random paths (obscurity, not access control) | High | PR 4 (needs a storage decision: see "Decisions needed") |
| E1 | Previews share storage with production except the manifest and sealed files; previews could send production email or create Printful orders | High | PR 4 |
| B1 | No authenticated export or backup/restore of business records | High | PR 5 |
| I1 | Fresh installation not yet verified end to end in a disposable environment | High | PR 5 |
| M1 | Financial reports: estimated fees vs actual, gift liability vs revenue, time zones, pagination past current limits | Medium | PR 5/6 (audit not yet complete) |
| L1 | Bundled `blob-client.js` lacks third-party notices | Medium | PR 6 |
| L2 | cross-spawn / zod advisories (above) | Medium (not request-reachable) | PR 6 |

### Not yet audited

Upload validation (part of Phase 5), mobile and accessibility checks. Until
audited, these are unknown, not "fine".

### Reviewed, no defect found (PR 3)

- **XSS:** every `innerHTML` in js/ was read. Public pages (main.js, gallery,
  projects, gift) escape record text; the pricing grid inserts js/config.js
  text unescaped, which is deploy-time code the owner controls, not stored
  data. Server pages use `escapeHtml`/`brand()`; the one gap is A9.
- **SSRF:** server fetches go to fixed hosts (Stripe, Printful, Anthropic,
  OpenAI, xAI, FormSubmit, Zoho) or to Blob URLs from the store's own
  listing (print masters, the manifest). The one gap is A11. AI image URLs
  are passed to the AI service, not fetched by the site.

## Pull requests

| PR | Scope | Status |
|---|---|---|
| hipaasynth-svg/mysite#1 | Storage integrity | open, CI green |
| hipaasynth-svg/mysite#2 | Payment integrity (stacked on #1) | open |
| PR 3 (this branch) | Authentication and security hardening; this document | in progress |
| PR 4 | Private storage, downloads, environment isolation | planned |
| PR 5 | Backup, restore, installation, financial accuracy | planned |
| PR 6 | Dependencies, licenses, release engineering, integration tests | planned |

## Test results

| Point | `npm run check` (Node 24.22.1) |
|---|---|
| Baseline 9e1118d | 147 pass, 0 fail |
| PR 1 | 166 pass, 0 fail |
| PR 2 | 187 pass, 0 fail |
| PR 3 (so far) | 206 pass, 0 fail (3 consecutive full runs) |

CI passing is not a security verification: the tests cover the behaviours
listed, with mocks of Stripe, Printful, email and Blob storage that model
conditional writes and idempotency keys. No real payment, refund, print order
or email was made in testing.

## Decisions needed from the owner

1. **Private storage for masters, receipts and purchased files (D2).** Options:
   (a) keep public Blob with unguessable paths, short-lived copies and honest
   wording (lowest cost, weakest); (b) private Blob storage served only through
   an authenticated function (if available on the account's plan: verify
   pricing first); (c) encrypt masters at rest and decrypt in a function
   (no new service; CPU and bandwidth cost per download). Recommendation
   pending a cost check.
2. **Sign-in pause length for the product (A4).** 15 minutes (current) vs a
   short pause with in-memory counting (as on codycarlson.art).

## Installation requirements (so far)

Required in Vercel: `ADMIN_PASSWORD` (16+), `STUDIO_DATA_KEY` (long random),
`CRON_SECRET` (16+ random), a connected Blob store, `site.url` in
`js/config.js` (or `SITE_URL`), Stripe keys and webhook. Recommended:
`INSTALLATION_ID`. Optional: `GIFT_CODE_SECRET`, `PREVIOUS_SITE_DOMAINS`,
Printful token, email, AI key. Full list and costs: PR 5.

## Commercial release checklist

- [x] Baseline recorded on Node 24
- [x] Concurrent writes can't silently lose records (PR 1, pending merge)
- [x] One winning sale per original; duplicates refunded once (PR 2, pending merge)
- [x] Gift balances can't be over-redeemed (PR 2, pending merge)
- [x] Retries can't create duplicate print orders (PR 2, pending merge; mock-verified)
- [x] Installations can't act on each other's payments (PR 2, pending merge)
- [ ] Preview environments can't cause production side effects (PR 4)
- [ ] Private records and purchased files protected (PR 4)
- [x] Security hardening: A1–A13 fixed; strict CSP enforced; XSS/SSRF review and AI assistant audit done (PR 3)
- [ ] Backup and restore demonstrated on a disposable installation (PR 5)
- [ ] Fresh installation tested end to end in Stripe test mode (PR 5)
- [ ] Financial accuracy audit (PR 5/6)
- [ ] AI assistant, XSS, SSRF, upload audits (PR 3/4)
- [ ] Dependencies, notices, release notes, upgrade and rollback docs (PR 6)
- [ ] Owner has reviewed and merged the required PRs

**Recommendation: NO-GO** until every box above is checked.
