// The Setup screen: the few things that have to be true before the site can
// sell, in order, each checked for real by the server (api/_studio-ops.js
// setupStatus). Only two steps are ticked by hand, because only a person can
// know them: the test email arrived, and a real purchase went through.
// A "Finish setting up" bar sits at the top of the admin home until every
// required step passes.
(function () {
  'use strict';
  var dashboard = document.getElementById('admin-dashboard');
  if (!dashboard) return;

  function authHeaders() {
    var pw = '';
    try { pw = sessionStorage.getItem('cc_admin_password') || ''; } catch (e) { /* private mode */ }
    return { 'Content-Type': 'application/json', 'x-admin-password': pw };
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function post(body) {
    return fetch('/api/studio', { method: 'POST', headers: authHeaders(), body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || 'Something went wrong'); return d; }); });
  }

  var sec = el('section', 'admin-section ops-section');
  sec.id = 'admin-setup';
  sec.dataset.ownSave = '1';
  sec.appendChild(el('h2', '', 'Setup'));
  sec.appendChild(el('p', 'admin-section-help', 'Everything the site needs before it can sell, in order. Each step is checked live; press “Check again” after you change something.'));
  var summary = el('p', 'wiz-summary', 'Checking…');
  sec.appendChild(summary);
  var list = el('ol', 'wiz-steps');
  sec.appendChild(list);
  var again = el('button', 'btn btn-secondary', 'Check again');
  again.type = 'button';
  again.addEventListener('click', function () { refresh(); });
  sec.appendChild(again);
  dashboard.insertBefore(sec, dashboard.querySelector('.admin-section'));

  // The bar on the admin home.
  var prompt = el('button', 'wiz-prompt');
  prompt.type = 'button';
  prompt.hidden = true;
  prompt.addEventListener('click', function () { location.hash = 'setup'; });

  function placePrompt(tries) {
    var home = document.querySelector('.admin-home');
    if (home) { if (prompt.parentNode !== home) home.insertBefore(prompt, home.firstChild); return; }
    if ((tries || 0) < 40) setTimeout(function () { placePrompt((tries || 0) + 1); }, 250);
  }

  function goToCard(card) {
    location.hash = 'connections';
    var tries = 0;
    (function find() {
      var c = document.getElementById('conn-' + card);
      if (c && !c.closest('[hidden]')) { c.scrollIntoView({ behavior: 'smooth', block: 'start' }); c.classList.add('is-flash'); setTimeout(function () { c.classList.remove('is-flash'); }, 1600); return; }
      if (tries++ < 30) setTimeout(find, 150);
    })();
  }

  function stepEl(s, n) {
    var li = el('li', 'wiz-step' + (s.done ? ' is-done' : '') + (s.locked ? ' is-locked' : '') + (s.required ? '' : ' is-optional'));
    li.id = 'wiz-' + s.id;
    var head = el('div', 'wiz-head');
    head.appendChild(el('span', 'wiz-mark', s.done ? '✓' : String(n)));
    var t = el('div', 'wiz-title');
    t.appendChild(el('h3', '', s.title));
    t.appendChild(el('span', 'wiz-state', s.done ? 'Done' : s.locked ? 'Waiting' : s.required ? 'To do' : 'Not set up'));
    head.appendChild(t);
    li.appendChild(head);
    li.appendChild(el('p', 'wiz-why', s.why));
    if (s.detail) li.appendChild(el('p', 'wiz-detail', s.detail));
    if (s.note) li.appendChild(el('p', 'wiz-note', s.note));

    var acts = el('div', 'wiz-actions');
    if (s.card && !s.done) {
      var b = el('button', 'btn btn-primary', 'Open its card');
      b.type = 'button';
      b.addEventListener('click', function () { goToCard(s.card); });
      acts.appendChild(b);
    }
    if (s.id === 'piece' && !s.done) {
      var add = el('button', 'btn btn-primary', 'Add a piece');
      add.type = 'button';
      add.addEventListener('click', function () {
        var tile = document.querySelector('.admin-tile-add');
        if (tile) { location.hash = ''; tile.click(); } else location.hash = 'paintings';
      });
      acts.appendChild(add);
    }
    if (s.confirm) {
      var can = s.confirm === 'email' ? s.connected : !s.locked;
      if (s.confirmed) {
        var undo = el('button', 'btn btn-secondary', 'Undo');
        undo.type = 'button';
        undo.addEventListener('click', function () { confirm(s.confirm, false, undo); });
        acts.appendChild(undo);
      } else if (can) {
        var yes = el('button', 'btn btn-primary', s.confirm === 'email' ? 'I got the test email' : 'I did it: paid, saw the email, refunded');
        yes.type = 'button';
        yes.addEventListener('click', function () { confirm(s.confirm, true, yes); });
        acts.appendChild(yes);
        if (s.confirm === 'email') acts.appendChild(el('small', 'wiz-hint', 'Press Test on the Email card first; it sends you a real email.'));
      }
    }
    if (acts.childNodes.length) li.appendChild(acts);
    return li;
  }

  function render(d) {
    // The Blueprint screen ticks its steps from the same answer.
    try { document.dispatchEvent(new CustomEvent('studio:setup', { detail: d })); } catch (e) { /* old browser */ }
    list.innerHTML = '';
    var n = 0;
    (d.steps || []).forEach(function (s) { list.appendChild(stepEl(s, ++n)); });
    if (d.ready) {
      summary.textContent = 'Ready to sell. Every required step passes.';
      summary.className = 'wiz-summary is-ready';
      prompt.hidden = true;
    } else {
      summary.textContent = d.done + ' of ' + d.required + ' required steps done.';
      summary.className = 'wiz-summary';
      var next = (d.steps || []).filter(function (s) { return s.required && !s.done; })[0];
      prompt.innerHTML = '';
      prompt.appendChild(el('b', '', 'Finish setting up: ' + d.done + ' of ' + d.required + ' done'));
      if (next) prompt.appendChild(el('span', '', 'Next: ' + next.title));
      prompt.hidden = false;
      placePrompt();
    }
  }

  function confirm(item, value, btn) {
    btn.disabled = true;
    post({ action: 'setup-confirm', item: item, value: value })
      .then(render)
      .catch(function (err) { btn.disabled = false; summary.textContent = err.message; summary.className = 'wiz-summary is-error'; });
  }

  var busy = false;
  function refresh() {
    if (busy || dashboard.hidden) return;
    busy = true;
    again.disabled = true;
    summary.textContent = 'Checking…';
    summary.className = 'wiz-summary';
    post({ action: 'setup-status' })
      .then(render)
      .catch(function (err) { summary.textContent = 'Couldn’t check: ' + err.message; summary.className = 'wiz-summary is-error'; })
      .then(function () { busy = false; again.disabled = false; });
  }

  var loaded = false;
  function load() {
    if (loaded || dashboard.hidden || document.documentElement.dataset.role === 'helper') return; // the owner's alone
    loaded = true;
    refresh();
  }
  // Re-check whenever the Setup screen is opened, so it reflects what was
  // just changed on a Connections card.
  window.addEventListener('hashchange', function () { if (location.hash === '#setup' && loaded) refresh(); });
  new MutationObserver(load).observe(dashboard, { attributes: true, attributeFilter: ['hidden'] });
  load();
})();
