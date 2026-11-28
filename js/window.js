// The studio-window landing page (/window, where the window QR code points).
// Everything shown is real work from the /admin manifest: nothing is filled
// in with stock images, and a layer with no photos simply isn't shown.
(function () {
  var SITE = (window.SITE_CONFIG && window.SITE_CONFIG.site) || {};
  var BY = SITE.name ? ', by ' + SITE.name : '';
  var WORK_ALT = SITE.name ? 'Original work by ' + SITE.name : 'Original work';

  // A phone-sized copy through Vercel's image resizing (see "images" in
  // vercel.json). If that ever fails, the <img> falls back to the original.
  function sized(url, w) {
    try {
      var u = new URL(url, location.href);
      if (!/\.public\.blob\.vercel-storage\.com$/.test(u.hostname)) return url;
      return '/_vercel/image?url=' + encodeURIComponent(u.href) + '&w=' + w + '&q=75';
    } catch (e) { return url; }
  }
  function img(url, w, alt, eager) {
    var el = document.createElement('img');
    el.src = sized(url, w);
    el.alt = alt || '';
    el.decoding = 'async';
    if (!eager) el.loading = 'lazy';
    el.addEventListener('error', function once() {
      el.removeEventListener('error', once);
      if (el.src !== url) el.src = url;
    });
    return el;
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }

  var LAYERS = [
    { id: 'paintings', chip: 'Paintings', kicker: 'Originals', heading: 'Paintings', blurb: 'Originals, one of each. Tap one to see it up close.', more: ['/#available', 'All the paintings'] },
    { id: 'carvings', chip: 'Carvings', kicker: 'Hand-carved', heading: 'Carvings', blurb: 'Carved by hand. Each one is the only one.', more: ['/#sculptures', 'All the carvings'] },
    { id: 'prints', chip: 'Prints', kicker: 'Take one home', heading: 'Prints of the originals', blurb: 'Paper, framed and canvas prints of the paintings, printed and shipped to order.', more: null },
    { id: 'stone', chip: 'Stone', kicker: 'Lapidary', heading: 'Cut & polished stone', blurb: 'Stones cut, shaped and polished by hand.', more: ['/#gallery', 'More of the work'] },
  ];

  function pieceCard(p) {
    var a = el('a', 'win-card');
    a.href = p.slug ? '/piece/' + encodeURIComponent(p.slug) : '/';
    a.appendChild(img(p.url, 640, (p.alt || p.title || WORK_ALT)));
    var cap = el('span', 'win-card-cap');
    cap.appendChild(el('strong', '', (p.title || 'Untitled').trim()));
    var bits = [p.size, (p.status || 'available') !== 'available' ? (p.status === 'sold' ? 'Sold' : 'Reserved') : ''].filter(Boolean).join(' · ');
    if (bits) cap.appendChild(el('span', '', bits));
    a.appendChild(cap);
    return a;
  }
  function photoCard(url, alt) {
    var f = el('figure', 'win-card win-card-photo');
    f.appendChild(img(url, 640, alt));
    return f;
  }

  function section(layer, cards) {
    var s = el('section', 'win-section');
    s.id = layer.id;
    s.appendChild(el('p', 'win-kicker', layer.kicker));
    s.appendChild(el('h2', '', layer.heading));
    s.appendChild(el('p', '', layer.blurb));
    var strip = el('div', 'win-strip');
    cards.forEach(function (c) { strip.appendChild(c); });
    s.appendChild(strip);
    if (layer.more) {
      var acts = el('div', 'win-actions');
      var a = el('a', 'win-link', layer.more[1] + ' →');
      a.href = layer.more[0];
      acts.appendChild(a);
      s.appendChild(acts);
    }
    return s;
  }

  function render(m) {
    var g = m.galleries || {};
    var paintings = (m.paintings || []).filter(function (p) { return p && p.url; });
    var carvings = (m.sculptures || []).filter(function (p) { return p && p.url; });
    // Available first, so what can be bought leads; sold work still shows.
    var avail = function (a, b) { return ((a.status || 'available') === 'available' ? 0 : 1) - ((b.status || 'available') === 'available' ? 0 : 1); };
    paintings.sort(avail);
    carvings.sort(avail);
    var printable = paintings.filter(function (p) { return p.hasMaster && ((p.prints && p.prints.length) || p.download); });

    // Hero: the photo picked in /admin ("Use on window page"), else the first
    // Featured photo, else the first painting.
    var heroUrl = (typeof m.windowHero === 'string' && m.windowHero)
      || (g.featured && g.featured[0]) || (paintings[0] && paintings[0].url) || (carvings[0] && carvings[0].url);
    if (heroUrl) {
      var hero = document.getElementById('hero-img');
      hero.src = sized(heroUrl, 1080);
      hero.addEventListener('error', function once() { hero.removeEventListener('error', once); hero.src = heroUrl; });
      hero.alt = WORK_ALT;
      hero.hidden = false;
      hero.addEventListener('load', function () {
        // The blurred wash behind the painting uses the same (already loaded) image.
        document.getElementById('top').style.setProperty('--hero-bg', 'url("' + hero.currentSrc.replace(/"/g, '%22') + '")');
        document.body.classList.add('win-hero-ready');
      });
    }

    var data = {
      paintings: paintings.map(pieceCard),
      carvings: carvings.map(pieceCard),
      prints: printable.map(function (p) { var c = pieceCard(p); c.href += '#prints'; return c; }),
      stone: (g.stones || []).map(function (u) { return photoCard(u, 'Cut and polished stone' + (SITE.name ? ' by ' + SITE.name : '')); }),
    };
    var host = document.getElementById('sections');
    var chips = document.getElementById('chips');
    LAYERS.forEach(function (layer) {
      if (!data[layer.id].length) return;
      host.appendChild(section(layer, data[layer.id]));
      var chip = el('a', 'win-chip', layer.chip);
      chip.href = '#' + layer.id;
      chips.appendChild(chip);
    });
    [['paint-along', 'Paint-alongs'], ['process', 'Watch it happen'], ['commission', 'Commissions'], ['demos', 'Carving demos'], ['gift', 'Gifts']].forEach(function (c) {
      var chip = el('a', 'win-chip', c[1]);
      chip.href = '#' + c[0];
      chips.appendChild(chip);
    });

    // "Watch it happen": the process gallery from /admin, in the order it was
    // added (first step first); until it has photos, the bundled sequence.
    var DEFAULT_PROCESS = [
      ['/assets/images/process/1-sketch.jpg', 'Sketch', 'The sketch and first color on a family portrait'],
      ['/assets/images/process/2-color.jpg', 'Color going in', 'Jackets and jeans blocked in'],
      ['/assets/images/process/3-finished.jpg', 'Finished', 'The finished family portrait'],
      ['/assets/images/process/4-detail.jpg', 'Up close', 'Close-up of the finished portrait'],
    ];
    var process = (g.process || []).length
      ? g.process.slice().reverse().map(function (u, i) { return [u, 'Step ' + (i + 1), 'Painting in progress, step ' + (i + 1)]; })
      : DEFAULT_PROCESS;
    var pStrip = document.getElementById('strip-process');
    process.forEach(function (step) {
      var f = el('figure', 'win-card win-card-photo');
      f.appendChild(img(step[0], 640, step[2] + BY));
      var cap = el('figcaption', 'win-card-cap');
      cap.appendChild(el('strong', '', step[1]));
      f.appendChild(cap);
      pStrip.appendChild(f);
    });
  }

  // The paint-along spot, from the same config the home page uses.
  (function paintAlong() {
    var cfg = window.SITE_CONFIG || {};
    var o = (cfg.offerings || []).filter(function (x) { return x && x.id === 'paintalong'; })[0];
    var sec = document.getElementById('paint-along');
    if (!o || !sec) return;
    sec.querySelector('h2').textContent = o.title || 'Paint-alongs';
    sec.querySelector('.win-feature-desc').textContent = o.description || '';
    var list = sec.querySelector('.win-tiers');
    (o.tiers || []).forEach(function (t) {
      var li = el('li', 'win-tier');
      var head = el('div', 'win-tier-head');
      head.appendChild(el('strong', '', t.name || ''));
      head.appendChild(el('span', 'win-tier-price', t.price || ''));
      li.appendChild(head);
      if (t.detail) li.appendChild(el('p', '', t.detail));
      list.appendChild(li);
    });
    sec.querySelector('.win-feature-note').textContent = o.footnote || o.price || '';
    sec.querySelector('.win-feature-deposit').textContent = o.deposit ? ('Deposit ' + o.deposit + (o.depositNote ? ': ' + o.depositNote : '')) : '';
    sec.hidden = false;
  })();

  fetch('/api/gallery')
    .then(function (r) { return r.ok ? r.json() : {}; })
    .catch(function () { return {}; })
    .then(render);
})();
