// THE BLUEPRINT: every part of the site, what it does, where it's set, and
// what happens while it's blank. One file feeds every place the blueprint
// appears: a new site's first screen (/blueprint), the admin's Blueprint
// screen, and the README on GitHub (scripts/blueprint-docs.mjs). Change a part
// of the site, change its row here.
//
// Each row: [part, kind, what it does, [source, where it's set], while blank]
//   source: 'cfg' = a line in js/config.js, 'adm' = a screen in /admin,
//           'auto' = worked out by the site.
(function (root) {
  var C = 'cfg', A = 'adm', X = 'auto';
  var BLUEPRINT = {
    // The steps from an empty slate to selling, in order.
    steps: [
      { id: 'security', title: 'Lock your sign-in', how: 'The first time you sign in, set up two-step sign-in with an authenticator app on your phone, and save your 10 recovery codes.', where: '/admin' },
      { id: 'details', title: 'Your details', how: 'Fill in the site and contact blocks at the top of js/config.js (name, web address, email).', where: 'js/config.js' },
      { id: 'payments', title: 'Take payments', how: 'Admin → Connections → Payments: paste your Stripe keys, then Test.', where: '/admin' },
      { id: 'email', title: 'Get emails from the site', how: 'Admin → Connections → Email: your mailbox and an app password, then Test.', where: '/admin' },
      { id: 'piece', title: 'List something for sale', how: 'Admin → Add a piece: a photo and a price.', where: '/admin' },
      { id: 'test-purchase', title: 'Buy one thing yourself', how: 'Pay for a piece with your own card, check the email and the Sold mark, then refund it in Stripe.', where: 'your own phone' },
    ],
    // What the site costs to run, shown on the first screen so the owner
    // knows before they start. Each company sets its own prices: these are
    // approximate, so the note says to check. Change a number here when a
    // price changes. Each row: [what, cost, why / when, 'required'|'optional'|'per-sale']
    costs: {
      asOf: 'November 2026',
      summary: 'About $20 a month, plus your web address, plus a fee on each card sale. No one takes a cut of your sales beyond the card fee.',
      rows: [
        ['Hosting (Vercel Pro)', 'about $20 / month', 'Runs the site. Vercel’s free Hobby plan is for personal, non-commercial sites, so a site that sells needs Pro.', 'required'],
        ['Photo storage (Vercel Blob)', 'usually $0 extra', 'Pro includes an allowance that a small shop’s photos and records fit inside.', 'required'],
        ['The code (GitHub)', '$0', 'Your copy of the site lives in a free GitHub account.', 'required'],
        ['Web address (domain)', 'about $10–20 / year', 'Your own name, e.g. yourname.com. Until then the site works on a free vercel.app address.', 'optional'],
        ['Card payments (Stripe)', '2.9% + 30¢ per sale', 'Stripe’s standard US card rate, taken from each payment. No monthly fee.', 'per-sale'],
        ['Pay later (Klarna, Affirm)', 'about 6% + 30¢ per sale', 'Only on sales where the buyer chooses it. You can turn these off in Stripe.', 'per-sale'],
        ['Prints (Printful)', 'their price per order', 'Only when a print sells. You set your price above theirs; no monthly fee.', 'per-sale'],
        ['Email', '$0 to a few dollars / month', 'Inquiries are emailed to you for free; a business mailbox (e.g. Zoho Mail) depends on the plan you pick.', 'optional'],
        ['AI assistant', 'pay per use', 'Only if you connect one. The AI company bills you directly, usually cents per question.', 'optional'],
      ],
    },
    // The home page from top to bottom, for the page diagram. Each band:
    // [label, what fills it, height weight, hidden while blank?]
    layout: [
      ['Top banner: name, status, slideshow', 'hero.* · Admin → Home slideshow', 3, false],
      ['"Get involved" buttons', 'text.cta* · contact.*', 1, false],
      ['Second store (e.g. Sculptures)', 'Admin → Carvings', 2, true],
      ['Featured Work gallery', 'Admin → Featured gallery', 2, false],
      ['Main store (e.g. Paintings)', 'Admin → Paintings', 2, true],
      ['About', 'bio.* · Admin → About me photo', 1.5, true],
      ['Pricing', 'pricing[] · pricingNote', 1.5, true],
      ['Classes & events', 'offerings[]', 1.5, true],
      ['Inquiry form', 'text.inquiry*', 2, false],
      ['Collaborator', 'Admin → Collaborator', 1, true],
      ['Stay in Touch signup', 'text.signup* · Connections → Mailing list', 1.2, false],
      ['Footer', 'contact.* · sponsors[]', 0.8, false],
    ],
    pages: [
      ['Home page', '/', 'The page most visitors land on, top to bottom.', [
        ['"Books Open" pill', 'Label', 'A green dot and a status line at the top right.', [C, 'hero.availabilityLabel, hero.availabilitySubtext'], 'Hidden.'],
        ['Big name', 'Heading', 'Your name across the top.', [C, 'hero.heading (or site.name)'], 'Uses site.name.'],
        ['Line under the name', 'Text', 'What you make, e.g. "Painting · Pottery".', [C, 'hero.subheading'], 'Hidden.'],
        ['Project slideshow', 'Slides', 'Full-screen photos, each with a tag, title, blurb and button.', [A, 'Home slideshow'], 'The top becomes a plain banner.'],
        ['Slide button', 'Button', 'Opens your link, or the inquiry form pre-filled with the project.', [A, 'Home slideshow → button text and link'], 'Opens the inquiry form.'],
        ['Previous / Next / Pause', 'Buttons', 'Move through the slides.', [X, 'shown with 2+ slides'], 'Hidden.'],
        ['"Get involved" label', 'Text', 'Heading over the row of buttons.', [C, 'text.involveLabel'], 'Built-in wording.'],
        ['Commission a piece', 'Button', 'Jumps to the inquiry form.', [C, 'text.ctaCommission'], 'Built-in wording.'],
        ['See the work', 'Button', 'Jumps to Featured Work.', [C, 'text.ctaSeeWork'], 'Built-in wording.'],
        ['Book a demo', 'Button', 'Jumps to classes and events.', [C, 'text.ctaOfferings'], 'Hidden while no classes or events are listed.'],
        ['Give a gift', 'Button', 'Opens the gift certificate page.', [C, 'text.ctaGift'], 'Built-in wording.'],
        ['Get updates', 'Button', 'Jumps to the email signup.', [C, 'text.ctaUpdates'], 'Built-in wording.'],
        ['Follow', 'Button', 'Opens your Instagram.', [C, 'contact.instagram'], 'Hidden.'],
        ['Call', 'Button', 'Dials your number.', [C, 'contact.phone'], 'Hidden.'],
        ['Email', 'Button', 'Opens an email to you.', [C, 'contact.email'], 'Hidden.'],
        ['Second store (e.g. Sculptures)', 'Carousel', 'Pieces for sale with photo, price and Buy buttons.', [A, 'Carvings; heading in sculptureHeading'], 'Hidden.'],
        ['Featured Work', 'Gallery', 'Your best photos; tap to enlarge.', [A, 'Featured gallery'], 'A short "new photos are on their way" note.'],
        ['Main store (e.g. Paintings)', 'Carousel', 'Pieces for sale with photo, size, price and Buy buttons.', [A, 'Paintings; heading in availableHeading'], 'Hidden.'],
        ['Buy Now', 'Button', 'Card checkout with shipping. The piece marks itself Sold after payment.', [A, 'a price on the piece + Stripe on Connections'], 'Shows "Reserve this piece" (opens the inquiry form).'],
        ['Pick up in <town>', 'Button', 'Pay online, no shipping, collect in person. You get a "contact the buyer" email.', [C, 'local.pickup.enabled, local.pickup.label, local.pickup.note'], 'Hidden (shipping only).'],
        ['Store note', 'Text', 'A trust line under the store.', [C, 'storeTrustNote'], 'Hidden.'],
        ['More photo rows', 'Galleries', 'Studio, more work, smaller work.', [A, 'Studio / Stones / Rings galleries'], 'Hidden.'],
        ['About', 'Section', 'Your photo and a few paragraphs.', [C, 'bio.heading, bio.paragraphs (photo: Admin → About me photo)'], 'Hidden.'],
        ['Pricing', 'Section', 'Your rates: a flat rate or tiers per category.', [C, 'text.pricingTitle, pricingNote, pricing'], 'Hidden.'],
        ['Classes & events', 'Section', 'Bookable services with price, tiers, deposit and a Book button.', [C, 'offeringsHeading, offerings'], 'Hidden.'],
        ['Inquiry title and intro', 'Text', 'Heading and sentence over the contact form.', [C, 'text.inquiryTitle, text.inquiryIntro'], 'Built-in wording.'],
        ['Name / Email / Phone', 'Text boxes', "The customer's details (phone optional).", [X, 'checked before sending'], 'Always shown.'],
        ['Message', 'Text box', 'What they want.', [C, 'text.inquiryMessageLabel, text.inquiryMessagePlaceholder'], 'Built-in wording.'],
        ['Send Inquiry', 'Button', 'Emails the inquiry to you.', [C, 'text.inquiryButton (email: Connections)'], 'Built-in wording.'],
        ['Collaborator', 'Section', "A partner's photo, headline and bio.", [A, 'Collaborator'], 'Hidden.'],
        ['Stay in Touch', 'Section', 'Email signup for your list.', [C, 'text.signupTitle, text.signupIntro, text.signupButton'], 'Built-in wording.'],
        ['Signup email', 'Text box', 'A visitor joins your list.', [A, 'Connections → Mailing list'], 'Signups are emailed to you.'],
        ['Supported by', 'Footer', 'Logos of real sponsors.', [C, 'sponsors'], 'Hidden. Never fake badges.'],
        ['Footer contacts', 'Links', 'Email, phone, Instagram, gift certificates.', [C, 'contact.*'], 'Each hides on its own.'],
        ['Background', 'Photos', 'Full-screen photos behind the site.', [A, 'Background'], 'Plain dark background.'],
      ]],
      ['Piece page', '/piece/<name>', 'One page per piece, made from what you enter in Admin.', [
        ['Title, size, medium, price', 'Text', 'The details you entered.', [A, 'Paintings / Carvings card'], 'Only what is filled in.'],
        ['Story', 'Text', 'A few sentences about the piece; also its Google description.', [A, 'card → Story, or Draft story with AI'], 'Built from title, size and price.'],
        ['Photo alt text', 'Hidden text', 'Describes the photo for search and screen readers.', [A, 'card → Alt text, or Draft story with AI'], 'Built from title, medium, size and your name.'],
        ['Buy Now & ship', 'Button', 'Card checkout with a shipping address.', [A, 'price + Stripe'], '"Reserve this piece".'],
        ['Pick up in <town>', 'Button', 'Pay online, collect in person.', [C, 'local.pickup'], 'Hidden.'],
        ['Prints & downloads', 'Buttons', 'Printed copies and a hi-res file, made to order.', [A, 'card → Prints & downloads (Printful + a scan)'], 'Hidden.'],
        ['Search listing', 'Automatic', 'Title, description, link preview and structured data for Google.', [X, 'from the piece and your settings'], 'Always.'],
      ]],
      ['Gift certificates', '/gift', 'Sell a gift certificate in any amount, delivered instantly.', [
        ['Heading and intro', 'Text', 'What a certificate is for.', [C, 'giftCertificates.heading, giftCertificates.intro'], 'Built-in wording.'],
        ['Amount buttons', 'Buttons', 'Quick-pick amounts.', [C, 'giftCertificates.presets'], 'Default amounts.'],
        ['Other amount', 'Text box', 'Any amount within your limits.', [C, 'giftCertificates.min, giftCertificates.max'], 'Default limits.'],
        ['For / From / Message', 'Text boxes', 'Printed on the certificate.', [X, 'optional'], 'Always shown.'],
        ['Buy', 'Button', 'Stripe checkout, then a printable certificate with its code.', [A, 'Stripe on Connections'], 'Needs Stripe.'],
        ['Terms', 'Text', 'Printed on every certificate.', [C, 'giftCertificates.terms'], 'Built-in terms (no expiration).'],
      ]],
      ['Price tags', '/tag', 'Printable fold-over tags with a "scan to buy" QR code.', [
        ['Tag', 'Printout', 'Title, details, price and a QR code that opens checkout.', [A, 'Paintings / Carvings → Print price tag'], '"Nothing is available with a price".'],
        ['Tag footer', 'Text', 'Name, place, web address, phone.', [C, 'site.*, contact.phoneDisplay'], 'Only what is filled in.'],
      ]],
      ['Window page', '/window', 'A page for a QR code in a shop or studio window.', [
        ['Whole page', 'Switch', 'On or off.', [C, 'window.enabled, window.title, window.description'], 'Off: /window opens the home page.'],
      ]],
      ['Admin: getting set up', '/admin', 'Signed in with your admin password. Every screen is a tile; search finds pieces and screens.', [
        ['Blueprint', 'Screen', 'This map, with your setup progress. Opens first until setup is done.', [X, ''], '—'],
        ['Two-step sign-in', 'Sign-in', 'Signing in needs your password and a 6-digit code from your phone, so a guessed password isn’t enough. Set up the first time you sign in; 10 recovery codes for a lost phone.', [X, 'ADMIN_PASSWORD (16+ characters) in Vercel'], 'Set up at your first sign-in; nothing else opens until it is.'],
        ['Setup', 'Screen', 'Your details, payments, email, first piece, one real test purchase. Optional: prints, list, AI.', [X, 'each step checked for real'], '—'],
        ['Connections', 'Screen', 'One fill-in card per service with Save and Test. Changing Payments or Email takes your password again and emails you.', [A, 'Stripe, Email, Mailing list, Prints, AI'], 'Not connected.'],
        ['Helpers', 'Screen', 'Give someone you hire their own sign-in. They can add and edit your work; they can’t see money, records or settings, change payment links, or delete pieces. You can remove them any time and see what they did.', [A, 'Helpers'], 'Nobody but you can sign in.'],
        ['Status bar', 'Bar', 'What is connected and working, alerts, money totals.', [X, 'live checks + records'], '"All good".'],
      ]],
      ['Admin: selling', '/admin', 'Adding and managing work.', [
        ['Add a piece', 'Button', 'Asks which store, then opens a blank card.', [A, ''], '—'],
        ['Piece card', 'Form', 'Photo, title, medium, size, price, status, story, alt text, prints.', [A, 'Paintings / Carvings'], 'A new card.'],
        ['Draft story with AI', 'Button', 'Drafts the title, story and alt text from the photo. You edit before saving.', [A, 'AI on Connections'], 'Write them yourself.'],
        ['Save Changes', 'Button', 'Publishes your edits. Refuses if another device or a sale changed things first.', [X, ''], '—'],
        ['Sales & inventory', 'Screen', 'Every sale from Stripe: price, shipping, tax, fees, refunds, payout.', [X, 'read from Stripe'], 'Needs Stripe.'],
        ['Gift cards', 'Screen', 'Look up a code and record what has been used.', [A, ''], '—'],
      ]],
      ['Admin: money and records', '/admin', 'Private and encrypted; they save as you type.', [
        ['Budget', 'Screen', 'Each month: budget vs. spent per category, earnings, tax set-aside, what is left.', [A, 'categories, monthly amounts, tax %'], 'Starter categories, no limits.'],
        ['Expenses', 'Cards', 'Date, amount, what for, category, receipt photo (stored encrypted).', [A, ''], 'Empty.'],
        ['Costs & profit', 'Screen', 'Supplies, hours and other costs per piece; the site works out cost, margin and real profit.', [A, 'hourly rate optional'], '"No costs yet".'],
        ['Bills / Subscriptions', 'Cards', 'Due dates and renewals, with alerts.', [A, ''], 'Empty.'],
        ['Supplies', 'Cards', 'On hand, reorder point, cost each.', [A, ''], 'Empty.'],
        ['Logins', 'Cards', 'Where each password is kept, and whether two-step is on. Never the password.', [A, ''], 'Empty.'],
      ]],
      ['Admin: Assistant', '/admin → Assistant', 'Your personal agent on the AI you connect. It only reads; it never moves money or changes anything.', [
        ['Shape your assistant', 'Text box', 'Five starter notes on what it watches and how it talks. Keep, edit or delete them.', [A, ''], 'Built-in safety rules only.'],
        ['Find local ways to advertise', 'Button', 'Searches the web near you for fairs, markets, groups and calendars, with links.', [C, 'local.city, local.region'], 'Searches without a town.'],
        ['Ask', 'Text box', 'Anything about your business; tick "Search the web" for current events.', [A, 'AI on Connections'], 'Asks you to connect an AI.'],
      ]],
    ],
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = BLUEPRINT;
  else root.BLUEPRINT = BLUEPRINT;
})(typeof window !== 'undefined' ? window : globalThis);
