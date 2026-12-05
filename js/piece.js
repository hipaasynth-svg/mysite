// Buy and print buttons on a piece page (/piece/<slug>). A file, not an
// inline script, so the Content-Security-Policy can forbid inline scripts.
(function(){
  document.querySelectorAll('[data-repro]').forEach(function(b){
    b.addEventListener('click', async function(){
      var status = document.querySelector('.pd-prints-status');
      var label = b.textContent;
      b.disabled = true; b.textContent = 'Starting checkout…';
      try {
        var res = await fetch('/api/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pieceId: b.getAttribute('data-piece'), kind: b.getAttribute('data-repro'), printId: b.getAttribute('data-print') }),
        });
        var data = await res.json().catch(function(){ return {}; });
        if (!res.ok || !data.url) throw new Error(data.error || 'Checkout is unavailable right now.');
        window.location.href = data.url;
      } catch (e) {
        b.disabled = false; b.textContent = label;
        if (status) status.textContent = e.message;
      }
    });
  });
})();
(function(){
  document.querySelectorAll('[data-buy-id]').forEach(function(btn){
  btn.addEventListener('click', async function(){
    var id = btn.getAttribute('data-buy-id');
    var how = btn.getAttribute('data-buy-how');
    var label = btn.textContent;
    btn.disabled = true; btn.textContent = 'Starting checkout…';
    try {
      var res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(how ? { pieceId: id, how: how } : { pieceId: id }),
      });
      var data = await res.json().catch(function(){ return {}; });
      if (!res.ok || !data.url) throw new Error(data.error || 'unavailable');
      window.location.href = data.url;
    } catch (e) {
      // Checkout not configured (or failed) — don't lose the sale.
      window.location.href = '/#intake-form';
    }
  });
  });
})();
