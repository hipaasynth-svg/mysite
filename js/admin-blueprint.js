// The admin's Blueprint screen: the same map as a new site's first screen
// (js/blueprint.js), with the setup steps ticked from the live checks.
// Until every required setup step passes, signing in opens this screen first
// (once per visit), so a new owner sees the whole site before anything else.
(function () {
  'use strict';
  var dashboard = document.getElementById('admin-dashboard');
  if (!dashboard || !window.renderBlueprint) return;

  var sec = document.createElement('section');
  sec.className = 'admin-section ops-section';
  sec.id = 'admin-blueprint';
  sec.dataset.ownSave = '1';
  var h = document.createElement('h2');
  h.textContent = 'Blueprint';
  sec.appendChild(h);
  var help = document.createElement('p');
  help.className = 'admin-section-help';
  help.textContent = 'Every part of your site: what it does, where you set it, and what it does while blank. The steps at the top tick themselves as you finish them.';
  sec.appendChild(help);
  var root = document.createElement('div');
  sec.appendChild(root);
  dashboard.insertBefore(sec, dashboard.querySelector('.admin-section'));

  var view = window.renderBlueprint(root, {});

  var opened = false;
  try { opened = sessionStorage.getItem('cc_bp_opened') === '1'; } catch (e) { /* private mode */ }
  document.addEventListener('studio:setup', function (e) {
    var d = e.detail || {};
    view.update({ setup: d });
    if (!d.ready && !opened && !location.hash) {
      opened = true;
      try { sessionStorage.setItem('cc_bp_opened', '1'); } catch (err) { /* ignore */ }
      location.hash = 'blueprint';
    }
  });
})();
