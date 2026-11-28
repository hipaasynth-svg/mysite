// Gift certificate page (/gift): amount picker + live certificate preview,
// Stripe checkout hand-off, and — on return from Stripe — the issued,
// printable certificate. Settings live in js/config.js → giftCertificates.
(() => {
  const cfg = window.SITE_CONFIG || {};
  const g = cfg.giftCertificates || {};
  const MIN = Number(g.min) || 25;
  const MAX = Number(g.max) || 2500;
  const presets = (Array.isArray(g.presets) ? g.presets : [50, 100, 250, 500]).filter((n) => n >= MIN && n <= MAX);
  const $ = (id) => document.getElementById(id);

  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const money = (dollars) => `$${Number(dollars).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

  /* ---------------- Certificate markup (preview + issued) ---------------- */
  function certificateHtml({ amount, to, from, message, code, date }) {
    return `
      <div class="cert-inner">
        <div class="cert-head">
          <p class="cert-eyebrow">Gift Certificate</p>
          <p class="cert-studio">${esc((cfg.site && cfg.site.name) || '')}</p>
          ${cfg.hero && cfg.hero.subheading ? `<p class="cert-disciplines">${esc(cfg.hero.subheading)}</p>` : ''}
        </div>
        <p class="cert-amount">${amount ? esc(money(amount)) : '$—'}</p>
        <dl class="cert-names">
          <div><dt>For</dt><dd>${to ? esc(to) : '<span class="cert-blank">&nbsp;</span>'}</dd></div>
          <div><dt>From</dt><dd>${from ? esc(from) : '<span class="cert-blank">&nbsp;</span>'}</dd></div>
        </dl>
        ${message ? `<p class="cert-message">“${esc(message)}”</p>` : ''}
        <div class="cert-code">
          <span class="cert-code-label">Redemption code</span>
          <span class="cert-code-value${code ? '' : ' is-placeholder'}">${code ? esc(code) : 'Issued after purchase'}</span>
        </div>
        <p class="cert-terms">${esc(g.terms || '')}</p>
        <p class="cert-foot">${esc((cfg.site && cfg.site.domain) || '')}${date ? ` · Issued ${esc(date)}` : ''} · ${esc((cfg.contact && cfg.contact.email) || '')}</p>
      </div>`;
  }

  function initBackground() {
    const layer = $('bg-layer');
    if (layer && cfg.backgroundImage) layer.style.backgroundImage = `url("/${cfg.backgroundImage.replace(/^\//, '')}")`;
  }

  function showBanner(text, tone) {
    const b = $('gift-banner');
    b.textContent = text;
    b.dataset.tone = tone || 'info';
    b.hidden = false;
  }

  /* ---------------- Buy form ---------------- */
  let amount = presets.includes(Number(g.defaultAmount)) ? Number(g.defaultAmount) : (presets[1] || presets[0] || MIN);

  function parseAmount(v) {
    const n = Number(String(v || '').replace(/[^0-9.]/g, ''));
    return Number.isFinite(n) ? n : NaN;
  }

  function amountError(n) {
    if (!n) return 'Choose an amount.';
    if (n < MIN) return `The minimum is ${money(MIN)}.`;
    if (n > MAX) return `The maximum online is ${money(MAX)} — email the studio for a larger gift.`;
    if (Math.round(n) !== n) return 'Please use a whole-dollar amount.';
    return '';
  }

  function render() {
    $('gift-preview').innerHTML = certificateHtml({
      amount,
      to: $('gift-to').value.trim(),
      from: $('gift-from').value.trim(),
      message: $('gift-message').value.trim(),
    });
    document.querySelectorAll('.gift-chip').forEach((c) => {
      c.setAttribute('aria-pressed', String(Number(c.dataset.amount) === amount && !$('gift-amount').value));
    });
    const err = amountError(amount);
    $('gift-submit').textContent = err ? 'Continue to secure checkout' : `Continue to checkout — ${money(amount)}`;
  }

  function initForm() {
    $('gift-intro').textContent = g.intro || '';
    $('gift-terms').textContent = g.terms || '';
    $('gift-amount').placeholder = `${MIN}–${MAX.toLocaleString('en-US')}`;
    $('gift-amount-hint').textContent = `Any whole-dollar amount from ${money(MIN)} to ${money(MAX)}.`;
    if (cfg.contact && cfg.contact.email) $('gift-contact-email').href = `mailto:${cfg.contact.email}?subject=${encodeURIComponent('Gift certificate question')}`;

    const chips = $('gift-chips');
    presets.forEach((n) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'gift-chip';
      b.dataset.amount = String(n);
      b.textContent = money(n);
      b.addEventListener('click', () => {
        amount = n;
        $('gift-amount').value = '';
        $('gift-status').textContent = '';
        render();
      });
      chips.appendChild(b);
    });

    $('gift-amount').addEventListener('input', (e) => {
      const n = parseAmount(e.target.value);
      amount = e.target.value.trim() ? n : (presets.includes(Number(g.defaultAmount)) ? Number(g.defaultAmount) : presets[0]);
      $('gift-status').textContent = '';
      render();
    });
    ['gift-to', 'gift-from', 'gift-message'].forEach((id) => $(id).addEventListener('input', render));

    $('gift-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const status = $('gift-status');
      const err = amountError(amount);
      if (err) { status.textContent = err; $('gift-amount').focus(); return; }
      const btn = $('gift-submit');
      btn.disabled = true;
      status.textContent = 'Opening secure checkout…';
      try {
        const res = await fetch('/api/gift', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'checkout',
            amount,
            to: $('gift-to').value,
            from: $('gift-from').value,
            message: $('gift-message').value,
            company: e.target.company.value,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.url) throw new Error(data.error || 'Checkout is unavailable right now.');
        window.location.href = data.url;
      } catch (error) {
        btn.disabled = false;
        status.textContent = `${error.message} You can also email the studio to arrange a gift certificate.`;
      }
    });

    render();
  }

  /* ---------------- Issued certificate (return from Stripe) ---------------- */
  async function loadIssued(sessionId, attempt = 0) {
    $('gift-buy').hidden = true;
    $('gift-how').hidden = true;
    $('gift-issued').hidden = false;
    const cert = $('gift-certificate');
    if (attempt === 0) {
      cert.innerHTML = '<p class="cert-loading">Confirming your payment…</p>';
      $('gift-issued-heading').textContent = 'Confirming your payment…';
      $('gift-actions').hidden = true;
    }

    let data;
    try {
      const res = await fetch(`/api/gift?session_id=${encodeURIComponent(sessionId)}`, { cache: 'no-store' });
      data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load your certificate.');
    } catch (err) {
      $('gift-issued-heading').textContent = 'We couldn’t load your certificate';
      $('gift-issued-intro').textContent = 'Your payment may still have gone through. Please email the studio with your receipt and the certificate will be sent to you directly — nothing is lost.';
      cert.hidden = true;
      $('gift-actions').hidden = true;
      return;
    }

    if (data.status !== 'paid') {
      // Bank payments can take a moment (or a few days) to clear.
      if (attempt < 8) { window.setTimeout(() => loadIssued(sessionId, attempt + 1), 3000); return; }
      $('gift-issued-heading').textContent = 'Your payment is processing';
      $('gift-issued-intro').textContent = 'Some payment methods take a little while to clear. Keep this page’s link — your certificate will appear here as soon as the payment completes, and the studio will follow up by email.';
      cert.hidden = true;
      $('gift-actions').hidden = true;
      return;
    }

    $('gift-issued-heading').textContent = 'Your gift certificate is ready';
    $('gift-actions').hidden = false;
    const date = new Date((data.purchasedAt || Date.now() / 1000) * 1000)
      .toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
    cert.innerHTML = certificateHtml({
      amount: data.amountCents / 100, to: data.to, from: data.from, message: data.message, code: data.code, date,
    });
    document.title = `Gift Certificate ${data.code} — ${(cfg.site && cfg.site.name) || ''}`;

    $('gift-print').addEventListener('click', () => window.print());
    $('gift-copy').addEventListener('click', async () => {
      const btn = $('gift-copy');
      try { await navigator.clipboard.writeText(data.code); btn.textContent = 'Copied!'; } catch { btn.textContent = data.code; }
      window.setTimeout(() => { btn.textContent = 'Copy code'; }, 2500);
    });
    const subject = `A gift certificate for you${data.from ? ` from ${data.from}` : ''}`;
    const body = [
      data.to ? `Hi ${data.to},` : 'Hi,',
      '',
      `${data.from || 'Someone'} sent you a ${money(data.amountCents / 100)} gift certificate toward original art by ${(cfg.site && cfg.site.name) || 'us'}.`,
      data.message ? `\n“${data.message}”\n` : '',
      `Redemption code: ${data.code}`,
      '',
      'Use it toward a custom commission, a finished painting or sculpture, a paint-along, or a live carving demo — just mention the code when you get in touch.',
      `Browse and get in touch: ${window.location.origin}/`,
      '',
      g.terms || '',
    ].join('\n');
    $('gift-email').href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  /* ---------------- Init ---------------- */
  document.addEventListener('DOMContentLoaded', () => {
    initBackground();
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get('session_id');
    if (sessionId) { loadIssued(sessionId); return; }
    if (params.get('canceled')) showBanner('Checkout was canceled — nothing was charged.', 'info');
    initForm();
  });
})();
