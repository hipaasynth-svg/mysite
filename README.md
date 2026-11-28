# mysite

A complete website for an artist or maker who sells their own work, with a
private studio admin behind it. It starts as an **empty slate**: no name, no
photos, no products. You fill in the blanks, and the site shows only what's
real. An empty section is hidden, never filled with stock photos or made-up
reviews.

## What it does

**For your customers**
- A home page with your work, a "current projects" slideshow, your bio,
  prices, classes or events, and an email signup.
- Card checkout through Stripe for one-of-a-kind pieces (Apple Pay, Google
  Pay and buy-now-pay-later included). Sold pieces mark themselves Sold.
- **Pick up in town:** buyers can pay online and collect locally.
- Prints and downloads made to order through Printful (optional).
- Gift certificates in any amount, with a code you can look up and redeem.
- A page per piece, printable price tags with a "scan to buy" QR code, and a
  sitemap, so search engines and phones find everything.
- Search basics done for you: page titles, descriptions, link previews,
  structured data for Google, alt text on every photo, and a sitemap that
  updates itself.

**For you (at /admin)**
- **Setup** walks you from empty to "ready to sell", checking each step for
  real.
- **Connections:** fill in the blanks to hook up Stripe, email, a mailing
  list, prints and an AI service. Each card says what it connects and what
  it's for.
- **Add a piece:** one photo, a price, done. The AI writer drafts the
  description and the alt text from the photo, and you edit it.
- **Budget, Expenses, Bills, Subscriptions, Supplies, Logins:** your
  business records, encrypted. Receipts are photographed and stored privately.
- **Costs & profit:** record what went into each piece, and the site works
  out what it cost, what you make at your price, and what you really made
  once it sells.
- **Assistant:** a personal agent on the AI you connect (Claude, ChatGPT or
  Grok). It reads your records and watches your money: overdue bills,
  subscriptions to cut, pieces priced under cost, what's selling. Ask it to
  **find local ways to advertise** and it searches for fairs, markets and
  groups near you, with links. It can't move money or change anything.
  Shape it in your own words under "Shape your assistant".
- A morning email when something needs you, and a status bar showing
  what's connected and working.

## Setting it up (about an hour)

You need free accounts at **GitHub**, **Vercel** and **Stripe**. An email
provider (Zoho Mail works), Printful and an AI service are optional.

1. **Copy this site.** On GitHub, click **Use this template** (or **Fork**).
2. **Fill in your details.** In your copy, open `js/config.js`, click the
   pencil, and fill in the `site` and `contact` blocks at the top (marked
   FILL IN). Everything else can wait. Click **Commit changes**.
3. **Put it online.** In Vercel: **Add New → Project →** pick your copy →
   **Deploy**.
4. **Add storage for photos and records.** In Vercel, open the project →
   **Storage → Create → Blob**, and connect it to the project.
5. **Set your admin password.** In Vercel → **Settings → Environment
   Variables**, add `ADMIN_PASSWORD` with a long password only you know.
   Also add `STUDIO_DATA_KEY` with a different long random value; it
   encrypts your records. Keep both somewhere safe, because losing
   `STUDIO_DATA_KEY` means losing your saved records. Then **Redeploy**.
6. **Open `/admin`** on your new site, sign in, and follow **Setup**.
   It takes you through your details, payments, email, your first piece,
   and one real test purchase (which you refund).
7. **Your own web address (optional).** In Vercel → **Settings → Domains**,
   add the domain you own, then put it in `site.url` in `js/config.js`.

## Changing things later

- **Words, prices, bio, classes:** `js/config.js`. Every section is
  explained right there.
- **Photos, pieces for sale, slideshow:** `/admin`.
- **Keys and connections:** `/admin` → Connections.

## Rules the site keeps for you

- **No fake reviews, no stock photos.** Empty stays empty until it's real.
- **Records are encrypted.** Logins hold only *where* each password is kept,
  never the password itself.
- **Two devices can't overwrite each other,** and a sale can't be undone by
  an old admin page left open.
- **Prices are checked against cost.** The site warns when something is
  priced below what it cost to make.

## For developers

- Plain Node on Vercel serverless functions (`api/`), with no build step.
- Everything about the business is in `js/config.js`. Pages in `templates/`
  carry `{{site.…}}` placeholders that `api/page.js` fills in.
- `npm test` runs the suite (also run by GitHub Actions on every change).
- `npm run check-static` confirms `home.html` matches the settings.
- After editing `js/config.js`, run `npm run sync-static`.
