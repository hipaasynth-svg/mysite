// Costs & profit: for each piece, what went into it (supplies, hours, other
// costs) and, worked out by the server (api/_studio-ops.js pieceEconomics),
// what it costs, what it makes at its price, and what it actually made once
// sold. The owner only records what they used; the site does the math.
// These records are private (encrypted with Bills, Supplies, etc.) and save
// with them.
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
  function numInput(value, ph) {
    var i = el('input'); i.type = 'number'; i.min = '0'; i.step = '0.01'; i.inputMode = 'decimal';
    i.value = value ? value : ''; if (ph) i.placeholder = ph;
    return i;
  }
  function field(label, input, help) {
    var l = el('label', 'ops-field'); l.appendChild(document.createTextNode(label)); l.appendChild(input);
    if (help) l.appendChild(el('small', 'conn-help', help));
    return l;
  }

  var sec = el('section', 'admin-section ops-section');
  sec.id = 'admin-costs';
  sec.dataset.ownSave = '1';
  sec.appendChild(el('h2', '', 'Costs & profit'));
  sec.appendChild(el('p', 'admin-section-help', 'For each piece, note which supplies went into it, how many hours, and any other cost. The site works out what it cost, what you make at its price, and, once it sells, what you actually made from the real payment. Supply costs come from your Supplies cards. This stays private; it’s never on the public listing.'));
  var summary = el('div', 'bud-summary');
  sec.appendChild(summary);
  var rate = numInput('', 'Not counted');
  sec.appendChild(field('What your time is worth, per hour', rate, 'Used for “profit after paying yourself”. Leave blank to leave your time out.'));
  var filter = el('div', 'agent-chips');
  sec.appendChild(filter);
  var list = el('div', 'bud-cats');
  sec.appendChild(list);
  dashboard.insertBefore(sec, dashboard.querySelector('.admin-save-bar'));

  var R = null, data = null, show = 'all', openId = '';
  var vault = function () { return R && R.get(); };

  ['all', 'available', 'sold', 'untracked'].forEach(function (k) {
    var b = el('button', 'agent-chip', { all: 'All', available: 'For sale', sold: 'Sold', untracked: 'No costs yet' }[k]);
    b.type = 'button';
    b.addEventListener('click', function () { show = k; render(); });
    filter.appendChild(b);
  });

  var timer = null, seq = 0;
  function refresh() {
    clearTimeout(timer);
    timer = setTimeout(function () {
      var mine = ++seq;
      fetch('/api/studio', { method: 'POST', headers: authHeaders(), body: JSON.stringify({ action: 'piece-economics' }) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || 'Couldn’t load'); return d; }); })
        .then(function (d) { if (mine === seq) { data = d; render(); } })
        .catch(function (err) { summary.innerHTML = ''; summary.appendChild(el('p', 'ops-empty', 'Couldn’t load: ' + err.message)); });
    }, 300);
  }

  function line(k, v, cls) {
    var row = el('div', 'bud-line' + (cls ? ' ' + cls : ''));
    row.appendChild(el('span', '', k)); row.appendChild(el('b', '', v));
    return row;
  }

  function costsFor(id) {
    var v = vault(); if (!v) return null;
    if (!v.pieceCosts) v.pieceCosts = {};
    if (!v.pieceCosts[id]) v.pieceCosts[id] = { materials: [], hours: 0, other: 0, applied: false };
    return v.pieceCosts[id];
  }

  function render() {
    var v = vault();
    if (v && v.budget && document.activeElement !== rate) rate.value = v.budget.hourlyRate || '';
    summary.innerHTML = ''; list.innerHTML = '';
    if (!data) return;
    var t = data.totals;
    if (!data.pieces.length) { summary.appendChild(el('p', 'ops-empty', 'No pieces listed yet. Add one, then come back to record what went into it.')); return; }
    summary.appendChild(line('Sold originals (this year and last)', String(t.soldCount)));
    if (t.soldCount) {
      summary.appendChild(line('Profit on them', money(t.profit), t.profit < 0 ? 'is-over' : 'is-ok'));
      if (data.hourlyRate) summary.appendChild(line('After paying yourself ' + money(data.hourlyRate) + '/hour', money(t.profitAfterTime), t.profitAfterTime < 0 ? 'is-over' : ''));
    }
    summary.appendChild(line('Cost tied up in work not sold yet', money(t.inStock)));
    if (t.untracked) summary.appendChild(el('p', 'conn-help', t.untracked + ' piece' + (t.untracked === 1 ? ' has' : 's have') + ' no costs recorded, so their profit can’t be worked out.'));
    if (data.stripe !== 'ok') summary.appendChild(el('p', 'conn-help', data.stripe === 'not-connected' ? 'Connect Stripe to see what sold pieces actually made.' : 'Stripe didn’t answer just now; sold pieces show without their payout.'));

    data.pieces.filter(function (p) {
      return show === 'all' || (show === 'sold' ? p.status === 'sold' : show === 'available' ? p.status === 'available' : !p.tracked);
    }).forEach(function (p) { list.appendChild(card(p)); });
  }

  function card(p) {
    var box = el('details', 'bud-cat' + (p.underCost ? ' is-over' : ''));
    if (p.id === openId) box.open = true;
    box.addEventListener('toggle', function () { if (box.open) openId = p.id; });
    var head = el('summary', 'bud-cat-head');
    head.appendChild(el('strong', '', p.title));
    var right = !p.tracked ? 'No costs yet'
      : p.sold && p.profit != null ? 'Sold · made ' + money(p.profit)
      : p.status === 'sold' ? 'Sold · cost ' + money(p.cost)
      : p.atPrice != null ? 'Cost ' + money(p.cost) + ' · makes ' + money(p.atPrice) + ' (' + p.marginPct + '%)'
      : 'Cost ' + money(p.cost) + ' · no price';
    head.appendChild(el('span', 'bud-cat-nums', right));
    if (p.underCost) head.appendChild(el('span', 'bud-left', 'Priced below cost'));
    box.appendChild(head);

    var body = el('div', 'bud-cat-body');
    var v = vault();
    var c = costsFor(p.id);
    var supplies = (v && v.supplies) || [];

    var mats = el('div', 'cost-mats');
    body.appendChild(el('b', '', 'Supplies used'));
    if (!supplies.length) body.appendChild(el('p', 'conn-help', 'Add your materials on the Supplies screen first (with what each one costs), then pick them here.'));
    (c ? c.materials : []).forEach(function (m, i) {
      var row = el('div', 'cost-mat');
      var sel = el('select');
      supplies.forEach(function (s) { var o = el('option', '', (s.name || 'Supply') + (s.unitCost ? ' (' + money(s.unitCost) + (s.unit ? ' / ' + s.unit : ' each') + ')' : ' (no cost set)')); o.value = s.id; sel.appendChild(o); });
      sel.value = m.supply;
      sel.disabled = c.applied;
      sel.addEventListener('change', function () { m.supply = sel.value; R.changed(); });
      var q = numInput(m.qty, 'Qty'); q.disabled = c.applied;
      q.addEventListener('input', function () { m.qty = Math.max(0, Number(q.value || 0)); R.changed(); });
      var x = el('button', 'ops-delete', 'Remove'); x.type = 'button'; x.disabled = c.applied;
      x.addEventListener('click', function () { c.materials.splice(i, 1); R.changed(); render(); });
      row.appendChild(sel); row.appendChild(q); row.appendChild(x);
      var priced = (p.materials || [])[i];
      if (priced) row.appendChild(el('span', 'cost-line', money(priced.cost)));
      mats.appendChild(row);
    });
    body.appendChild(mats);
    if (supplies.length && c && !c.applied) {
      var add = el('button', 'btn btn-secondary', '+ Add a supply used'); add.type = 'button';
      add.addEventListener('click', function () { c.materials.push({ supply: supplies[0].id, qty: 1 }); openId = p.id; R.changed(); render(); });
      body.appendChild(add);
    }
    if (p.missing && p.missing.length) body.appendChild(el('p', 'conn-help', 'A supply used here was deleted, so it counts as $0.'));

    var hrs = numInput(c && c.hours, '0');
    hrs.addEventListener('input', function () { c.hours = Math.max(0, Number(hrs.value || 0)); R.changed(); });
    body.appendChild(field('Hours spent', hrs));
    var other = numInput(c && c.other, '0');
    other.addEventListener('input', function () { c.other = Math.max(0, Number(other.value || 0)); R.changed(); });
    body.appendChild(field('Other costs ($)', other, 'Framing, a commission paid, a booth share: anything not in Supplies.'));

    var math = el('div', 'bud-lines');
    var lines = [['Supplies', money(p.materialsCost)], ['Other', money(p.other)], ['Cost', money(p.cost)]];
    if (p.time) lines.push(['Your time (' + p.hours + 'h)', money(p.time)]);
    if (p.price) { lines.push(['Price', money(p.price)]); lines.push(['Card fee (estimate)', '−' + money(p.fee)]); }
    if (p.atPrice != null && !p.sold) { lines.push(['You make at this price', money(p.atPrice)]); if (p.time) lines.push(['After paying yourself', money(p.atPriceAfterTime)]); }
    if (p.sold) { lines.push(['Stripe paid (after fee, refunds, sales tax)', money(p.received)]); lines.push(['Profit', money(p.profit)]); if (p.time) lines.push(['After paying yourself', money(p.profitAfterTime)]); }
    var ul = el('ul', 'bud-lines');
    lines.forEach(function (l) { var li = el('li'); li.appendChild(el('span', '', l[0])); li.appendChild(el('b', '', l[1])); ul.appendChild(li); });
    math.appendChild(ul);
    body.appendChild(math);

    // Take the supplies off the Supplies counts, once.
    if (c && c.materials.length) {
      var apply = el('button', 'btn btn-secondary', c.applied ? 'Put these supplies back' : 'Take these off my Supplies counts');
      apply.type = 'button';
      apply.addEventListener('click', function () {
        var byId = {}; supplies.forEach(function (s) { byId[s.id] = s; });
        var sign = c.applied ? 1 : -1;
        c.materials.forEach(function (m) { var s = byId[m.supply]; if (s) s.onHand = Math.max(0, Math.round((Number(s.onHand || 0) + sign * m.qty) * 100) / 100); });
        c.applied = !c.applied;
        openId = p.id;
        R.changed(); R.rerender(); render();
      });
      body.appendChild(apply);
      body.appendChild(el('small', 'conn-help', c.applied ? 'Taken off your Supplies counts. Supplies are locked here until you put them back.' : 'Do this once the piece is made, so your Supplies counts (and reorder alerts) stay right.'));
    }
    box.appendChild(body);
    return box;
  }

  rate.addEventListener('input', function () {
    var v = vault(); if (!v) return;
    v.budget.hourlyRate = Math.max(0, Number(rate.value || 0));
    R.changed();
  });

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
