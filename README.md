# mysite

A complete website for an artist or maker who sells their own work, with a
private studio admin behind it. It starts as an **empty slate**: no name, no
photos, no products. You fill in the blanks, and the site shows only what's
real. An empty section is hidden, never filled with stock photos or made-up
reviews.

## The blueprint: start here

![Site blueprint: the steps from a fresh copy to selling, and the home page from top to bottom. Solid sections always show; dashed ones stay hidden until you fill them in.](docs/blueprint.svg)

A fresh copy opens on this same blueprint at its own web address (`/`), with each start step checked live. It stays there until you put a name in `js/config.js`; then `/` becomes your home page and the map moves to `/blueprint` and the admin's **Blueprint** screen.

**Where it starts**

1. **On the web**: Import the repo into Vercel and Deploy.
2. **Storage connected**: Vercel → Storage → Create → Blob.
3. **Admin password set**: Vercel → Environment Variables → ADMIN_PASSWORD, 16+ characters.
4. **Your name in the settings file**: js/config.js → site.name. Home page appears.
5. **Lock your sign-in** (in /admin): The first time you sign in, set up two-step sign-in with an authenticator app on your phone, and save your 10 recovery codes.
6. **Take payments** (in /admin): Admin → Connections → Payments: paste your Stripe keys, then Test.
7. **Get emails from the site** (in /admin): Admin → Connections → Email: your mailbox and an app password, then Test.
8. **List something for sale** (in /admin): Admin → Add a piece: a photo and a price.
9. **Buy one thing yourself** (in /admin): Pay for a piece with your own card, check the email and the Sold mark, then refund it in Stripe.

**What it costs to run.** About $20 a month, plus your web address, plus a fee on each card sale. No one takes a cut of your sales beyond the card fee.

| What | Cost | | Why |
|---|---|---|---|
| **Hosting (Vercel Pro)** | about $20 / month | Needed | Runs the site. Vercel’s free Hobby plan is for personal, non-commercial sites, so a site that sells needs Pro. |
| **Photo storage (Vercel Blob)** | usually $0 extra | Needed | Pro includes an allowance that a small shop’s photos and records fit inside. |
| **The code (GitHub)** | $0 | Needed | Your copy of the site lives in a free GitHub account. |
| **Web address (domain)** | about $10–20 / year | Optional | Your own name, e.g. yourname.com. Until then the site works on a free vercel.app address. |
| **Card payments (Stripe)** | 2.9% + 30¢ per sale | Per sale | Stripe’s standard US card rate, taken from each payment. No monthly fee. |
| **Pay later (Klarna, Affirm)** | about 6% + 30¢ per sale | Per sale | Only on sales where the buyer chooses it. You can turn these off in Stripe. |
| **Prints (Printful)** | their price per order | Per sale | Only when a print sells. You set your price above theirs; no monthly fee. |
| **Email** | $0 to a few dollars / month | Optional | Inquiries are emailed to you for free; a business mailbox (e.g. Zoho Mail) depends on the plan you pick. |
| **AI assistant** | pay per use | Optional | Only if you connect one. The AI company bills you directly, usually cents per question. |

*Approximate prices as of November 2026. Each company sets its own; check its pricing page before you sign up.*

**Every button and text box.** *Set in* says where: **Settings file** is a line in `js/config.js`, **Admin** is a screen in /admin, **Automatic** means the site works it out. *While blank* is what it does before you fill it in; nothing blank ever shows a placeholder or a stock photo.

<details>
<summary><b>Home page</b> <code>/</code>: The page most visitors land on, top to bottom.</summary>

| Part | What it does | Set in | While blank |
|---|---|---|---|
| **"Books Open" pill** (label) | A green dot and a status line at the top right. | Settings file: `hero.availabilityLabel, hero.availabilitySubtext` | Hidden. |
| **Big name** (heading) | Your name across the top. | Settings file: `hero.heading (or site.name)` | Uses site.name. |
| **Line under the name** (text) | What you make, e.g. "Painting · Pottery". | Settings file: `hero.subheading` | Hidden. |
| **Project slideshow** (slides) | Full-screen photos, each with a tag, title, blurb and button. | Admin: `Home slideshow` | The top becomes a plain banner. |
| **Slide button** (button) | Opens your link, or the inquiry form pre-filled with the project. | Admin: `Home slideshow → button text and link` | Opens the inquiry form. |
| **Previous / Next / Pause** (buttons) | Move through the slides. | Automatic: `shown with 2+ slides` | Hidden. |
| **"Get involved" label** (text) | Heading over the row of buttons. | Settings file: `text.involveLabel` | Built-in wording. |
| **Commission a piece** (button) | Jumps to the inquiry form. | Settings file: `text.ctaCommission` | Built-in wording. |
| **See the work** (button) | Jumps to Featured Work. | Settings file: `text.ctaSeeWork` | Built-in wording. |
| **Book a demo** (button) | Jumps to classes and events. | Settings file: `text.ctaOfferings` | Hidden while no classes or events are listed. |
| **Give a gift** (button) | Opens the gift certificate page. | Settings file: `text.ctaGift` | Built-in wording. |
| **Get updates** (button) | Jumps to the email signup. | Settings file: `text.ctaUpdates` | Built-in wording. |
| **Follow** (button) | Opens your Instagram. | Settings file: `contact.instagram` | Hidden. |
| **Call** (button) | Dials your number. | Settings file: `contact.phone` | Hidden. |
| **Email** (button) | Opens an email to you. | Settings file: `contact.email` | Hidden. |
| **Second store (e.g. Sculptures)** (carousel) | Pieces for sale with photo, price and Buy buttons. | Admin: `Carvings; heading in sculptureHeading` | Hidden. |
| **Featured Work** (gallery) | Your best photos; tap to enlarge. | Admin: `Featured gallery` | A short "new photos are on their way" note. |
| **Main store (e.g. Paintings)** (carousel) | Pieces for sale with photo, size, price and Buy buttons. | Admin: `Paintings; heading in availableHeading` | Hidden. |
| **Buy Now** (button) | Card checkout with shipping. The piece marks itself Sold after payment. | Admin: `a price on the piece + Stripe on Connections` | Shows "Reserve this piece" (opens the inquiry form). |
| **Pick up in <town>** (button) | Pay online, no shipping, collect in person. You get a "contact the buyer" email. | Settings file: `local.pickup.enabled, local.pickup.label, local.pickup.note` | Hidden (shipping only). |
| **Store note** (text) | A trust line under the store. | Settings file: `storeTrustNote` | Hidden. |
| **More photo rows** (galleries) | Studio, more work, smaller work. | Admin: `Studio / Stones / Rings galleries` | Hidden. |
| **About** (section) | Your photo and a few paragraphs. | Settings file: `bio.heading, bio.paragraphs (photo: Admin → About me photo)` | Hidden. |
| **Pricing** (section) | Your rates: a flat rate or tiers per category. | Settings file: `text.pricingTitle, pricingNote, pricing` | Hidden. |
| **Classes & events** (section) | Bookable services with price, tiers, deposit and a Book button. | Settings file: `offeringsHeading, offerings` | Hidden. |
| **Inquiry title and intro** (text) | Heading and sentence over the contact form. | Settings file: `text.inquiryTitle, text.inquiryIntro` | Built-in wording. |
| **Name / Email / Phone** (text boxes) | The customer's details (phone optional). | Automatic: `checked before sending` | Always shown. |
| **Message** (text box) | What they want. | Settings file: `text.inquiryMessageLabel, text.inquiryMessagePlaceholder` | Built-in wording. |
| **Send Inquiry** (button) | Emails the inquiry to you. | Settings file: `text.inquiryButton (email: Connections)` | Built-in wording. |
| **Collaborator** (section) | A partner's photo, headline and bio. | Admin: `Collaborator` | Hidden. |
| **Stay in Touch** (section) | Email signup for your list. | Settings file: `text.signupTitle, text.signupIntro, text.signupButton` | Built-in wording. |
| **Signup email** (text box) | A visitor joins your list. | Admin: `Connections → Mailing list` | Signups are emailed to you. |
| **Supported by** (footer) | Logos of real sponsors. | Settings file: `sponsors` | Hidden. Never fake badges. |
| **Footer contacts** (links) | Email, phone, Instagram, gift certificates. | Settings file: `contact.*` | Each hides on its own. |
| **Background** (photos) | Full-screen photos behind the site. | Admin: `Background` | Plain dark background. |

</details>

<details>
<summary><b>Piece page</b> <code>/piece/&lt;name&gt;</code>: One page per piece, made from what you enter in Admin.</summary>

| Part | What it does | Set in | While blank |
|---|---|---|---|
| **Title, size, medium, price** (text) | The details you entered. | Admin: `Paintings / Carvings card` | Only what is filled in. |
| **Story** (text) | A few sentences about the piece; also its Google description. | Admin: `card → Story, or Draft story with AI` | Built from title, size and price. |
| **Photo alt text** (hidden text) | Describes the photo for search and screen readers. | Admin: `card → Alt text, or Draft story with AI` | Built from title, medium, size and your name. |
| **Buy Now & ship** (button) | Card checkout with a shipping address. | Admin: `price + Stripe` | "Reserve this piece". |
| **Pick up in <town>** (button) | Pay online, collect in person. | Settings file: `local.pickup` | Hidden. |
| **Prints & downloads** (buttons) | Printed copies and a hi-res file, made to order. | Admin: `card → Prints & downloads (Printful + a scan)` | Hidden. |
| **Search listing** (automatic) | Title, description, link preview and structured data for Google. | Automatic: `from the piece and your settings` | Always. |

</details>

<details>
<summary><b>Gift certificates</b> <code>/gift</code>: Sell a gift certificate in any amount, delivered instantly.</summary>

| Part | What it does | Set in | While blank |
|---|---|---|---|
| **Heading and intro** (text) | What a certificate is for. | Settings file: `giftCertificates.heading, giftCertificates.intro` | Built-in wording. |
| **Amount buttons** (buttons) | Quick-pick amounts. | Settings file: `giftCertificates.presets` | Default amounts. |
| **Other amount** (text box) | Any amount within your limits. | Settings file: `giftCertificates.min, giftCertificates.max` | Default limits. |
| **For / From / Message** (text boxes) | Printed on the certificate. | Automatic: `optional` | Always shown. |
| **Buy** (button) | Stripe checkout, then a printable certificate with its code. | Admin: `Stripe on Connections` | Needs Stripe. |
| **Terms** (text) | Printed on every certificate. | Settings file: `giftCertificates.terms` | Built-in terms (no expiration). |

</details>

<details>
<summary><b>Price tags</b> <code>/tag</code>: Printable fold-over tags with a &quot;scan to buy&quot; QR code.</summary>

| Part | What it does | Set in | While blank |
|---|---|---|---|
| **Tag** (printout) | Title, details, price and a QR code that opens checkout. | Admin: `Paintings / Carvings → Print price tag` | "Nothing is available with a price". |
| **Tag footer** (text) | Name, place, web address, phone. | Settings file: `site.*, contact.phoneDisplay` | Only what is filled in. |

</details>

<details>
<summary><b>Window page</b> <code>/window</code>: A page for a QR code in a shop or studio window.</summary>

| Part | What it does | Set in | While blank |
|---|---|---|---|
| **Whole page** (switch) | On or off. | Settings file: `window.enabled, window.title, window.description` | Off: /window opens the home page. |

</details>

<details>
<summary><b>Admin: getting set up</b> <code>/admin</code>: Signed in with your admin password. Every screen is a tile; search finds pieces and screens.</summary>

| Part | What it does | Set in | While blank |
|---|---|---|---|
| **Blueprint** (screen) | This map, with your setup progress. Opens first until setup is done. | Automatic | — |
| **Two-step sign-in** (sign-in) | Signing in needs your password and a 6-digit code from your phone, so a guessed password isn’t enough. Set up the first time you sign in; 10 recovery codes for a lost phone. | Automatic: `ADMIN_PASSWORD (16+ characters) in Vercel` | Set up at your first sign-in; nothing else opens until it is. |
| **Setup** (screen) | Your details, payments, email, first piece, one real test purchase. Optional: prints, list, AI. | Automatic: `each step checked for real` | — |
| **Connections** (screen) | One fill-in card per service with Save and Test. Changing Payments or Email takes your password again and emails you. | Admin: `Stripe, Email, Mailing list, Prints, AI` | Not connected. |
| **Helpers** (screen) | Give someone you hire their own sign-in. They can add and edit your work; they can’t see money, records or settings, change payment links, or delete pieces. You can remove them any time and see what they did. | Admin: `Helpers` | Nobody but you can sign in. |
| **Status bar** (bar) | What is connected and working, alerts, money totals. | Automatic: `live checks + records` | "All good". |

</details>

<details>
<summary><b>Admin: selling</b> <code>/admin</code>: Adding and managing work.</summary>

| Part | What it does | Set in | While blank |
|---|---|---|---|
| **Add a piece** (button) | Asks which store, then opens a blank card. | Admin | — |
| **Piece card** (form) | Photo, title, medium, size, price, status, story, alt text, prints. | Admin: `Paintings / Carvings` | A new card. |
| **Draft story with AI** (button) | Drafts the title, story and alt text from the photo. You edit before saving. | Admin: `AI on Connections` | Write them yourself. |
| **Save Changes** (button) | Publishes your edits. Refuses if another device or a sale changed things first. | Automatic | — |
| **Sales & inventory** (screen) | Every sale from Stripe: price, shipping, tax, fees, refunds, payout. | Automatic: `read from Stripe` | Needs Stripe. |
| **Gift cards** (screen) | Look up a code and record what has been used. | Admin | — |

</details>

<details>
<summary><b>Admin: money and records</b> <code>/admin</code>: Private and encrypted; they save as you type.</summary>

| Part | What it does | Set in | While blank |
|---|---|---|---|
| **Budget** (screen) | Each month: budget vs. spent per category, earnings, tax set-aside, what is left. | Admin: `categories, monthly amounts, tax %` | Starter categories, no limits. |
| **Expenses** (cards) | Date, amount, what for, category, receipt photo (stored encrypted). | Admin | Empty. |
| **Costs & profit** (screen) | Supplies, hours and other costs per piece; the site works out cost, margin and real profit. | Admin: `hourly rate optional` | "No costs yet". |
| **Bills / Subscriptions** (cards) | Due dates and renewals, with alerts. | Admin | Empty. |
| **Supplies** (cards) | On hand, reorder point, cost each. | Admin | Empty. |
| **Logins** (cards) | Where each password is kept, and whether two-step is on. Never the password. | Admin | Empty. |

</details>

<details>
<summary><b>Admin: Assistant</b> <code>/admin → Assistant</code>: Your personal agent on the AI you connect. It only reads; it never moves money or changes anything.</summary>

| Part | What it does | Set in | While blank |
|---|---|---|---|
| **Shape your assistant** (text box) | Five starter notes on what it watches and how it talks. Keep, edit or delete them. | Admin | Built-in safety rules only. |
| **Find local ways to advertise** (button) | Searches the web near you for fairs, markets, groups and calendars, with links. | Settings file: `local.city, local.region` | Searches without a town. |
| **Ask** (text box) | Anything about your business; tick "Search the web" for current events. | Admin: `AI on Connections` | Asks you to connect an AI. |

</details>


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
2. **Put it online.** In Vercel: **Add New → Project →** pick your copy →
   **Deploy**. Open the address Vercel gives you: the site opens on its
   **blueprint**, the map above, with steps 3 to 5 checked live.
3. **Add storage for photos and records.** In Vercel, open the project →
   **Storage → Create → Blob**, and connect it to the project.
4. **Set your admin password.** In Vercel → **Settings → Environment
   Variables**, add `ADMIN_PASSWORD` with a password of **at least 16
   characters** only you know (a few unrelated words in a row works well;
   shorter ones are refused).
   Also add `STUDIO_DATA_KEY` with a different long random value; it
   encrypts your records. Keep both somewhere safe, because losing
   `STUDIO_DATA_KEY` means losing your saved records. And add
   `CRON_SECRET` with another random value of 16+ characters: it switches
   on the daily job (morning email, download clean-up, and a check that
   every paid order was finished). Then **Redeploy**.
5. **Fill in your details.** In your copy, open `js/config.js`, click the
   pencil, and fill in the `site` and `contact` blocks at the top (marked
   FILL IN). Everything else can wait. Click **Commit changes**. Once
   `site.name` is filled in, your address shows your home page instead of
   the blueprint (the map stays at `/blueprint` and in the admin).
6. **Open `/admin`** on your new site and sign in with your password. The
   first time, it asks you to **turn on two-step sign-in**: we email you a
   setup code, you scan a QR code with an authenticator app on your phone
   (Google Authenticator, Microsoft Authenticator, 1Password…), and you save
   10 recovery codes. From then on, signing in takes your password and the
   6-digit code from the app. Then follow **Setup**.
   It takes you through your details, payments, email, your first piece,
   and one real test purchase (which you refund).
7. **Your own web address (optional).** In Vercel → **Settings → Domains**,
   add the domain you own, then put it in `site.url` in `js/config.js`.

## Signing in, and getting back in

Signing in takes your password **and** the 6-digit code from the
authenticator app on your phone. Nobody else can get in with only your
password.

- **New phone, or lost it?** Sign in with your password and type one of
  your 10 **recovery codes** in the code box instead of the app's code.
  Each recovery code works once. Then set up the app on your new phone (see
  the next point) and you'll get 10 new codes.
- **Lost the phone *and* the recovery codes?** In Vercel → **Settings →
  Environment Variables**, add `RESET_2FA` with the value `1` and
  **Redeploy**. Sign in with your password: you'll be asked to set up the
  app again, with a new setup code emailed to the address in `js/config.js`.
  Then **delete `RESET_2FA`** and Redeploy (the admin shows a red warning
  until you do).
- **Email not working, so no setup code arrives?** In Vercel, add
  `TOTP_SETUP_CODE` with 8 or more digits you choose, Redeploy, and type
  that as the setup code. Delete it again afterwards.
- **Worried someone else is signed in?** In the admin, choose **Sign out
  everywhere**. Changing `ADMIN_PASSWORD` in Vercel (and Redeploying) also
  signs everyone out.
- **Too many wrong tries** pause sign-in for 15 minutes. Wait, then try
  again.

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

## License

mysite is **source-available** under the
[PolyForm Shield License 1.0.0](LICENSE.md), copyright HipAAsynth LLC. You
can run it, and change it, for your own business. You can't offer a product
or service that competes with it, such as selling setups, hosting or care
plans built on it. For that, ask HipAAsynth LLC for a separate license.
