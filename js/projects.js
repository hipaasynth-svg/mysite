/**
 * HERO PROJECT SLIDES — shared renderer
 * -------------------------------------
 * Builds the markup for the full-screen "Current Projects" hero slideshow.
 * This one file is used in two places so the markup can never drift:
 *   • the browser (js/main.js) renders and animates the slides, and
 *   • the server (api/home.js) runs it to prerender the same slides into the
 *     HTML, so project text is visible to search engines and before JS loads.
 *
 * A slide is { id, url, alt, tag, title, blurb, ctaLabel, ctaUrl }:
 *   url      — the full-screen photo
 *   tag      — short status label above the title ("In progress", "Now open")
 *   title    — the project name
 *   blurb    — one or two sentences: what it is and why it matters
 *   ctaLabel — button text ("Get involved", "Sponsor this piece")
 *   ctaUrl   — where the button goes. Leave blank and the button opens the
 *              inquiry form pre-filled with the project's name instead.
 */
(function (root) {
  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Only allow link targets that can't run script: web links, mail/phone,
  // on-page anchors, and same-site paths.
  function safeUrl(value) {
    const s = String(value || '').trim();
    if (!s) return '';
    if (/^(https?:|mailto:|tel:)/i.test(s)) return s;
    if (s.charAt(0) === '#') return s;
    if (s.charAt(0) === '/' && s.charAt(1) !== '/') return s;
    return '';
  }

  // Images: web URLs or same-site / relative asset paths only.
  function safeImage(value) {
    const s = String(value || '').trim();
    if (!s || /^(javascript|data|vbscript):/i.test(s) || s.indexOf('//') === 0) return '';
    return s;
  }

  // Tiny stable hash so the browser can tell whether the server already
  // rendered exactly these slides (and skip re-rendering them).
  function hash(str) {
    let h = 5381;
    for (let i = 0; i < str.length; i += 1) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }

  function pick(o, k, max) {
    return typeof o[k] === 'string' ? o[k].trim().slice(0, max) : '';
  }

  /**
   * Choose and clean the slides to show.
   *   manifestSlides — projects saved from /admin (preferred)
   *   fallbackSlides — config.js `projects.slides`, used when /admin has none
   *   fallbackImages — photos for fallback slides that don't name their own
   *                    (the admin Background Slideshow, then the default image)
   */
  function normalize(manifestSlides, fallbackSlides, fallbackImages) {
    const fromAdmin = (Array.isArray(manifestSlides) ? manifestSlides : [])
      .filter((s) => s && safeImage(s.url));
    const useFallback = fromAdmin.length === 0;
    const source = useFallback ? (Array.isArray(fallbackSlides) ? fallbackSlides : []) : fromAdmin;
    const images = (Array.isArray(fallbackImages) ? fallbackImages : []).map(safeImage).filter(Boolean);

    return source
      .filter((s) => s && typeof s === 'object')
      .map((s, i) => {
        const url = safeImage(s.url || s.image) || (images.length ? images[i % images.length] : '');
        return {
          id: pick(s, 'id', 64) || 'slide-' + i,
          url,
          alt: pick(s, 'alt', 300),
          tag: pick(s, 'tag', 60),
          title: pick(s, 'title', 140),
          blurb: pick(s, 'blurb', 400),
          ctaLabel: pick(s, 'ctaLabel', 60),
          ctaUrl: safeUrl(s.ctaUrl),
        };
      })
      .filter((s) => s.url || s.title);
  }

  function slideSig(s) {
    return hash([s.url, s.alt, s.tag, s.title, s.blurb, s.ctaLabel, s.ctaUrl].join('\u0001'));
  }

  function renderCta(s) {
    const label = esc(s.ctaLabel || 'Get involved');
    if (s.ctaUrl) {
      const external = /^https?:/i.test(s.ctaUrl);
      return '<a class="btn btn-primary hero-copy-cta" href="' + esc(s.ctaUrl) + '"'
        + (external ? ' target="_blank" rel="noopener noreferrer"' : '') + '>' + label + '</a>';
    }
    // No link set: the button opens the inquiry form pre-filled with this
    // project's name (js/main.js wires up the data-inquiry attribute).
    const line = s.title ? "I'd like to get involved with: " + s.title : "I'd like to get involved.";
    return '<a class="btn btn-primary hero-copy-cta" href="#intake-form" data-inquiry="' + esc(line) + '">' + label + '</a>';
  }

  // Photos are stored full size (often 1-4 MB). Pages ask Vercel's image
  // resizer for a copy close to the size it's shown at (widths listed under
  // "images" in vercel.json); data-full keeps the original as the fallback
  // and for the lightbox.
  var BLOB_RE = /^https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\/gallery\//;
  function sized(u, w) {
    return BLOB_RE.test(String(u || '')) ? '/_vercel/image?url=' + encodeURIComponent(u) + '&w=' + w + '&q=75' : u;
  }
  function srcsetFor(u) {
    return BLOB_RE.test(String(u || '')) ? [640, 1080, 1920].map(function (w) { return sized(u, w) + ' ' + w + 'w'; }).join(', ') : '';
  }

  // A URL safe inside url("…") in a style attribute: quotes, spaces and
  // brackets percent-encoded.
  function cssUrl(u) {
    let v = String(u || '');
    try { v = encodeURI(decodeURI(v)); } catch (e) { v = encodeURI(v); }
    return v.replace(/["'()\\]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  }

  // A resizer URL is already encoded; only the characters that would end
  // url("…") need escaping.
  function cssSafe(u) {
    return String(u).replace(/["'()\\]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  }

  /** Returns { media, copies } HTML strings for the hero's two containers. */
  function render(slides, opts) {
    const o = opts || {};
    const total = slides.length;
    const author = o.author || '';
    const media = slides.map((s, i) => {
      if (!s.url) return '<div class="hero-media-slide' + (i === 0 ? ' is-active' : '') + '" data-index="' + i + '"></div>';
      const alt = s.alt || (s.title ? s.title + (author ? ' — ' + author : '') : '');
      // First photo loads eagerly at high priority (it's the LCP image);
      // the rest load lazily as they come up.
      const loading = i === 0 ? ' fetchpriority="high"' : ' loading="lazy"';
      // The photo is shown whole (never cropped or zoomed); a blurred, dark
      // wash of the same photo fills the screen around it.
      return '<div class="hero-media-slide' + (i === 0 ? ' is-active' : '') + '" data-index="' + i + '">'
        + '<div class="hero-media-wash" style="background-image:url(&quot;' + esc(BLOB_RE.test(s.url) ? cssSafe(sized(s.url, 640)) : cssUrl(s.url)) + '&quot;)"></div>'
        + '<img src="' + esc(sized(s.url, 1080)) + '"'
        + (srcsetFor(s.url) ? ' srcset="' + esc(srcsetFor(s.url)) + '" sizes="(min-width: 900px) 52vw, calc(100vw - 40px)"' : '')
        + ' data-full="' + esc(s.url) + '" alt="' + esc(alt) + '" decoding="async"' + loading + ' />'
        + '</div>';
    }).join('');

    const copies = slides.map((s, i) => {
      const active = i === 0;
      const count = total > 1 ? '<span class="hero-copy-count">' + String(i + 1).padStart(2, '0') + ' / ' + String(total).padStart(2, '0') + '</span>' : '';
      return '<article class="hero-copy' + (active ? ' is-active' : '') + '" data-index="' + i + '" data-sig="' + slideSig(s) + '"'
        + ' role="group" aria-roledescription="slide" aria-label="' + (i + 1) + ' of ' + total + '"'
        + (active ? '' : ' aria-hidden="true"') + '>'
        + ((s.tag || count) ? '<p class="hero-copy-tag">' + (s.tag ? '<span>' + esc(s.tag) + '</span>' : '') + count + '</p>' : '')
        // A sentence-length title at headline size would make every slide's
        // text block as tall as that one, so long titles get a smaller size.
        + (s.title ? '<h2 class="hero-copy-title' + (s.title.length > 40 ? ' is-long' : '') + '">' + esc(s.title) + '</h2>' : '')
        + (s.blurb ? '<p class="hero-copy-blurb">' + esc(s.blurb) + '</p>' : '')
        + renderCta(s)
        + '</article>';
    }).join('');

    return { media, copies };
  }

  root.HeroProjects = { normalize, render, slideSig, safeUrl, esc };
})(typeof window !== 'undefined' ? window : globalThis);
