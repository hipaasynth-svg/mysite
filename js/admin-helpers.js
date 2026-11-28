// The Helpers screen (owner only): give someone a sign-in that can add and
// edit your work, without your password and without seeing money, records
// or settings. The rules are enforced on the server (api/_helpers.js); this
// screen adds, changes and removes helpers and shows what they did.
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
  function when(iso) {
    if (!iso) return 'never';
    var d = new Date(iso);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ', ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }

  var sec = el('section', 'admin-section ops-section');
  sec.id = 'admin-helpers';
  sec.dataset.ownSave = '1';
  sec.appendChild(el('h2', '', 'Helpers'));
  sec.appendChild(el('p', 'admin-section-help', 'Hired someone to help with your listings? Give them their own sign-in here instead of your password. You can remove it any time, and you’ll see what they did.'));

  var can = el('div', 'helper-can');
  var yes = el('div'); yes.appendChild(el('b', '', 'A helper can'));
  var yl = el('ul');
  ['Add pieces and edit their title, story, size and status', 'Upload photos, and edit the galleries, slideshow and background', 'Use “Draft story with AI” (it uses your AI connection)', 'Change prices, only if you tick the box for them'].forEach(function (t) { yl.appendChild(el('li', '', t)); });
  yes.appendChild(yl);
  var no = el('div'); no.appendChild(el('b', '', 'A helper can’t'));
  var nl = el('ul');
  ['See sales, money, budget, expenses, bills or your logins list', 'Change payment links, prints, downloads or hi-res scans', 'Delete a piece (they can mark it Sold)', 'See or change Connections, Setup, gift cards or other helpers'].forEach(function (t) { nl.appendChild(el('li', '', t)); });
  no.appendChild(nl);
  can.appendChild(yes); can.appendChild(no);
  sec.appendChild(can);

  // Add a helper.
  var form = el('form', 'helper-add');
  var nameL = el('label', 'ops-field'); nameL.appendChild(document.createTextNode('Their name'));
  var name = el('input'); name.type = 'text'; name.maxLength = 60; name.autocomplete = 'off'; name.placeholder = 'e.g. Sam';
  nameL.appendChild(name); form.appendChild(nameL);
  var priceL = el('label', 'agent-web');
  var prices = el('input'); prices.type = 'checkbox';
  priceL.appendChild(prices); priceL.appendChild(document.createTextNode(' They can change prices'));
  form.appendChild(priceL);
  var addBtn = el('button', 'btn btn-primary', 'Add helper'); addBtn.type = 'submit';
  form.appendChild(addBtn);
  var msg = el('p', 'conn-msg'); msg.setAttribute('role', 'status');
  form.appendChild(msg);
  sec.appendChild(form);

  var keyBox = el('div', 'helper-key'); keyBox.hidden = true;
  sec.appendChild(keyBox);

  var list = el('div', 'helper-list');
  sec.appendChild(list);
  sec.appendChild(el('h3', '', 'What helpers did'));
  var log = el('ul', 'helper-log');
  sec.appendChild(log);

  dashboard.insertBefore(sec, dashboard.querySelector('.admin-save-bar'));

  function showKey(helper, key) {
    keyBox.innerHTML = '';
    keyBox.appendChild(el('b', '', helper.name + '’s sign-in key'));
    keyBox.appendChild(el('p', '', 'Send this to ' + helper.name + ' privately: in person or a direct message, never a public post. They go to ' + location.origin + '/admin and paste it where the password goes.'));
    var row = el('div', 'helper-key-row');
    var input = el('input'); input.type = 'text'; input.readOnly = true; input.value = key; input.setAttribute('aria-label', helper.name + '’s sign-in key');
    var copy = el('button', 'btn btn-secondary', 'Copy'); copy.type = 'button';
    copy.addEventListener('click', function () {
      input.select();
      var done = function () { copy.textContent = 'Copied'; };
      if (navigator.clipboard) navigator.clipboard.writeText(key).then(done, function () { document.execCommand('copy'); done(); });
      else { document.execCommand('copy'); done(); }
    });
    row.appendChild(input); row.appendChild(copy);
    keyBox.appendChild(row);
    keyBox.appendChild(el('p', 'conn-help', 'This is the only time it’s shown. If it’s lost, remove ' + helper.name + ' and add them again.'));
    var hide = el('button', 'btn btn-secondary', 'I’ve sent it, hide the key'); hide.type = 'button';
    hide.addEventListener('click', function () { keyBox.hidden = true; keyBox.innerHTML = ''; });
    keyBox.appendChild(hide);
    keyBox.hidden = false;
    keyBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function render(d) {
    list.innerHTML = '';
    if (!d.helpers.length) list.appendChild(el('p', 'ops-empty', 'No helpers yet. Only you can sign in.'));
    d.helpers.forEach(function (h) {
      var card = el('div', 'helper-card');
      var who = el('div');
      who.appendChild(el('strong', '', h.name));
      who.appendChild(el('small', '', 'Added ' + when(h.added) + ' · last active ' + when(h.lastSeen)));
      card.appendChild(who);
      var lab = el('label', 'agent-web');
      var box = el('input'); box.type = 'checkbox'; box.checked = h.prices;
      box.addEventListener('change', function () {
        box.disabled = true;
        post({ action: 'helper-update', id: h.id, prices: box.checked }).then(refresh)
          .catch(function (err) { box.checked = !box.checked; msg.textContent = err.message; })
          .then(function () { box.disabled = false; });
      });
      lab.appendChild(box); lab.appendChild(document.createTextNode(' Can change prices'));
      card.appendChild(lab);
      var rm = el('button', 'ops-delete', 'Remove'); rm.type = 'button';
      rm.addEventListener('click', function () {
        if (!rm.classList.contains('is-armed')) { rm.classList.add('is-armed'); rm.textContent = 'Tap again: ' + h.name + '’s key stops working'; return; }
        rm.disabled = true;
        post({ action: 'helper-remove', id: h.id }).then(refresh).catch(function (err) { rm.disabled = false; msg.textContent = err.message; });
      });
      card.appendChild(rm);
      list.appendChild(card);
    });
    log.innerHTML = '';
    if (!d.log.length) log.appendChild(el('li', 'ops-empty', 'Nothing yet.'));
    d.log.forEach(function (e) {
      var li = el('li');
      var t = el('time', '', when(e.at)); t.dateTime = e.at;
      li.appendChild(t);
      li.appendChild(document.createTextNode(e.who + ': ' + e.what));
      log.appendChild(li);
    });
  }

  function refresh() {
    return post({ action: 'helpers' }).then(render)
      .catch(function (err) { list.innerHTML = ''; list.appendChild(el('p', 'ops-empty', 'Couldn’t load: ' + err.message)); });
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (!name.value.trim()) { msg.textContent = 'Give them a name first.'; name.focus(); return; }
    addBtn.disabled = true; msg.textContent = 'Adding…';
    post({ action: 'helper-add', name: name.value, prices: prices.checked })
      .then(function (d) { msg.textContent = ''; name.value = ''; prices.checked = false; showKey(d.helper, d.key); return refresh(); })
      .catch(function (err) { msg.textContent = err.message; })
      .then(function () { addBtn.disabled = false; });
  });

  var loaded = false;
  function load() {
    if (loaded || dashboard.hidden || document.documentElement.dataset.role === 'helper') return;
    loaded = true;
    refresh();
  }
  new MutationObserver(load).observe(dashboard, { attributes: true, attributeFilter: ['hidden'] });
  load();
})();
