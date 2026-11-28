// "Turn on two-step sign-in": the screen a correct password opens before
// two-step sign-in is set up. Nothing else in the admin works until it's done
// (the server refuses everything but this, api/verify.js).
//   1. An 8-digit setup code arrives by email (or the TOTP_SETUP_CODE set in
//      Vercel, if email isn't working).
//   2. Scan the QR code into an authenticator app (or type the key).
//   3. Type the setup code and the app's 6-digit code: it's on.
//   4. Save the 10 recovery codes (shown once), then on to the admin.
(function () {
  'use strict';
  var box = document.getElementById('admin-2fa');
  if (!box) return;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function post(body) {
    return fetch('/api/verify', {
      method: 'POST',
      headers: window.studioAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(body),
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { d.httpStatus = r.status; return d; }); });
  }
  function qrSvg(text) {
    if (typeof window.qrcode !== 'function') return null;
    var qr = window.qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    var n = qr.getModuleCount();
    var d = '';
    for (var r = 0; r < n; r += 1) for (var c = 0; c < n; c += 1) if (qr.isDark(r, c)) d += 'M' + c + ' ' + r + 'h1v1h-1z';
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '-4 -4 ' + (n + 8) + ' ' + (n + 8));
    svg.setAttribute('class', 'tfa-qr');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'QR code to scan with your authenticator app');
    var bg = document.createElementNS(ns, 'rect');
    bg.setAttribute('x', '-4'); bg.setAttribute('y', '-4'); bg.setAttribute('width', n + 8); bg.setAttribute('height', n + 8); bg.setAttribute('fill', '#fff');
    var p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d); p.setAttribute('fill', '#000');
    svg.appendChild(bg); svg.appendChild(p);
    return svg;
  }

  function card() {
    box.innerHTML = '';
    var c = el('div', 'admin-gate-card tfa-card');
    box.appendChild(c);
    box.hidden = false;
    return c;
  }

  function start() {
    var c = card();
    c.appendChild(el('h1', '', 'Turn on two-step sign-in'));
    c.appendChild(el('p', '', 'Your admin controls where your money goes, so signing in will need your password and a code from your phone. This takes about two minutes and only happens once.'));
    var msg = el('p', 'admin-gate-status'); msg.setAttribute('role', 'status');
    c.appendChild(msg);
    msg.textContent = 'Getting things ready…';
    post({ action: 'enroll-start' }).then(function (d) {
      if (!d.ok) { msg.textContent = d.error || 'Sign in again with your password.'; return; }
      msg.textContent = '';
      show(c, d);
    }).catch(function () { msg.textContent = 'Couldn’t reach the site. Check your connection and reload.'; });
  }

  function show(c, d) {
    var s1 = el('section', 'tfa-step');
    s1.appendChild(el('h2', '', '1. Get your setup code'));
    if (d.emailedTo) s1.appendChild(el('p', '', 'We emailed an 8-digit setup code to ' + d.emailedTo + '. It works for 15 minutes.'));
    else s1.appendChild(el('p', '', 'Email isn’t working yet, so we couldn’t send a setup code.' + (d.envCode ? ' Use the code you saved as TOTP_SETUP_CODE in Vercel.' : ' In Vercel, open Settings → Environment Variables, add TOTP_SETUP_CODE with any 8 or more digits you choose, Redeploy, and use that.')));
    c.appendChild(s1);

    var s2 = el('section', 'tfa-step');
    s2.appendChild(el('h2', '', '2. Add your site to an authenticator app'));
    s2.appendChild(el('p', '', 'On your phone, open an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password or similar), choose Add, and scan this code.'));
    var q = qrSvg(d.uri);
    if (q) s2.appendChild(q);
    var key = el('p', 'tfa-key');
    key.appendChild(el('span', '', 'Can’t scan? Type this key instead: '));
    key.appendChild(el('code', '', String(d.secret).replace(/(.{4})/g, '$1 ').trim()));
    s2.appendChild(key);
    c.appendChild(s2);

    var s3 = el('form', 'tfa-step');
    s3.appendChild(el('h2', '', '3. Turn it on'));
    var l1 = el('label', 'admin-gate-label', 'Setup code (from the email)');
    var setup = el('input'); setup.type = 'text'; setup.inputMode = 'numeric'; setup.autocomplete = 'off'; setup.required = true; setup.maxLength = 64;
    l1.appendChild(setup);
    var l2 = el('label', 'admin-gate-label', '6-digit code from the app');
    var code = el('input'); code.type = 'text'; code.inputMode = 'numeric'; code.autocomplete = 'one-time-code'; code.required = true; code.maxLength = 6;
    l2.appendChild(code);
    var go = el('button', 'btn btn-primary', 'Turn on'); go.type = 'submit';
    var msg = el('p', 'admin-gate-status'); msg.setAttribute('role', 'status');
    s3.appendChild(l1); s3.appendChild(l2); s3.appendChild(go); s3.appendChild(msg);
    c.appendChild(s3);
    s3.addEventListener('submit', function (e) {
      e.preventDefault();
      go.disabled = true; msg.textContent = 'Checking…';
      post({ action: 'enroll-finish', setupCode: setup.value.trim(), code: code.value.trim() }).then(function (r) {
        go.disabled = false;
        if (!r.ok) { msg.textContent = r.error || 'That didn’t work. Try again.'; return; }
        window.studioSignIn.store.set(window.studioSignIn.SESSION_KEY, r.token);
        recovery(r.recoveryCodes || []);
      }).catch(function () { go.disabled = false; msg.textContent = 'Couldn’t reach the site. Try again.'; });
    });
  }

  function recovery(codes) {
    var c = card();
    c.appendChild(el('h1', '', 'Two-step sign-in is on'));
    c.appendChild(el('p', '', 'Save these 10 recovery codes somewhere safe, away from your phone (printed, or in a password manager). If you lose your phone, type one in the code box when you sign in. Each one works once. This is the only time they’re shown.'));
    var list = el('ol', 'tfa-codes');
    codes.forEach(function (x) { list.appendChild(el('li', '', x)); });
    c.appendChild(list);
    var dl = el('button', 'btn btn-secondary', 'Download them'); dl.type = 'button';
    dl.addEventListener('click', function () {
      var text = 'Recovery codes for ' + location.host + ' (each works once)\n\n' + codes.join('\n') + '\n';
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
      a.download = 'recovery-codes-' + location.host + '.txt';
      document.body.appendChild(a); a.click(); a.remove();
    });
    c.appendChild(dl);
    var ok = el('label', 'agent-web');
    var tick = el('input'); tick.type = 'checkbox';
    ok.appendChild(tick); ok.appendChild(document.createTextNode(' I’ve saved them'));
    c.appendChild(ok);
    var cont = el('button', 'btn btn-primary', 'Continue to the admin'); cont.type = 'button'; cont.disabled = true;
    tick.addEventListener('change', function () { cont.disabled = !tick.checked; });
    cont.addEventListener('click', function () { location.reload(); });
    c.appendChild(cont);
  }

  window.StudioTwoFactor = { start: start };
})();
