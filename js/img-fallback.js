// If a resized photo ever fails to load, show the original instead. The
// <img> carries the original's address in data-full. Loaded as a file (not
// inline) so the site's Content-Security-Policy can forbid inline scripts.
document.addEventListener('error', function (e) {
  var t = e.target;
  if (t && t.tagName === 'IMG' && t.dataset.full && t.src !== t.dataset.full) {
    t.removeAttribute('srcset');
    t.src = t.dataset.full;
  }
}, true);
