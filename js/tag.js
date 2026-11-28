// Builds the printable price tags on /tag.
//   /tag?id=<pieceId>  one piece (the "Print price tag" link in /admin)
//   /tag?all=1         every available piece that has a price
// The QR code always points at the live site, even when printed from a
// preview deploy, so a tag never sends a buyer somewhere temporary.
(function () {
  var S = (window.SITE_CONFIG && window.SITE_CONFIG.site) || {};
  var C = (window.SITE_CONFIG && window.SITE_CONFIG.contact) || {};
  var SITE = String(S.url || location.origin).replace(/\/+$/, '');
  var params = new URLSearchParams(location.search);
  var status = document.getElementById('tag-status');
  var sheets = document.getElementById('tag-sheets');
  var printBtn = document.getElementById('tag-print');

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }
  // Same rule as the site (api/_pieces.js formatPrice).
  function formatPrice(p) {
    var t = String(p == null ? '' : p).trim();
    if (!t) return '';
    return /^[$€£]/.test(t) ? t : '$' + t;
  }
  function hasPrice(p) {
    var n = parseFloat(String(p.price == null ? '' : p.price).replace(/[^0-9.]/g, ''));
    return isFinite(n) && n >= 0.5;
  }
  function qrSvg(url) {
    var qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    var n = qr.getModuleCount();
    var d = '';
    for (var r = 0; r < n; r += 1) {
      for (var c = 0; c < n; c += 1) {
        if (qr.isDark(r, c)) d += 'M' + c + ' ' + r + 'h1v1h-1z';
      }
    }
    // A 4-module quiet zone, as scanners expect.
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 ' + (n + 8) + ' ' + (n + 8) + '" shape-rendering="crispEdges" role="img" aria-label="QR code: ' + url + '"><rect x="-4" y="-4" width="' + (n + 8) + '" height="' + (n + 8) + '" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>';
  }

  function face(piece, upsideDown) {
    var f = el('section', 'tag-face' + (upsideDown ? ' is-flipped' : ''));
    var text = el('div', 'tag-text');
    text.appendChild(el('p', 'tag-kicker', piece.store === 'sculptures' ? 'Original carving' : 'Original painting'));
    text.appendChild(el('h1', 'tag-title', (piece.title || 'Untitled').trim()));
    var meta = [piece.medium, piece.size].filter(Boolean).join(' · ');
    if (meta) text.appendChild(el('p', 'tag-meta', meta));
    if (piece.story) text.appendChild(el('p', 'tag-story', piece.story.trim()));
    var price = el('p', 'tag-price', formatPrice(piece.price));
    price.appendChild(el('small', '', ' plus sales tax'));
    text.appendChild(price);
    f.appendChild(text);

    var buy = el('div', 'tag-buy');
    var code = el('div', 'tag-qr');
    code.innerHTML = qrSvg(SITE + '/buy/' + encodeURIComponent(piece.slug));
    buy.appendChild(code);
    buy.appendChild(el('p', 'tag-scan', 'Scan to buy'));
    buy.appendChild(el('p', 'tag-scan-sub', 'Take it home today or have it shipped'));
    f.appendChild(buy);

    var foot = el('p', 'tag-foot', [S.name, S.place, S.domain, C.phoneDisplay].filter(Boolean).join(' · '));
    f.appendChild(foot);
    return f;
  }

  function sheet(piece) {
    var s = el('div', 'tag-sheet');
    s.appendChild(face(piece, true));
    var fold = el('div', 'tag-fold');
    fold.setAttribute('aria-hidden', 'true');
    s.appendChild(fold);
    s.appendChild(face(piece, false));
    return s;
  }

  function render(m) {
    var pieces = []
      .concat((m.paintings || []).map(function (p) { return Object.assign({}, p, { store: 'paintings' }); }))
      .concat((m.sculptures || []).map(function (p) { return Object.assign({}, p, { store: 'sculptures' }); }))
      .filter(function (p) { return p && p.url && p.slug; });
    var id = params.get('id');
    var chosen;
    if (id) {
      chosen = pieces.filter(function (p) { return p.id === id; });
      if (!chosen.length) { status.textContent = 'That piece isn’t saved on the site yet. Save Changes in /admin, then open its tag again.'; return; }
      var p = chosen[0];
      if ((p.status || 'available') !== 'available') { status.textContent = '“' + (p.title || 'This piece') + '” is marked ' + p.status + ', so it has no tag: the code would offer something that can’t be bought.'; return; }
      if (!hasPrice(p)) { status.textContent = '“' + (p.title || 'This piece') + '” has no price yet. Add one in /admin and save first.'; return; }
    } else {
      chosen = pieces.filter(function (p) { return (p.status || 'available') === 'available' && hasPrice(p); });
      if (!chosen.length) { status.textContent = 'Nothing is available with a price right now.'; return; }
    }
    chosen.forEach(function (p) { sheets.appendChild(sheet(p)); });
    status.textContent = chosen.length === 1 ? 'Tag for “' + (chosen[0].title || 'Untitled') + '”.' : chosen.length + ' tags, one sheet each.';
    printBtn.hidden = false;
  }

  printBtn.addEventListener('click', function () {
    // Wait for the fonts so the printout matches the preview.
    (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(function () { window.print(); });
  });

  // Fresh, not the edge-cached copy, so a price just saved in /admin shows.
  fetch('/api/gallery?t=' + Date.now(), { cache: 'no-store' })
    .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
    .then(render)
    .catch(function () { status.textContent = 'Couldn’t load the pieces. Refresh to try again.'; });
})();
