// Draws the blueprint (js/blueprint-data.js) into a box: where to start, a
// diagram of the home page, and every button and text box on every page with
// what it does, where it's set, and what it does while blank. Used by the
// first screen of a new site (/blueprint) and by the admin's Blueprint screen.
//
//   renderBlueprint(box, { start, setup })
//     start: the server's "is it hooked up?" answer (new sites only)
//     setup: the admin's setup-status answer, to tick finished steps
(function () {
  'use strict';
  var B = window.BLUEPRINT;
  if (!B) return;

  var SOURCE = {
    cfg: { label: 'Settings file', hint: 'a line in js/config.js' },
    adm: { label: 'Admin', hint: 'a screen in /admin' },
    auto: { label: 'Automatic', hint: 'the site works it out' },
  };

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function svgEl(tag, attrs, text) {
    var e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (text != null) e.textContent = text;
    return e;
  }

  // ---- Where to start ---------------------------------------------------
  function startList(start, setup) {
    var box = el('section', 'bp-start');
    box.setAttribute('aria-labelledby', 'bp-start-h');
    var h = el('h2', '', 'Where it starts');
    h.id = 'bp-start-h';
    box.appendChild(h);
    var steps = [];
    if (start && !start.named) {
      box.appendChild(el('p', 'bp-lead', 'This page is the first thing a new copy of the site shows. It stays here until you give the site a name, then this address becomes your home page. Each line below is checked live.'));
      steps.push({ done: start.live, title: 'On the web', how: 'Done: you’re looking at it.' });
      steps.push({ done: start.storage, title: 'Storage connected', how: 'In Vercel: Storage → Create → Blob, and connect it to this project. Photos and listings are kept there.' });
      steps.push({ done: start.password, title: 'Admin password set', how: 'In Vercel: Settings → Environment Variables → ADMIN_PASSWORD, at least 16 characters only you know (a few unrelated words in a row works well). Then Redeploy. Until then /admin refuses every password.' });
      steps.push({ done: false, title: 'Your name in the settings file', how: 'In js/config.js, fill in site.name (and the rest of the site and contact blocks), then commit. This page turns into your home page.' });
    } else {
      box.appendChild(el('p', 'bp-lead', 'From an empty slate to selling, in order. The admin checks each step for real.'));
    }
    var byId = {};
    ((setup && setup.steps) || []).forEach(function (s) { byId[s.id] = s; });
    var fresh = start && !start.named;
    B.steps.forEach(function (s) {
      // "Your name in the settings file" above already covers this one.
      if (fresh && s.id === 'details') return;
      var live = byId[s.id];
      steps.push({ done: live ? live.done : null, title: s.title, how: s.how, admin: fresh ? 'in /admin' : '' });
    });
    var ol = el('ol', 'bp-steps');
    steps.forEach(function (s, i) {
      var li = el('li', 'bp-step' + (s.done === true ? ' is-done' : s.done === false ? ' is-todo' : ''));
      li.appendChild(el('span', 'bp-mark', s.done === true ? '✓' : String(i + 1)));
      var t = el('div', 'bp-step-text');
      var head = el('strong', '', s.title);
      t.appendChild(head);
      if (s.admin) t.appendChild(el('span', 'bp-where', s.admin));
      if (s.done === true) t.appendChild(el('span', 'bp-state is-done', 'Done'));
      else if (s.done === false) t.appendChild(el('span', 'bp-state', 'To do'));
      t.appendChild(el('p', '', s.how));
      li.appendChild(t);
      ol.appendChild(li);
    });
    box.appendChild(ol);
    return box;
  }

  // ---- What it costs to run ----------------------------------------------
  var KIND = { required: 'Needed', optional: 'Optional', 'per-sale': 'Per sale' };
  function costs() {
    var C = B.costs;
    var box = el('section', 'bp-costs');
    box.setAttribute('aria-labelledby', 'bp-costs-h');
    var h = el('h2', '', 'What it costs to run');
    h.id = 'bp-costs-h';
    box.appendChild(h);
    box.appendChild(el('p', 'bp-cost-sum', C.summary));
    var list = el('div', 'bp-cost-rows');
    C.rows.forEach(function (r) {
      var row = el('div', 'bp-cost is-' + r[3]);
      var top = el('div', 'bp-cost-top');
      top.appendChild(el('strong', '', r[0]));
      top.appendChild(el('span', 'bp-cost-kind', KIND[r[3]] || ''));
      row.appendChild(top);
      row.appendChild(el('p', 'bp-cost-price', r[1]));
      row.appendChild(el('p', 'bp-cost-why', r[2]));
      list.appendChild(row);
    });
    box.appendChild(list);
    box.appendChild(el('p', 'bp-cost-note', 'Approximate prices as of ' + C.asOf + '. Each company sets its own; check its pricing page before you sign up. Once you’re set up, add the ones you pay to Subscriptions in the admin so your Budget counts them.'));
    return box;
  }

  // ---- The home page, drawn ----------------------------------------------
  function diagram() {
    var fig = el('figure', 'bp-figure');
    var W = 360, pad = 14, unit = 34, gap = 6;
    var y = pad + 22;
    var bands = B.layout.map(function (b) {
      var h = Math.max(40, b[2] * unit);
      var r = { label: b[0], fill: b[1], h: h, y: y, optional: b[3] };
      y += h + gap;
      return r;
    });
    var H = y + pad - gap;
    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-labelledby': 'bp-fig-t', class: 'bp-svg' });
    svg.appendChild(svgEl('title', { id: 'bp-fig-t' }, 'The home page from top to bottom: ' + B.layout.map(function (b) { return b[0]; }).join(', ')));
    svg.appendChild(svgEl('rect', { x: 1, y: 1, width: W - 2, height: H - 2, rx: 18, class: 'bp-device' }));
    svg.appendChild(svgEl('circle', { cx: W / 2, cy: pad + 6, r: 3, class: 'bp-dot' }));
    bands.forEach(function (b) {
      var g = svgEl('g', {});
      g.appendChild(svgEl('rect', { x: pad, y: b.y, width: W - pad * 2, height: b.h, rx: 8, class: 'bp-band' + (b.optional ? ' is-optional' : '') }));
      var mid = b.y + b.h / 2;
      g.appendChild(svgEl('text', { x: pad + 12, y: mid - 3, class: 'bp-band-label' }, b.label));
      g.appendChild(svgEl('text', { x: pad + 12, y: mid + 13, class: 'bp-band-fill' }, b.fill));
      svg.appendChild(g);
    });
    fig.appendChild(svg);
    var cap = el('figcaption', 'bp-legend');
    var a = el('span', 'bp-key'); a.appendChild(el('i', 'bp-swatch')); a.appendChild(document.createTextNode('Always shown'));
    var o = el('span', 'bp-key'); o.appendChild(el('i', 'bp-swatch is-optional')); o.appendChild(document.createTextNode('Hidden until you fill it in'));
    cap.appendChild(a); cap.appendChild(o);
    fig.appendChild(cap);
    return fig;
  }

  // ---- Every part, searchable ---------------------------------------------
  function parts() {
    var box = el('section', 'bp-parts');
    box.setAttribute('aria-labelledby', 'bp-parts-h');
    var h = el('h2', '', 'Every button and text box');
    h.id = 'bp-parts-h';
    box.appendChild(h);
    box.appendChild(el('p', 'bp-lead', 'What each part does, where you set it, and what it does while it’s blank. Nothing blank ever shows a placeholder or a stock photo: it hides, or uses plain built-in wording.'));

    var tools = el('div', 'bp-tools');
    var search = el('input', 'bp-search');
    search.type = 'search';
    search.placeholder = 'Find a part, e.g. “pick up” or “price”';
    search.setAttribute('aria-label', 'Find a part of the site');
    tools.appendChild(search);
    var chips = el('div', 'bp-chips');
    var filter = 'all';
    [['all', 'Everything'], ['cfg', 'Settings file'], ['adm', 'Admin'], ['auto', 'Automatic']].forEach(function (c) {
      var b = el('button', 'bp-chip' + (c[0] === 'all' ? ' is-on' : ''), c[1]);
      b.type = 'button';
      b.setAttribute('aria-pressed', c[0] === 'all' ? 'true' : 'false');
      b.addEventListener('click', function () {
        filter = c[0];
        [].forEach.call(chips.children, function (x) { x.classList.toggle('is-on', x === b); x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
        apply();
      });
      chips.appendChild(b);
    });
    tools.appendChild(chips);
    box.appendChild(tools);
    var count = el('p', 'bp-count');
    count.setAttribute('aria-live', 'polite');
    box.appendChild(count);

    var groups = [];
    B.pages.forEach(function (p) {
      var g = el('section', 'bp-page');
      var gh = el('h3', '');
      gh.appendChild(document.createTextNode(p[0] + ' '));
      gh.appendChild(el('code', 'bp-path', p[1]));
      g.appendChild(gh);
      g.appendChild(el('p', 'bp-page-what', p[2]));
      var list = el('div', 'bp-rows');
      var rows = p[3].map(function (r) {
        var src = SOURCE[r[3][0]] || SOURCE.auto;
        var card = el('article', 'bp-row');
        var top = el('div', 'bp-row-top');
        top.appendChild(el('strong', 'bp-row-name', r[0]));
        top.appendChild(el('span', 'bp-kind', r[1]));
        card.appendChild(top);
        card.appendChild(el('p', 'bp-row-does', r[2]));
        var dl = el('dl', 'bp-row-meta');
        dl.appendChild(el('dt', '', 'Set in'));
        var dd = el('dd');
        var tag = el('span', 'bp-src is-' + r[3][0], src.label);
        tag.title = src.hint;
        dd.appendChild(tag);
        if (r[3][1]) dd.appendChild(el('code', 'bp-key-name', r[3][1]));
        dl.appendChild(dd);
        dl.appendChild(el('dt', '', 'While blank'));
        dl.appendChild(el('dd', '', r[4]));
        card.appendChild(dl);
        list.appendChild(card);
        return { card: card, src: r[3][0], text: (r.join(' ') + ' ' + p[0]).toLowerCase() };
      });
      g.appendChild(list);
      box.appendChild(g);
      groups.push({ box: g, rows: rows });
    });

    function apply() {
      var q = search.value.trim().toLowerCase();
      var shown = 0;
      groups.forEach(function (g) {
        var any = 0;
        g.rows.forEach(function (r) {
          var on = (filter === 'all' || r.src === filter) && (!q || r.text.indexOf(q) !== -1);
          r.card.hidden = !on;
          if (on) any++;
        });
        g.box.hidden = !any;
        shown += any;
      });
      count.textContent = shown + (shown === 1 ? ' part' : ' parts') + (q || filter !== 'all' ? ' match' : '');
    }
    search.addEventListener('input', apply);
    apply();
    return box;
  }

  window.renderBlueprint = function (box, opts) {
    opts = opts || {};
    box.innerHTML = '';
    box.classList.add('bp');
    // Steps and the page picture side by side on a wide screen.
    var topRow = el('div', 'bp-top');
    box.appendChild(topRow);
    var left = el('div', 'bp-left');
    topRow.appendChild(left);
    left.appendChild(startList(opts.start, opts.setup));
    if (B.costs) left.appendChild(costs());
    var map = el('section', 'bp-map');
    map.setAttribute('aria-labelledby', 'bp-map-h');
    var mh = el('h2', '', 'The home page, top to bottom');
    mh.id = 'bp-map-h';
    map.appendChild(mh);
    map.appendChild(el('p', 'bp-lead', 'Each band is a section. Under its name is what fills it: a line in js/config.js, or a screen in /admin.'));
    map.appendChild(diagram());
    topRow.appendChild(map);
    box.appendChild(parts());
    // Let the caller re-tick the steps without rebuilding the rest.
    return {
      update: function (o) {
        var fresh = startList((o && o.start) || opts.start, o && o.setup);
        left.replaceChild(fresh, left.querySelector('.bp-start'));
      },
    };
  };
})();
