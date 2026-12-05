// The business side of /admin:
//   • a status bar across the top: what's hooked up and running (green /
//     yellow / red), the alerts that need you, and money totals;
//   • four card sections, saved privately and encrypted on the server:
//     Subscriptions, Bills, Logins (where each password is kept, never the
//     password itself) and Supplies.
// Cards save themselves a moment after you stop typing. These sections have
// nothing to do with the public site, so the Save Changes button doesn't
// apply to them.
(function () {
  'use strict';
  var dashboard = document.getElementById('admin-dashboard');
  if (!dashboard) return;

  function authHeaders() {
    // The signed session from sign-in (js/admin.js), never the password.
    return window.studioAuthHeaders({ 'Content-Type': 'application/json' });
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  var money = function (n) { n = Number(n || 0); return '$' + (n % 1 ? n.toFixed(2) : n.toLocaleString('en-US')); };
  var today = function () { return new Date().toISOString().slice(0, 10); };
  function daysUntil(iso) {
    if (!iso) return null;
    return Math.round((Date.parse(iso + 'T12:00:00Z') - Date.now()) / 86400000);
  }
  function addCycle(iso, cycle) {
    var d = new Date((iso || today()) + 'T12:00:00Z');
    if (cycle === 'monthly') d.setUTCMonth(d.getUTCMonth() + 1);
    else if (cycle === 'yearly') d.setUTCFullYear(d.getUTCFullYear() + 1);
    else if (cycle === 'weekly') d.setUTCDate(d.getUTCDate() + 7);
    return d.toISOString().slice(0, 10);
  }

  // ------------------------------------------------------------ card types
  var CYCLES = [['monthly', 'Monthly'], ['yearly', 'Yearly'], ['weekly', 'Weekly'], ['once', 'One time']];
  // Budget categories come from the saved budget (Budget screen).
  function categoryOptions() {
    var cats = (vault && vault.budget && vault.budget.categories) || [];
    return [['', 'No category']].concat(cats.map(function (c) { return [c.id, c.name]; }));
  }
  var CATEGORY = { k: 'category', label: 'Budget category', type: 'select', options: categoryOptions };
  var KEEPERS = ['Apple Passwords', 'Google Password Manager', '1Password', 'Bitwarden', 'Written down', 'Other'];
  var TYPES = [
    {
      store: 'subscriptions', id: 'admin-subscriptions', title: 'Subscriptions', noun: 'subscription',
      help: 'Everything the business pays for on repeat: hosting, domain, email, apps. You get a heads-up a week before each renews.',
      fields: [
        { k: 'name', label: 'What', type: 'text', ph: 'e.g. Vercel Pro' },
        { k: 'cost', label: 'Cost', type: 'number', ph: '20' },
        { k: 'cycle', label: 'Billed', type: 'select', options: CYCLES },
        { k: 'renews', label: 'Next renewal', type: 'date' },
        CATEGORY,
        { k: 'login', label: 'Login (email or username)', type: 'text' },
        { k: 'url', label: 'Website', type: 'url', ph: 'https://' },
        { k: 'notes', label: 'Notes', type: 'textarea' },
      ],
      badge: function (r) { var d = daysUntil(r.renews); return d === null ? '' : d < 0 ? 'Renewal date passed' : d <= 7 ? 'Renews in ' + d + 'd' : ''; },
      sort: function (a, b) { return (a.renews || '9999') < (b.renews || '9999') ? -1 : 1; },
    },
    {
      store: 'bills', id: 'admin-bills', title: 'Bills', noun: 'bill',
      help: 'Bills with a due date. Overdue ones turn red at the top of admin and in the morning email. “Mark paid” on a repeating bill moves it to the next due date.',
      fields: [
        { k: 'name', label: 'What', type: 'text', ph: 'e.g. Studio rent' },
        { k: 'amount', label: 'Amount', type: 'number', ph: '450' },
        { k: 'due', label: 'Due', type: 'date' },
        { k: 'repeats', label: 'Repeats', type: 'select', options: CYCLES.slice().reverse() },
        CATEGORY,
        { k: 'notes', label: 'Notes', type: 'textarea' },
      ],
      badge: function (r) { if (r.paid) return 'Paid'; var d = daysUntil(r.due); return d === null ? '' : d < 0 ? (-d) + 'd overdue' : d === 0 ? 'Due today' : d <= 7 ? 'Due in ' + d + 'd' : ''; },
      level: function (r) { if (r.paid) return 'ok'; var d = daysUntil(r.due); return d === null ? '' : d < 0 ? 'critical' : d <= 7 ? 'warn' : ''; },
      sort: function (a, b) { if (a.paid !== b.paid) return a.paid ? 1 : -1; return (a.due || '9999') < (b.due || '9999') ? -1 : 1; },
      action: { label: 'Mark paid', run: function (r) {
        if (r.repeats && r.repeats !== 'once') { r.due = addCycle(r.due, r.repeats); r.paid = false; } else { r.paid = true; }
      } },
    },
    {
      store: 'expenses', id: 'admin-expenses', title: 'Expenses', noun: 'expense',
      help: 'Everything you spend that isn’t a bill or subscription: materials, shipping, a booth fee. Pick a category so it counts against that budget, and snap the receipt: it’s stored encrypted, never as a public link.',
      fields: [
        { k: 'date', label: 'Date', type: 'date' },
        { k: 'amount', label: 'Amount', type: 'number', ph: '42.50' },
        { k: 'what', label: 'What for', type: 'text', ph: 'e.g. Basswood, 6 blanks' },
        CATEGORY,
        { k: 'notes', label: 'Notes', type: 'textarea' },
      ],
      title_: 'what',
      badge: function (r) { return r.receipt ? 'Receipt' : 'No receipt'; },
      level: function (r) { return r.receipt ? 'ok' : 'none'; },
      sort: function (a, b) { return (a.date || '') < (b.date || '') ? 1 : -1; },
      receipts: true,
    },
    {
      store: 'accounts', id: 'admin-accounts', title: 'Logins', noun: 'login',
      help: 'Which accounts the business has and where each password is kept. Passwords themselves are never stored here: keep them in a password manager. Turn on two-step login for anything that touches money or the site.',
      fields: [
        { k: 'name', label: 'Account', type: 'text', ph: 'e.g. Stripe' },
        { k: 'login', label: 'Login (email or username)', type: 'text' },
        { k: 'keptIn', label: 'Password is kept in', type: 'select', options: KEEPERS.map(function (k) { return [k, k]; }) },
        { k: 'twoFactor', label: 'Two-step login is on', type: 'check' },
        { k: 'url', label: 'Website', type: 'url', ph: 'https://' },
        { k: 'notes', label: 'Notes (no passwords)', type: 'textarea' },
      ],
      badge: function (r) { return r.twoFactor ? '2-step on' : 'No 2-step'; },
      level: function (r) { return r.twoFactor ? 'ok' : 'warn'; },
      sort: function (a, b) { return (a.name || '').localeCompare(b.name || ''); },
    },
    {
      store: 'supplies', id: 'admin-supplies', title: 'Supplies', noun: 'supply',
      help: 'Materials and stock: wood, canvas, paint, frames, packing. Set “reorder at” and you’ll be told when you’re running low.',
      fields: [
        { k: 'name', label: 'Item', type: 'text', ph: 'e.g. Basswood blanks' },
        { k: 'onHand', label: 'On hand', type: 'number', ph: '5' },
        { k: 'reorderAt', label: 'Reorder at', type: 'number', ph: '2' },
        { k: 'unit', label: 'Unit', type: 'text', ph: 'pcs, ft, tubes' },
        { k: 'unitCost', label: 'Cost each', type: 'number', ph: '12' },
        { k: 'source', label: 'Where to buy', type: 'text', ph: 'Store or link' },
        { k: 'notes', label: 'Notes', type: 'textarea' },
      ],
      badge: function (r) { return r.reorderAt > 0 && r.onHand <= r.reorderAt ? 'Reorder' : ''; },
      level: function (r) { return r.reorderAt > 0 && r.onHand <= r.reorderAt ? 'warn' : ''; },
      sort: function (a, b) { return (a.name || '').localeCompare(b.name || ''); },
    },
  ];

  // --------------------------------------------------- build the sections
  // Created right away (inside the still-hidden dashboard) so the tile
  // screen picks them up like any other section.
  var saveBar = dashboard.querySelector('.admin-save-bar');
  TYPES.forEach(function (t) {
    var sec = el('section', 'admin-section ops-section');
    sec.id = t.id;
    sec.dataset.ownSave = '1';
    sec.appendChild(el('h2', '', t.title));
    sec.appendChild(el('p', 'admin-section-help', t.help));
    var top = el('div', 'ops-top');
    t.summaryEl = el('p', 'ops-summary', 'Loading…');
    var add = el('button', 'btn btn-primary ops-add', '+ Add a ' + t.noun);
    add.type = 'button';
    add.addEventListener('click', function () { addRecord(t); });
    top.appendChild(t.summaryEl);
    top.appendChild(add);
    sec.appendChild(top);
    t.listEl = el('div', 'ops-cards');
    sec.appendChild(t.listEl);
    t.sec = sec;
    dashboard.insertBefore(sec, saveBar);
  });

  // The Budget screen (js/admin-budget.js) edits the same records and uses
  // this file's autosave, through this small bridge.
  var listeners = [];
  function notify(kind) { listeners.forEach(function (fn) { try { fn(kind); } catch (e) { /* keep going */ } }); }
  window.StudioRecords = {
    get: function () { return vault; },
    changed: function () { save(); },
    on: function (fn) { listeners.push(fn); if (vault) fn('loaded'); },
    rerender: function () { TYPES.forEach(function (t) { renderCards(t); }); },
  };

  // ------------------------------------------------------------ state
  var vault = null;
  // The last copy the server confirmed (loaded or saved): the common base for
  // merging this page's edits onto another device's (js/vault-merge.js).
  var base = null;
  var merges = 0;
  function clone(v) { return v ? JSON.parse(JSON.stringify(v)) : null; }
  var lastChecks = [];
  var statusAlerts = [];
  var vaultAlerts = [];
  var totals = null;
  var checkedAt = '';
  var saveTimer = null;
  var saveState = '';

  function load() {
    fetch('/api/studio', { method: 'POST', headers: authHeaders(), body: JSON.stringify({ action: 'ops' }) })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error(res.d.error || 'Couldn’t load');
        var d = res.d;
        lastChecks = d.checks || [];
        statusAlerts = (d.alerts || []).filter(function (a) { return a.section === 'status' || a.section === 'store'; });
        vaultAlerts = (d.alerts || []).filter(function (a) { return a.section !== 'status' && a.section !== 'store'; });
        vault = d.vault || null;
        base = clone(vault);
        totals = d.totals || null;
        checkedAt = d.checkedAt || '';
        if (d.vaultError) TYPES.forEach(function (t) { t.summaryEl.textContent = d.vaultError; });
        renderAll();
        if (vault) notify('loaded');
      })
      .catch(function (err) {
        renderBar(err.message);
      });
  }

  // One save at a time: each carries the version it was based on
  // (vault.updatedAt), so two overlapping saves from this page would trip
  // the server's other-device check. A change made while one is running is
  // saved right after it.
  var inFlight = false, again = false, stale = false;
  function save() {
    if (stale) return;
    clearTimeout(saveTimer);
    saveState = 'Saving…';
    renderSaveState();
    saveTimer = setTimeout(function () {
      if (inFlight) { again = true; return; }
      inFlight = true;
      var sent = clone(vault);
      fetch('/api/studio', { method: 'POST', headers: authHeaders(), body: JSON.stringify({ action: 'vault-save', vault: sent }) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, status: r.status, d: d }; }); })
        .then(function (res) {
          if (res.status === 409) {
            // Another device saved first. Merge this page's edits onto its
            // copy (nothing typed here is dropped) and save again; after a
            // few merges in a row, stop and ask for a reload instead of looping.
            if (res.d.current && window.VaultMerge && merges < 3) {
              merges += 1;
              var m = window.VaultMerge.merge(base, vault, res.d.current);
              vault = m.vault;
              base = clone(res.d.current);
              again = true;
              saveState = m.conflicts.length
                ? 'Merged with changes from another device. ' + m.conflicts.length + ' change' + (m.conflicts.length === 1 ? ' needs' : 's need') + ' you to pick which to keep (top of the page). Saving…'
                : 'Merged with changes from another device. Saving…';
              renderAll();
              renderSaveState();
              return;
            }
            stale = true;
            throw new Error((res.d.error || 'Changed on another device.') + ' Copy anything you typed, then reload the page.');
          }
          if (!res.ok) throw new Error([res.d.error, res.d.detail].filter(Boolean).join(': '));
          merges = 0;
          if (res.d.vault) {
            vault.updatedAt = res.d.vault.updatedAt;
            vault.rev = res.d.vault.rev;
            base = clone(sent);
            base.updatedAt = res.d.vault.updatedAt;
            base.rev = res.d.vault.rev;
          }
          notify('saved');
          totals = res.d.totals || totals;
          vaultAlerts = (res.d.alerts || []).filter(function (a) { return a.section !== 'status' && a.section !== 'store'; });
          saveState = 'Saved';
          renderSummaries();
          renderBar();
          renderSaveState();
        })
        .catch(function (err) { saveState = 'Not saved: ' + err.message; renderSaveState(); })
        .then(function () {
          inFlight = false;
          if (again && !stale) { again = false; save(); }
        });
    }, 900);
  }
  function renderSaveState() {
    TYPES.forEach(function (t) {
      var s = t.sec.querySelector('.ops-savestate');
      if (!s) { s = el('p', 'ops-savestate'); s.setAttribute('role', 'status'); t.sec.querySelector('.ops-top').appendChild(s); }
      s.textContent = saveState;
      s.classList.toggle('is-error', /^Not saved/.test(saveState));
    });
  }

  function newRecord(t) {
    var r = { id: 'r_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) };
    t.fields.forEach(function (f) {
      r[f.k] = f.type === 'number' ? 0 : f.type === 'check' ? false : f.type === 'select' ? (typeof f.options === 'function' ? '' : f.options[0][0]) : '';
    });
    if (t.store === 'bills') { r.paid = false; r.repeats = 'monthly'; }
    if (t.store === 'expenses') { r.date = today(); r.receipt = ''; }
    return r;
  }
  function addRecord(t) {
    if (!vault) return;
    var r = newRecord(t);
    vault[t.store].unshift(r);
    renderCards(t, r.id);
  }

  // ------------------------------------------------------------ cards
  function renderCards(t, focusId) {
    var list = t.listEl;
    list.innerHTML = '';
    var rows = (vault && vault[t.store]) || [];
    if (!rows.length) {
      list.appendChild(el('p', 'ops-empty', 'Nothing here yet. Tap “+ Add a ' + t.noun + '” to start.'));
      return;
    }
    rows.slice().sort(function (a, b) {
      if (a.id === focusId) return -1;
      if (b.id === focusId) return 1;
      return t.sort(a, b);
    }).forEach(function (r) { list.appendChild(card(t, r, r.id === focusId)); });
  }

  function card(t, r, focus) {
    var c = el('details', 'ops-card');
    if (focus) c.open = true;
    var sum = el('summary', 'ops-card-head');
    var label = function () { return r[t.title_ || 'name'] || 'New ' + t.noun; };
    var name = el('strong', '', label());
    var meta = el('span', 'ops-card-meta', cardMeta(t, r));
    var badgeText = t.badge ? t.badge(r) : '';
    var badge = el('span', 'ops-badge' + (t.level ? ' is-' + (t.level(r) || 'none') : ''), badgeText);
    badge.hidden = !badgeText;
    sum.appendChild(name);
    sum.appendChild(meta);
    sum.appendChild(badge);
    c.appendChild(sum);

    var body = el('div', 'ops-card-body');
    t.fields.forEach(function (f) {
      var lab = el('label', 'ops-field' + (f.type === 'textarea' ? ' is-wide' : '') + (f.type === 'check' ? ' is-check' : ''));
      var input;
      if (f.type === 'select') {
        input = el('select');
        var opts = typeof f.options === 'function' ? f.options() : f.options;
        opts.forEach(function (o) { var op = el('option', '', o[1]); op.value = o[0]; input.appendChild(op); });
        input.value = r[f.k] || '';
      } else if (f.type === 'textarea') {
        input = el('textarea'); input.rows = 2; input.value = r[f.k] || '';
      } else if (f.type === 'check') {
        input = el('input'); input.type = 'checkbox'; input.checked = !!r[f.k];
      } else {
        input = el('input');
        input.type = f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : f.type === 'url' ? 'url' : 'text';
        if (f.type === 'number') { input.step = '0.01'; input.min = '0'; input.inputMode = 'decimal'; }
        input.value = r[f.k] === 0 && f.type === 'number' ? '' : (r[f.k] || '');
      }
      if (f.ph) input.placeholder = f.ph;
      input.addEventListener(f.type === 'check' || f.type === 'select' || f.type === 'date' ? 'change' : 'input', function () {
        r[f.k] = f.type === 'check' ? input.checked : f.type === 'number' ? Number(input.value || 0) : input.value;
        name.textContent = label();
        meta.textContent = cardMeta(t, r);
        var b = t.badge ? t.badge(r) : '';
        badge.textContent = b; badge.hidden = !b;
        if (t.level) badge.className = 'ops-badge is-' + (t.level(r) || 'none');
        save();
      });
      if (f.type === 'check') { lab.appendChild(input); lab.appendChild(document.createTextNode(' ' + f.label)); }
      else { lab.appendChild(document.createTextNode(f.label)); lab.appendChild(input); }
      body.appendChild(lab);
    });

    var acts = el('div', 'ops-card-actions');
    if (t.action) {
      var a = el('button', 'btn btn-secondary', t.action.label);
      a.type = 'button';
      a.addEventListener('click', function () { t.action.run(r); save(); renderCards(t, r.id); });
      acts.appendChild(a);
    }
    if (t.receipts) receiptButtons(r, acts, function () { badge.textContent = t.badge(r); badge.className = 'ops-badge is-' + t.level(r); badge.hidden = false; });
    if (r.url && /^https:\/\//.test(r.url)) {
      var link = el('a', 'admin-link', 'Open website');
      link.href = r.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
      acts.appendChild(link);
    }
    var del = el('button', 'ops-delete', 'Delete');
    del.type = 'button';
    del.addEventListener('click', function () {
      if (!del.classList.contains('is-armed')) { del.classList.add('is-armed'); del.textContent = 'Tap again to delete'; return; }
      vault[t.store] = vault[t.store].filter(function (x) { return x.id !== r.id; });
      save();
      renderCards(t);
      renderSummaries();
    });
    acts.appendChild(del);
    body.appendChild(acts);
    c.appendChild(body);
    if (focus) setTimeout(function () { var f = body.querySelector('input,select,textarea'); if (f) f.focus(); }, 50);
    return c;
  }

  // ------------------------------------------------------------ receipts
  // The photo is shrunk in the browser (longest side 1600px, JPEG), sent to
  // the server, and stored encrypted under its own id.
  function shrink(file) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      var url = URL.createObjectURL(file);
      img.onload = function () {
        var scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
        var c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.72));
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('That file isn’t a photo this browser can read.')); };
      img.src = url;
    });
  }
  function studio(body) {
    return fetch('/api/studio', { method: 'POST', headers: authHeaders(), body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || 'Something went wrong'); return d; }); });
  }
  function receiptButtons(r, acts, changed) {
    var pickBtn = el('label', 'btn btn-secondary ops-receipt', r.receipt ? 'Replace receipt' : 'Add receipt photo');
    var file = el('input'); file.type = 'file'; file.accept = 'image/*'; file.hidden = true;
    pickBtn.appendChild(file);
    var note = el('span', 'ops-receipt-note');
    file.addEventListener('change', function () {
      var f = file.files && file.files[0];
      if (!f) return;
      note.textContent = 'Uploading…';
      shrink(f).then(function (data) { return studio({ action: 'receipt-upload', data: data }); })
        .then(function (d) { r.receipt = d.receipt; note.textContent = 'Saved.'; pickBtn.firstChild.textContent = 'Replace receipt'; changed(); save(); })
        .catch(function (err) { note.textContent = err.message; });
    });
    acts.appendChild(pickBtn);
    if (r.receipt) {
      var view = el('button', 'btn btn-secondary', 'View receipt'); view.type = 'button';
      view.addEventListener('click', function () {
        var w = window.open('', '_blank');
        note.textContent = 'Opening…';
        studio({ action: 'receipt-get', id: r.receipt }).then(function (d) {
          note.textContent = '';
          var src = 'data:' + d.type + ';base64,' + d.data;
          if (w) { w.document.title = 'Receipt'; var im = w.document.createElement('img'); im.src = src; im.style.maxWidth = '100%'; w.document.body.appendChild(im); }
        }).catch(function (err) { if (w) w.close(); note.textContent = err.message; });
      });
      acts.appendChild(view);
    }
    acts.appendChild(note);
  }

  function cardMeta(t, r) {
    if (t.store === 'expenses') return [r.amount ? money(r.amount) : '', r.date].filter(Boolean).join(' · ');
    if (t.store === 'subscriptions') return [r.cost ? money(r.cost) + ' ' + (r.cycle === 'once' ? 'once' : r.cycle) : '', r.renews ? 'renews ' + r.renews : ''].filter(Boolean).join(' · ');
    if (t.store === 'bills') return [r.amount ? money(r.amount) : '', r.due ? 'due ' + r.due : '', r.repeats !== 'once' ? r.repeats : ''].filter(Boolean).join(' · ');
    if (t.store === 'accounts') return [r.login, r.keptIn].filter(Boolean).join(' · ');
    if (t.store === 'supplies') return [String(r.onHand || 0) + (r.unit ? ' ' + r.unit : '') + ' on hand', r.reorderAt ? 'reorder at ' + r.reorderAt : ''].filter(Boolean).join(' · ');
    return '';
  }

  function renderSummaries() {
    if (!vault) return;
    var v = vault;
    var perMonth = v.subscriptions.reduce(function (s, x) { return s + (x.cycle === 'yearly' ? x.cost / 12 : x.cycle === 'weekly' ? x.cost * 52 / 12 : x.cycle === 'once' ? 0 : x.cost); }, 0);
    var unpaid = v.bills.filter(function (b) { return !b.paid; });
    var overdue = unpaid.filter(function (b) { var d = daysUntil(b.due); return d !== null && d < 0; }).length;
    var no2fa = v.accounts.filter(function (a) { return !a.twoFactor; }).length;
    var low = v.supplies.filter(function (s) { return s.reorderAt > 0 && s.onHand <= s.reorderAt; }).length;
    var stock = v.supplies.reduce(function (s, x) { return s + x.onHand * x.unitCost; }, 0);
    var say = {
      subscriptions: v.subscriptions.length + ' subscription' + (v.subscriptions.length === 1 ? '' : 's') + ' · about ' + money(Math.round(perMonth)) + ' a month',
      bills: unpaid.length + ' unpaid' + (overdue ? ' · ' + overdue + ' overdue' : '') + ' · ' + money(unpaid.reduce(function (s, b) { return s + b.amount; }, 0)) + ' total',
      accounts: v.accounts.length + ' login' + (v.accounts.length === 1 ? '' : 's') + (no2fa ? ' · ' + no2fa + ' without two-step' : ''),
      supplies: v.supplies.length + ' item' + (v.supplies.length === 1 ? '' : 's') + ' · ' + money(Math.round(stock)) + ' in stock' + (low ? ' · ' + low + ' to reorder' : ''),
      expenses: (function () {
        var ym = today().slice(0, 7);
        var mine = (v.expenses || []).filter(function (e) { return (e.date || '').slice(0, 7) === ym; });
        var missing = mine.filter(function (e) { return !e.receipt; }).length;
        return mine.length + ' this month · ' + money(mine.reduce(function (s, e) { return s + e.amount; }, 0)) + (missing ? ' · ' + missing + ' without a receipt' : '');
      })(),
    };
    TYPES.forEach(function (t) { t.summaryEl.textContent = say[t.store]; });
  }

  // ------------------------------------------------------ the status bar
  var bar = el('div', 'ops-bar');
  bar.setAttribute('aria-label', 'What’s running');
  var SECTION_TO_TILE = { bills: 'bills', subscriptions: 'subscriptions', accounts: 'logins', supplies: 'supplies', store: 'paintings' };
  var NAMES = { stripe: 'Payments', webhook: 'Sold-marking', printful: 'Prints', email: 'Email', list: 'List', ai: 'AI', storage: 'Listings', digest: 'Alerts', vault: 'Records', ads: 'Ads' };

  function placeBar() {
    var home = dashboard.querySelector('.admin-home');
    var header = dashboard.querySelector('.admin-header');
    var anchor = home || header;
    if (!anchor) return;
    if (home) home.insertAdjacentElement('beforebegin', bar);
    else header.insertAdjacentElement('afterend', bar);
  }

  function renderBar(error) {
    placeBar();
    bar.innerHTML = '';
    if (error) { bar.appendChild(el('p', 'ops-bar-error', 'Status didn’t load: ' + error)); return; }
    var alerts = statusAlerts.concat(vaultAlerts);
    var rank = { critical: 0, warn: 1, info: 2 };
    alerts.sort(function (a, b) { return rank[a.level] - rank[b.level]; });
    var urgent = alerts.filter(function (a) { return a.level === 'critical'; }).length;

    var head = el('div', 'ops-bar-head');
    var headline = el('strong', 'ops-bar-title', urgent ? urgent + ' urgent · ' + alerts.length + ' to look at' : alerts.length ? alerts.length + ' thing' + (alerts.length === 1 ? '' : 's') + ' to look at' : 'All good');
    headline.classList.add(urgent ? 'is-critical' : alerts.length ? 'is-warn' : 'is-ok');
    head.appendChild(headline);
    if (totals) head.appendChild(el('span', 'ops-bar-money', money(Math.round(totals.subscriptionsPerMonth)) + '/mo subscriptions · ' + money(Math.round(totals.billsNext30)) + ' bills due in 30 days'));
    var refresh = el('button', 'ops-refresh', checkedAt ? 'Checked ' + new Date(checkedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + ' · Refresh' : 'Refresh');
    refresh.type = 'button';
    refresh.addEventListener('click', function () { refresh.textContent = 'Checking…'; load(); });
    head.appendChild(refresh);
    bar.appendChild(head);
    renderConflicts();

    // The one problem that costs sales outright gets a banner of its own.
    var pay = lastChecks.filter(function (c) { return c.id === 'stripe' && c.state === 'error'; })[0];
    if (pay) {
      var why = /^TEST key/.test(pay.detail) ? 'It’s connected to a Stripe test key, so real cards are declined.' : pay.detail;
      var ban = el('a', 'ops-banner', 'Your site can’t take real money right now. ' + why + ' Fix it: Connections → Payments →');
      ban.href = '#connections';
      bar.insertBefore(ban, bar.firstChild);
    }

    var chips = el('div', 'ops-chips');
    var detail = el('p', 'ops-chip-detail');
    detail.hidden = true;
    lastChecks.filter(function (c) { return c.state !== 'info'; }).forEach(function (c) {
      var b = el('button', 'ops-chip is-' + c.state);
      b.type = 'button';
      b.appendChild(el('i', 'ops-dot'));
      b.appendChild(document.createTextNode(NAMES[c.id] || c.name));
      b.title = c.name + ': ' + c.detail;
      b.addEventListener('click', function () {
        var same = !detail.hidden && detail.dataset.id === c.id;
        detail.hidden = same;
        detail.dataset.id = c.id;
        detail.textContent = '';
        detail.appendChild(document.createTextNode(c.name + ': ' + c.detail + ' '));
        if (c.card && c.state !== 'ok') {
          var fix = el('a', '', 'Open its card →');
          fix.href = '#connections';
          fix.addEventListener('click', function () { setTimeout(function () { var t = document.getElementById('conn-' + c.card); if (t) t.scrollIntoView({ block: 'start' }); }, 60); });
          detail.appendChild(fix);
        }
      });
      chips.appendChild(b);
    });
    bar.appendChild(chips);
    bar.appendChild(detail);

    if (alerts.length) {
      var ul = el('ul', 'ops-alerts');
      alerts.forEach(function (a, i) {
        var li = el('li', 'ops-alert is-' + a.level);
        if (i >= 4) li.hidden = true;
        var tile = SECTION_TO_TILE[a.section] || (a.section === 'status' ? 'connections' : '');
        if (tile) {
          var link = el('a', '', a.text);
          link.href = '#' + tile;
          li.appendChild(link);
        } else {
          li.textContent = a.text;
        }
        ul.appendChild(li);
      });
      bar.appendChild(ul);
      if (alerts.length > 4) {
        var more = el('button', 'ops-more', 'Show all ' + alerts.length);
        more.type = 'button';
        more.addEventListener('click', function () { [].forEach.call(ul.children, function (li) { li.hidden = false; }); more.remove(); });
        bar.appendChild(more);
      }
    }
  }

  // Edits made on two devices at once that touch the same thing: both values
  // are kept (js/vault-merge.js) until the owner picks one here.
  var LIST_LABEL = { subscriptions: 'Subscription', bills: 'Bill', expenses: 'Expense', accounts: 'Login', supplies: 'Supply', pieceCosts: 'Piece cost', budget: 'Budget' };
  function show(json) { if (json === '') return '(blank)'; try { var v = JSON.parse(json); return typeof v === 'object' ? (v && (v.name || v.what) ? String(v.name || v.what) : JSON.stringify(v)) : String(v); } catch (e) { return json; } }
  function recordName(c) {
    var rows = Array.isArray(vault[c.list]) ? vault[c.list] : [];
    var r = rows.filter(function (x) { return x && x.id === c.recordId; })[0];
    return (r && (r.name || r.what)) || c.recordId;
  }
  function renderConflicts() {
    var list = (vault && vault.conflicts) || [];
    if (!list.length) return;
    var box = el('div', 'ops-conflicts');
    box.appendChild(el('strong', 'is-critical', list.length + ' change' + (list.length === 1 ? '' : 's') + ' made on two devices at once. Nothing was lost: pick which to keep.'));
    list.forEach(function (c) {
      var row = el('div', 'ops-conflict');
      var what = (LIST_LABEL[c.list] || c.list) + ' “' + recordName(c) + '”';
      var a; var b;
      if (c.kind === 'deleted-there') { row.appendChild(el('p', '', what + ' was deleted on another device but edited here.')); a = 'Keep it'; b = 'Delete it'; }
      else if (c.kind === 'deleted-here') { row.appendChild(el('p', '', what + ' was deleted here but edited on another device.')); a = 'Delete it'; b = 'Keep their edit'; }
      else { row.appendChild(el('p', '', what + ', ' + c.field + ': this device ' + show(c.mine) + ', other device ' + show(c.theirs) + '.')); a = 'Use ' + show(c.mine); b = 'Use ' + show(c.theirs); }
      [['mine', a], ['theirs', b]].forEach(function (opt) {
        var btn = el('button', 'btn btn-secondary', opt[1]);
        btn.type = 'button';
        btn.addEventListener('click', function () { vault = window.VaultMerge.resolve(vault, c.id, opt[0]); renderAll(); save(); });
        row.appendChild(btn);
      });
      box.appendChild(row);
    });
    bar.appendChild(box);
  }

  // Never leave with unsaved changes without a warning.
  window.addEventListener('beforeunload', function (e) {
    if (saveState && saveState !== 'Saved' && saveState.indexOf('Saved') !== 0) { e.preventDefault(); e.returnValue = ''; }
  });

  function renderAll() {
    renderBar();
    renderSummaries();
    TYPES.forEach(function (t) { renderCards(t); });
  }

  // Start once the dashboard is showing (after the password check).
  var started = false;
  function start() {
    if (started || dashboard.hidden || document.documentElement.dataset.role === 'helper') return; // the owner's alone
    started = true;
    renderBar();
    bar.appendChild(el('p', 'ops-bar-loading', 'Checking what’s running…'));
    load();
  }
  new MutationObserver(start).observe(dashboard, { attributes: true, attributeFilter: ['hidden'] });
  // The tile screen is built after this file runs; keep the bar above it.
  new MutationObserver(function () { if (started && bar.nextElementSibling !== dashboard.querySelector('.admin-home') && dashboard.querySelector('.admin-home')) placeBar(); })
    .observe(dashboard, { childList: true });
  start();
})();
