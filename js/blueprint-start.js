// Draws the public blueprint page. The live setup checks are written into a
// JSON data block by the server (not an inline script), so the
// Content-Security-Policy can forbid inline scripts.
(function () {
  var start = null;
  var data = document.getElementById('bp-start');
  if (data) { try { start = JSON.parse(data.textContent); } catch (e) { start = null; } }
  if (window.renderBlueprint) window.renderBlueprint(document.getElementById('bp-root'), { start: start });
})();
