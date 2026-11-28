// The Budget screen: one month at a time, each category's budget against
// what actually went out, what the month earned, and what to set aside for
// income tax. The numbers come from the server (api/_studio-ops.js
// budgetReport), the one place that knows how spending is counted; this
// file only shows them and edits the budget itself (categories, monthly
// amounts, tax rate), which saves with the other records.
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
  function money(n) {
    n = Number(n || 0);
    var s = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return (n < 0 ? '−$' : '$') + s;
  }
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function monthName(ym) { return MONTHS[Number(ym.slice(5, 7)) - 1] + ' ' + ym.slice(0, 4); }
  function shift(ym, by) {
    var d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + by, 1));
    return d.toISOString().slice(0, 7);
  }

  var sec = el('section', 'admin-section ops-section');
  sec.id = 'admin-budget';
  sec.dataset.ownSave = '1';
  sec.appendChild(el('h2', '', 'Budget'));
  sec.appendChild(el('p', 'admin-section-help', 'Each month: what you planned to spend in each category, what actually went out, what you earned, and what to set aside for income tax. Spending counts your Expenses, plus Subscriptions and Bills at their monthly cost, by the category you give them. Set a monthly amount on a category to budget it; leave it blank to just track it.'));

  var nav = el('div', 'bud-nav');
  var prev = el('button', 'btn btn-secondary', '‹'); prev.type = 'button'; prev.setAttribute('aria-label', 'Previous month');
  var label = el('strong', 'bud-month');
  var next = el('button', 'btn btn-secondary', '›'); next.type = 'button'; next.setAttribute('aria-label', 'Next month');
  nav.appendChild(prev); nav.appendChild(label); nav.appendChild(next);
  sec.appendChild(nav);

  var summary = el('div', 'bud-summary');
  sec.appendChild(summary);
  var table = el('div', 'bud-cats');
  sec.appendChild(table);

  var addCat = el('button', 'btn btn-secondary', '+ Add a category'); addCat.type = 'button';
  sec.appendChild(addCat);

  var taxBox = el('label', 'ops-field bud-tax');
  taxBox.appendChild(document.createTextNode('Set aside for income tax (% of what you earn)'));
  var tax = el('input'); tax.type = 'number'; tax.min = '0'; tax.max = '60'; tax.step = '1'; tax.inputMode = 'decimal';
  taxBox.appendChild(tax);
  taxBox.appendChild(el('small', 'conn-help', 'A common starting point for self-employed income is 25–30%. Ask your tax preparer for your number. Sales tax you collect is already left out: it belongs to the state.'));
  sec.appendChild(taxBox);

  dashboard.insertBefore(sec, dashboard.querySelector('.admin-save-bar'));

  var month = new Date().toISOString().slice(0, 7);
  var report = null;
  var R = null; // window.StudioRecords, once the records have loaded

  function budget() { var v = R && R.get(); return v && v.budget; }

  function studio(body) {
    return fetch('/api/studio', { method: 'POST', headers: authHeaders(), body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || 'Something went wrong'); return d; }); });
  }

  var fetchTimer = null, seq = 0;
  function refresh() {
    clearTimeout(fetchTimer);
    fetchTimer = setTimeout(function () {
      var mine = ++seq;
      label.textContent = monthName(month);
      studio({ action: 'budget', month: month })
        .then(function (d) { if (mine === seq) { report = d; render(); } })
        .catch(function (err) { if (mine === seq) { summary.innerHTML = ''; summary.appendChild(el('p', 'ops-empty', 'Couldn’t load the budget: ' + err.message)); } });
    }, 250);
  }

  function line(k, v, cls) {
    var row = el('div', 'bud-line' + (cls ? ' ' + cls : ''));
    row.appendChild(el('span', '', k));
    row.appendChild(el('b', '', v));
    return row;
  }

  function render() {
    label.textContent = monthName(month);
    var b = budget();
    if (b && document.activeElement !== tax) tax.value = b.taxRate;
    summary.innerHTML = '';
    if (!report) return;
    var r = report;
    if (r.income) {
      summary.appendChild(line('Earned (after Stripe fees, refunds and sales tax)', money(r.income.earned)));
      if (r.income.unknown) summary.appendChild(el('p', 'conn-help', r.income.unknown + ' sale' + (r.income.unknown === 1 ? '' : 's') + ' this month aren’t settled yet, so they’re not counted.'));
    } else {
      summary.appendChild(el('p', 'conn-help', r.stripe === 'not-connected' ? 'Connect Stripe (Connections) to see what each month earned.' : 'Stripe didn’t answer just now, so earnings aren’t shown. Try again in a minute.'));
    }
    summary.appendChild(line('Spent', money(r.spent) + (r.budgeted ? ' of ' + money(r.budgeted) + ' budgeted' : '')));
    if (r.setAside != null) summary.appendChild(line('Set aside for income tax (' + r.taxRate + '%)', money(r.setAside)));
    if (r.keep != null) summary.appendChild(line('Left after spending and tax', money(r.keep), r.keep < 0 ? 'is-over' : 'is-ok'));

    table.innerHTML = '';
    var cats = (b && b.categories) || [];
    r.categories.forEach(function (row) {
      var cat = cats.filter(function (c) { return c.id === row.id; })[0];
      table.appendChild(catRow(row, cat));
    });
  }

  function catRow(row, cat) {
    var box = el('details', 'bud-cat' + (row.over ? ' is-over' : ''));
    var head = el('summary', 'bud-cat-head');
    head.appendChild(el('strong', '', row.name));
    var nums = el('span', 'bud-cat-nums', money(row.spent) + (row.budget ? ' of ' + money(row.budget) : ''));
    head.appendChild(nums);
    if (row.budget) {
      var bar = el('span', 'bud-bar'); var fill = el('i');
      fill.style.width = Math.min(100, Math.round(row.spent / row.budget * 100)) + '%';
      bar.appendChild(fill); head.appendChild(bar);
      head.appendChild(el('span', 'bud-left', row.over ? money(-row.left) + ' over' : money(row.left) + ' left'));
    }
    box.appendChild(head);

    var body = el('div', 'bud-cat-body');
    if (cat) {
      var nameL = el('label', 'ops-field'); nameL.appendChild(document.createTextNode('Name'));
      var name = el('input'); name.type = 'text'; name.maxLength = 60; name.value = cat.name;
      name.addEventListener('input', function () { cat.name = name.value; R.changed(); });
      name.addEventListener('change', function () { R.rerender(); });
      nameL.appendChild(name); body.appendChild(nameL);
      var amtL = el('label', 'ops-field'); amtL.appendChild(document.createTextNode('Monthly budget'));
      var amt = el('input'); amt.type = 'number'; amt.min = '0'; amt.step = '1'; amt.inputMode = 'decimal'; amt.placeholder = 'No limit';
      amt.value = cat.monthly ? cat.monthly : '';
      amt.addEventListener('input', function () { cat.monthly = Math.max(0, Number(amt.value || 0)); R.changed(); });
      amtL.appendChild(amt); body.appendChild(amtL);
    } else {
      body.appendChild(el('p', 'conn-help', 'Bills, subscriptions or expenses with no category (or one that was deleted). Give them a category on their cards.'));
    }
    if (row.lines.length) {
      var ul = el('ul', 'bud-lines');
      row.lines.forEach(function (l) { var li = el('li'); li.appendChild(el('span', '', l.label)); li.appendChild(el('b', '', money(l.amount))); ul.appendChild(li); });
      body.appendChild(ul);
    } else body.appendChild(el('p', 'ops-empty', 'Nothing in this category this month.'));
    if (cat) {
      var del = el('button', 'ops-delete', 'Delete category'); del.type = 'button';
      del.addEventListener('click', function () {
        if (!del.classList.contains('is-armed')) { del.classList.add('is-armed'); del.textContent = 'Tap again: its records become “Not categorised”'; return; }
        var b = budget();
        b.categories = b.categories.filter(function (c) { return c.id !== cat.id; });
        R.changed(); R.rerender();
      });
      body.appendChild(del);
    }
    box.appendChild(body);
    return box;
  }

  addCat.addEventListener('click', function () {
    var b = budget();
    if (!b) return;
    var id = 'c_' + Date.now().toString(36);
    b.categories.push({ id: id, name: 'New category', monthly: 0 });
    R.changed(); R.rerender();
    // Show it right away; the totals follow once it's saved.
    if (report) { report.categories.push({ id: id, name: 'New category', budget: 0, spent: 0, lines: [], left: null, over: false }); render(); }
    var last = table.lastElementChild;
    if (last) { last.open = true; var i = last.querySelector('input'); if (i) { i.focus(); i.select(); } }
  });
  tax.addEventListener('input', function () {
    var b = budget(); if (!b) return;
    var n = Number(tax.value);
    if (!isFinite(n) || n < 0 || n > 60) return;
    b.taxRate = n; R.changed();
  });
  prev.addEventListener('click', function () { month = shift(month, -1); refresh(); });
  next.addEventListener('click', function () { month = shift(month, 1); refresh(); });

  function start() {
    if (!window.StudioRecords) return false;
    R = window.StudioRecords;
    R.on(function () { refresh(); });
    return true;
  }
  if (!start()) {
    var tries = 0;
    var t = setInterval(function () { if (start() || ++tries > 40) clearInterval(t); }, 250);
  }
})();
