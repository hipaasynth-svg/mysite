// Merge this device's unsaved changes onto records another device saved
// first (a 409 from vault-save). Three-way, record by record (by id), then
// FIELD by field:
//   base   — the copy this page loaded (or last saved),
//   mine   — the page's current copy (base + this device's edits),
//   theirs — the latest saved copy the server returned with the 409.
// Rules, so nothing anyone typed is lost and no money figure is overwritten
// silently:
//   • a field only one side changed takes that side's value;
//   • a field BOTH sides changed to different values is a real conflict: the
//     record keeps the saved (other device's) value, and BOTH values are kept
//     in vault.conflicts until the owner picks one (resolve() below);
//   • a record edited here but deleted on the other device is kept (this
//     device's edit) and listed as a conflict;
//   • a record deleted here but edited on the other device is kept (their
//     edit) and listed as a conflict;
//   • a record deleted here and untouched there is deleted; records either
//     side added are all kept.
// The result carries the server's revision, so the next save is checked
// against the copy it was merged onto. Loaded in the browser (admin) and by
// the tests (tests/vault-merge.test.mjs).
(function (root) {
  'use strict';
  var LISTS = ['subscriptions', 'bills', 'expenses', 'accounts', 'supplies'];
  var MAX_CONFLICTS = 200;
  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function copy(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
  function byId(list) {
    var m = {};
    (Array.isArray(list) ? list : []).forEach(function (r) { if (r && r.id) m[r.id] = r; });
    return m;
  }
  var seq = 0;
  function conflictId() { seq += 1; return 'cf_' + Date.now().toString(36) + seq.toString(36) + Math.random().toString(36).slice(2, 6); }
  function enc(v) { return v === undefined ? '' : JSON.stringify(v); }
  function note(out, kind, list, recordId, field, mine, theirs) {
    out.push({ id: conflictId(), kind: kind, list: list, recordId: String(recordId), field: field || '', mine: enc(mine), theirs: enc(theirs) });
  }

  // Field-level three-way merge of one record (an object).
  function mergeRecord(b, m, t, list, id, out) {
    b = b || {}; m = m || {}; t = t || {};
    var r = copy(t);
    var keys = {};
    [b, m, t].forEach(function (o) { Object.keys(o).forEach(function (k) { keys[k] = true; }); });
    Object.keys(keys).forEach(function (k) {
      if (k === 'id') return;
      var bv = b[k]; var mv = m[k]; var tv = t[k];
      if (same(mv, bv) || same(mv, tv)) return; // unchanged here, or both agree: theirs stands
      if (same(tv, bv)) { if (mv === undefined) delete r[k]; else r[k] = copy(mv); return; } // changed only here
      note(out, 'field', list, id, k, mv, tv); // both changed: saved value stays, both kept
    });
    return r;
  }

  function mergeList(base, mine, theirs, label, out) {
    var B = byId(base); var M = byId(mine);
    var result = []; var seen = {};
    (Array.isArray(theirs) ? theirs : []).forEach(function (t) {
      if (!t || !t.id) { result.push(t); return; }
      seen[t.id] = true;
      var b = B[t.id]; var m = M[t.id];
      if (b && !m) { // deleted here
        if (same(b, t)) return; // ...and untouched there: delete
        note(out, 'deleted-here', label, t.id, '', undefined, t);
        result.push(t); // edited there: keep their edit, the owner decides
        return;
      }
      if (!m || same(m, t)) { result.push(t); return; }
      result.push(mergeRecord(b, m, t, label, t.id, out));
    });
    (Array.isArray(mine) ? mine : []).forEach(function (m) {
      if (!m || !m.id || seen[m.id]) return;
      var b = B[m.id];
      if (!b) { result.push(m); return; } // added here
      if (same(m, b)) return; // deleted there, untouched here: stays deleted
      note(out, 'deleted-there', label, m.id, '', m, undefined); // edited here, deleted there
      result.push(m);
    });
    return result;
  }

  function mergeKeyed(base, mine, theirs, label, out) {
    base = base || {}; mine = mine || {}; theirs = theirs || {};
    var result = {};
    Object.keys(theirs).forEach(function (k) { result[k] = theirs[k]; });
    var keys = {};
    Object.keys(base).concat(Object.keys(mine)).forEach(function (k) { keys[k] = true; });
    Object.keys(keys).forEach(function (k) {
      var b = base[k]; var m = mine[k]; var t = theirs[k];
      if (same(m, b) || same(m, t)) return; // unchanged here (incl. a delete there), or agreed
      if (m === undefined) { // deleted here
        if (t === undefined || same(b, t)) { delete result[k]; return; }
        note(out, 'deleted-here', label, k, '', undefined, t);
        return;
      }
      if (t === undefined && b !== undefined) { // edited here, deleted there
        note(out, 'deleted-there', label, k, '', m, undefined);
        result[k] = m;
        return;
      }
      result[k] = (m && typeof m === 'object' && t && typeof t === 'object') ? mergeRecord(b, m, t, label, k, out) : m;
    });
    return result;
  }

  function merge(base, mine, theirs) {
    base = base || {}; mine = mine || {}; theirs = theirs || {};
    var found = [];
    var out = {};
    Object.keys(theirs).forEach(function (k) { out[k] = theirs[k]; });
    LISTS.forEach(function (k) { out[k] = mergeList(base[k], mine[k], theirs[k], k, found); });
    out.pieceCosts = mergeKeyed(base.pieceCosts, mine.pieceCosts, theirs.pieceCosts, 'pieceCosts', found);
    if (!same(mine.budget, base.budget)) out.budget = mergeRecord(base.budget, mine.budget, theirs.budget, 'budget', 'budget', found);
    // Unresolved conflicts from either side are kept (by id), plus the new ones.
    var all = {}; var order = [];
    [].concat(theirs.conflicts || [], mine.conflicts || [], found).forEach(function (c) {
      if (c && c.id && !all[c.id]) { all[c.id] = c; order.push(c.id); }
    });
    out.conflicts = order.map(function (k) { return all[k]; }).slice(-MAX_CONFLICTS);
    out.rev = theirs.rev;
    out.updatedAt = theirs.updatedAt;
    return {
      vault: out,
      conflicts: found,
      bothChanged: found.map(function (c) { return { list: c.list, id: c.recordId }; }),
    };
  }

  // The owner picks a side for one conflict. choice: 'mine' | 'theirs'.
  // Returns a new vault with that choice applied and the conflict removed.
  function resolve(vault, id, choice) {
    var v = copy(vault) || {};
    var all = v.conflicts || [];
    var c = all.filter(function (x) { return x.id === id; })[0];
    if (!c) return v;
    v.conflicts = all.filter(function (x) { return x.id !== id; });
    var pickMine = choice === 'mine';
    var mineVal = c.mine === '' ? undefined : JSON.parse(c.mine);
    function setField(obj) { if (mineVal === undefined) delete obj[c.field]; else obj[c.field] = mineVal; }
    if (c.list === 'budget') { if (pickMine) { v.budget = v.budget || {}; setField(v.budget); } return v; }
    if (c.list === 'pieceCosts') {
      v.pieceCosts = v.pieceCosts || {};
      if (c.kind === 'field') { if (pickMine) { v.pieceCosts[c.recordId] = v.pieceCosts[c.recordId] || {}; setField(v.pieceCosts[c.recordId]); } }
      else if (c.kind === 'deleted-here') { if (pickMine) delete v.pieceCosts[c.recordId]; }
      else if (!pickMine) delete v.pieceCosts[c.recordId]; // confirm their delete
      return v;
    }
    var rows = Array.isArray(v[c.list]) ? v[c.list] : [];
    var i = -1;
    rows.forEach(function (r, n) { if (r && r.id === c.recordId) i = n; });
    if (c.kind === 'deleted-here') { if (pickMine && i >= 0) rows.splice(i, 1); }
    else if (c.kind === 'deleted-there') { if (!pickMine && i >= 0) rows.splice(i, 1); }
    else if (pickMine && i >= 0) setField(rows[i]);
    v[c.list] = rows;
    return v;
  }

  root.VaultMerge = { merge: merge, resolve: resolve };
})(typeof window !== 'undefined' ? window : globalThis);
