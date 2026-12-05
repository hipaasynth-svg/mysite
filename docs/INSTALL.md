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
| `PRIVATE_BLOB_READ_WRITE_TOKEN` | Recommended if you sell downloads | A second, **private** Blob store (Storage → Create → Blob → access Private; connect it with the variable prefix `PRIVATE_BLOB`). Keeps paid scans private. Check Vercel's Blob pricing for your plan first. |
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

## Backup and restore

- **Make one:** Admin → Backup → Download a backup. One `.json` file with every
  record file exactly as stored (still encrypted) plus your listings. Photos
  and scans stay in Blob storage and are only listed.
- **Restore:** Admin → Backup → Restore from a backup. Only missing records
  are put back; nothing on the site is overwritten, so it is safe to run
  twice. It needs the **same `STUDIO_DATA_KEY`** the backup was made with; the
  admin warns if the key doesn't match.
- Demonstrated on a disposable installation in `tests/pr5-backup.test.mjs`:
  fill, back up, wipe storage, restore, check every record.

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
