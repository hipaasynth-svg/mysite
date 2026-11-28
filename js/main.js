(() => {
  const cfg = window.SITE_CONFIG;

  /* ---------------- Gallery / store photos ---------------- */
  // Gallery and store photos render as real <img> elements rather than CSS
  // background images: real images carry alt text (so they're reachable by
  // screen readers and indexed by image search) and get native lazy-loading,
  // which defers off-screen and carousel photos just like the old observer did.
  function buildPhoto(url, alt) {
    const img = document.createElement('img');
    img.className = 'media-img';
    // Set the loading mode before src so the browser defers off-screen photos.
    img.loading = 'lazy';
    img.decoding = 'async';
    img.draggable = false; // don't fight the carousel's drag-to-scroll
    img.alt = alt || '';
    const G = window.SiteGallery;
    if (G && G.srcsetFor(url)) {
      img.srcset = G.srcsetFor(url);
      img.sizes = '(min-width: 900px) 34vw, 80vw';
      img.dataset.full = url;
      img.src = G.sized(url, 640);
    } else {
      img.src = url;
    }
    return img;
  }

  // Descriptive alt for a for-sale piece, e.g.
  // "Great American Buffalo — acrylic on canvas, 16×24 in, by <site name>".
  function pieceAltText(piece) {
    // A custom alt/SEO line from /admin wins; otherwise build one from the
    // title, medium, and size.
    const custom = (piece.alt || '').trim();
    if (custom) return custom;
    const title = (piece.title || '').trim() || 'Original artwork';
    const detail = [piece.medium, piece.size].map((s) => (s || '').trim()).filter(Boolean).join(', ');
    const by = (cfg.site && cfg.site.name) ? `, by ${cfg.site.name}` : '';
    return detail ? `${title} — ${detail}${by}` : `${title}${by}`;
  }

  /* ---------------- Background ---------------- */
  // `?bg=...` forces a single image and disables the slideshow (handy for
  // quick previews). Otherwise we start with the config fallback image, then
  // swap in the admin-managed slideshow once the manifest loads.
  const bgOverride = new URLSearchParams(window.location.search).get('bg');
  let bgTimer = null;

  // A resized copy for CSS backgrounds (see "sized" in js/gallery.js).
  // The bundled fallback photo (assets/…) is resized the same way.
  const bgSized = (url, w) => {
    if (/^\/?assets\/images\/[\w.-]+\.(jpe?g|png)$/i.test(url || '')) {
      return `/_vercel/image?url=${encodeURIComponent('/' + url.replace(/^\//, ''))}&w=${w}&q=75`;
    }
    return window.SiteGallery ? window.SiteGallery.sized(url, w) : url;
  };

  function setBgLayer(el, url) {
    el.style.backgroundImage = `url("${bgSized(url, 1080)}")`;
  }

  function initBackground() {
    const layer = document.getElementById('bg-layer');
    setBgLayer(layer, bgOverride || cfg.backgroundImage);
  }

  function startBackgroundSlideshow(images) {
    const list = (Array.isArray(images) ? images : []).filter(Boolean);
    if (bgOverride || list.length === 0) return; // keep the fallback image

    const layer = document.getElementById('bg-layer');
    layer.style.backgroundImage = '';
    layer.classList.add('bg-slideshow');

    // Two stacked layers we cross-fade between. Start with the first image.
    const slides = [document.createElement('div'), document.createElement('div')];
    slides.forEach((s) => { s.className = 'bg-slide'; layer.appendChild(s); });
    setBgLayer(slides[0], list[0]);
    slides[0].classList.add('is-active');

    if (list.length === 1) return; // nothing to cycle through

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let index = 0;
    let front = 0;
    const interval = Math.max(2500, Number(cfg.backgroundSlideInterval) || 6000);

    if (bgTimer) clearInterval(bgTimer);
    bgTimer = setInterval(() => {
      // Once scrolled, the background is a heavy blur under the content, and
      // re-blurring a full-screen cross-fade makes scrolling stutter on
      // phones and iPads. Hold the current photo until back at the top.
      if (document.hidden || document.body.classList.contains('is-scrolled')) return;
      index = (index + 1) % list.length;
      const back = 1 - front;
      setBgLayer(slides[back], list[index]);
      // Force reflow so the opacity transition runs from a clean state.
      void slides[back].offsetWidth;
      slides[back].classList.add('is-active');
      slides[front].classList.remove('is-active');
      front = back;
    }, reduce ? interval * 2 : interval);
  }

  /* ---------------- Scroll effects ---------------- */
  // Once the visitor scrolls past a small threshold, flag <body> so the CSS
  // can blur the fixed background slideshow and deepen its scrim — sharp
  // photo detail behind the content cards is a distraction once you're
  // reading rather than looking at the hero.
  function initScrollEffects() {
    const threshold = 40;
    let ticking = false;
    const update = () => {
      document.body.classList.toggle('is-scrolled', window.scrollY > threshold);
      ticking = false;
    };
    window.addEventListener('scroll', () => {
      if (!ticking) {
        window.requestAnimationFrame(update);
        ticking = true;
      }
    }, { passive: true });
    update();
  }

  /* ---------------- Hero content ---------------- */
  // Anything with nothing to show stays hidden, so an empty slate shows only
  // what's real; each part appears once its setting is filled in.
  function show(id, on) { const el = document.getElementById(id); if (el) el.hidden = !on; }

  function initHero() {
    const hero = cfg.hero || {};
    const contact = cfg.contact || {};
    document.getElementById('availability-label').textContent = hero.availabilityLabel || '';
    document.getElementById('availability-subtext').textContent = hero.availabilitySubtext || '';
    show('hero-availability', Boolean(String(hero.availabilityLabel || '').trim()));
    document.getElementById('hero-heading').textContent = hero.heading || (cfg.site && cfg.site.name) || '';
    document.getElementById('hero-subheading').textContent = hero.subheading || '';

    const phone = String(contact.phone || '');
    const email = String(contact.email || '');
    document.getElementById('call-btn').href = phone ? `tel:${phone.replace(/[^\d+]/g, '')}` : '#';
    document.getElementById('email-btn').href = email ? `mailto:${email}` : '#';
    show('call-btn', Boolean(phone));
    show('email-btn', Boolean(email));
    show('hero-offerings-link', Array.isArray(cfg.offerings) && cfg.offerings.length > 0);
  }

  /* ---------------- Hero: current projects slideshow ---------------- */
  // Full-screen photo slideshow with each project's text overlaid. The server
  // (api/home.js) usually prerenders the slides; we only re-render when the
  // live manifest says something different, so there's no flash on load.
  const heroState = { slides: [], index: 0, timer: null, paused: false, hover: false, wired: false };
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function heroSlidesFrom(manifest) {
    const p = cfg.projects || {};
    const bg = (manifest && Array.isArray(manifest.background)) ? manifest.background : [];
    const fallbackImages = [...bg, cfg.backgroundImage].filter(Boolean);
    const slides = window.HeroProjects.normalize(manifest && manifest.projects, p.slides, fallbackImages);
    return slides.slice(0, Math.max(1, Number(p.max) || 8));
  }

  function renderHeroProjects(slides) {
    const top = document.getElementById('top');
    if (top) top.classList.toggle('hero-plain', !slides.length);
    if (!window.HeroProjects) return;
    const media = document.getElementById('hero-media');
    const copies = document.getElementById('hero-copies');
    if (!media || !copies) return;

    // Skip the re-render if the DOM already shows exactly these slides.
    const want = slides.map(window.HeroProjects.slideSig).join(',');
    const have = Array.from(copies.querySelectorAll('.hero-copy')).map((el) => el.dataset.sig).join(',');
    if (want !== have) {
      const html = window.HeroProjects.render(slides, { author: (cfg.site && cfg.site.name) || '' });
      media.innerHTML = html.media;
      copies.innerHTML = html.copies;
      heroState.index = 0;
    }
    heroState.slides = slides;
    buildHeroDots();
    wireHeroCtas();
    showHeroSlide(heroState.index, { instant: true });
    scheduleHero();
  }

  // The server already rendered the slides: start animating them right away,
  // before the manifest request returns. Only titles are needed for the dots.
  function adoptPrerenderedHero() {
    heroState.slides = Array.from(document.querySelectorAll('#hero-copies .hero-copy')).map((el) => {
      const h = el.querySelector('.hero-copy-title');
      return { title: h ? h.textContent : '' };
    });
    buildHeroDots();
    wireHeroCtas();
    showHeroSlide(0, { instant: true });
    scheduleHero();
  }

  function buildHeroDots() {
    const controls = document.getElementById('hero-controls');
    const dots = document.getElementById('hero-dots');
    const total = heroState.slides.length;
    controls.hidden = total < 2;
    dots.innerHTML = '';
    heroState.slides.forEach((s, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'hero-dot';
      b.setAttribute('aria-label', `Show project ${i + 1}${s.title ? `: ${s.title}` : ''}`);
      b.addEventListener('click', () => { showHeroSlide(i); scheduleHero(); });
      dots.appendChild(b);
    });
  }

  // Buttons with no link of their own open the inquiry form pre-filled.
  function wireHeroCtas() {
    document.querySelectorAll('#hero-copies [data-inquiry]').forEach((a) => {
      if (a.dataset.wired) return;
      a.dataset.wired = '1';
      a.addEventListener('click', (e) => {
        e.preventDefault();
        openInquiryWith(a.dataset.inquiry);
      });
    });
  }

  function showHeroSlide(i, opts = {}) {
    const total = heroState.slides.length;
    if (!total) return;
    const next = ((i % total) + total) % total;
    heroState.index = next;
    const media = document.querySelectorAll('#hero-media .hero-media-slide');
    const copies = document.querySelectorAll('#hero-copies .hero-copy');
    const hero = document.getElementById('top');
    if (opts.instant) hero.classList.add('hero-instant');
    media.forEach((el, n) => {
      const on = n === next;
      el.classList.toggle('is-active', on);
      // Make sure the upcoming photo starts loading before it's revealed.
      const img = el.querySelector('img');
      if (img && (n === next || n === (next + 1) % total)) img.loading = 'eager';
    });
    copies.forEach((el, n) => {
      const on = n === next;
      el.classList.toggle('is-active', on);
      if (on) { el.removeAttribute('aria-hidden'); el.inert = false; } else { el.setAttribute('aria-hidden', 'true'); el.inert = true; }
    });
    document.querySelectorAll('#hero-dots .hero-dot').forEach((d, n) => {
      if (n === next) d.setAttribute('aria-current', 'true'); else d.removeAttribute('aria-current');
    });
    if (opts.instant) { void hero.offsetWidth; hero.classList.remove('hero-instant'); }
  }

  function scheduleHero() {
    if (heroState.timer) { clearTimeout(heroState.timer); heroState.timer = null; }
    const p = cfg.projects || {};
    const interval = Math.max(3500, Number(p.interval) || 7000);
    if (heroState.slides.length < 2 || heroState.paused || heroState.hover || document.hidden) return;
    heroState.timer = setTimeout(() => { showHeroSlide(heroState.index + 1); scheduleHero(); }, interval);
  }

  function setHeroPaused(paused) {
    heroState.paused = paused;
    const btn = document.getElementById('hero-pause');
    btn.setAttribute('aria-pressed', String(paused));
    btn.setAttribute('aria-label', paused ? 'Play slideshow' : 'Pause slideshow');
    document.getElementById('top').classList.toggle('is-paused', paused);
    scheduleHero();
  }

  // The slideshow photo sits ABOVE the project text, never under it. CSS
  // sizes the photo from the text block's height, kept current here.
  // --hero-art-top: just under the name/status bar.
  // --hero-copy-h:  everything below the photo (project text, buttons, and
  //                 the hero's bottom padding).
  function trackHeroCopyHeight() {
    const hero = document.getElementById('top');
    const bar = hero && hero.querySelector('.hero-top');
    const copy = document.getElementById('hero-projects');
    const involve = hero && hero.querySelector('.hero-involve');
    if (!hero || !bar || !copy) return;
    const set = () => {
      const cs = getComputedStyle(hero);
      const padTop = parseFloat(cs.paddingTop) || 0;
      const padBottom = parseFloat(cs.paddingBottom) || 0;
      const below = copy.offsetHeight + (involve ? involve.offsetHeight + (parseFloat(getComputedStyle(involve).marginTop) || 0) : 0) + padBottom;
      hero.style.setProperty('--hero-art-top', `${Math.ceil(padTop + bar.offsetHeight + 16)}px`);
      hero.style.setProperty('--hero-copy-h', `${Math.ceil(below)}px`);
    };
    set();
    if ('ResizeObserver' in window) {
      const ro = new ResizeObserver(set);
      [bar, copy, involve].filter(Boolean).forEach((el) => ro.observe(el));
    } else {
      window.addEventListener('resize', set);
    }
  }

  function initHeroControls() {
    if (heroState.wired) return;
    heroState.wired = true;
    trackHeroCopyHeight();
    const hero = document.getElementById('top');
    const region = document.getElementById('hero-projects');
    document.getElementById('hero-prev').addEventListener('click', () => { showHeroSlide(heroState.index - 1); scheduleHero(); });
    document.getElementById('hero-next').addEventListener('click', () => { showHeroSlide(heroState.index + 1); scheduleHero(); });
    document.getElementById('hero-pause').addEventListener('click', () => setHeroPaused(!heroState.paused));

    // Hold the current slide while someone is reading or using the controls.
    const hold = (on) => { heroState.hover = on; scheduleHero(); };
    region.addEventListener('mouseenter', () => hold(true));
    region.addEventListener('mouseleave', () => hold(false));
    region.addEventListener('focusin', () => hold(true));
    region.addEventListener('focusout', (e) => { if (!region.contains(e.relatedTarget)) hold(false); });
    document.addEventListener('visibilitychange', scheduleHero);

    region.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') { showHeroSlide(heroState.index - 1); e.preventDefault(); }
      if (e.key === 'ArrowRight') { showHeroSlide(heroState.index + 1); e.preventDefault(); }
    });

    // Swipe left/right anywhere on the hero (touch screens).
    let startX = null; let startY = null;
    hero.addEventListener('touchstart', (e) => {
      const t = e.touches[0]; startX = t.clientX; startY = t.clientY;
    }, { passive: true });
    hero.addEventListener('touchend', (e) => {
      if (startX === null) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - startX; const dy = t.clientY - startY;
      startX = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        showHeroSlide(heroState.index + (dx < 0 ? 1 : -1));
        scheduleHero();
      }
    }, { passive: true });

    // Respect reduced-motion: no auto-advance, visitors step through manually.
    if (reduceMotion) setHeroPaused(true);

    const ig = (cfg.contact.instagram || '').trim();
    const igBtn = document.getElementById('hero-instagram');
    if (ig && igBtn) { igBtn.href = ig; igBtn.hidden = false; }
  }

  /* ---------------- Intake form ---------------- */
  function initForm() {
    const form = document.getElementById('intake-form');
    const status = document.getElementById('form-status');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = form.name.value.trim();
      const email = form.email.value.trim();
      const phone = form.phone.value.trim();
      const message = form.message.value.trim();

      if (!name || !email) {
        status.textContent = 'Please fill in your name and email.';
        return;
      }

      if (cfg.form.submitMode === 'endpoint' && cfg.form.endpoint) {
        status.textContent = 'Sending…';
        try {
          const res = await fetch(cfg.form.endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ name, email, phone, message }),
          });
          if (!res.ok) throw new Error('Request failed');
          status.textContent = 'Thank you — your inquiry has been sent.';
          form.reset();
        } catch (err) {
          status.textContent = 'Something went wrong. Please try email or call instead.';
        }
        return;
      }

      // Fallback / default: open the visitor's email client, pre-filled.
      const subject = encodeURIComponent(`Commission Inquiry from ${name}`);
      const bodyLines = [
        `Name: ${name}`,
        `Email: ${email}`,
        phone ? `Phone: ${phone}` : null,
        '',
        message || '(no message provided)',
      ].filter(Boolean);
      const body = encodeURIComponent(bodyLines.join('\n'));
      window.location.href = `mailto:${cfg.contact.email}?subject=${subject}&body=${body}`;
      status.textContent = 'Opening your email client…';
    });
  }

  /* ---------------- Inquiry pre-fill ---------------- */
  // Jump to the intake form with a message already written, then focus it.
  // Shared by the "Reserve this piece" fallback and the demo / on-site CTAs.
  function openInquiryWith(line) {
    const form = document.getElementById('intake-form');
    const message = form.querySelector('#f-message');
    if (message && line) {
      message.value = message.value.includes(line) ? message.value : `${line}\n\n${message.value}`.trim();
    }
    document.getElementById('intake-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
    const nameField = form.querySelector('#f-name');
    if (nameField) window.setTimeout(() => nameField.focus(), 400);
  }

  function prefillInquiry(pieceTitle) {
    openInquiryWith(`I'd like to reserve "${pieceTitle}".`);
  }

  // /?book=<offering id> (e.g. ?book=paintalong, linked from /window) opens
  // the inquiry form with that offering's message already written.
  function initBookDeepLink() {
    const id = new URLSearchParams(window.location.search).get('book');
    const o = id && (cfg.offerings || []).find((x) => x && x.id === id);
    if (!o) return;
    window.setTimeout(() => openInquiryWith(o.inquiry || `I'm interested in: ${o.title}`), 300);
  }

  /* ---------------- Stripe checkout ---------------- */
  // Shared by the Buy Now button and the shareable ?buy=<pieceId> deep link.
  // Returns true if checkout redirected (or attempted); false on soft failure.
  async function startCheckout(pieceId, opts = {}) {
    const { onError, how } = opts;
    if (!pieceId) return false;
    try {
      const res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(how ? { pieceId, how } : { pieceId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) throw new Error(data.error || 'Checkout unavailable');
      window.location.href = data.url;
      return true;
    } catch (err) {
      if (typeof onError === 'function') onError(err);
      return false;
    }
  }

  // Shareable purchase link: <site>/?buy=<pieceId>
  // Opens Stripe Checkout for that piece once inventory is loaded.
  function initBuyDeepLink(manifest) {
    const params = new URLSearchParams(window.location.search);
    const buyId = (params.get('buy') || '').trim();
    if (!buyId) return;

    // Search both stores so a shared ?buy=<id> link works for any piece.
    const inventory = [
      ...(Array.isArray(manifest.sculptures) ? manifest.sculptures : []),
      ...(Array.isArray(manifest.paintings) ? manifest.paintings : []),
    ];
    const piece = inventory.find((p) => p && p.id === buyId);
    const status = ((piece && piece.status) || 'available').toLowerCase();

    // Strip ?buy= so a refresh doesn't re-fire checkout.
    if (window.history.replaceState) {
      params.delete('buy');
      const qs = params.toString();
      const next = window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash;
      window.history.replaceState({}, '', next);
    }

    if (!piece || status === 'sold' || status === 'reserved') {
      const section = document.getElementById('available');
      if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    // Prefer a real Payment Link if the piece has one.
    if (piece.buyUrl) {
      window.location.href = piece.buyUrl;
      return;
    }

    startCheckout(buyId, {
      onError: () => {
        prefillInquiry(piece.title || 'this piece');
      },
    });
  }

  /* ---------------- For-sale stores (sculptures + paintings) ---------------- */
  // Both stores render as the same rolodex-style carousel of buyable pieces
  // (same depth/scroll behavior as the photo galleries) so a visitor sees all
  // the pieces at once and can click one for a larger view, with a Buy button.
  // A store with no pieces stays hidden — no placeholder cards ever show.
  function initStoreCarousel({ sectionId, trackId, headingId, introId, items, heading, intro, trust }) {
    const section = document.getElementById(sectionId);
    const track = document.getElementById(trackId);
    if (!section || !track) return;

    const visible = (items || []).filter((p) => p && (p.title || p.image || p.url));
    if (visible.length === 0) return; // section stays hidden

    document.getElementById(headingId).textContent = heading;
    const introEl = document.getElementById(introId);
    if (introEl) {
      if (intro) introEl.textContent = intro; else introEl.hidden = true;
    }

    // Trust cue at the point of purchase (secure checkout + how to ask
    // questions). Rendered once per store, just above the carousel. Only shows
    // for a store that actually has pieces, so an empty section stays clean.
    if (trust) {
      const note = document.createElement('p');
      note.className = 'store-trust';
      note.textContent = trust;
      track.parentNode.insertBefore(note, track);
    }

    // With only a couple of pieces the arrows aren't needed.
    section.querySelector('.rolodex-controls').hidden = visible.length < 3;

    visible.forEach((piece) => track.appendChild(buildPieceSlide(piece)));
    section.hidden = false;
    wireTrack(track, section);
  }

  // Paintings store — prefers the admin-managed list from the manifest; falls
  // back to the example pieces in config.js when nothing has been added yet.
  function initAvailableWork(manifest) {
    const fromManifest = Array.isArray(manifest.paintings) ? manifest.paintings : [];
    const items = fromManifest.length ? fromManifest : (cfg.availableWork || []);
    initStoreCarousel({
      sectionId: 'available',
      trackId: 'available-track',
      headingId: 'available-heading',
      introId: 'available-intro',
      items,
      heading: cfg.availableHeading || 'Available Now',
      intro: cfg.availableIntro,
      trust: cfg.storeTrustNote,
    });
  }

  // Sculptures store — same card + checkout behavior as paintings, managed from
  // /admin. Stays hidden until real sculptures are added there.
  function initSculptures(manifest) {
    initStoreCarousel({
      sectionId: 'sculptures',
      trackId: 'sculptures-track',
      headingId: 'sculptures-heading',
      introId: 'sculptures-intro',
      items: Array.isArray(manifest.sculptures) ? manifest.sculptures : [],
      heading: cfg.sculptureHeading || 'Sculptures',
      intro: cfg.sculptureIntro,
      trust: cfg.storeTrustNote,
    });
  }

  function buildPieceSlide(piece) {
    const img = piece.image || piece.url || '';
    const status = (piece.status || 'available').toLowerCase();
    const soldOut = status === 'sold' || status === 'reserved';

    const card = document.createElement('article');
    card.className = 'rolodex-card piece-slide';

    // A piece with a slug (from the manifest) has its own detail page; clicking
    // its photo or title opens it. Fallback/example pieces without a slug keep
    // the old lightbox behavior so they still enlarge.
    const pieceUrl = piece.slug ? `/piece/${encodeURIComponent(piece.slug)}` : '';

    const media = document.createElement(pieceUrl && img ? 'a' : 'div');
    media.className = 'card-media piece-slide-media';
    if (img) {
      media.appendChild(buildPhoto(img, pieceAltText(piece)));
      if (pieceUrl) {
        media.href = pieceUrl;
        media.setAttribute('aria-label', `${piece.title || 'Piece'} — view details`);
      } else {
        const pieceAlt = pieceAltText(piece);
        media.setAttribute('role', 'button');
        media.setAttribute('tabindex', '0');
        media.setAttribute('aria-label', `${piece.title || 'Piece'} — view larger`);
        media.addEventListener('click', () => openLightbox(img, pieceAlt));
        media.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openLightbox(img, pieceAlt); }
        });
      }
    } else {
      media.classList.add('is-empty');
      media.innerHTML = `<span>Photo coming soon</span>`;
    }
    if (soldOut) {
      const ribbon = document.createElement('span');
      ribbon.className = 'piece-ribbon';
      ribbon.textContent = status === 'sold' ? 'Sold' : 'Reserved';
      media.appendChild(ribbon);
    }
    card.appendChild(media);

    const body = document.createElement('div');
    body.className = 'piece-body';
    const meta = [piece.medium, piece.size].filter(Boolean).join(' · ');
    const titleText = escapeHtml(piece.title || 'Untitled');
    const titleMarkup = pieceUrl
      ? `<a class="piece-title-link" href="${pieceUrl}">${titleText}</a>`
      : titleText;
    body.innerHTML = `
      <h3 class="piece-title">${titleMarkup}</h3>
      ${meta ? `<p class="piece-meta">${escapeHtml(meta)}</p>` : ''}
      <div class="piece-foot">
        <span class="piece-price">${piece.price ? escapeHtml(formatPrice(piece.price)) : 'Inquire for price'}</span>
      </div>
    `;
    body.querySelector('.piece-foot').appendChild(buildBuyButton(piece, soldOut));
    const fromPrice = reproductionFromPrice(piece);
    if (pieceUrl && fromPrice) {
      const link = document.createElement('a');
      link.className = 'piece-prints-link';
      link.href = `${pieceUrl}#prints`;
      link.textContent = `Prints & downloads from $${fromPrice} →`;
      body.appendChild(link);
    }
    card.appendChild(body);
    return card;
  }

  // Cheapest print or download offered for this painting (see js/config.js →
  // prints), or null when it has no hi-res scan or nothing is ticked in /admin.
  function reproductionFromPrice(piece) {
    const settings = (cfg && cfg.prints) || {};
    if (!piece || !piece.hasMaster) return null;
    const ticked = new Set(Array.isArray(piece.prints) ? piece.prints : []);
    const prices = (settings.products || []).filter((p) => ticked.has(p.id)).map((p) => p.price);
    if (piece.download && settings.download) prices.push(settings.download.price);
    return prices.length ? Math.min(...prices) : null;
  }

  function buildBuyButton(piece, soldOut) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-primary piece-buy';

    if (soldOut) {
      btn.textContent = (piece.status || '').toLowerCase() === 'reserved' ? 'Reserved' : 'Sold';
      btn.disabled = true;
      return btn;
    }

    // A) Stripe Payment Link — a direct link, no backend needed.
    if (piece.buyUrl) {
      btn.textContent = 'Buy Now';
      btn.addEventListener('click', () => { window.location.href = piece.buyUrl; });
      return btn;
    }

    // B) On-site Stripe Checkout. Any admin-managed piece (has an id) that has
    // a price or a preset Stripe price is buyable — the amount is looked up
    // server-side from the id, so just adding a photo + price makes it work.
    if (piece.id && (piece.price || piece.stripePriceId)) {
      const wire = (b, how) => b.addEventListener('click', async () => {
        const original = b.textContent;
        b.disabled = true;
        b.textContent = 'Starting checkout…';
        const ok = await startCheckout(piece.id, {
          how,
          onError: () => {
            // Fall back to an inquiry so the sale isn't simply lost (e.g. before
            // STRIPE_SECRET_KEY is configured, checkout returns 501).
            b.disabled = false;
            b.textContent = original;
            prefillInquiry(piece.title || 'this piece');
          },
        });
        if (!ok) {
          b.disabled = false;
          b.textContent = original;
        }
      });
      btn.textContent = 'Buy Now';
      wire(btn);
      // Local buyers: pay online, collect in town (js/config.js local.pickup).
      const pickup = cfg.local && cfg.local.pickup;
      if (!pickup || !pickup.enabled) return btn;
      const local = document.createElement('button');
      local.type = 'button';
      local.className = 'btn btn-ghost piece-buy piece-pickup';
      local.textContent = pickup.label || 'Pick up locally';
      if (pickup.note) local.title = pickup.note;
      wire(local, 'local');
      const both = document.createElement('span');
      both.className = 'piece-buy-row';
      both.appendChild(btn);
      both.appendChild(local);
      return both;
    }

    // C) No price/Stripe yet — reserve via the inquiry form.
    btn.textContent = 'Reserve this piece';
    btn.addEventListener('click', () => prefillInquiry(piece.title || 'this piece'));
    return btn;
  }

  // Show the price with a leading "$" unless the artist already typed a
  // currency symbol, so prices always read as dollars.
  function formatPrice(price) {
    const t = String(price).trim();
    return /^[$€£]/.test(t) ? t : `$${t}`;
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  /* ---------------- Purchase banner ---------------- */
  function initPurchaseBanner() {
    const params = new URLSearchParams(window.location.search);
    const purchase = params.get('purchase');
    if (!['success', 'cancel', 'print', 'download', 'pickup'].includes(purchase)) return;

    const banner = document.getElementById('purchase-banner');
    const text = document.getElementById('purchase-banner-text');
    if (!banner || !text) return;

    const sessionId = params.get('session_id') || '';
    if (purchase === 'download' && /^cs_(live|test)_[A-Za-z0-9]+$/.test(sessionId)) {
      // The link IS the buyer's copy, so this one keeps its query string:
      // bookmarking or refreshing the page keeps the download.
      banner.classList.add('is-success');
      text.textContent = 'Thank you! ';
      const link = document.createElement('a');
      link.href = `/api/checkout?download=${encodeURIComponent(sessionId)}`;
      link.textContent = 'Download your hi-res file';
      text.appendChild(link);
      text.appendChild(document.createTextNode('. Bookmark this page: the link keeps working, and a receipt is on its way to your email.'));
      banner.hidden = false;
      document.getElementById('purchase-banner-close').addEventListener('click', () => { banner.hidden = true; });
      return;
    }

    if (purchase === 'success' || purchase === 'download') {
      banner.classList.add('is-success');
      text.textContent = 'Thank you — your purchase is complete. A confirmation is on its way to your email.';
    } else if (purchase === 'pickup') {
      banner.classList.add('is-success');
      const where = (cfg.local && cfg.local.city) || 'town';
      text.textContent = `Thank you, it’s yours! We’ll text or email you within a day to set a time to pick it up in ${where}. A receipt is on its way to your email.`;
    } else if (purchase === 'print') {
      banner.classList.add('is-success');
      text.textContent = 'Thank you! Your print is being made to order and usually ships in 2–5 business days. A receipt is on its way to your email.';
    } else {
      banner.classList.add('is-cancel');
      text.textContent = 'Checkout canceled — no charge was made. The piece is still available.';
    }
    banner.hidden = false;
    document.getElementById('purchase-banner-close').addEventListener('click', () => { banner.hidden = true; });

    // Clean the query string so a refresh doesn't re-show the banner.
    if (window.history.replaceState) {
      window.history.replaceState({}, '', window.location.pathname + window.location.hash);
    }
  }

  /* ---------------- Galleries ---------------- */
  // Fetch the photo manifest saved from the admin page. If it isn't set up
  // yet (or the request fails), fall back to an empty manifest so the public
  // site degrades gracefully — empty galleries simply stay hidden.
  async function loadManifest() {
    try {
      const res = await fetch('/api/gallery', { cache: 'no-store' });
      if (!res.ok) throw new Error('no manifest');
      const data = await res.json();
      return {
        galleries: (data && data.galleries) || {},
        background: (data && data.background) || [],
        paintings: (data && data.paintings) || [],
        sculptures: (data && data.sculptures) || [],
        projects: (data && data.projects) || [],
        collaborator: (data && data.collaborator) || null,
        bio: (data && data.bio) || null,
      };
    } catch {
      return { galleries: {}, background: [], paintings: [], sculptures: [], projects: [], collaborator: null, bio: null };
    }
  }

  // Markup comes from js/gallery.js (shared with the server prerender). Each
  // photo is a real link to the full image, so it works without JS; here we
  // upgrade the click to the lightbox.
  function buildGallery(section, key, photos) {
    const meta = cfg.galleries[key];
    if (!meta || !window.SiteGallery) return;
    const list = Array.isArray(photos) ? photos : [];
    // Secondary galleries simply stay hidden while empty. The main gallery
    // ("featured", linked from the hero) shows a short note instead.
    if (list.length === 0 && key !== 'featured') return;

    section.innerHTML = window.SiteGallery.render(meta, list, { author: (cfg.site && cfg.site.name) || '' });
    section.hidden = false;
    if (list.length === 0) return;
    wireGalleryCards(section);
    wireTrack(section.querySelector('.rolodex-track'), section);
  }

  function wireGalleryCards(section) {
    section.querySelectorAll('a.card-media[data-lightbox]').forEach((a) => {
      if (a.dataset.wired) return;
      a.dataset.wired = '1';
      a.addEventListener('click', (e) => {
        e.preventDefault();
        const img = a.querySelector('img');
        openLightbox(a.getAttribute('href'), img ? img.alt : '');
      });
    });
  }

  function wireTrack(track, section) {
    function updateDepth() {
      const cards = Array.from(track.children);
      const trackRect = track.getBoundingClientRect();
      const trackCenter = trackRect.left + trackRect.width / 2;
      cards.forEach((card) => {
        const rect = card.getBoundingClientRect();
        const cardCenter = rect.left + rect.width / 2;
        const dist = (cardCenter - trackCenter) / trackRect.width;
        const clamped = Math.max(-1, Math.min(1, dist));
        const scale = 1 - Math.min(Math.abs(clamped) * 0.14, 0.14);
        const rotate = clamped * 8;
        const translateY = Math.abs(clamped) * 14;
        card.style.transform = `perspective(1200px) rotateY(${-rotate}deg) translateY(${translateY}px) scale(${scale})`;
        card.style.opacity = String(1 - Math.abs(clamped) * 0.25);
        card.classList.toggle('is-center', Math.abs(clamped) < 0.12);
      });
    }

    track.addEventListener('scroll', () => window.requestAnimationFrame(updateDepth), { passive: true });
    window.addEventListener('resize', updateDepth);
    updateDepth();

    section.querySelectorAll('.rolodex-arrow').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dir = Number(btn.dataset.dir);
        const first = track.firstElementChild;
        const cardWidth = first ? first.getBoundingClientRect().width + 24 : 300;
        track.scrollBy({ left: dir * cardWidth, behavior: 'smooth' });
      });
    });

    // Desktop drag-to-scroll
    let isDown = false, startX = 0, scrollStart = 0;
    track.addEventListener('mousedown', (e) => {
      isDown = true; startX = e.pageX; scrollStart = track.scrollLeft; track.style.cursor = 'grabbing';
    });
    window.addEventListener('mouseup', () => { isDown = false; track.style.cursor = ''; });
    window.addEventListener('mousemove', (e) => {
      if (!isDown) return;
      track.scrollLeft = scrollStart - (e.pageX - startX);
    });
  }

  function initGalleries(manifest) {
    document.querySelectorAll('.rolodex-section[data-gallery]').forEach((section) => {
      const key = section.dataset.gallery;
      const photos = window.SiteGallery
        ? window.SiteGallery.photosFor(key, manifest)
        : (manifest.galleries[key] || []);
      buildGallery(section, key, photos);
    });
  }

  /* ---------------- Collaborator ---------------- */
  function initCollaborator(manifest) {
    const data = manifest.collaborator || cfg.collaborator || {};
    const headline = (data.headline || '').trim();
    const bio = (data.bio || '').trim();
    const photo = (data.photo || '').trim();
    if (!headline && !bio && !photo) return; // nothing to show — stays hidden

    document.getElementById('collab-eyebrow').textContent = (cfg.collaborator && cfg.collaborator.sectionHeading) || 'Collaborator';
    document.getElementById('collab-headline').textContent = headline;
    document.getElementById('collab-bio').textContent = bio;
    const photoEl = document.getElementById('collab-photo');
    if (photo) {
      photoEl.style.backgroundImage = `url("${bgSized(photo, 1080)}")`;
    } else {
      photoEl.hidden = true;
    }
    document.getElementById('collaborator').hidden = false;
  }

  /* ---------------- Lightbox ---------------- */
  function openLightbox(src, alt) {
    const lightbox = document.getElementById('lightbox');
    const lbImg = document.getElementById('lightbox-img');
    lbImg.src = bgSized(src, 1920);
    lbImg.dataset.full = src;
    lbImg.alt = alt || '';
    lightbox.hidden = false;
  }
  function closeLightbox() { document.getElementById('lightbox').hidden = true; }
  function initLightbox() {
    document.getElementById('lightbox-close').addEventListener('click', closeLightbox);
    document.getElementById('lightbox').addEventListener('click', (e) => {
      if (e.target.id === 'lightbox') closeLightbox();
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeLightbox(); });
  }

  /* ---------------- Bio ---------------- */
  function initBio() {
    const bio = cfg.bio || {};
    const paras = Array.isArray(bio.paragraphs) ? bio.paragraphs : [];
    document.getElementById('bio-heading').textContent = bio.heading || '';
    show('bio', paras.length > 0 || Boolean(bio.photo));
    const container = document.getElementById('bio-paragraphs');
    // Clear first so this is idempotent: the server may have prerendered these
    // paragraphs into the HTML (for crawlers), and we re-fill from config here.
    container.textContent = '';
    paras.forEach((text) => {
      const p = document.createElement('p');
      p.textContent = text;
      container.appendChild(p);
    });
  }

  function applyBioPhoto(manifest) {
    const photo = (manifest.bio && manifest.bio.photo) || cfg.bio.photo;
    show('bio-photo', Boolean(photo));
    if (photo) show('bio', true);
    if (photo) {
      document.getElementById('bio-photo').style.backgroundImage = `url("${bgSized(photo, 1080)}")`;
    }
  }

  /* ---------------- Pricing ---------------- */
  function initPricing() {
    const note = document.getElementById('pricing-note');
    note.textContent = cfg.pricingNote || '';
    const pricing = Array.isArray(cfg.pricing) ? cfg.pricing : [];
    show('pricing', pricing.length > 0 || Boolean(cfg.pricingNote));

    const grid = document.getElementById('pricing-grid');
    // Clear first so this is idempotent alongside any server-prerendered markup.
    grid.textContent = '';
    pricing.forEach((category) => {
      const col = document.createElement('div');
      col.className = 'pricing-category';
      const h3 = document.createElement('h3');
      h3.textContent = category.category;
      col.appendChild(h3);

      if (Array.isArray(category.tiers)) {
        category.tiers.forEach((tier) => {
          const row = document.createElement('div');
          row.className = 'pricing-tier';
          row.innerHTML = `
            <div class="tier-head">
              <span class="tier-name">${tier.name}</span>
              <span class="tier-price">${tier.price}</span>
            </div>
            <p class="tier-desc">${tier.description}</p>
          `;
          col.appendChild(row);
        });
      } else if (category.rate) {
        const row = document.createElement('div');
        row.className = 'pricing-tier pricing-rate';
        row.innerHTML = `
          <div class="tier-head">
            <span class="tier-price rate-price">${category.rate}</span>
          </div>
          ${category.description ? `<p class="tier-desc">${category.description}</p>` : ''}
        `;
        col.appendChild(row);
      }
      grid.appendChild(col);
    });
  }

  /* ---------------- Bookable services (demos + on-site) ---------------- */
  function initOfferings() {
    const grid = document.getElementById('offerings-grid');
    const section = document.getElementById('offerings');
    if (!grid || !section) return;

    const items = Array.isArray(cfg.offerings) ? cfg.offerings : [];
    if (items.length === 0) { section.hidden = true; return; }

    const heading = document.getElementById('offerings-heading');
    if (heading) heading.textContent = cfg.offeringsHeading || 'Services';

    // Clear first so this is idempotent alongside any server-prerendered markup.
    grid.textContent = '';
    items.forEach((o) => grid.appendChild(buildOfferingCard(o)));
  }

  function buildOfferingCard(o) {
    const card = document.createElement('article');
    card.className = 'offering-card';
    card.innerHTML = `
      <h3 class="offering-title">${escapeHtml(o.title || '')}</h3>
      ${o.description ? `<p class="offering-desc">${escapeHtml(o.description)}</p>` : ''}
      ${o.price ? `<p class="offering-price">${escapeHtml(o.price)}</p>` : ''}
      ${Array.isArray(o.tiers) && o.tiers.length ? `<ul class="offering-tiers">${o.tiers.map((t) => `<li class="offering-tier"><div class="offering-tier-head"><span class="offering-tier-name">${escapeHtml(t.name || '')}</span><span class="offering-tier-price">${escapeHtml(t.price || '')}</span></div>${t.detail ? `<p class="offering-tier-detail">${escapeHtml(t.detail)}</p>` : ''}</li>`).join('')}</ul>` : ''}
      ${o.footnote ? `<p class="offering-footnote">${escapeHtml(o.footnote)}</p>` : ''}
      ${o.deposit ? `
        <div class="offering-deposit">
          <span class="offering-deposit-label">Required deposit</span>
          <span class="offering-deposit-amount">${escapeHtml(o.deposit)}</span>
          ${o.depositNote ? `<span class="offering-deposit-note">${escapeHtml(o.depositNote)}</span>` : ''}
          ${o.insuranceNote ? `<span class="offering-deposit-note offering-insurance">${escapeHtml(o.insuranceNote)}</span>` : ''}
        </div>` : ''}
    `;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-primary offering-cta';
    btn.textContent = o.cta || 'Start an inquiry';
    btn.addEventListener('click', () => openInquiryWith(o.inquiry || `I'm interested in ${o.title}.`));
    card.appendChild(btn);
    return card;
  }

  /* ---------------- Footer ---------------- */
  function initFooter() {
    // Only show the "Proudly supported by" block when there are real sponsors —
    // placeholder badges read as fake and hurt trust, so an empty list hides it.
    const sponsors = (cfg.sponsors || []).filter((s) => s && s.name && s.url && s.url !== '#');
    const sponsorsBlock = document.getElementById('footer-sponsors');
    if (sponsors.length === 0) {
      if (sponsorsBlock) sponsorsBlock.hidden = true;
    } else {
      if (sponsorsBlock) sponsorsBlock.hidden = false;
      const sponsorRow = document.getElementById('sponsor-row');
      sponsors.forEach((sponsor) => {
        const a = document.createElement('a');
        a.className = 'sponsor-badge';
        a.href = sponsor.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        if (sponsor.logo) {
          const img = document.createElement('img');
          img.src = sponsor.logo;
          img.alt = sponsor.name;
          a.appendChild(img);
        } else {
          a.textContent = sponsor.name;
        }
        sponsorRow.appendChild(a);
      });
    }

    // Instagram link — shows only when a URL is set in config.
    const instagram = (cfg.contact.instagram || '').trim();
    if (instagram) {
      const igLink = document.getElementById('footer-instagram');
      const igDivider = document.getElementById('footer-instagram-divider');
      if (igLink) { igLink.href = instagram; igLink.hidden = false; }
      if (igDivider) igDivider.hidden = false;
    }

    const email = String((cfg.contact && cfg.contact.email) || '');
    const phone = String((cfg.contact && cfg.contact.phone) || '');
    const footerEmail = document.getElementById('footer-email');
    footerEmail.href = email ? `mailto:${email}` : '#';
    footerEmail.textContent = email;
    show('footer-email', Boolean(email));
    show('footer-email-divider', Boolean(email));

    const footerPhone = document.getElementById('footer-phone');
    footerPhone.href = phone ? `tel:${phone.replace(/[^\d+]/g, '')}` : '#';
    footerPhone.textContent = (cfg.contact && cfg.contact.phoneDisplay) || phone;
    show('footer-phone', Boolean(phone));
    show('footer-phone-divider', Boolean(phone));

    document.getElementById('footer-year').textContent = String(new Date().getFullYear());
  }

  /* ---------------- Mailing list signup ---------------- */
  // Email capture. Posts to /api/subscribe, which adds the address to the
  // Zoho Campaigns list when one is connected and tells the studio (subscriber
  // emails are personal data, so they never go in the public photo store).
  function initSignup() {
    const form = document.getElementById('signup-form');
    if (!form) return;
    const status = document.getElementById('signup-status');
    const hp = document.getElementById('signup-hp');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = form.email.value.trim();
      if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
        status.textContent = 'Please enter a valid email address.';
        return;
      }
      // Honeypot filled → almost certainly a bot; show success without sending.
      if (hp && hp.value) { status.textContent = 'Thanks — you’re on the list.'; form.reset(); return; }
      status.textContent = 'Adding you…';
      try {
        const res = await fetch('/api/subscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ email }),
        });
        if (!res.ok) throw new Error('Request failed');
        const data = await res.json().catch(() => ({}));
        // With a mailing list connected, the list sends a confirm email first.
        status.textContent = data.confirm
          ? 'Almost done: check your email and tap the confirm link.'
          : 'Thanks — you’re on the list.';
        form.reset();
      } catch (err) {
        status.textContent = 'Something went wrong. Please try again, or email me directly.';
      }
    });
  }

  /* ---------------- Init ---------------- */
  document.addEventListener('DOMContentLoaded', async () => {
    initBackground();
    initScrollEffects();
    initHero();
    initHeroControls();
    // Static/no-server case: nothing prerendered yet, so show the config
    // fallback slides right away instead of an empty hero.
    if (!document.querySelector('#hero-copies .hero-copy')) renderHeroProjects(heroSlidesFrom({}));
    else adoptPrerenderedHero();
    initForm();
    initLightbox();
    initBio();
    initPricing();
    initOfferings();
    initSignup();
    initFooter();
    initPurchaseBanner();
    initBookDeepLink();

    const manifest = await loadManifest();
    startBackgroundSlideshow(manifest.background);
    renderHeroProjects(heroSlidesFrom(manifest));
    initSculptures(manifest);
    initGalleries(manifest);
    initAvailableWork(manifest);
    initCollaborator(manifest);
    applyBioPhoto(manifest);
    // Deep-link checkout after inventory is on the page.
    initBuyDeepLink(manifest);
  });
})();
