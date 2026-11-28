// The Connections screen: one card per outside service. Each card says what
// it hooks up, what the site uses it for, and where every blank comes from,
// then has Save and Test. The card text comes from the server
// (api/_settings.js), so the site and its explanations never drift apart.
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
  sec.id = 'admin-connections';
  sec.dataset.ownSave = '1';
  sec.appendChild(el('h2', '', 'Connections'));
  sec.appendChild(el('p', 'admin-section-help', 'The outside services the site uses. Each card explains what it hooks up and what it’s for. Fill in the blanks, press Save, then Test. Keys are stored encrypted and are never shown again in full. Anything already set in Vercel is used as is and shows here as “Set in Vercel”.'));
  var list = el('div', 'conn-cards');
  list.appendChild(el('p', 'ops-empty', 'Loading…'));
  sec.appendChild(list);
  dashboard.insertBefore(sec, dashboard.querySelector('.admin-section'));

  var DOT = { ok: 'Connected', warn: 'Needs attention', error: 'Not working', off: 'Not connected' };

  function stateFor(card, fields) {
    var have = fields.filter(function (f) { return f.source; }).length;
    if (card.soon) return have ? 'off' : 'off';
    return have === 0 ? 'off' : '';
  }

  function render(cards) {
    list.innerHTML = '';
    cards.forEach(function (c) { list.appendChild(cardEl(c)); });
  }

  function cardEl(c) {
    var box = el('article', 'conn-card');
    box.id = 'conn-' + c.id;
    var head = el('header', 'conn-head');
    var title = el('div', 'conn-title');
    title.appendChild(el('h3', '', c.name));
    title.appendChild(el('span', 'conn-service', c.service + (c.required ? ' · needed to sell' : '') + (c.soon ? ' · coming next' : '')));
    head.appendChild(title);
    var status = el('span', 'conn-status');
    var initial = stateFor(c, c.fields);
    setStatus(status, initial || 'pending', initial ? DOT[initial] : 'Set up: press Test to check');
    head.appendChild(status);
    box.appendChild(head);

    var explain = el('div', 'conn-explain');
    var w = el('p'); w.appendChild(el('b', '', 'What it hooks up: ')); w.appendChild(document.createTextNode(c.what)); explain.appendChild(w);
    var u = el('p'); u.appendChild(el('b', '', 'What the site uses it for: ')); u.appendChild(document.createTextNode(c.uses)); explain.appendChild(u);
    box.appendChild(explain);

    var how = el('details', 'conn-steps');
    how.appendChild(el('summary', '', 'Where to get these'));
    var ol = el('ol');
    c.steps.forEach(function (s) { ol.appendChild(el('li', '', s)); });
    how.appendChild(ol);
    if (!c.fields.some(function (f) { return f.source; })) how.open = true;
    box.appendChild(how);

    var form = el('div', 'conn-fields');
    var inputs = {};
    c.fields.forEach(function (f) {
      var lab = el('label', 'ops-field');
      lab.appendChild(document.createTextNode(f.label));
      var input;
      if (f.options) {
        input = el('select');
        var blank = el('option', '', 'Choose…'); blank.value = ''; input.appendChild(blank);
        f.options.forEach(function (o) { var op = el('option', '', o[1]); op.value = o[0]; input.appendChild(op); });
        input.value = f.value || '';
      } else {
        input = el('input');
        input.type = f.secret ? 'password' : (f.type === 'email' ? 'email' : 'text');
        input.autocomplete = 'off';
        input.spellcheck = false;
        input.value = f.secret ? '' : (f.value || '');
        input.placeholder = f.secret && f.hint ? 'Saved (' + f.hint + '). Type to replace.' : (f.placeholder || '');
      }
      if (f.source === 'vercel') {
        input.disabled = true;
        if (!f.options) { input.value = ''; input.placeholder = 'Set in Vercel' + (f.hint ? ' (' + f.hint + ')' : f.value ? ': ' + f.value : ''); }
      }
      if (f.readOnly) { input.disabled = true; if (!f.hint) input.placeholder = 'Filled in after you Save the one-time code'; }
      lab.appendChild(input);
      if (f.help) lab.appendChild(el('small', 'conn-help', f.help));
      inputs[f.key] = input;
      form.appendChild(lab);
    });
    box.appendChild(form);

    // Payments and email decide where the money goes and where you hear
    // about it, so a change to them takes your admin password again.
    var confirmPw = null;
    if (c.id === 'payments' || c.id === 'email') {
      var cl = el('label', 'conn-field conn-confirm');
      cl.appendChild(document.createTextNode('Your admin password, to confirm this change'));
      confirmPw = el('input'); confirmPw.type = 'password'; confirmPw.autocomplete = 'current-password';
      cl.appendChild(confirmPw);
      cl.appendChild(el('small', 'conn-help', 'You’ll also get an email whenever these settings change.'));
      form.appendChild(cl);
    }

    var acts = el('div', 'conn-actions');
    var saveBtn = el('button', 'btn btn-primary', 'Save'); saveBtn.type = 'button';
    var testBtn = el('button', 'btn btn-secondary', 'Test'); testBtn.type = 'button';
    var msg = el('p', 'conn-msg'); msg.setAttribute('role', 'status');
    if (c.fields.every(function (f) { return f.source === 'vercel' || f.readOnly; })) saveBtn.hidden = true;
    acts.appendChild(saveBtn);
    if (!c.soon) acts.appendChild(testBtn);
    acts.appendChild(msg);
    box.appendChild(acts);

    saveBtn.addEventListener('click', function () {
      var values = {};
      Object.keys(inputs).forEach(function (k) { if (!inputs[k].disabled) values[k] = inputs[k].value; });
      saveBtn.disabled = true; msg.textContent = 'Saving…'; msg.className = 'conn-msg';
      post({ action: 'connection-save', id: c.id, values: values, confirmPassword: confirmPw ? confirmPw.value : undefined })
        .then(function (d) {
          var fresh = (d.cards || []).filter(function (x) { return x.id === c.id; })[0];
          if (fresh) { var nb = cardEl(fresh); box.replaceWith(nb); nb.querySelector('.conn-msg').textContent = 'Saved. Testing…'; nb.querySelector('.conn-actions .btn-secondary') && test(fresh, nb); }
        })
        .catch(function (err) { msg.textContent = err.message; msg.className = 'conn-msg is-error'; })
        .then(function () { saveBtn.disabled = false; });
    });
    testBtn.addEventListener('click', function () { test(c, box); });
    return box;
  }

  function setStatus(node, state, text) {
    node.className = 'conn-status is-' + state;
    node.textContent = text;
  }

  function test(c, box) {
    var msg = box.querySelector('.conn-msg');
    var status = box.querySelector('.conn-status');
    msg.textContent = 'Testing…'; msg.className = 'conn-msg';
    post({ action: 'connection-test', id: c.id })
      .then(function (d) {
        var checks = d.checks || [];
        var worst = checks.some(function (x) { return x.state === 'error'; }) ? 'error'
          : checks.some(function (x) { return x.state === 'warn'; }) ? 'warn'
          : checks.every(function (x) { return x.state === 'off'; }) ? 'off' : 'ok';
        setStatus(status, worst, DOT[worst]);
        msg.textContent = checks.map(function (x) { return x.detail; }).join(' ');
        msg.className = 'conn-msg is-' + worst;
        // A problem the site can fix itself gets a button.
        var old = box.querySelector('.conn-fix');
        if (old) old.remove();
        var fixable = checks.filter(function (x) { return x.fix; })[0];
        if (fixable) {
          var fix = el('button', 'btn btn-primary conn-fix', fixable.fix === 'webhook-create' ? 'Set up webhook' : 'Fix webhook');
          fix.type = 'button';
          fix.addEventListener('click', function () {
            fix.disabled = true; msg.textContent = 'Fixing…'; msg.className = 'conn-msg';
            post({ action: 'stripe-fix-webhook' })
              .then(function () { fix.remove(); test(c, box); })
              .catch(function (err) { msg.textContent = err.message; msg.className = 'conn-msg is-error'; fix.disabled = false; });
          });
          box.querySelector('.conn-actions').insertBefore(fix, msg);
        }
      })
      .catch(function (err) { msg.textContent = err.message; msg.className = 'conn-msg is-error'; });
  }

  var loaded = false;
  function load() {
    if (loaded || dashboard.hidden || document.documentElement.dataset.role === 'helper') return; // the owner's alone
    loaded = true;
    post({ action: 'connections' }).then(function (d) { render(d.cards || []); })
      .catch(function (err) { list.innerHTML = ''; list.appendChild(el('p', 'ops-empty', 'Couldn’t load: ' + err.message)); loaded = false; });
  }
  new MutationObserver(load).observe(dashboard, { attributes: true, attributeFilter: ['hidden'] });
  load();
})();
