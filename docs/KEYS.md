# Keys: what they protect, how to back them up, recover and rotate them

Your private records (expenses, bills, logins list, supplies, piece costs,
receipt photos, connection settings, helper list, two-step sign-in, sale and
gift ledgers) are stored encrypted in your Vercel Blob store. They can only be
read with the key they were locked with. **If the key is lost, the records
can't be recovered by anyone, including the developer.** Back the keys up.

| Setting (Vercel → Settings → Environment Variables) | What it does | If you lose it |
|---|---|---|
| `STUDIO_DATA_KEY` | Encrypts every private record (AES-256-GCM; the key is derived with scrypt). 32+ random characters. | Records can't be read. Restore it from your backup. |
| `ADMIN_PASSWORD` | Your sign-in password (16+). On an older site **without** `STUDIO_DATA_KEY`, it is also the encryption key. | Set a new one in Vercel (see "Changing the password" for older sites). |
| `CRON_SECRET` | Lets Vercel's scheduler run the daily job. | Set a new one; nothing is lost. |
| `GIFT_CODE_SECRET` (optional) | Signs new gift-certificate codes. Codes already given out are stored on their payment and never change. | Set a new one; existing codes keep working. |
| `INSTALLATION_ID` (optional) | Marks which Stripe payments belong to this site. | Set the same value again (it's shown in Stripe on any payment's metadata as `install`). |

## Back up

1. Save `STUDIO_DATA_KEY` and `ADMIN_PASSWORD` in a password manager the day
   you set them. Vercel marks them sensitive, so you can't read them back
   from Vercel later.
2. Keep your two-step recovery codes in the same place.

## Changing the password

- **With `STUDIO_DATA_KEY` set:** change `ADMIN_PASSWORD` in Vercel and
  Redeploy. Your records aren't affected. Two-step sign-in stays on.
- **On an older site without `STUDIO_DATA_KEY`:** first add
  `STUDIO_DATA_KEY` and Redeploy (records move over the first time each is
  read), *then* change the password. If you already changed the password and
  your records look empty: add `ADMIN_PASSWORD_PREVIOUS` with the old
  password, Redeploy, open the admin (records are read and moved under the
  current key), then remove `ADMIN_PASSWORD_PREVIOUS`.

## Rotating the data key

Rotate if the key may have been exposed.

1. Copy the current `STUDIO_DATA_KEY` into a new setting,
   `STUDIO_DATA_KEY_PREVIOUS`.
2. Set `STUDIO_DATA_KEY` to a new random value (32+ characters). Save it in
   your password manager.
3. Redeploy. Each record is moved under the new key the first time it's
   read (the move never overwrites a newer copy).
4. Open every admin section once (records, connections, helpers) so the
   commonly used files move.
5. **Keep `STUDIO_DATA_KEY_PREVIOUS` set.** Rarely read files (an old receipt
   photo, a sale record from long ago) are only moved when something reads
   them, and need the previous key until then. Removing it early makes those
   files unreadable.

Known limitation: there is no "re-encrypt everything now" button yet, so the
previous key must stay set after a rotation (see docs/COMMERCIAL-READINESS.md).

## What the keys don't protect

Photos and the public listings are public by design. High-resolution scans
(what download buyers pay for) are in a private store when one is connected
(`PRIVATE_BLOB_READ_WRITE_TOKEN`, see docs/COMMERCIAL-READINESS.md, D2);
otherwise they are at unguessable public addresses and the admin says so.
The print file sent to Printful is always at an unguessable public address,
because Printful fetches it by URL.
