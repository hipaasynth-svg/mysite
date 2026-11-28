// Admin home screen: every admin section becomes a tile, and only the section
// you open is shown. Nothing about the sections themselves changes; this file
// only shows and hides them, so every existing tool works exactly as before.
//
//   • Tiles show a count where one makes sense ("11 pieces", "6 photos").
//   • "Add a piece" asks Painting or Carving and jumps to that section's
//     "Add a …" card.
//   • The search box matches tile names and piece titles ("eagle" opens
//     Carvings and scrolls to the Eagle Carved Totem Pole).
//   • The open section is kept in the address (#paintings), so a reload or
//     the back button lands in the same place.
//   • Save Changes stays at the bottom of every section, as before.
(function () {
  'use strict';

  // Friendly names, icons and order. A section not listed here still gets a
  // tile, using its own heading, so new sections never go missing.
  var KNOWN = [
    { id: 'admin-blueprint', key: 'blueprint', name: 'Blueprint', icon: 'map', hint: 'Every part of the site, and where to start' },
    { id: 'admin-setup', key: 'setup', name: 'Setup', icon: 'check', hint: 'What’s left before you can sell' },
    { id: 'admin-agent', key: 'assistant', name: 'Assistant', icon: 'spark', hint: 'Ask about money, bills, sales' },
    { id: 'admin-connections', key: 'connections', name: 'Connections', icon: 'plug', hint: 'Stripe, email, prints, AI: fill in and test' },
    { id: 'admin-paintings', key: 'paintings', name: 'Paintings', icon: 'frame', hint: 'Price, size, prints, tags' },
    { id: 'admin-sculptures', key: 'carvings', name: 'Carvings', icon: 'chisel', hint: 'Price, size, tags' },
    { id: 'admin-projects', key: 'slideshow', name: 'Home slideshow', icon: 'play', hint: 'The big photos at the top' },
    { id: 'admin-gallery-featured', key: 'featured', name: null, icon: 'star', hint: 'Main gallery' },
    { id: 'admin-gallery-studio', key: 'studio', name: null, icon: 'house', hint: 'Studio photos' },
    { id: 'admin-gallery-stones', key: 'stones', name: null, icon: 'gem', hint: 'Lapidary' },
    { id: 'admin-gallery-silverRings', key: 'rings', name: null, icon: 'ring', hint: 'Rings' },
    { id: 'admin-gallery-process', key: 'process', name: 'Watch it happen', icon: 'play', hint: 'Sketch to finished, in order (window page)' },
    { id: 'admin-inventory', key: 'sales', name: 'Sales & inventory', icon: 'chart', hint: 'Totals, this year, CSV' },
    { id: 'admin-costs', key: 'costs', name: 'Costs & profit', icon: 'chart', hint: 'What each piece cost and made' },
    { id: 'admin-budget', key: 'budget', name: 'Budget', icon: 'wallet', hint: 'Planned vs. spent, tax set-aside' },
    { id: 'admin-expenses', key: 'expenses', name: 'Expenses', icon: 'cart', hint: 'Log spending, snap receipts' },
    { id: 'admin-bills', key: 'bills', name: 'Bills', icon: 'receipt', hint: 'Due dates, mark paid' },
    { id: 'admin-subscriptions', key: 'subscriptions', name: 'Subscriptions', icon: 'repeat', hint: 'What renews, and when' },
    { id: 'admin-supplies', key: 'supplies', name: 'Supplies', icon: 'crate', hint: 'Materials, reorder alerts' },
    { id: 'admin-accounts', key: 'logins', name: 'Logins', icon: 'key', hint: 'Where each password is kept' },
    { id: 'admin-gifts', key: 'gifts', name: 'Gift cards', icon: 'gift', hint: 'Look up and redeem' },
    { id: 'admin-background', key: 'background', name: 'Background', icon: 'layers', hint: 'Photos behind the site' },
    { id: 'admin-bio', key: 'about', name: 'About me photo', icon: 'person', hint: 'Next to your bio' },
    { id: 'admin-helpers', key: 'helpers', name: 'Helpers', icon: 'people', hint: 'Give someone safe access to add your work' },
    { id: 'admin-collaborator', key: 'collaborator', name: 'Collaborator', icon: 'people', hint: 'Optional section' },
  ];

  // Small line icons (24px grid, stroke only), so tiles read at a glance.
  var ICONS = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    map: '<path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14M15 6v14"/>',
    frame: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M3 16l5-5 4 4 3-3 6 6"/><circle cx="15.5" cy="8.5" r="1.5"/>',
    chisel: '<path d="M14 3l7 7-9 9H5v-7z"/><path d="M5 19l-2 2"/>',
    play: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9l5 3-5 3z"/>',
    star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
    house: '<path d="M3 11l9-7 9 7v9H3z"/><path d="M9 20v-6h6v6"/>',
    gem: '<path d="M6 3h12l3 6-9 12L3 9z"/><path d="M3 9h18M9 3l3 18 3-18"/>',
    ring: '<circle cx="12" cy="14" r="6"/><path d="M9 5l3-3 3 3-3 3z"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    gift: '<rect x="3" y="9" width="18" height="12" rx="1"/><path d="M3 13h18M12 9v12"/><path d="M12 9c-2-4-6-4-6-1s6 1 6 1zm0 0c2-4 6-4 6-1s-6 1-6 1z"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
    person: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
    people: '<circle cx="9" cy="8" r="3.5"/><circle cx="17" cy="9" r="2.5"/><path d="M2 20c0-3.5 3-5.5 7-5.5s7 2 7 5.5M16 14.5c3 0 6 1.5 6 4.5"/>',
    box: '<rect x="4" y="4" width="16" height="16" rx="2"/>',
    plug: '<path d="M9 2v6M15 2v6"/><path d="M6 8h12v4a6 6 0 0 1-12 0z"/><path d="M12 18v4"/>',
    receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h4"/>',
    repeat: '<path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12"/><path d="M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/>',
    crate: '<path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4M12 11v10"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M15 8l2 2"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/>',
    spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/>',
    wallet: '<path d="M3 7h15a3 3 0 0 1 3 3v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 7l12-4v4"/><circle cx="16.5" cy="14" r="1.3"/>',
    cart: '<path d="M3 4h2l2.4 11h11l2-8H6.3"/><circle cx="9" cy="19" r="1.5"/><circle cx="17" cy="19" r="1.5"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  };
  function icon(name) {
    return '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || ICONS.box) + '</svg>';
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  var dashboard = document.getElementById('admin-dashboard');
  if (!dashboard) return;
  var built = false;
  var tiles = [];
  var home, bar, barTitle, searchBox, results, helpText;

  function sectionHeading(sec) {
    var h = sec.querySelector('h2');
    return h ? h.textContent.trim() : sec.id;
  }

  // What a tile counts: saved pieces, photos, or slideshow slides.
  function countFor(sec) {
    var pieces = sec.querySelectorAll('.admin-painting-card:not(.admin-painting-draft)').length;
    if (pieces) return pieces + (pieces === 1 ? ' item' : ' items');
    var photos = [].filter.call(sec.querySelectorAll('.admin-photo-slot img'), function (i) { return i.getAttribute('src'); }).length;
    if (photos) return photos + (photos === 1 ? ' photo' : ' photos');
    return '';
  }

  function collect() {
    var sections = [].slice.call(dashboard.querySelectorAll('section.admin-section'));
    var byId = {};
    sections.forEach(function (s) { if (s.id) byId[s.id] = s; });
    var list = [];
    KNOWN.forEach(function (k) {
      var sec = byId[k.id];
      if (!sec) return;
      list.push({ key: k.key, sec: sec, name: k.name || sectionHeading(sec), icon: k.icon, hint: k.hint });
      delete byId[k.id];
    });
    // Anything new keeps a tile too.
    Object.keys(byId).forEach(function (id) {
      var sec = byId[id];
      list.push({ key: id.replace(/^admin-/, ''), sec: sec, name: sectionHeading(sec), icon: 'box', hint: '' });
    });
    return list;
  }

  function build() {
    tiles = collect();
    if (!tiles.length) return;
    built = true;
    helpText = dashboard.querySelector('.admin-help');
    var header = dashboard.querySelector('.admin-header');

    home = document.createElement('div');
    home.className = 'admin-home';
    home.innerHTML =
      '<label class="admin-search">' + icon('search') +
      '<input type="search" id="admin-search" placeholder="Search: a piece, “gift”, “slideshow”…" autocomplete="off" aria-label="Search the admin" /></label>' +
      '<div class="admin-results" id="admin-results" hidden></div>' +
      '<div class="admin-tiles" role="list"></div>';
    header.insertAdjacentElement('afterend', home);
    searchBox = home.querySelector('#admin-search');
    results = home.querySelector('#admin-results');
    var grid = home.querySelector('.admin-tiles');

    var add = document.createElement('button');
    add.type = 'button';
    add.className = 'admin-tile admin-tile-add';
    add.setAttribute('role', 'listitem');
    add.innerHTML = icon('plus') + '<b>Add a piece</b><span>One photo does the rest</span>';
    add.addEventListener('click', openAddChooser);
    grid.appendChild(add);

    tiles.forEach(function (t) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'admin-tile';
      b.setAttribute('role', 'listitem');
      b.dataset.key = t.key;
      b.innerHTML = icon(t.icon) + '<b>' + esc(t.name) + '</b><span class="admin-tile-hint">' + esc(t.hint) + '</span><em class="admin-tile-count"></em>';
      b.addEventListener('click', function () { open(t.key); });
      t.btn = b;
      grid.appendChild(b);
    });

    bar = document.createElement('div');
    bar.className = 'admin-openbar';
    bar.hidden = true;
    bar.innerHTML = '<button type="button" class="admin-back">' + icon('back') + '<span>All sections</span></button><strong class="admin-openbar-title"></strong>';
    bar.querySelector('.admin-back').addEventListener('click', function () { open(''); });
    barTitle = bar.querySelector('.admin-openbar-title');
    home.insertAdjacentElement('afterend', bar);

    searchBox.addEventListener('input', search);
    searchBox.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        var first = results.querySelector('button');
        if (first) { e.preventDefault(); first.click(); }
      }
      if (e.key === 'Escape') { searchBox.value = ''; search(); }
    });

    window.addEventListener('hashchange', fromHash);
    fromHash();
    refreshCounts();
    // Counts follow edits (adding a piece, removing a photo).
    new MutationObserver(refreshCounts).observe(dashboard, { childList: true, subtree: true });
  }

  var countTimer = null;
  function refreshCounts() {
    clearTimeout(countTimer);
    countTimer = setTimeout(function () {
      tiles.forEach(function (t) { t.btn.querySelector('.admin-tile-count').textContent = countFor(t.sec); });
    }, 150);
  }

  function fromHash() {
    var key = decodeURIComponent((location.hash || '').replace(/^#/, ''));
    show(tiles.some(function (t) { return t.key === key; }) ? key : '');
  }

  function open(key) {
    if (('#' + key) === location.hash || (!key && !location.hash)) { show(key); return; }
    if (key) location.hash = key;
    else history.pushState('', document.title, location.pathname + location.search);
    show(key);
  }

  function show(key) {
    var current = null;
    tiles.forEach(function (t) {
      var on = t.key === key;
      t.sec.hidden = !on;
      if (on) current = t;
    });
    home.hidden = !!current;
    bar.hidden = !current;
    if (helpText) helpText.hidden = !!current;
    // Business records save themselves; the site's Save Changes doesn't apply.
    var saveBar = dashboard.querySelector('.admin-save-bar');
    if (saveBar) saveBar.hidden = !!(current && current.sec.dataset.ownSave);
    var galleries = document.getElementById('admin-galleries');
    if (galleries) galleries.hidden = false; // its sections hide individually
    if (current) {
      barTitle.textContent = current.name;
      window.scrollTo(0, 0);
    }
  }

  // "Add a piece": painting or carving, then straight to that section's
  // "Add a …" card.
  function openAddChooser() {
    var choices = tiles.filter(function (t) { return t.key === 'paintings' || t.key === 'carvings'; });
    if (choices.length === 1) { goAdd(choices[0]); return; }
    results.hidden = false;
    results.innerHTML = '<p class="admin-results-label">What are you adding?</p>';
    choices.forEach(function (t) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'admin-result';
      b.innerHTML = icon(t.icon) + '<span>A ' + (t.key === 'paintings' ? 'painting' : 'carving') + '</span>';
      b.addEventListener('click', function () { goAdd(t); });
      results.appendChild(b);
    });
  }
  function goAdd(t) {
    results.hidden = true;
    open(t.key);
    var draft = t.sec.querySelector('.admin-painting-draft');
    if (draft) {
      draft.scrollIntoView({ block: 'start' });
      draft.classList.add('admin-flash');
      setTimeout(function () { draft.classList.remove('admin-flash'); }, 1600);
    }
  }

  // Matches tile names and hints, then piece titles inside each section.
  function search() {
    var q = searchBox.value.trim().toLowerCase();
    results.innerHTML = '';
    tiles.forEach(function (t) { t.btn.classList.toggle('is-dim', !!q && (t.name + ' ' + t.hint).toLowerCase().indexOf(q) === -1); });
    if (!q) { results.hidden = true; return; }
    var hits = [];
    tiles.forEach(function (t) {
      if ((t.name + ' ' + t.hint).toLowerCase().indexOf(q) !== -1) hits.push({ label: t.name, where: 'Section', go: function () { open(t.key); }, icon: t.icon });
    });
    tiles.forEach(function (t) {
      [].forEach.call(t.sec.querySelectorAll('.admin-painting-card:not(.admin-painting-draft)'), function (card) {
        var box = card.querySelector('[data-k="title"]');
        var title = box ? box.value.trim() : '';
        if (title && title.toLowerCase().indexOf(q) !== -1) {
          hits.push({ label: title, where: t.name, icon: t.icon, go: function () {
            open(t.key);
            card.scrollIntoView({ block: 'start' });
            card.classList.add('admin-flash');
            setTimeout(function () { card.classList.remove('admin-flash'); }, 1600);
          } });
        }
      });
    });
    if (!hits.length) {
      results.innerHTML = '<p class="admin-results-label">Nothing matches “' + esc(searchBox.value.trim()) + '”.</p>';
    }
    hits.slice(0, 12).forEach(function (h) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'admin-result';
      b.innerHTML = icon(h.icon) + '<span>' + esc(h.label) + '</span><small>' + esc(h.where) + '</small>';
      b.addEventListener('click', function () { searchBox.value = ''; search(); h.go(); });
      results.appendChild(b);
    });
    results.hidden = false;
  }

  // The dashboard is filled in by admin.js after the password check; build
  // the tiles once its sections exist.
  function tryBuild() {
    if (built || dashboard.hidden) return;
    if (!dashboard.querySelector('section.admin-section')) return;
    var g = document.getElementById('admin-galleries');
    if (g && !g.querySelector('section')) return; // gallery editors not built yet
    build();
  }
  new MutationObserver(tryBuild).observe(dashboard, { attributes: true, attributeFilter: ['hidden'], childList: true, subtree: true });
  tryBuild();
})();
