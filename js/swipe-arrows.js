// Arrows on the left and right edges of every swipeable row of photos
// (home page carousels, /window strips), so it's obvious there's more to
// see. An arrow only shows when there's more in that direction; tapping it
// moves the row about one screen's worth. Rows added later (the galleries
// are rendered after the photos load) get arrows too.
(function () {
  var SELECTOR = '.rolodex-track, .win-strip';

  function enhance(track) {
    if (track.dataset.swipeArrows) return;
    track.dataset.swipeArrows = '1';
    var wrap = document.createElement('div');
    wrap.className = 'swipe-wrap' + (track.classList.contains('win-strip') ? ' swipe-wrap-win' : '');
    track.parentNode.insertBefore(wrap, track);
    wrap.appendChild(track);

    var label = (track.getAttribute('aria-label') || 'photos').replace(/ carousel$/i, '');
    function arrow(dir) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'swipe-arrow swipe-arrow-' + (dir < 0 ? 'prev' : 'next');
      b.setAttribute('aria-label', (dir < 0 ? 'Previous ' : 'Next ') + label);
      b.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + (dir < 0 ? 'M15 18l-6-6 6-6' : 'M9 18l6-6-6-6') + '"/></svg>';
      b.addEventListener('click', function () {
        wrap.classList.add('swipe-used');
        track.scrollBy({ left: dir * Math.max(200, track.clientWidth * 0.8), behavior: 'smooth' });
      });
      wrap.appendChild(b);
      return b;
    }
    var prev = arrow(-1);
    var next = arrow(1);

    // "More this way" = the first/last photo isn't fully in view. (Measured
    // from the photos, not the scroll position: the home carousels snap the
    // last card to the centre, so the row never reaches its scroll end.)
    function update() {
      var first = track.firstElementChild;
      var last = track.lastElementChild;
      if (!first || !last) { prev.hidden = next.hidden = true; return; }
      var box = track.getBoundingClientRect();
      prev.hidden = !(first.getBoundingClientRect().left < box.left - 4);
      next.hidden = !(last.getBoundingClientRect().right > box.right + 4);
    }
    track.addEventListener('scroll', function () {
      if (track.scrollLeft > 4) wrap.classList.add('swipe-used');
      window.requestAnimationFrame(update);
    }, { passive: true });
    window.addEventListener('resize', update);
    // Photos load (and lazy-load) after the row is built, which changes its width.
    track.addEventListener('load', update, true);
    if ('ResizeObserver' in window) new ResizeObserver(update).observe(track);
    update();
  }

  function scan(root) {
    if (root.matches && root.matches(SELECTOR)) enhance(root);
    if (root.querySelectorAll) Array.prototype.forEach.call(root.querySelectorAll(SELECTOR), enhance);
  }

  function start() {
    scan(document);
    new MutationObserver(function (records) {
      records.forEach(function (r) {
        Array.prototype.forEach.call(r.addedNodes, function (n) { if (n.nodeType === 1) scan(n); });
      });
    }).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
