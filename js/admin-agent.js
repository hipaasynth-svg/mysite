// The Assistant screen: a chat with the owner's personal agent (api/_agent.js),
// which answers from the owner's own records and can't change anything.
// The conversation lives only in this browser tab.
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

  var sec = el('section', 'admin-section ops-section');
  sec.id = 'admin-agent';
  sec.dataset.ownSave = '1';
  sec.appendChild(el('h2', '', 'Assistant'));
  sec.appendChild(el('p', 'admin-section-help', 'Your personal agent. It reads your sales, bills, subscriptions, supplies, logins list, listings and alerts, and keeps an eye out for you. It only looks: it can’t pay, refund, email or change anything. It uses the AI you connected on the Connections screen, and your records are sent to that service to answer (never passwords, keys or buyers’ names).'));

  // Its instructions: a Markdown note the owner edits. These shape how the
  // assistant thinks and talks; the safety rules are fixed on the server.
  var shape = el('details', 'agent-shape');
  shape.appendChild(el('summary', '', 'Shape your assistant: edit its instructions'));
  shape.appendChild(el('p', 'agent-shape-help', 'Whatever you write here shapes your assistant: who you are, what it watches for, how it talks to you. It starts with five notes. Keep them, rewrite them in your own words, delete any, or add your own, then press Save. Your next question uses them. Its safety rules are built in and can’t be changed here: it only uses your real records, can’t move money, and never asks for a password.'));
  var md = el('textarea', 'agent-shape-text');
  md.rows = 16;
  md.spellcheck = true;
  md.setAttribute('aria-label', 'Your assistant’s instructions');
  md.value = 'Loading…';
  md.disabled = true;
  shape.appendChild(md);
  var shapeActs = el('div', 'agent-shape-actions');
  var saveMd = el('button', 'btn btn-primary', 'Save instructions'); saveMd.type = 'button';
  var resetMd = el('button', 'btn btn-secondary', 'Put the five back'); resetMd.type = 'button';
  var mdMsg = el('span', 'agent-shape-msg'); mdMsg.setAttribute('role', 'status');
  shapeActs.appendChild(saveMd); shapeActs.appendChild(resetMd); shapeActs.appendChild(mdMsg);
  shape.appendChild(shapeActs);
  sec.appendChild(shape);

  function studio(body) {
    return fetch('/api/studio', { method: 'POST', headers: authHeaders(), body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || 'Something went wrong'); return d; }); });
  }
  var mdLoaded = false;
  function showMd(d, note) {
    md.value = d.text || '';
    md.disabled = false;
    if (d.max) md.maxLength = d.max;
    mdMsg.textContent = note || (d.isDefault ? 'Using the five starting notes.' : 'Using your instructions.');
  }
  shape.addEventListener('toggle', function () {
    if (!shape.open || mdLoaded) return;
    mdLoaded = true;
    studio({ action: 'agent-instructions' }).then(function (d) { showMd(d); })
      .catch(function (err) { mdLoaded = false; md.value = ''; mdMsg.textContent = 'Couldn’t load: ' + err.message; });
  });
  saveMd.addEventListener('click', function () {
    saveMd.disabled = true; mdMsg.textContent = 'Saving…';
    studio({ action: 'agent-instructions-save', text: md.value })
      .then(function (d) { showMd(d, md.value.trim() ? 'Saved. Your next question uses these.' : 'Saved empty: it will follow only its built-in safety rules.'); })
      .catch(function (err) { mdMsg.textContent = err.message; })
      .then(function () { saveMd.disabled = false; });
  });
  resetMd.addEventListener('click', function () {
    if (!window.confirm('Replace what’s here with the five starting notes?')) return;
    resetMd.disabled = true;
    studio({ action: 'agent-instructions-save', reset: true })
      .then(function (d) { showMd(d, 'The five starting notes are back.'); })
      .catch(function (err) { mdMsg.textContent = err.message; })
      .then(function () { resetMd.disabled = false; });
  });

  var chips = el('div', 'agent-chips');
  var local = el('button', 'agent-chip is-local', 'Find local ways to advertise');
  local.type = 'button';
  local.title = 'Searches the web for markets, fairs, groups and calendars near you, with links';
  local.addEventListener('click', function () { ask('Find local ways to advertise', { command: 'local-ads' }); });
  chips.appendChild(local);
  ['Brief me: what should I know?', 'How am I doing this month?', 'What’s due in the next two weeks?', 'Any subscriptions I could cut?', 'What should I price or list next?'].forEach(function (q) {
    var b = el('button', 'agent-chip', q);
    b.type = 'button';
    b.addEventListener('click', function () { ask(q); });
    chips.appendChild(b);
  });
  sec.appendChild(chips);

  var log = el('div', 'agent-log');
  log.setAttribute('aria-live', 'polite');
  sec.appendChild(log);

  var form = el('form', 'agent-form');
  var input = el('textarea');
  input.rows = 2;
  input.placeholder = 'Ask anything about your business…';
  input.setAttribute('aria-label', 'Ask your assistant');
  var send = el('button', 'btn btn-primary', 'Ask');
  send.type = 'submit';
  form.appendChild(input);
  form.appendChild(send);
  sec.appendChild(form);
  var webLab = el('label', 'agent-web');
  var web = el('input'); web.type = 'checkbox';
  webLab.appendChild(web);
  webLab.appendChild(document.createTextNode(' Search the web for this answer (slower; for what’s happening now)'));
  sec.appendChild(webLab);
  var clear = el('button', 'admin-link agent-clear', 'Start over');
  clear.type = 'button';
  clear.addEventListener('click', function () { history = []; save(); log.innerHTML = ''; });
  sec.appendChild(clear);

  dashboard.insertBefore(sec, dashboard.querySelector('.admin-section'));

  var history = [];
  try { history = JSON.parse(sessionStorage.getItem('cc_agent') || '[]') || []; } catch (e) { history = []; }
  function save() { try { sessionStorage.setItem('cc_agent', JSON.stringify(history.slice(-20))); } catch (e) { /* ignore */ } }
  history.forEach(function (t) { var b = bubble(t.role, t.text); if (t.sources) addSources(b, t.sources); });

  // Links the answer came from. Only http(s) links, shown as plain text.
  function addSources(b, sources) {
    var list = (sources || []).filter(function (x) { return x && /^https?:\/\//.test(x.url); });
    if (!list.length) return;
    var box = el('div', 'agent-sources');
    box.appendChild(el('b', '', 'Sources'));
    var ul = el('ul');
    list.forEach(function (x) {
      var li = el('li');
      var a = el('a', '', x.title || x.url);
      a.href = x.url; a.target = '_blank'; a.rel = 'noopener noreferrer nofollow';
      li.appendChild(a); ul.appendChild(li);
    });
    box.appendChild(ul);
    b.appendChild(box);
  }

  function bubble(role, text, cls) {
    var b = el('div', 'agent-msg is-' + role + (cls ? ' ' + cls : ''));
    // Plain text only; keep the line breaks the model used.
    String(text).split(/\n/).forEach(function (line, i) {
      if (i) b.appendChild(el('br'));
      b.appendChild(document.createTextNode(line.replace(/\*\*/g, '')));
    });
    log.appendChild(b);
    b.scrollIntoView({ block: 'nearest' });
    return b;
  }

  var busy = false;
  function ask(q, opts) {
    opts = opts || {};
    q = String(q || '').trim();
    if (!q || busy) return;
    var searching = Boolean(opts.command) || web.checked;
    busy = true; send.disabled = true;
    bubble('owner', q);
    var wait = bubble('agent', searching ? 'Searching the web and your records… (this can take a minute)' : 'Looking through your records…', 'is-wait');
    var prior = history.slice();
    history.push({ role: 'owner', text: q });
    input.value = '';
    var body = { action: 'agent', question: q, history: prior };
    if (opts.command) body.command = opts.command; else if (web.checked) body.search = true;
    fetch('/api/studio', { method: 'POST', headers: authHeaders(), body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || 'Something went wrong'); return d; }); })
      .then(function (d) {
        wait.remove();
        var text = d.text || '(No answer came back.)';
        var b = bubble('agent', text);
        if (d.sources) addSources(b, d.sources);
        if (d.searched && !(d.sources || []).length) b.appendChild(el('p', 'agent-note', 'No source links came back, so treat dates and details above as unconfirmed.'));
        history.push({ role: 'agent', text: text, sources: d.sources || null });
        save();
      })
      .catch(function (err) {
        wait.remove();
        history.pop();
        bubble('agent', err.message + (/connected|Connections/.test(err.message) ? '' : ' Check the AI card on the Connections screen.'), 'is-error');
      })
      .then(function () { busy = false; send.disabled = false; });
  }
  form.addEventListener('submit', function (e) { e.preventDefault(); ask(input.value); });
  input.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(input.value); } });
})();
