// Merge this device's unsaved changes onto records another device saved
// first (a 409 from vault-save). Three-way, record by record, by id:
//   base   — the copy this page loaded (or last saved),
//   mine   — the page's current copy (base + this device's edits),
//   theirs — the latest saved copy the server returned with the 409.
// Rules, so nothing anyone typed is lost:
//   • a record only one side changed keeps that side's version;
//   • a record both sides changed keeps THIS device's version, and is listed
//     in `bothChanged` so the page can say so;
//   • a record this device deleted is deleted, unless the other device
//     changed it meanwhile; then the other device's version is kept;
//   • records either side added are all kept.
// The result carries the server's revision, so the next save is checked
// against the copy it was merged onto. Loaded in the browser (admin) and by
// the tests (tests/vault-merge.test.mjs).
(function (root) {
  'use strict';
  var LISTS = ['subscriptions', 'bills', 'expenses', 'accounts', 'supplies'];
  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function byId(list) {
    var m = {};
    (Array.isArray(list) ? list : []).forEach(function (r) { if (r && r.id) m[r.id] = r; });
    return m;
  }

  function mergeList(base, mine, theirs, label, bothChanged) {
    var B = byId(base); var M = byId(mine);
    var out = []; var seen = {};
    (Array.isArray(theirs) ? theirs : []).forEach(function (t) {
      if (!t || !t.id) { out.push(t); return; }
      seen[t.id] = true;
      var b = B[t.id]; var m = M[t.id];
      if (b && !m) { // deleted here
        if (!same(b, t)) out.push(t); // ...but changed there: keep theirs
        return;
      }
      if (m && (!b || !same(m, b))) { // changed (or added) here
        if (b && !same(b, t) && !same(m, t)) bothChanged.push({ list: label, id: t.id });
        out.push(m);
        return;
      }
      out.push(t);
    });
    (Array.isArray(mine) ? mine : []).forEach(function (m) {
      if (m && m.id && !seen[m.id] && !B[m.id]) out.push(m); // added here
    });
    return out;
  }

  function mergeKeyed(base, mine, theirs, label, bothChanged) {
    base = base || {}; mine = mine || {}; theirs = theirs || {};
    var out = {};
    Object.keys(theirs).forEach(function (k) { out[k] = theirs[k]; });
    var keys = {};
    Object.keys(base).concat(Object.keys(mine)).forEach(function (k) { keys[k] = true; });
    Object.keys(keys).forEach(function (k) {
      var b = base[k]; var m = mine[k]; var t = theirs[k];
      if (same(m, b)) return; // unchanged here: theirs stands
      if (m === undefined) { if (same(b, t)) delete out[k]; return; } // deleted here
      if (b !== undefined && t !== undefined && !same(b, t) && !same(m, t)) bothChanged.push({ list: label, id: k });
      out[k] = m;
    });
    return out;
  }

  function merge(base, mine, theirs) {
    base = base || {}; mine = mine || {}; theirs = theirs || {};
    var bothChanged = [];
    var out = {};
    Object.keys(theirs).forEach(function (k) { out[k] = theirs[k]; });
    LISTS.forEach(function (k) { out[k] = mergeList(base[k], mine[k], theirs[k], k, bothChanged); });
    out.pieceCosts = mergeKeyed(base.pieceCosts, mine.pieceCosts, theirs.pieceCosts, 'pieceCosts', bothChanged);
    if (!same(mine.budget, base.budget)) {
      if (!same(base.budget, theirs.budget) && !same(mine.budget, theirs.budget)) bothChanged.push({ list: 'budget', id: 'budget' });
      out.budget = mine.budget;
    }
    out.rev = theirs.rev;
    out.updatedAt = theirs.updatedAt;
    return { vault: out, bothChanged: bothChanged };
  }

  root.VaultMerge = { merge: merge };
})(typeof window !== 'undefined' ? window : globalThis);
