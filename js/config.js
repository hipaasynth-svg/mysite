/**
 * SITE SETTINGS — fill in the blanks
 * ----------------------------------
 * This one file is everything about YOUR business: your name, web address,
 * contact details, town, prices, bio and section headings. Change it and the
 * whole site changes. Start with the "site" and "contact" blocks; the admin's
 * Setup screen tells you what's still missing.
 *
 * PHOTOS are managed separately from the admin page (/admin) and stored
 * online so they show up for every visitor — you don't edit those here.
 */
window.SITE_CONFIG = {

  // Full-screen background. You can now run a SLIDESHOW of up to 20 photos —
  // add them from the admin page (/admin) under "Background Slideshow" and
  // they cross-fade automatically. `backgroundImage` below is the single-image
  // fallback used before any slideshow photos are added (and while the admin
  // manifest is loading). Drop a file into assets/images/ and point to it here.
  // A quick way to preview a different image without editing this file:
  // add ?bg=https://example.com/photo.jpg to the page URL.
  backgroundImage: "", // e.g. "assets/images/my-studio.jpg" (or add photos in /admin)

  // How long each background slideshow photo stays before cross-fading (ms).
  backgroundSlideInterval: 6000,

  // ---- HERO: CURRENT PROJECTS SLIDESHOW -----------------------------------
  // The full-screen hero at the top of the page. Each slide is a photo with
  // its project's text laid over it. Slides are normally managed from /admin
  // → "Current Projects" (up to `max`); the `slides` below are only shown
  // until at least one project is added there. A fallback slide without an
  // `image` borrows a Background Slideshow photo (or `backgroundImage`).
  //   • tag      — short status above the title ("In progress", "Now open")
  //   • title    — the project name
  //   • blurb    — a sentence or two about it
  //   • ctaLabel — button text
  //   • ctaUrl   — button link (a full URL, or "#inquire", "#signup", …).
  //                Blank = the button opens the inquiry form pre-filled with
  //                the project's name.
  projects: {
    heading: "Current Projects",
    label: "Project",
    max: 8,
    interval: 7000, // ms each slide stays up before advancing
    // Shown only until you add projects in /admin. Leave empty for none.
    slides: [],
  },

  hero: {
    availabilityLabel: "",       // e.g. "Books Open" (blank hides it)
    availabilitySubtext: "",     // e.g. "Currently accepting new commissions"
    heading: "",                 // big name at the top; blank uses site.name
    subheading: "",              // e.g. "Painting · Pottery · Prints"
  },

  // WHO THIS SITE IS FOR. Everything that names the business (page titles,
  // search listings, emails, price tags, checkout pages, the AI writer's
  // house style) reads from here, so changing these changes the whole site.
  site: {
    name: "",              // FILL IN: your business or artist name
    owner: "",             // FILL IN: your first name ("Sam will text you")
    url: "",               // FILL IN: your web address, e.g. "https://www.yourname.com"
    domain: "",            // e.g. "yourname.com"
    place: "",             // where you make the work, e.g. "Portland, Oregon"
    placeShort: "",        // e.g. "Portland, OR"
    // How search engines and link previews describe the site.
    tagline: "",           // e.g. "Ceramic artist in Portland, OR"
    description: "",       // one or two sentences for Google
    shortDescription: "",  // one sentence for link previews
    about: "",             // a sentence or two about you, for search engines
    websiteDescription: "",
    role: "",              // e.g. "Ceramic Artist"
    keywords: "",          // comma separated
    skills: [],            // e.g. ["Pottery", "Glazing"]
    giftDescription: "",   // what a gift certificate can be used for
    initials: "",          // 1-3 letters for the browser tab icon
    shareImage: "",        // picture shown when the site is shared, e.g. "assets/images/share.jpg"
    shareImageAlt: "",
    geoRegion: "",         // country-state code, e.g. "US-OR"
    // Your Vercel Blob store's public host (Vercel → Storage → your store).
    // Leave blank: it's found automatically, just a little more slowly.
    blobHost: "",
  },


  contact: {
    email: "",          // FILL IN: where customers write to you
    phone: "",          // e.g. "+15035550123" (blank hides call buttons)
    phoneDisplay: "",   // e.g. "(503) 555-0123"
    instagram: "",      // e.g. "https://instagram.com/yourname" (blank hides it)
  },


  // Where the business is. Used for "Pick up in <town>" at checkout and so
  // the Assistant can look up local ways to advertise. Set pickup.enabled to
  // false to sell shipping-only.
  local: {
    city: "",       // e.g. "Portland"
    region: "",     // state or province, e.g. "OR"
    country: "US",  // two letters
    pickup: {
      enabled: false, // true adds "Pick up in <town>" beside Buy Now
      label: "",      // e.g. "Pick up in Portland"
      note: "",       // e.g. "Free. Pay now and I'll text you to set a time."
    },
  },


  // The /window page: the page the QR code in a shop or studio window opens.
  // Its words are written for this studio; a new site starts with it off
  // (/window then opens the home page) until its owner writes their own.
  window: {
    enabled: false,  // turn on once you've written your own /window page
    title: "",
    description: "",
  },


  // The page's buttons, form labels and section titles. Change any of them;
  // anything left out keeps the built-in wording.
  text: {
    involveLabel: "Get involved",
    ctaCommission: "Ask about a piece",
    ctaSeeWork: "See the work",
    ctaOfferings: "Classes & events",
    ctaGift: "Give a gift",
    ctaUpdates: "Get updates",
    pricingTitle: "Pricing",
    inquiryTitle: "Get in Touch",
    inquiryIntro: "Tell me what you have in mind and I'll get back to you personally.",
    inquiryMessageLabel: "Your message",
    inquiryMessagePlaceholder: "What you’re looking for, sizes, timing — whatever helps.",
    inquiryButton: "Send",
    signupTitle: "Stay in Touch",
    signupIntro: "Hear when new work is ready, plus events and news. An occasional note, nothing more. Unsubscribe anytime.",
    signupButton: "Keep me posted",
  },

  // How the intake form is submitted.
  // "mailto"  -> opens the visitor's email client pre-filled with their message (works with zero setup).
  // "endpoint" -> POSTs the form as JSON to `endpoint` below (e.g. FormSubmit.co, Formspree, a custom API URL).
  form: {
    submitMode: "endpoint", // "mailto" | "endpoint"
    endpoint: "/api/subscribe?kind=inquiry", // api/subscribe.js emails it through Zoho (or FormSubmit until Zoho is set up)
  },

  bio: {
    photo: "", // optional; or add your photo in /admin → About me photo
    heading: "About",
    paragraphs: [], // a few paragraphs about you; blank hides the section
  },


  // ---- PRICING -------------------------------------------------------------
  // `pricingNote` shows at the top of the section as a general guide.
  // Each category can be priced two ways:
  //   • a flat `rate` (e.g. "$250 per foot"), or
  //   • a list of `tiers` (name / price / description).
  // Edit freely — the layout adapts.
  pricingNote: "",

  pricing: [
    // Examples (delete the // to use):
    // { category: "Paintings", rate: "$2 per square inch", description: "Priced by canvas area." },
    // { category: "Pottery", tiers: [{ name: "Mug", price: "$40", description: "Wheel-thrown, glazed." }] },
  ],


  // ---- BOOKABLE SERVICES (classes, demos, events) --------------------------
  // Two offerings shown in their own section: each has a description, a required
  // deposit (shown as text), and a call-to-action that opens the inquiry form
  // pre-filled. Edit the copy and the `deposit` amounts here.
  //   • title       — the offering's name.
  //   • description — the paragraph shown in the card (the "description box").
  //   • deposit     — the required deposit amount, e.g. "$100".
  //   • depositNote — a short line under the deposit (what it covers).
  //   • insuranceNote — event insurance terms, shown under the deposit.
  //   • price       — what it costs, shown above the deposit (optional).
  //   • tiers       — [{ name, price, detail }], listed above the deposit (optional).
  //   • footnote    — small print under the tiers (optional).
  //   • cta         — the button label.
  //   • inquiry     — the message pre-written into the contact form when the
  //                   button is clicked.
  offeringsHeading: "Classes & Events",
  offerings: [
    // Bookable services (classes, demos, events). Example:
    // { id: "class", title: "Beginner class", description: "Two hours, all materials included.",
    //   price: "$65", deposit: "$20", depositNote: "Holds your seat.", cta: "Book a class",
    //   inquiry: "I'd like to book a beginner class." },
  ],


  // ---- GIFT CERTIFICATES (/gift) -------------------------------------------
  // Digital gift certificates sold through Stripe at /gift. The buyer picks an
  // amount (a preset or their own), adds who it's for and a message, pays,
  // and gets a printable certificate with a unique code right away. You look
  // codes up and record what's been used in /admin → "Gift Certificates".
  //   • presets — the quick-pick amounts (dollars)
  //   • min/max — limits for a custom amount; enforced by the server too.
  //               Keeping a ceiling limits exposure to stolen-card fraud,
  //               which targets gift cards. Bigger gifts can still be
  //               arranged by email.
  //   • terms   — printed on every certificate and shown on the page. "No
  //               expiration" keeps you clear of US rules that restrict
  //               expiry dates on gift certificates.
  giftCertificates: {
    heading: "Give the gift of original art",
    intro: "A gift certificate in any amount, delivered instantly as a printable certificate. Good toward anything I make or offer.",
    presets: [50, 100, 250, 500],
    defaultAmount: 100,
    min: 25,
    max: 2500,
    terms: "No expiration. Redeemable toward any purchase or booking. Can be used over several purchases. Not redeemable for cash except where required by law.",
  },

  // ---- PRINTS + DIGITAL DOWNLOADS (print-on-demand via Printful) ----------
  // Turned on per painting in /admin → Paintings for Sale → "Prints &
  // downloads": upload a high-resolution scan, then tick the formats that
  // painting should be offered in. The original can be sold, reserved or
  // still available — prints of a sold original keep selling.
  //
  // Every number below comes from Printful's live API (read 2026-09-28):
  //   • printfulVariantId — the exact Printful catalog variant printed.
  //   • costUsd           — what Printful charges for the item.
  //   • shippingUsd       — Printful's real quote for ONE unit to a US address.
  //                         Charged to the buyer at cost (one item per order).
  //   • minPx             — the scan's long edge needed for a sharp print
  //                         (~150 dpi). /admin warns below it.
  //   • aspect            — the print's shape (width:height). Printful fills
  //                         the whole sheet, so a painting of a different
  //                         shape gets cropped; /admin shows the warning.
  // `price` is what the buyer pays for the item. Run `npm run print-margins`
  // after changing a price or cost: it fails if anything drops under the
  // 40% margin floor after card fees.
  prints: {
    heading: "Prints & downloads",
    intro: "Reproductions printed and shipped to order by our print partner, plus a high-resolution file for printing at home. Prints ship to US addresses; shipping is shown at checkout.",
    products: [
      { id: "poster-12x16", label: 'Paper print, 12×16"', detail: "Enhanced matte art paper, unframed, ships rolled.", price: 29, printfulVariantId: 1349, costUsd: 11.11, shippingUsd: 4.99, minPx: 2400, aspect: "3:4" },
      { id: "framed-12x18", label: 'Framed print, 12×18"', detail: "Black wood frame with an acrylic front, ready to hang.", price: 75, printfulVariantId: 4398, costUsd: 32.77, shippingUsd: 10.89, minPx: 2700, aspect: "2:3" },
      { id: "canvas-18x24", label: 'Canvas, 18×24"', detail: "Canvas stretched over a wooden frame, ready to hang.", price: 89, printfulVariantId: 7, costUsd: 33.66, shippingUsd: 10.39, minPx: 3600, aspect: "3:4" },
      // Sizes that match the real paintings' shapes (16x20, 12x12, 24x36), so
      // their prints aren't trimmed. Costs and shipping read from Printful's
      // live API through /api/studio print-quote on 2026-11-26 (shipping is
      // the highest STANDARD rate to ND, CA, NY and FL; the same at all four).
      // Priced to clear the 40% floor even at Affirm's 6% + $0.30.
      { id: "poster-16x20", label: 'Paper print, 16×20"', detail: "Enhanced matte art paper, unframed, ships rolled.", price: 35, printfulVariantId: 3877, costUsd: 12.13, shippingUsd: 4.99, minPx: 3000, aspect: "4:5" },
      { id: "framed-16x20", label: 'Framed print, 16×20"', detail: "Black wood frame with an acrylic front, ready to hang.", price: 95, printfulVariantId: 4399, costUsd: 42.61, shippingUsd: 14.49, minPx: 3000, aspect: "4:5" },
      { id: "canvas-16x20", label: 'Canvas, 16×20"', detail: "Canvas stretched over a wooden frame, ready to hang.", price: 79, printfulVariantId: 6, costUsd: 28.56, shippingUsd: 10.39, minPx: 3000, aspect: "4:5" },
      { id: "poster-12x12", label: 'Paper print, 12×12"', detail: "Enhanced matte art paper, unframed, ships rolled.", price: 25, printfulVariantId: 4464, costUsd: 9.07, shippingUsd: 4.99, minPx: 1800, aspect: "1:1" },
      { id: "framed-12x12", label: 'Framed print, 12×12"', detail: "Black wood frame with an acrylic front, ready to hang.", price: 65, printfulVariantId: 4653, costUsd: 29.08, shippingUsd: 10.89, minPx: 1800, aspect: "1:1" },
      { id: "canvas-12x12", label: 'Canvas, 12×12"', detail: "Canvas stretched over a wooden frame, ready to hang.", price: 59, printfulVariantId: 823, costUsd: 21.93, shippingUsd: 10.39, minPx: 1800, aspect: "1:1" },
      { id: "poster-24x36", label: 'Paper print, 24×36"', detail: "Enhanced matte art paper, unframed, ships rolled.", price: 49, printfulVariantId: 2, costUsd: 18.25, shippingUsd: 7.99, minPx: 5400, aspect: "2:3" },
      { id: "framed-24x36", label: 'Framed print, 24×36"', detail: "Black wood frame with an acrylic front, ready to hang.", price: 179, printfulVariantId: 4, costUsd: 75.90, shippingUsd: 31.19, minPx: 5400, aspect: "2:3" },
      { id: "canvas-24x36", label: 'Canvas, 24×36"', detail: "Canvas stretched over a wooden frame, ready to hang.", price: 139, printfulVariantId: 825, costUsd: 52.02, shippingUsd: 10.39, minPx: 5400, aspect: "2:3" },
    ],
    download: {
      label: "Hi-res digital download",
      detail: "A high-resolution JPEG for printing at home or framing. Personal use only: no resale, reproductions for sale, or commercial use. Copyright stays with the artist.",
      price: 15,
      minPx: 3000,
    },
  },

  // ---- AVAILABLE NOW (finished pieces for sale, with Stripe checkout) ------
  // Finished work a visitor can BUY right now with a card, instead of only
  // commissioning something new. Each piece renders as a card showing its
  // photo, size, and PRICE, with a Buy button that goes to Stripe checkout.
  //
  // Leave `availableWork` empty ([]) to hide the whole section.
  //
  // Fields for each piece:
  //   • image  — path to a photo, e.g. "assets/images/blue-vase.jpg".
  //              Drop the file into assets/images/ and point to it here.
  //              Blank shows a "Photo coming soon" placeholder tile.
  //   • price  — the price shown next to the work, e.g. "$1,200". Blank shows
  //              "Inquire for price". This is DISPLAY ONLY — the amount the
  //              buyer is actually charged comes from Stripe (see below), so
  //              keep this in sync with the Stripe price you set up.
  //   • status — "available" (default), "reserved", or "sold". Anything other
  //              than "available" shows a ribbon and disables the Buy button.
  //
  // NOTE: The paintings store is normally managed from the admin page (/admin)
  // under "Paintings for Sale" — 18 slots, each with a photo, price, and Stripe
  // link — so you can update it without editing this file. The list below is
  // only a fallback shown when no paintings have been added in /admin yet.
  //
  // Hooking up Stripe — two ways, pick whichever is easier. If both are set,
  // `buyUrl` wins. If neither is set, the button falls back to "Reserve this
  // piece", which pre-fills the inquiry form below.
  //
  //   A) Payment Link (simplest — NO server setup, no secret keys):
  //      In the Stripe Dashboard create a Payment Link for the piece, copy its
  //      https://buy.stripe.com/... URL, and paste it as `buyUrl`.
  //        buyUrl: "https://buy.stripe.com/xxxxxxxx"
  //
  //   B) On-site Checkout (keeps buyers on your domain):
  //      In Stripe create a Product + Price for the piece, copy the Price ID
  //      (starts with "price_"), and set it as `stripePriceId`. This uses the
  //      /api/checkout function, which needs the STRIPE_SECRET_KEY environment
  //      variable set on the Vercel project (same place as ADMIN_PASSWORD).
  //        stripePriceId: "price_xxxxxxxx"
  availableHeading: "Available Now",
  availableIntro: "Finished, one-of-a-kind pieces. Buy directly below, or ask about something made for you.",

  // A short reassurance line shown under both store carousels (paintings and
  // sculptures). Keep it factually true — it's a trust cue at the point of
  // purchase. Default speaks to secure Stripe checkout and invites shipping
  // questions rather than promising a specific policy. Leave blank to hide it.
  storeTrustNote: "Secure card checkout, powered by Stripe. Questions about sizing or shipping? Ask below and I'll get right back to you.",

  // ---- SCULPTURES (finished pieces for sale, with Stripe checkout) ---------
  // Same card + checkout behavior as the paintings store above, shown as its
  // own carousel at the TOP of the page. Managed from /admin → "Sculptures"
  // (8 slots), so this section stays hidden until real pieces are added there.
  sculptureHeading: "More For Sale",
  sculptureIntro: "One-of-a-kind pieces ready to buy, or ask about something made for you.",
  // Managed from /admin → "Paintings for Sale". This stays EMPTY so the section
  // is simply hidden until real pieces are added there — no placeholder cards
  // ever show to visitors. (You could hard-code fallback pieces here using the
  // fields documented above, but /admin is the normal way.)
  availableWork: [],

  // ---- COLLABORATOR --------------------------------------------------------
  // The photo, headline, and bio here are just DEFAULTS/fallbacks. Once you
  // fill them in from the admin page they are managed there.
  collaborator: {
    sectionHeading: "Collaborator",
    headline: "",
    bio: "",
  },

  // ---- PHOTO GALLERIES (managed from /admin) -------------------------------
  // `max` is how many photo slots the admin page offers for each gallery.
  // On the public site only the photos you've actually added are shown —
  // empty slots never appear to visitors.
  galleries: {
    featured:    { heading: "Featured Work", label: "Piece",  max: 10 },
    studio:      { heading: "In the Studio", label: "Studio", max: 6 },
    stones:      { heading: "More Work",     label: "Photo",  max: 6 },
    silverRings: { heading: "Smaller Work",  label: "Photo",  max: 6 },
    // A painting (or carving) from sketch to finished, in order. Shown as
    // "Watch it happen" on /window; not on the home page.
    process:     { heading: "Watch it happen", label: "Step", max: 12 },
  },

  // Paintings-for-sale store (managed from /admin → "Paintings for Sale").
  // 18 slots, each with a photo, price, and Stripe link. `max` is the number
  // of slots the admin page offers.
  paintings: { heading: "For Sale", label: "Piece", max: 200 },

  // Sculptures-for-sale store (managed from /admin → "Sculptures"). 8 slots,
  // each with a photo, price, and Stripe link. `max` is the number of slots the
  // admin page offers.
  sculptures: { heading: "More For Sale", label: "Piece", max: 200 },

  // Background slideshow (managed from /admin → "Background Slideshow").
  // Up to `max` full-screen photos that cross-fade behind the site.
  background: { heading: "Background Slideshow", label: "Background", max: 20 },

  // Real sponsor / affiliate badges. Each needs a name, a real `url`, and an
  // optional logo path (leave `logo` empty to fall back to a text badge).
  // The whole "Proudly supported by" footer block is hidden while this is
  // empty — add only genuine partners here. Placeholder badges with "#" links
  // read as fake and hurt trust, so this ships empty until real ones exist.
  // Example:
  //   { name: "Northwest Stone Guild", url: "https://example.com", logo: "" },
  sponsors: [],
};
