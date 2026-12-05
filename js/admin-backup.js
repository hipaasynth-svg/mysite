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
  box.appendChild(el('p', 'admin-section-help', 'Download a copy of your records (expenses, bills, settings, helpers, sales records). It stays encrypted: keep it with your STUDIO_DATA_KEY, which is needed to restore it. Photos and scans stay in storage and aren’t in it.'));
  var status = el('p', 'admin-backup-status');
  status.setAttribute('role', 'status');
  var make = el('button', 'btn btn-secondary', 'Download a backup');
  make.type = 'button';
  var pick = el('input');
  pick.type = 'file'; pick.accept = 'application/json,.json'; pick.hidden = true;
  var restoreBtn = el('button', 'btn btn-secondary', 'Restore from a backup…');
  restoreBtn.type = 'button';
  box.appendChild(make); box.appendChild(restoreBtn); box.appendChild(pick); box.appendChild(status);

  make.addEventListener('click', function () {
    make.disabled = true;
    status.textContent = 'Making the backup…';
    post({ action: 'backup-index' }).then(function (idx) {
      var files = []; var i = 0;
      function next() {
        if (i >= idx.files.length) return Promise.resolve();
        var f = idx.files[i++];
        status.textContent = 'Copying ' + i + ' of ' + idx.files.length + '…';
        return post({ action: 'backup-file', path: f.path }).then(function (d) { files.push(d); return next(); });
      }
      return next().then(function () {
        var data = JSON.stringify({ version: idx.version, createdAt: idx.createdAt, keyTag: idx.keyTag, media: idx.media, files: files });
        var a = el('a');
        a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
        a.download = 'site-backup-' + idx.createdAt.slice(0, 10) + '.json';
        document.body.appendChild(a); a.click(); a.remove();
        status.textContent = 'Backup downloaded: ' + files.length + ' files. Keep it somewhere safe, with your data key.';
      });
    }).catch(function (err) { status.textContent = 'Backup didn’t finish: ' + err.message; })
      .then(function () { make.disabled = false; });
  });

  restoreBtn.addEventListener('click', function () { pick.click(); });
  pick.addEventListener('change', function () {
    var file = pick.files && pick.files[0];
    if (!file) return;
    if (!window.confirm('Restore from ' + file.name + '? Nothing already on the site is overwritten; only missing records are put back.')) { pick.value = ''; return; }
    file.text().then(function (text) {
      var b = JSON.parse(text);
      if (!b || b.version !== 1 || !Array.isArray(b.files)) throw new Error('That isn’t a backup file from this site.');
      var counts = { restored: 0, same: 0, 'kept-existing': 0 }; var i = 0;
      function next() {
        if (i >= b.files.length) return Promise.resolve();
        var f = b.files[i++];
        status.textContent = 'Restoring ' + i + ' of ' + b.files.length + '…';
        return post({ action: 'restore-file', path: f.path, data: f.data, sha256: f.sha256 }).then(function (r) { counts[r.result] = (counts[r.result] || 0) + 1; return next(); });
      }
      return next().then(function () { return post({ action: 'restore-check', paths: b.files.map(function (f) { return f.path; }) }); })
        .then(function (chk) {
          status.textContent = 'Restored ' + counts.restored + ', already there ' + counts.same + ', kept the site’s newer copy of ' + counts['kept-existing'] + '.'
            + (chk.ok ? ' Reload the page to see them.' : ' WARNING: this site’s STUDIO_DATA_KEY isn’t the one the backup was made with, so the restored records can’t be opened. Set the original key in Vercel and Redeploy.');
        });
    }).catch(function (err) { status.textContent = 'Restore stopped: ' + err.message; })
      .then(function () { pick.value = ''; });
  });

  function place() {
    if (dashboard.hidden || document.documentElement.dataset.role === 'helper' || box.isConnected) return;
    dashboard.appendChild(box);
  }
  new MutationObserver(place).observe(dashboard, { attributes: true, attributeFilter: ['hidden'] });
  place();
})();
