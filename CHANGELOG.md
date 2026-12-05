# Changelog

Every change that affects an installation is listed here. The version is in
`package.json`; dependencies are pinned exactly in `package-lock.json`.

## 2.0.0-rc.1 (2026-12-05): commercial-readiness hardening, release candidate

A release candidate: every change below is tested in-process, but the
release gate in docs/COMMERCIAL-READINESS.md (checks on a real preview
deployment) has not been run yet.

### Upgrading from 1.13 (read before deploying)
1. **Make a backup first** (after deploying, Admin → Backup; before, keep a
   copy of `STUDIO_DATA_KEY` and `ADMIN_PASSWORD` in your password manager).
2. **`CRON_SECRET` is now required** (16+ random characters). Without it the
   daily job refuses to run (it used to accept any request claiming to be
   Vercel's scheduler).
3. **Set `STUDIO_DATA_KEY`** if you haven't (32+ characters). Not forced, but
   the admin shows a critical alert until it is.
4. **Previews need Stripe TEST keys.** A preview now treats a live key as
   unset, so live checkout on a preview stops working (on purpose).
5. **Keep `INSTALLATION_ID`** unchanged if you set one. Sales made before
   installation ids are still recognised (by the old domain tag, or by a
   Payment Link's price, or by a checkout that started on your own domain).
6. Optional: `PRIVATE_BLOB_READ_WRITE_TOKEN` (private store for paid scans),
   `TIME_ZONE`, a Vercel Firewall rate-limit rule on sign-in.

Nothing needs migrating by hand: records upgrade in place, and encrypted
files move to a new key on first read without overwriting.

### Second independent review (2026-12-05)
- Preview deployments can no longer change the live site's photos, scans,
  print files or downloads: they work under `preview/` only.
- Which scan is current is recorded after the upload is checked; replacing
  a scan can no longer delete another replacement or the only good scan.
- A failed download attempt no longer uses up one of the buyer's 5.
- Selling downloads requires the private store (`ALLOW_PUBLIC_DOWNLOADS=1`
  keeps an existing site's public downloads).
- Restore is checked in full before anything is written, then committed in a
  safe order; photos and scans are backed up with `scripts/media-backup.mjs`.
- Sign-in refuses (instead of counting per server) while its shared records
  can't be reached.
- Payments without a listing round never touch a newer listing; earlier
  winners keep their sale after a relist.
- Photos are decoded on upload (corrupt files and decompression bombs refused).

### Upgrading from 2.0.0-rc.1
- If you sell downloads: connect the private store, or set
  `ALLOW_PUBLIC_DOWNLOADS=1` to keep selling from public storage.
- Existing scans keep working; the first time you replace a scan, it becomes
  the recorded current one.

### Dependencies and uploads (PR 6)
- Photo uploads are checked by their first bytes: only real JPEG, PNG or
  WebP files are stored.
- `npm audit` reported 5 (1 critical, 4 high), all inside `@vercel/blob`'s
  tooling dependencies. `npm audit fix --force` would have downgraded
  `@vercel/blob` to 2.4.0 and broken private-file links; instead
  package.json `overrides` pin `zod` 4.6.7 and `cross-spawn` 7.1.2 (same
  major versions). `npm audit`: 0 vulnerabilities.
- THIRD-PARTY-NOTICES.md: license inventory of all 62 production packages,
  notices for the bundled `js/vendor/blob-client.js`, and the LGPL notice
  for sharp's libvips binaries.

### Backup, installation and money reports (PR 5)
- Admin → Backup: download one encrypted backup file of all your records
  and listings; restore puts back only what's missing and never overwrites.
- docs/INSTALL.md: every setting, running costs, first-run checklist,
  upgrading and rolling back.
- Sales reports no longer count another site's sales on a shared Stripe
  account, and the year follows your time zone (`TIME_ZONE`).

### Downloads, private storage and previews (PR 4)
- A paid download's 5 uses are counted in one atomic step before the file is
  given; ten simultaneous clicks get it five times. If the use can't be
  recorded, the buyer is asked to try again and nothing is handed out.
- Optional private store (`PRIVATE_BLOB_READ_WRITE_TOKEN`): new scans upload
  privately, buyers get a 5-minute signed link, and existing scans move over a
  few a day, each copy verified byte for byte before the public one is deleted.
  A scan is never deleted unless its replacement is confirmed. Without a
  private store the admin warns that paid files are only unguessable.
- Preview copies of the site can't take live payments, place print orders or
  add people to the mailing list, and their notices are marked [Preview].

### Independent review fixes (2026-12-05)
- Two devices editing records at once: merged field by field; a money figure
  both changed keeps both values until you pick one (top of the admin). An
  edit is never dropped because another device deleted the record.
- Storage reads must prove their version, and storage errors are never read
  as "nothing saved".
- Payments: old Sold pieces, relisted pieces, failed bank payments, duplicates
  still clearing and untagged payments from other sites are all handled
  safely; one-time jobs are fenced; gift certificates refunded mid-use alert
  you.
- Sign-in: wrong tries are counted across all servers; a storage problem
  doesn't switch protection off (you get an email); with two-step on, the
  site never says whether the password or the code was wrong.

### Storage integrity (PR 1)
- Listings: the first save to an empty store only creates the file, so two
  first saves can't overwrite each other; a read for a save is checked to be
  the exact version it claims (a CDN copy up to a minute old could otherwise
  be written back and undo a Sold mark).
- Financial records: saving is one atomic conditional write with a revision
  number, so two devices can't both pass the version check. A conflict
  returns the latest copy and the admin merges this device's unsaved changes
  onto it record by record (js/vault-merge.js) instead of asking for a reload
  that loses them.
- Records are never dropped to fit a limit: limits were raised (10,000
  expenses; 1,000 bills, subscriptions and logins; 2,000 supplies) and a save
  past one is refused with a message saying which list. Older saved records
  load in full.
- Connection settings, the helper list and setup ticks change atomically; the
  Zoho one-time code is exchanged exactly once, before the retryable write.
- Encrypted files: one version check per read, content verified against it;
  moving a legacy (admin-password) file under STUDIO_DATA_KEY never
  overwrites a newer copy.

### Payment integrity (PR 2)
- Originals: exactly one payment can win a piece. The winner is a durable
  claim (one conditional write); every other payment for that listing round
  is refunded once (stable idempotency key) and the studio is told. A
  winner's retries can't refund it; a crash between steps is finished by the
  next delivery or the daily sweep.
- Checkout holds: the first buyer holds a piece for their 30-minute
  checkout; the same browser gets its own checkout back; anyone else is told
  it's being checked out. (Before, the open checkout was handed to whoever
  asked next.)
- Marking a piece Sold by hand takes the sale claim, so an online payment
  arriving at the same moment is refunded; relisting starts a fresh round.
- Delayed payments (bank debits) reserve the piece while clearing, and
  release it if the payment fails.
- Installation isolation: every new session and payment is tagged with a
  stable installation id and environment (INSTALLATION_ID, or one made once
  and kept). Webhooks, gift lookups, downloads and print fulfilment act only
  on this installation's payments; a foreign print or download no longer
  falls through to original-sale handling. Older payments still match by
  their domain tag (and PREVIOUS_SITE_DOMAINS after a move).
- Gift certificates: redemptions go through an atomic ledger with one id per
  button press: no over-redemption under concurrency, no double redemption
  on retry, full history kept outside Stripe's 500-character metadata.
  Stamping a code never writes a balance. New codes are signed with
  GIFT_CODE_SECRET or a key derived from STUDIO_DATA_KEY, not the Stripe key.
- Return addresses (success, cancel, receipt and download links) come from
  the configured site address, never from Origin/Host/X-Forwarded headers.
- Print orders: a lease lets one request place an order at a time.
- Daily job: CRON_SECRET is required (the user-agent fallback is gone); it
  now also runs a reconciliation sweep of the last 3 days of checkouts; the
  morning email is claimed atomically.

### Security hardening (PR 3)
- Sign-in says whether the password or the two-step code failed; an empty
  code box isn't counted as a wrong try; the password comparison ignores a
  stray space or line break pasted into Vercel.
- Wrong sign-in tries are counted in memory; only the start of a pause is
  written to storage (throttled), so a bot can't run up storage operations.
  Fake admin headers on the public gallery aren't counted.
- A deliberate site-wide pause no longer locks the owner out: an address the
  owner fully signed in from in the last 30 days isn't held by it (it still
  needs the password and code, and its own per-address limit still applies).
- The client address prefers x-vercel-forwarded-for (set by Vercel).
- Request-size limits per route (16 KB sign-in/forms/checkout/gifts, 2 MB
  listings, 4 MB records), answered 413 before any work.
- Data key: a critical alert and the setup checklist insist on a 32+
  character STUDIO_DATA_KEY; STUDIO_DATA_KEY_PREVIOUS and
  ADMIN_PASSWORD_PREVIOUS move records to the current key the first time
  each is read; derived keys are cached. docs/KEYS.md explains backup,
  recovery and rotation.
- Content-Security-Policy enforced: scripts only from the site's own files
  (the last inline scripts moved to js/piece.js, js/img-fallback.js,
  js/blueprint-start.js), no plugins, no base-tag tricks, no framing by
  other sites; forms post only to the site and Stripe.
- Fixed: a piece title containing `</script>` could run script on the
  public piece page.
- Fixed: a session made in the same millisecond as "sign out everywhere"
  survived it.
- The Zoho region setting accepts only Zoho's regions (it's part of the
  address the Zoho secrets are sent to).
- The AI assistant's record block can't be closed early by text inside a
  record.
