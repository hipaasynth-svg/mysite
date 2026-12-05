// Backup and restore in the admin (owner only). The backup is one .json file
// holding your records exactly as stored, still encrypted (api/_backup.js):
// keep it with your STUDIO_DATA_KEY, which is needed to restore it. Restoring
// never overwrites anything already on the site.
(function () {
  'use strict';
  var dashboard = document.getElementById('admin-dashboard');
  if (!dashboard) return;
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function post(body) {
    return fetch('/api/studio', { method: 'POST', headers: window.studioAuthHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || ('Failed (' + r.status + ')')); return d; }); });
  }

  var box = el('section', 'admin-backup');
  box.appendChild(el('h3', '', 'Backup'));
  box.appendChild(el('p', 'admin-section-help', 'Download a copy of your records (expenses, bills, settings, helpers, sales records). It stays encrypted and signed: keep it with your STUDIO_DATA_KEY, which is needed to restore it. Photos and scans are backed up separately (docs/INSTALL.md).'));
  var status = el('p', 'admin-backup-status');
  status.setAttribute('role', 'status');
  var make = el('button', 'btn btn-secondary', 'Download a backup');
  make.type = 'button';
  var pick = el('input');
  pick.type = 'file'; pick.accept = 'application/json,.json'; pick.hidden = true;
  var restoreBtn = el('button', 'btn btn-secondary', 'Restore from a backup…');
  restoreBtn.type = 'button';
  box.appendChild(make); box.appendChild(restoreBtn); box.appendChild(pick); box.appendChild(status);

  function seq(items, fn) { var i = 0; function next() { if (i >= items.length) return Promise.resolve(); var it = items[i++]; return fn(it, i).then(next); } return next(); }

  make.addEventListener('click', function () {
    make.disabled = true;
    status.textContent = 'Making the backup…';
    var files = [];
    post({ action: 'backup-index' }).then(function (idx) {
      return seq(idx.files, function (f, n) {
        status.textContent = 'Copying ' + n + ' of ' + idx.files.length + '…';
        return post({ action: 'backup-file', path: f.path }).then(function (d) { files.push(d); });
      }).then(function () {
        // Re-copy anything that changed while copying, until a pass is clean.
        var round = 0;
        function check() {
          return post({ action: 'backup-verify', files: files.map(function (f) { return { path: f.path, etag: f.etag }; }) }).then(function (v) {
            if (v.consistent) return true;
            if (++round > 5) return false;
            files = files.filter(function (f) { return v.removed.indexOf(f.path) < 0 && v.changed.indexOf(f.path) < 0; });
            return seq(v.changed.concat(v.added), function (p) { return post({ action: 'backup-file', path: p }).then(function (d) { files.push(d); }); }).then(check);
          });
        }
        return check();
      }).then(function (consistent) {
        if (!consistent) throw new Error('records kept changing while copying (a busy moment). Try again in a minute.');
        return post({ action: 'backup-sign', files: files.map(function (f) { return { path: f.path, sha256: f.sha256, size: f.size }; }) });
      }).then(function (sig) {
        var data = JSON.stringify({ version: sig.version, installation: sig.installation, env: sig.env, mac: sig.mac, createdAt: idx.createdAt, media: idx.media, files: files });
        var a = el('a');
        a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
        a.download = 'site-records-backup-' + idx.createdAt.slice(0, 10) + '.json';
        document.body.appendChild(a); a.click(); a.remove();
        status.textContent = 'Records backup downloaded (' + files.length + ' files). Keep it with your data key. Photos and scans: back them up with scripts/media-backup.mjs (docs/INSTALL.md).';
      });
    }).catch(function (err) { status.textContent = 'Backup didn’t finish: ' + err.message; })
      .then(function () { make.disabled = false; });
  });

  restoreBtn.addEventListener('click', function () { pick.click(); });
  pick.addEventListener('change', function () {
    var file = pick.files && pick.files[0];
    if (!file) return;
    if (!window.confirm('Restore from ' + file.name + '? Everything is checked before anything is written, and nothing already on the site is overwritten.')) { pick.value = ''; return; }
    var b; var id;
    file.text().then(function (text) {
      b = JSON.parse(text);
      var index = { version: b.version, installation: b.installation, env: b.env, mac: b.mac, files: (b.files || []).map(function (f) { return { path: f.path, sha256: f.sha256, size: f.size }; }) };
      status.textContent = 'Checking the backup…';
      return post({ action: 'restore-begin', backup: index });
    }).then(function (r) {
      id = r.restoreId;
      return seq(b.files, function (f, n) {
        status.textContent = 'Checking file ' + n + ' of ' + b.files.length + '…';
        return post({ action: 'restore-stage', restoreId: id, path: f.path, data: f.data, sha256: f.sha256 });
      });
    }).then(function () {
      status.textContent = 'Every file checked. Restoring…';
      return post({ action: 'restore-commit', restoreId: id });
    }).then(function (r) {
      var c = {}; r.results.forEach(function (x) { c[x.result] = (c[x.result] || 0) + 1; });
      var msg = 'Restored ' + (c.restored || 0) + ', already there ' + ((c.same || 0) + (c['done-before'] || 0)) + '.';
      if (!r.conflicts.length) { status.textContent = msg + ' Reload the page to see them.'; return; }
      var pw = window.prompt(msg + ' ' + r.conflicts.length + ' record file(s) on the site differ from the backup and were kept. To REPLACE them with the backup (the site’s copies are saved first), type your admin password. Two-step sign-in is never replaced. Cancel to keep the site’s copies.');
      if (!pw) { status.textContent = msg + ' Kept the site’s copies of ' + r.conflicts.length + '.'; return; }
      var replace = r.conflicts.filter(function (p) { return !/-twofactor(-preview)?\.bin$/.test(p); });
      return post({ action: 'restore-commit', restoreId: id, replace: replace, confirmPassword: pw }).then(function (r2) {
        var n = r2.results.filter(function (x) { return x.result === 'replaced'; }).length;
        status.textContent = msg + ' Replaced ' + n + ' with the backup’s copies. Reload the page.';
      });
    }).catch(function (err) { status.textContent = 'Restore stopped, nothing was written unless stated: ' + err.message; })
      .then(function () { pick.value = ''; });
  });

  function place() {
    if (dashboard.hidden || document.documentElement.dataset.role === 'helper' || box.isConnected) return;
    dashboard.appendChild(box);
  }
  new MutationObserver(place).observe(dashboard, { attributes: true, attributeFilter: ['hidden'] });
  place();
})();
