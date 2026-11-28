/**
 * PHOTO GALLERIES — shared renderer
 * ---------------------------------
 * Builds the markup for the photo galleries ("Featured Work", "In the
 * Studio", …). Like js/projects.js, this one file is used in two places so the
 * markup can never drift:
 *   • the browser (js/main.js) renders the galleries and adds the lightbox, and
 *   • the server (api/home.js) runs it to prerender the Featured Work gallery
 *     into the HTML, so the work is visible even before (or without) JavaScript.
 *
 * Every photo is a real link to the full-size image, so tapping one works on
 * any phone even if scripts never load; with scripts, it opens the lightbox.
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

  // Images: web URLs or same-site / relative asset paths only.
  function safeImage(value) {
    const s = String(value || '').trim();
    if (!s || /^(javascript|data|vbscript):/i.test(s) || s.indexOf('//') === 0) return '';
    return s;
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

  function clean(list) {
    const seen = new Set();
    return (Array.isArray(list) ? list : [])
      .map(safeImage)
      .filter((u) => u && !seen.has(u) && seen.add(u));
  }

  /**
   * The photos to show for gallery `key`. A gallery normally shows exactly the
   * photos added to it in /admin. "featured" is the site's main gallery, so
   * until photos are added to it, it borrows the other photos of the owner's work
   * already on the site: pieces for sale, current-project photos, and the
   * studio / stones / rings galleries. (Background-slideshow photos and the
   * default background are NOT used — they may be scenery, not artwork.)
   */
  function photosFor(key, manifest) {
    const m = manifest || {};
    const galleries = m.galleries || {};
    const own = clean(galleries[key]);
    if (own.length || key !== 'featured') return own;

    const pieces = [].concat(m.sculptures || [], m.paintings || [])
      .map((p) => p && (p.image || p.url));
    const projects = (m.projects || []).map((p) => p && p.url);
    return clean([].concat(pieces, projects, galleries.studio || [], galleries.stones || [], galleries.silverRings || []));
  }

  /**
   * Inner HTML for a gallery <section>. `meta` is cfg.galleries[key]. With no
   * photos it renders a short "coming soon" note (used for the main gallery,
   * which visitors are linked to, so it never looks broken or vanishes).
   */
  function render(meta, photos, opts) {
    const o = opts || {};
    if (!photos.length) {
      return '<div class="rolodex-header"><h2>' + esc(meta.heading || 'Gallery') + '</h2></div>'
        + '<p class="available-intro gallery-empty">New photos of the work are on their way. '
        + 'In the meantime, <a href="#inquire">ask about a piece</a> or '
        + '<a href="#signup">get a note</a> when new work is posted.</p>';
    }
    const author = o.author || ((window.SITE_CONFIG && window.SITE_CONFIG.site && window.SITE_CONFIG.site.name) || '');
    const heading = esc(meta.heading || 'Gallery');
    const label = meta.label || 'Photo';
    const cards = photos.map((url, i) => {
      const alt = label + ' ' + (i + 1) + ' — ' + (meta.heading || 'Gallery') + ', ' + author;
      return '<div class="rolodex-card">'
        + '<a class="card-media" href="' + esc(url) + '" data-lightbox aria-label="' + esc(label + ' ' + (i + 1) + ' — view larger') + '">'
        + '<img class="media-img" src="' + esc(sized(url, 640)) + '"'
        + (srcsetFor(url) ? ' srcset="' + esc(srcsetFor(url)) + '" sizes="(min-width: 900px) 34vw, 80vw"' : '')
        + ' data-full="' + esc(url) + '" alt="' + esc(alt) + '" loading="lazy" decoding="async" draggable="false" />'
        + '</a></div>';
    }).join('');
    return '<div class="rolodex-header">'
      + '<h2>' + heading + '</h2>'
      + '<div class="rolodex-controls"' + (photos.length < 2 ? ' hidden' : '') + '>'
      + '<button class="rolodex-arrow" data-dir="-1" aria-label="Scroll ' + heading + ' left">‹</button>'
      + '<button class="rolodex-arrow" data-dir="1" aria-label="Scroll ' + heading + ' right">›</button>'
      + '</div></div>'
      + '<div class="rolodex-track" tabindex="0" aria-label="' + heading + ' carousel">' + cards + '</div>';
  }

  root.SiteGallery = { photosFor, render, clean, sized, srcsetFor };
})(typeof window !== 'undefined' ? window : globalThis);
