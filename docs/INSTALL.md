# Installing, upgrading, backing up and rolling back

The friendly walk-through is in the README ("Setting it up"). This page is the
complete reference: every setting, what it costs to run, and how to recover.

## Settings (Vercel → Settings → Environment Variables)

| Setting | Needed? | What for |
|---|---|---|
| `ADMIN_PASSWORD` | **Required** | Your sign-in password, 16+ characters. |
| `STUDIO_DATA_KEY` | **Required** | Encrypts your records. 32+ random characters, saved in your password manager. Without it, records are locked with the password (see docs/KEYS.md). |
| `CRON_SECRET` | **Required** | Lets Vercel's scheduler run the daily job (morning email, clean-up, finishing paid orders whose Stripe notice went missing). 16+ random characters. |
| `BLOB_READ_WRITE_TOKEN` | Set for you | Added when you connect the Blob store (Storage → Create → Blob). |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | To sell | Usually pasted in the admin (Connections → Payments) instead. Use **test** keys first. Previews refuse live keys. |
| `SITE_URL` | Recommended | Your site's address (https://…), if not in js/config.js. Used for links in emails and checkout. |
| `INSTALLATION_ID` | Recommended | Marks which Stripe payments are this site's. Made for you if unset; **never change it once you have sales**. |
| `PRIVATE_BLOB_READ_WRITE_TOKEN` | **Required to sell downloads** | A second, **private** Blob store (Storage → Create → Blob → access Private; connect it with the variable prefix `PRIVATE_BLOB`). Keeps paid scans private. Check Vercel's Blob pricing for your plan first. |
| `ALLOW_PUBLIC_DOWNLOADS` | Only for an existing site | `1` to keep selling downloads from public storage (not recommended). |
| `TIME_ZONE` | Optional | Your time zone for the yearly sales report, e.g. `America/Los_Angeles`. Default: Central. |
| `GIFT_CODE_SECRET` | Optional | Signs new gift-certificate codes. |
| `PREVIOUS_SITE_DOMAINS` | Optional | Old domains, comma-separated, after a move, so old gift certificates and downloads keep working. |
| `STUDIO_DATA_KEY_PREVIOUS`, `ADMIN_PASSWORD_PREVIOUS` | Only when rotating | See docs/KEYS.md. |
| `RESET_2FA` | Only to recover | Set to `1` to set up two-step sign-in again; remove afterwards. |
| AI, email, Printful keys | Optional | Pasted in the admin (Connections). |

## What it costs to run (2026-12; check current prices)

- **Vercel:** Hobby (free) works for a small site. Pro (about $20/month)
  for commercial use: Vercel's terms limit Hobby to non-commercial use.
- **Blob storage:** photos, records and the daily job fit in small amounts.
  Each sign-in failure, save, sale and download is one storage write; under a
  sign-in attack the site caps this (about 51 writes per 15 minutes, see
  docs/COMMERCIAL-READINESS.md, R3.3). A private store for scans adds its own
  storage; check pricing first.
- **Stripe:** per-transaction fees only.
- **Printful:** you pay per print order, out of the price the buyer paid.
- **AI assistant:** pay-as-you-go with whichever AI service you connect.
- **Recommended, free where your plan includes it:** a Vercel Firewall
  rate-limit rule on `POST /api/verify` (for example 10 per minute per
  address, action deny).

## First run checklist

1. Deploy, connect Blob, set the three required settings, Redeploy.
2. Open `/admin`, sign in, set up two-step sign-in, save the recovery codes.
3. Connections → Payments with **test** keys; Test.
4. List a piece, buy it with Stripe's test card `4242 4242 4242 4242`, check
   it turns Sold and the email arrives, then switch to live keys.
5. Make a backup (Backup → Download a backup) and store it with your
   `STUDIO_DATA_KEY`.

This exact path (empty storage → sign-in → two-step → first listing →
test-mode sale → Sold → daily job → backup) is automated in
`tests/pr5-fresh-install.test.mjs`, against the code's fakes for Stripe,
Blob and email. It has not been run on a real new Vercel project from here.

## Backup and restore (disaster recovery)

A full backup is two parts. Keep both, with your `STUDIO_DATA_KEY`:

1. **Records** (Admin → Backup → Download a backup): every encrypted record
   file of this site (expenses, bills, settings and connection keys, helpers,
   sales claims, gift ledgers, download counts, which scan is current) and
   the listings, signed with a key derived from `STUDIO_DATA_KEY`. If records
   change while it copies (a sale lands), it re-copies until consistent.
2. **Photos and scans** (from your computer, not the admin, because big images
   don't fit in one file):

   ```
   BLOB_READ_WRITE_TOKEN=… PRIVATE_BLOB_READ_WRITE_TOKEN=… \
     node scripts/media-backup.mjs backup ./media-backup
   ```

   Copy the tokens from Vercel → Storage → your store → .env.local tab. It
   saves every photo, scan and print file with a checksum list.

**Restoring after a total loss** (new Vercel project or new store):

1. Deploy, connect the store(s), set the SAME `STUDIO_DATA_KEY`,
   `ADMIN_PASSWORD` and `CRON_SECRET` as before, Redeploy.
2. Restore the media first, with the NEW store's tokens:
   `node scripts/media-backup.mjs restore ./media-backup`. It checks every
   file before writing any, and prints the store address change
   (`mediaHost`) if the store is new.
3. Open /admin, sign in and set up two-step sign-in (a fresh site requires
   it). Your new two-step setting is kept: the backup's is never put over
   it, so you can't lock yourself out.
4. Admin → Backup → Restore from a backup. Every file is checked first
   (version, signature, environment and installation, allowed files,
   duplicates, checksums, and that each record opens with your key and is
   well-formed). If anything is wrong, nothing is written. Then records go
   live in a safe order (records; sales claims, gift ledgers and download
   counts; settings and helpers; sign-in last). Files the new site already
   has (its first settings) are kept unless you type your password to
   replace them with the backup's (the site's copies are saved first).
   An interrupted restore can be run again and continues.

Demonstrated end to end, artwork files included, on a disposable install in
`tests/pr5-backup.test.mjs` (against the test stand-ins for Vercel Blob; see
docs/COMMERCIAL-READINESS.md for what is verified on real storage).

Limits: Vercel Blob has no quota API, so free space can't be checked before
a restore; a single record file over 2.8 MB can't go through the admin
(the records file is ~2.5 MB at the 10,000-expense limit).

## Preview deployments and storage

A preview can't take live payments, place print orders or email customers,
and it writes media only under `preview/` and never changes the live site's
files (api/_media.js). Strongest setup: give the Preview environment its own
Blob store (connect a second store to Preview only in Vercel), so a preview
can't reach production's files at all. Local development (`vercel dev`)
should also use its own store's token.

## Paid downloads

Selling downloads requires the private store (`PRIVATE_BLOB_READ_WRITE_TOKEN`);
until it is connected, download checkout is refused. An existing site that
accepts public files can set `ALLOW_PUBLIC_DOWNLOADS=1`. A buyer's link
works 30 days from purchase and 5 times; each use hands out a signed link
that works for 5 minutes. What is counted is a link handed out, not a
finished download (the file comes straight from storage). A file already
downloaded can't be taken back: refunds stop further downloads only.

## Upgrading

1. Make a backup.
2. Merge the new version into your copy (or pull it) and let Vercel deploy a
   **preview** first. Previews can't take live payments, place print orders or
   email customers. Check `/admin` there.
3. Promote to production.

Records upgrade in place: new fields are added when first saved; nothing is
dropped. Encrypted files move to a new key on first read (never overwriting).

## Rolling back

- **Code:** Vercel → Deployments → pick the previous deployment → Promote (or
  Instant Rollback). Records written by the newer version stay readable by
  the older one: changes are additive (for example, `vault.conflicts`,
  download counts in their own files).
- **Data:** restore from your latest backup onto a site whose copy is
  missing or damaged (restore never overwrites, so to replace a damaged
  record, delete that file in Vercel → Storage first).


### Restore maintenance mode (final independent review)

Before committing a records restore, disable external Stripe Payment Links and expire or settle outstanding Checkout Sessions. Pause fulfillment and other external writers. Set `RESTORE_MAINTENANCE=1` on every deployment with write access to the target stores, redeploy, remove access to old deployments, and wait for already-running functions and upload tokens to finish or expire. Keep backups of the original stores. For a new disposable installation, the same switch is required but there are no outstanding production operations to drain.

While enabled, checkout (including receipt downloads and QR purchases), gift processing, webhooks, cron, uploads, listing saves, subscriptions and normal studio actions return 503. Owner sign-in and authenticated backup/restore actions remain available. Stripe retries webhook deliveries; do not resume until the restore and reconciliation are verified. The switch is intentionally not automatically cleared. If restoration stops midway, leave it set, resume the same restore and inspect any conflicts. Clear the switch and redeploy only after verification; re-enable external checkout links afterwards. This is an operator-enforced maintenance window, not a cross-object transaction; old deployments and external Stripe operations cannot be stopped by an environment variable on a different deployment.

New high-resolution masters are fully decoded before activation; the conservative validation limit is 120 megapixels and 200 MiB compressed, in addition to the existing side limit. Existing masters are not automatically resized or deleted by this change. Actual function memory, execution time and private storage behavior must be verified on the release-gate project before commercial release.
