(() => {
  const cfg = window.SITE_CONFIG;
  // The browser keeps only a signed session (from sign-in, api/verify.js),
  // never the admin password. A helper keeps their own key.
  const SESSION_KEY = 'cc_admin_session';
  const HELPER_KEY = 'cc_helper_key';
  const store = {
    get(k) { try { return sessionStorage.getItem(k) || ''; } catch (e) { return ''; } },
    set(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* private mode */ } },
    clear() { try { [SESSION_KEY, HELPER_KEY, 'cc_admin_password'].forEach((k) => sessionStorage.removeItem(k)); } catch (e) { /* ignore */ } },
  };
  // Every admin screen sends this with its requests.
  window.studioAuthHeaders = (extra) => {
    const h = Object.assign({}, extra || {});
    const token = store.get(SESSION_KEY);
    const helper = store.get(HELPER_KEY);
    if (token) h['x-admin-session'] = token;
    else if (helper) h['x-admin-password'] = helper;
    return h;
  };
  window.studioSignIn = { store, SESSION_KEY, HELPER_KEY };
  const newId = () => `p_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

  const state = {
    galleries: { featured: [], studio: [], stones: [], silverRings: [], process: [] },
    background: [],
    paintings: [],
    sculptures: [],
    projects: [],
    collaborator: { photo: '', headline: '', bio: '' },
    bio: { photo: '' },
    // The big photo at the top of /window (the window QR code page). Any photo
    // already on the site; empty means the first Featured Work photo.
    windowHero: '',
  };

  // "Window" button on a photo: picks it as the /window page's opening photo.
  // Tapping the chosen one again goes back to the default.
  function windowPick(url) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'admin-window-pick';
    btn.dataset.url = url;
    const paint = () => {
      const on = state.windowHero === url;
      btn.classList.toggle('is-on', on);
      btn.textContent = on ? '★ Window photo' : '☆ Use on window page';
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    };
    paint();
    btn.addEventListener('click', () => {
      state.windowHero = state.windowHero === url ? '' : url;
      document.querySelectorAll('.admin-window-pick').forEach((b) => b.dispatchEvent(new Event('window-repaint')));
    });
    btn.addEventListener('window-repaint', paint);
    return btn;
  }

  function authHeaders() {
    return window.studioAuthHeaders();
  }

  /* ---------------- Image compression ---------------- */
  // Resize/compress in the browser so uploads stay well under the 4.5MB
  // serverless body limit and load fast on the public site.
  function compressImage(file, maxDimension = 1600, quality = 0.82) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = () => {
        img.onerror = reject;
        img.onload = () => {
          let { width, height } = img;
          if (width > maxDimension || height > maxDimension) {
            const scale = maxDimension / Math.max(width, height);
            width = Math.round(width * scale);
            height = Math.round(height * scale);
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          canvas.getContext('2d').drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function uploadFile(file, folder, maxDimension, quality) {
    const dataUrl = await compressImage(file, maxDimension, quality);
    const res = await fetch('/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ dataUrl, folder }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      // Surface the real reason (e.g. "No Blob store connected") instead of a
      // generic failure, so setup problems are self-explanatory.
      const message = [body.error, body.detail].filter(Boolean).join(': ') || `Upload failed (${res.status})`;
      throw new Error(message);
    }
    const { url } = await res.json();
    return url;
  }

  /* ---------------- Gallery editor rendering ---------------- */
  function renderGallery(key) {
    const meta = cfg.galleries[key];
    const container = document.getElementById(`gallery-grid-${key}`);
    container.innerHTML = '';

    if (!Array.isArray(state.galleries[key])) state.galleries[key] = [];
    state.galleries[key].forEach((url, index) => {
      const slot = document.createElement('div');
      slot.className = 'admin-photo-slot';
      const img = document.createElement('img');
      img.src = url;
      img.alt = `${meta.label} ${index + 1}`;
      slot.appendChild(img);

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'admin-photo-remove';
      removeBtn.setAttribute('aria-label', 'Remove photo');
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', () => {
        state.galleries[key].splice(index, 1);
        renderGallery(key);
      });
      slot.appendChild(removeBtn);
      slot.appendChild(windowPick(url));
      container.appendChild(slot);
    });

    if (state.galleries[key].length < meta.max) {
      const addSlot = document.createElement('div');
      addSlot.className = 'admin-photo-slot';
      const empty = document.createElement('label');
      empty.className = 'admin-photo-empty';
      empty.innerHTML = `<span class="plus">+</span><small>Upload Photo</small>`;
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        empty.classList.add('is-uploading');
        empty.querySelector('small').textContent = 'Uploading…';
        try {
          const url = await uploadFile(file, key);
          state.galleries[key].unshift(url); // newest first, as the site shows it
          renderGallery(key);
        } catch (err) {
          empty.classList.remove('is-uploading');
          empty.querySelector('small').textContent = (err && err.message) || 'Failed — try again';
          empty.title = (err && err.message) || '';
        }
      });
      empty.appendChild(input);
      addSlot.appendChild(empty);
      container.appendChild(addSlot);
    }
  }

  function buildGalleryEditors() {
    const root = document.getElementById('admin-galleries');
    Object.keys(cfg.galleries).forEach((key) => {
      const meta = cfg.galleries[key];
      const section = document.createElement('section');
      section.className = 'admin-section';
      section.id = `admin-gallery-${key}`;
      section.innerHTML = `
        <h2>${meta.heading}</h2>
        <p class="admin-section-help">Up to ${meta.max} photos.</p>
        <div class="admin-photo-grid" id="gallery-grid-${key}"></div>
      `;
      root.appendChild(section);
    });
    Object.keys(cfg.galleries).forEach(renderGallery);
  }

  /* ---------------- Background slideshow editor ---------------- */
  // Plain photo slots (no per-photo fields), same UX as a gallery but writing
  // to state.background and capped by cfg.background.max.
  function renderBackground() {
    const meta = cfg.background || { max: 20, label: 'Background' };
    const container = document.getElementById('background-grid');
    if (!container) return;
    container.innerHTML = '';

    state.background.forEach((url, index) => {
      const slot = document.createElement('div');
      slot.className = 'admin-photo-slot';
      const img = document.createElement('img');
      img.src = url;
      img.alt = `${meta.label} ${index + 1}`;
      slot.appendChild(img);

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'admin-photo-remove';
      removeBtn.setAttribute('aria-label', 'Remove photo');
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', () => {
        state.background.splice(index, 1);
        renderBackground();
      });
      slot.appendChild(removeBtn);
      container.appendChild(slot);
    });

    if (state.background.length < meta.max) {
      const addSlot = document.createElement('div');
      addSlot.className = 'admin-photo-slot';
      const empty = document.createElement('label');
      empty.className = 'admin-photo-empty';
      empty.innerHTML = `<span class="plus">+</span><small>Upload Photo</small>`;
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        empty.classList.add('is-uploading');
        empty.querySelector('small').textContent = 'Uploading…';
        try {
          const url = await uploadFile(file, 'background');
          state.background.push(url);
          renderBackground();
        } catch (err) {
          empty.classList.remove('is-uploading');
          empty.querySelector('small').textContent = (err && err.message) || 'Failed — try again';
          empty.title = (err && err.message) || '';
        }
      });
      empty.appendChild(input);
      addSlot.appendChild(empty);
      container.appendChild(addSlot);
    }
  }

  /* ---------------- For-sale store editors (sculptures + paintings) -------- */
  // Each piece is { id, url, title, medium, size, price, buyUrl, stripePriceId,
  // status }. The typed Price is what a buyer is charged (via /api/checkout),
  // so a photo + price is all a piece needs — the Stripe fields are optional
  // overrides. Sculptures and paintings share this one editor, keyed by store.
  function blankPiece() {
    return {
      id: newId(), url: '', title: '', medium: '', size: '', story: '', alt: '', price: '', buyUrl: '', stripePriceId: '', status: 'available',
      hasMaster: false, masterW: 0, masterH: 0, prints: [], download: false, printCrops: {},
    };
  }
  const drafts = { paintings: blankPiece(), sculptures: blankPiece() };

  /* ---------------- Prints & downloads (paintings only) ---------------- */
  // A photo (an iPad shot is fine) or a scan goes through the print-prep
  // editor (js/print-prep.js): line up the corners, it's straightened to the
  // painting's real shape, then each print size gets a crop. The result goes
  // straight from this browser to Blob storage (it's far bigger than a server
  // request may be), using a one-time token from /api/upload that also fixes
  // where it's stored. Its address is never saved in the public manifest;
  // only its pixel size and the crops are (see api/_prints.js). When a print
  // sells, the server cuts Printful's exact file from it.
  let prepModule = null;
  async function printPrep(options) {
    prepModule = prepModule || await import('/js/print-prep.js');
    return prepModule.openPrintPrep(options);
  }
  let mathModule = null;
  const mathReady = import('/js/print-prep-math.js')
    .then((m) => { mathModule = m; })
    .catch(() => {});

  // Plain-language notes for one print format against this painting's image.
  function printNotes(piece, product) {
    if (!piece.hasMaster || !piece.masterW || !piece.masterH || !mathModule) return [];
    const m = mathModule;
    const chosen = m.cleanCrop(piece.printCrops && piece.printCrops[product.id]);
    const crop = chosen || m.centeredCrop(product.aspect, piece.masterW, piece.masterH);
    const e = m.enlargement(product, crop.w * piece.masterW, crop.h * piece.masterH);
    const warn = [];
    if (e.level !== 'ok') warn.push(e.text.replace(/\.$/, ''));
    if (!chosen) warn.push('no crop chosen yet, so it’s centred. Check it with “Adjust print crops”');
    return warn;
  }

  async function uploadMaster(piece, blob, size, onProgress) {
    const type = blob.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const tokenRes = await fetch('/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ action: 'master-token', pieceId: piece.id, contentType: type }),
    });
    const token = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok) throw new Error([token.error, token.detail].filter(Boolean).join(': ') || 'Could not start the upload');
    const { put, uploadPresigned } = await import('/js/vendor/blob-client.js');
    const common = {
      access: token.access === 'private' ? 'private' : 'public',
      contentType: type,
      multipart: blob.size > 20 * 1024 * 1024,
      onUploadProgress: (e) => onProgress && onProgress(e.percentage),
    };
    if (token.presigned) {
      // Keyless store (see api/upload.js): the server signs this one upload.
      await uploadPresigned(token.pathname, blob, {
        ...common,
        handleUploadUrl: '/api/upload',
        headers: authHeaders(),
        clientPayload: piece.id,
      });
    } else {
      await put(token.pathname, blob, { ...common, token: token.clientToken });
    }
    // Older scans of this painting are removed once the new one is safely in.
    await fetch('/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ action: 'master-prune', pieceId: piece.id, keep: token.pathname }),
    }).catch(() => {});
    piece.hasMaster = true;
    piece.masterW = size.w;
    piece.masterH = size.h;
  }

  // "3:4" -> 0.75; a painting's shape the same way (short side / long side),
  // from its typed size, else from its print image.
  function aspectOf(a) {
    const [x, y] = String(a || '').split(':').map(Number);
    return x > 0 && y > 0 ? Math.min(x, y) / Math.max(x, y) : null;
  }
  function typedSize(text) {
    const t = String(text || '');
    const n = t.match(/\d+(?:\.\d+)?/g);
    return n && n.length === 2 && /[x×]/i.test(t) ? [Number(n[0]), Number(n[1])] : null;
  }
  function paintingShape(piece) {
    const s = typedSize(piece.size);
    if (s && s[0] > 0 && s[1] > 0) return Math.min(...s) / Math.max(...s);
    if (piece.masterW > 0 && piece.masterH > 0) return Math.min(piece.masterW, piece.masterH) / Math.max(piece.masterW, piece.masterH);
    return null;
  }
  function shapeLabel(piece) {
    const s = typedSize(piece.size);
    return s ? `${s[0]}×${s[1]}` : '';
  }

  function printsPanel(target) {
    const settings = (cfg && cfg.prints) || {};
    const products = Array.isArray(settings.products) ? settings.products : [];
    const dl = settings.download || null;
    const panel = document.createElement('details');
    panel.className = 'admin-advanced admin-prints';
    panel.open = Boolean(target.hasMaster);
    panel.innerHTML = `
      <summary>Prints &amp; downloads</summary>
      <p class="admin-hint" data-role="master-status"></p>
      <label class="admin-master-upload">Add a photo or scan of this painting <span class="admin-hint">(on an iPad you can take the photo right here: fill the frame, shoot straight on in daylight, no flash)</span>
        <input type="file" accept="image/*" data-role="master-file" />
      </label>
      <button type="button" class="admin-prints-adjust" data-role="adjust" hidden>Adjust print crops</button>
      <div data-role="formats"></div>
      <p class="admin-hint">Tick what this painting should be sold as, then Save Changes. Prints are made and shipped by Printful; the original's status doesn't matter.</p>
    `;
    const statusEl = panel.querySelector('[data-role="master-status"]');
    const formats = panel.querySelector('[data-role="formats"]');
    const adjustBtn = panel.querySelector('[data-role="adjust"]');

    function render() {
      statusEl.textContent = target.hasMaster
        ? `Print image on file${target.masterW ? `: ${target.masterW} × ${target.masterH} px` : ''}.`
        : 'No print image yet. Add a photo or scan to sell prints or a download.';
      adjustBtn.hidden = !target.hasMaster;
      formats.innerHTML = '';
      // Sizes the same shape as the painting first; the rest (which trim
      // part of it) in a closed "Other sizes" list, unless one is ticked.
      const shape = paintingShape(target);
      const fits = (p) => shape != null && Math.abs(aspectOf(p.aspect) - shape) / shape <= 0.04;
      const toRow = (p) => ({ key: p.id, label: `${p.label} — $${p.price}`, warn: printNotes(target, p), checked: (target.prints || []).includes(p.id) });
      const matching = products.filter(fits).map(toRow);
      const others = products.filter((p) => !fits(p)).map(toRow);
      const dlRow = dl ? [{ key: '__download', label: `${dl.label} — $${dl.price}`, warn: target.hasMaster && Math.max(target.masterW, target.masterH) < (dl.minPx || 0) ? [`image is under ${dl.minPx}px on its long side`] : [], checked: Boolean(target.download) }] : [];
      let otherBox = null;
      if (matching.length && others.length) {
        const head = document.createElement('p');
        head.className = 'admin-hint admin-print-group';
        head.textContent = `Same shape as this painting${shapeLabel(target) ? ` (${shapeLabel(target)})` : ''}, nothing trimmed:`;
        formats.appendChild(head);
        otherBox = document.createElement('details');
        otherBox.className = 'admin-print-others';
        otherBox.open = others.some((r) => r.checked);
        otherBox.innerHTML = `<summary>Other sizes (${others.length}): part of the painting is trimmed</summary>`;
      }
      const rows = matching.length && others.length ? [...matching, ...dlRow] : [...products.map(toRow), ...dlRow];
      if (otherBox) others.forEach((r) => { r.into = otherBox; });
      if (otherBox) rows.push(...others);
      rows.forEach((row) => {
        const label = document.createElement('label');
        label.className = 'admin-print-option';
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = row.checked;
        box.disabled = !target.hasMaster;
        box.addEventListener('change', () => {
          if (row.key === '__download') {
            target.download = box.checked;
          } else {
            const set = new Set(target.prints || []);
            if (box.checked) set.add(row.key); else set.delete(row.key);
            target.prints = [...set];
          }
        });
        label.appendChild(box);
        label.appendChild(document.createTextNode(` ${row.label}`));
        if (row.warn.length) {
          const warn = document.createElement('small');
          warn.className = 'admin-print-warn';
          warn.textContent = `Heads up: ${row.warn.join('; ')}.`;
          label.appendChild(warn);
        }
        (row.into || formats).appendChild(label);
      });
      if (otherBox) formats.appendChild(otherBox);
    }

    panel.querySelector('[data-role="master-file"]').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      let result;
      try {
        result = await printPrep({ file, sizeText: target.size, products });
        if (result && result.sizeText && !String(target.size || '').trim()) {
          target.size = result.sizeText;
          const sizeBox = panel.closest('.admin-painting-fields') && panel.closest('.admin-painting-fields').querySelector('[data-k="size"]');
          if (sizeBox) sizeBox.value = target.size;
        }
      } catch (err) {
        statusEl.textContent = `Couldn’t open the editor: ${(err && err.message) || 'unknown error'}`;
        return;
      }
      if (!result || !result.blob) return;
      statusEl.textContent = 'Uploading… 0%';
      try {
        await uploadMaster(target, result.blob, { w: result.width, h: result.height }, (pct) => { statusEl.textContent = `Uploading… ${Math.round(pct)}%`; });
        target.printCrops = result.crops;
        render();
        statusEl.textContent += ' Uploaded. Tick the formats below, then click Save Changes right away.';
      } catch (err) {
        statusEl.textContent = `Upload failed: ${(err && err.message) || 'unknown error'}`;
      }
    });

    adjustBtn.addEventListener('click', async () => {
      adjustBtn.disabled = true;
      try {
        const res = await fetch('/api/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ action: 'master-get', pieceId: target.id }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
        const result = await printPrep({ imageUrl: body.url, crops: target.printCrops, products });
        if (result) {
          target.printCrops = result.crops;
          target.masterW = result.width;
          target.masterH = result.height;
          render();
          statusEl.textContent += ' Crops updated. Click Save Changes to keep them.';
        }
      } catch (err) {
        statusEl.textContent = `Couldn’t load the print image: ${(err && err.message) || 'unknown error'}`;
      } finally {
        adjustBtn.disabled = false;
      }
    });
    render();
    // The crop maths loads alongside the page; redraw the notes once it's here.
    if (!mathModule) mathReady.then(render);
    return panel;
  }

  function renderStore(storeKey) {
    const meta = cfg[storeKey] || { max: 18, label: 'Piece' };
    const container = document.getElementById(`${storeKey}-editor`);
    if (!container) return;
    container.innerHTML = '';

    state[storeKey].forEach((piece, index) => {
      const card = buildStoreCard(storeKey, piece, index, meta);
      container.appendChild(card);
      // Just made with "Add a piece": say what's left and put the cursor in
      // the price box.
      if (justAdded && justAdded.id === piece.id) {
        const note = document.createElement('p');
        note.className = 'admin-added-note';
        note.textContent = ['Added. Check the title and description, fill in the price, size and medium, then click Save Changes.', ...justAdded.notes].join(' ');
        card.querySelector('.admin-painting-fields').prepend(note);
        justAdded = null;
        requestAnimationFrame(() => {
          card.scrollIntoView({ behavior: 'smooth', block: 'start' });
          const price = card.querySelector('[data-k="price"]');
          if (price) price.focus({ preventScroll: true });
        });
      }
    });

    // Always show one "add a piece" card with its fields visible, so it's
    // obvious where the work and its price go. It goes FIRST, so it's the
    // first thing in the list rather than buried after every piece.
    if (state[storeKey].length < meta.max) {
      container.prepend(buildStoreDraftCard(storeKey, meta));
    }
  }

  // Builds the editable fields, writing every change straight onto `target`
  // (a saved piece object, or the not-yet-added draft).
  function pieceFields(target, storeKey) {
    const fields = document.createElement('div');
    fields.className = 'admin-painting-fields';
    fields.innerHTML = `
      <label>Title <input type="text" data-k="title" maxlength="200" placeholder="e.g. Blue Heron" /></label>
      <label>Medium <span class="admin-hint">(optional)</span>
        <input type="text" data-k="medium" maxlength="100" placeholder="e.g. Acrylic on canvas" />
      </label>
      <label>Dimensions <span class="admin-hint">(optional)</span>
        <input type="text" data-k="size" maxlength="60" placeholder='e.g. 27&quot; or 38&quot; × 24&quot;' />
      </label>
      <label>Story <span class="admin-hint">(optional — shown on the piece's own page)</span>
        <textarea data-k="story" rows="3" maxlength="2000" placeholder="A sentence or two: the wood or stone, what it depicts, what makes it one of a kind."></textarea>
      </label>
      <label>Image alt / SEO text <span class="admin-hint">(optional — describes the photo for search &amp; screen readers)</span>
        <textarea data-k="alt" rows="2" maxlength="300" placeholder="e.g. Original handmade walnut owl carving, 12 inch wildlife sculpture"></textarea>
      </label>
      <label>Price <span class="admin-hint">(charged at checkout)</span>
        <span class="admin-price-input">
          <span class="admin-price-prefix" aria-hidden="true">$</span>
          <input type="text" data-k="price" inputmode="decimal" maxlength="60" placeholder="1,200" />
        </span>
      </label>
      <label>Status
        <select data-k="status">
          <option value="available">Available</option>
          <option value="reserved">Reserved</option>
          <option value="sold">Sold</option>
        </select>
      </label>
      <details class="admin-advanced">
        <summary>Advanced Stripe options (optional)</summary>
        <label>Stripe Payment Link
          <input type="url" data-k="buyUrl" maxlength="500" placeholder="https://buy.stripe.com/…" />
        </label>
        <label>Stripe Price ID
          <input type="text" data-k="stripePriceId" maxlength="200" placeholder="price_…" />
        </label>
      </details>
    `;
    fields.querySelectorAll('[data-k]').forEach((input) => {
      const key = input.dataset.k;
      // The price field shows a separate "$" prefix, so don't double it up.
      if (key === 'price') {
        input.value = String(target.price || '').replace(/^\s*\$\s*/, '');
      } else {
        input.value = target[key] || (key === 'status' ? 'available' : '');
      }
      const write = () => { target[key] = input.value; };
      input.addEventListener('input', write);
      input.addEventListener('change', write);
    });
    // Draft the story and alt text from the photo with the connected AI. It only fills the
    // boxes: nothing goes live until Save Changes, so read it first.
    const storyBox = fields.querySelector('[data-k="story"]');
    const altBox = fields.querySelector('[data-k="alt"]');
    const draft = document.createElement('div');
    draft.className = 'admin-draft';
    draft.innerHTML = '<button type="button" class="btn btn-secondary admin-draft-btn">✨ Draft story with AI</button><span class="admin-draft-status" role="status" aria-live="polite"></span>';
    const draftBtn = draft.querySelector('button');
    const draftStatus = draft.querySelector('.admin-draft-status');
    draftBtn.addEventListener('click', async () => {
      if (!target.url) { draftStatus.textContent = 'Add a photo first.'; return; }
      if (storyBox.value.trim() && !window.confirm('Replace the story that’s there now with a new draft?')) return;
      draftBtn.disabled = true;
      draftStatus.textContent = 'Writing…';
      try {
        const data = await grokDraft(target, storeKey);
        storyBox.value = data.story;
        target.story = data.story;
        if (data.alt && !altBox.value.trim()) { altBox.value = data.alt; target.alt = data.alt; }
        const titleBox = fields.querySelector('[data-k="title"]');
        if (data.title && !titleBox.value.trim()) { titleBox.value = data.title; target.title = data.title; }
        draftStatus.textContent = 'Drafted. Read it over and edit, then Save Changes.';
      } catch (err) {
        draftStatus.textContent = (err && err.message) || 'Couldn’t draft it.';
      } finally {
        draftBtn.disabled = false;
      }
    });
    storyBox.closest('label').after(draft);

    // A folded price tag for the display, with a QR code to buy this piece.
    if (target.id && target.url) {
      const tag = document.createElement('a');
      tag.className = 'admin-tag-link';
      tag.href = `/tag?id=${encodeURIComponent(target.id)}`;
      tag.target = '_blank';
      tag.rel = 'noopener';
      tag.textContent = '🏷 Print price tag (save changes first)';
      fields.prepend(tag);
    }

    if (isHelper()) {
      // Payment links and prints stay the owner's; so does the price, unless
      // the owner allowed it. The server keeps them either way.
      const adv = fields.querySelector('.admin-advanced');
      if (adv) adv.remove();
      if (!role.prices) {
        const price = fields.querySelector('[data-k="price"]');
        price.disabled = true;
        const hint = price.closest('label').querySelector('.admin-hint');
        if (hint) hint.textContent = '(set by the owner)';
      }
      return fields;
    }
    if (storeKey === 'paintings') fields.appendChild(printsPanel(target));
    return fields;
  }

  function buildStoreCard(storeKey, piece, index, meta) {
    const card = document.createElement('div');
    card.className = 'admin-painting-card';

    const slot = document.createElement('div');
    slot.className = 'admin-photo-slot admin-painting-photo';
    const img = document.createElement('img');
    img.src = piece.url;
    img.alt = piece.title || `${meta.label} ${index + 1}`;
    slot.appendChild(img);
    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'admin-photo-remove';
    removeBtn.setAttribute('aria-label', `Remove ${(meta.label || 'piece').toLowerCase()}`);
    removeBtn.textContent = '×';
    removeBtn.addEventListener('click', () => {
      state[storeKey].splice(index, 1);
      renderStore(storeKey);
    });
    // Helpers can't delete pieces (the server refuses too): Sold instead.
    if (!isHelper()) slot.appendChild(removeBtn);
    slot.appendChild(windowPick(piece.url));
    card.appendChild(slot);

    card.appendChild(pieceFields(piece, storeKey));
    return card;
  }

  // The AI drafts a title (when there isn't one), story and alt text from the
  // piece's photo. Only fills the form; nothing is live until Save Changes.
  async function grokDraft(target, storeKey) {
    const res = await fetch('/api/studio', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ action: 'describe', url: target.url, title: target.title, medium: target.medium, size: target.size, store: storeKey }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Failed (${res.status})`);
    return data;
  }

  // The piece just made with "Add a piece", so the page can take you to it
  // and show what's left to fill in.
  let justAdded = null;

  // The trailing "add a piece" card. One photo does everything:
  //   1. a painting goes through the straighten + crop editor, and that one
  //      straightened image becomes BOTH the listing photo and the print
  //      file (a carving is 3-D, so its photo is used as taken);
  //   2. The AI drafts the title, story and alt text from it;
  //   3. the new piece opens with its price box ready.
  // Price, size and medium stay yours: a photo can't tell them reliably.
  function buildStoreDraftCard(storeKey, meta) {
    const card = document.createElement('div');
    card.className = 'admin-painting-card admin-painting-draft';

    const slot = document.createElement('div');
    slot.className = 'admin-photo-slot admin-painting-photo';
    const empty = document.createElement('label');
    empty.className = 'admin-photo-empty';
    empty.innerHTML = `<span class="plus">+</span><small>Add a ${storeKey === 'paintings' ? 'painting' : 'carving'}</small><small class="admin-add-sub">Take one photo, straight on, in daylight</small>`;
    const label = empty.querySelector('small');
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      const piece = drafts[storeKey];
      const say = (text) => { label.textContent = text; };
      const notes = [];
      empty.classList.add('is-uploading');
      try {
        if (storeKey === 'paintings') {
          const products = (cfg && cfg.prints && Array.isArray(cfg.prints.products)) ? cfg.prints.products : [];
          say('Opening the photo…');
          const result = await printPrep({ file, sizeText: piece.size, products });
          if (!result || !result.blob) {
            empty.classList.remove('is-uploading');
            say(`Add a painting`);
            return;
          }
          say('Saving the listing photo…');
          if (result.sizeText && !String(piece.size || '').trim()) piece.size = result.sizeText;
          piece.url = await uploadFile(result.blob, storeKey);
          piece.printCrops = result.crops || {};
          try {
            await uploadMaster(piece, result.blob, { w: result.width, h: result.height }, (pct) => say(`Saving the print file… ${Math.round(pct)}%`));
          } catch (err) {
            notes.push(`The print file didn’t upload (${(err && err.message) || 'unknown error'}); add it later under Prints & downloads.`);
          }
        } else {
          say('Uploading…');
          piece.url = await uploadFile(file, storeKey);
        }
        say('The writing assistant is drafting the description…');
        try {
          const data = await grokDraft(piece, storeKey);
          if (data.title && !piece.title.trim()) piece.title = data.title;
          if (data.story && !piece.story.trim()) piece.story = data.story;
          if (data.alt && !piece.alt.trim()) piece.alt = data.alt;
        } catch (err) {
          notes.push(`No description yet: ${(err && err.message) || 'the writing assistant didn’t answer'}`);
        }
        state[storeKey].unshift({ ...piece }); // newest first, as the site shows it
        drafts[storeKey] = blankPiece();
        justAdded = { id: piece.id, notes };
        renderStore(storeKey);
        renderInventory();
      } catch (err) {
        empty.classList.remove('is-uploading');
        say((err && err.message) || 'Failed — try again');
        empty.title = (err && err.message) || '';
      }
    });
    empty.appendChild(input);
    slot.appendChild(empty);
    card.appendChild(slot);

    card.appendChild(pieceFields(drafts[storeKey], storeKey));
    return card;
  }

  /* ---------------- Current projects (hero slideshow) editor ------------- */
  // Each slide is { id, url, alt, tag, title, blurb, ctaLabel, ctaUrl }. Same
  // card + draft pattern as the store editors, plus ↑ ↓ to reorder.
  function blankProject() {
    return { id: newId(), url: '', alt: '', tag: '', title: '', blurb: '', ctaLabel: '', ctaUrl: '' };
  }
  let projectDraft = blankProject();

  function projectFields(target) {
    const fields = document.createElement('div');
    fields.className = 'admin-painting-fields';
    fields.innerHTML = `
      <label>Tag <span class="admin-hint">(short status above the title)</span>
        <input type="text" data-k="tag" maxlength="60" placeholder="e.g. In progress · Now open · Coming soon" />
      </label>
      <label>Title
        <input type="text" data-k="title" maxlength="140" placeholder="e.g. Commission for the town library" />
      </label>
      <label>About it <span class="admin-hint">(a sentence or two)</span>
        <textarea data-k="blurb" rows="3" maxlength="400" placeholder="What it is, where it's headed, and how people can be part of it."></textarea>
      </label>
      <label>Button text <span class="admin-hint">(optional — defaults to "Get involved")</span>
        <input type="text" data-k="ctaLabel" maxlength="60" placeholder="e.g. Sponsor this piece · Follow the build" />
      </label>
      <label>Button link <span class="admin-hint">(optional — blank opens your inquiry form)</span>
        <input type="text" data-k="ctaUrl" maxlength="500" placeholder="https://… or #signup" />
      </label>
      <label>Image alt / SEO text <span class="admin-hint">(optional — describes the photo)</span>
        <input type="text" data-k="alt" maxlength="300" placeholder="e.g. Half-carved cottonwood bison on the studio bench" />
      </label>
    `;
    fields.querySelectorAll('[data-k]').forEach((input) => {
      const key = input.dataset.k;
      input.value = target[key] || '';
      const write = () => { target[key] = input.value; };
      input.addEventListener('input', write);
      input.addEventListener('change', write);
    });
    return fields;
  }

  function renderProjects() {
    const meta = cfg.projects || { max: 8, label: 'Project' };
    const max = Number(meta.max) || 8;
    const container = document.getElementById('projects-editor');
    if (!container) return;
    container.innerHTML = '';

    state.projects.forEach((project, index) => {
      const card = document.createElement('div');
      card.className = 'admin-painting-card';

      const slot = document.createElement('div');
      slot.className = 'admin-photo-slot admin-painting-photo';
      const img = document.createElement('img');
      img.src = project.url;
      img.alt = project.title || `${meta.label || 'Project'} ${index + 1}`;
      slot.appendChild(img);

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'admin-photo-remove';
      removeBtn.setAttribute('aria-label', 'Remove slide');
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', () => {
        state.projects.splice(index, 1);
        renderProjects();
      });
      slot.appendChild(removeBtn);

      const order = document.createElement('div');
      order.className = 'admin-order';
      const move = (delta, label, glyph) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'admin-order-btn';
        b.setAttribute('aria-label', label);
        b.textContent = glyph;
        const to = index + delta;
        b.disabled = to < 0 || to >= state.projects.length;
        b.addEventListener('click', () => {
          const [item] = state.projects.splice(index, 1);
          state.projects.splice(to, 0, item);
          renderProjects();
        });
        return b;
      };
      const pos = document.createElement('span');
      pos.className = 'admin-order-pos';
      pos.textContent = `Slide ${index + 1}`;
      order.appendChild(pos);
      order.appendChild(move(-1, 'Move slide earlier', '↑'));
      order.appendChild(move(1, 'Move slide later', '↓'));
      slot.appendChild(order);

      card.appendChild(slot);
      card.appendChild(projectFields(project));
      container.appendChild(card);
    });

    if (state.projects.length < max) {
      const card = document.createElement('div');
      card.className = 'admin-painting-card admin-painting-draft';
      const slot = document.createElement('div');
      slot.className = 'admin-photo-slot admin-painting-photo';
      const empty = document.createElement('label');
      empty.className = 'admin-photo-empty';
      empty.innerHTML = `<span class="plus">+</span><small>Add Slide Photo</small>`;
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        empty.classList.add('is-uploading');
        empty.querySelector('small').textContent = 'Uploading…';
        try {
          // Full-screen slides get a larger size than gallery photos so they
          // stay sharp on big monitors.
          const url = await uploadFile(file, 'projects', 2400, 0.8);
          projectDraft.url = url;
          state.projects.push({ ...projectDraft });
          projectDraft = blankProject();
          renderProjects();
        } catch (err) {
          empty.classList.remove('is-uploading');
          empty.querySelector('small').textContent = (err && err.message) || 'Failed — try again';
          empty.title = (err && err.message) || '';
        }
      });
      empty.appendChild(input);
      slot.appendChild(empty);
      card.appendChild(slot);
      card.appendChild(projectFields(projectDraft));
      container.appendChild(card);
    }
  }

  /* ---------------- Gift certificates: look up + redeem ------------------- */
  // Talks to /api/gift, which reads and writes the certificate's record on
  // its Stripe payment. Nothing here touches the public manifest.
  function initGiftTool() {
    const form = document.getElementById('gift-lookup-form');
    const out = document.getElementById('gift-result');
    if (!form || form.dataset.wired) return;
    form.dataset.wired = '1';
    const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const usd = (c) => `$${(Number(c || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: Number(c) % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

    async function call(payload) {
      const res = await fetch('/api/gift', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
      return data;
    }

    let pendingRedeem = null;
    function show(cert, notice, problem) {
      const warn = [];
      if (cert.status !== 'succeeded') warn.push('Payment has not completed yet.');
      if (cert.refundedCents) warn.push(`${usd(cert.refundedCents)} was refunded.`);
      if (cert.disputed) warn.push('This payment is DISPUTED — do not redeem until it is resolved.');
      if (problem) warn.push(problem);
      const canRedeem = cert.status === 'succeeded' && !cert.disputed && cert.balanceCents > 0;
      const bought = new Date(cert.purchasedAt * 1000).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
      out.innerHTML = `
        <div class="admin-gift-card">
          <p class="admin-gift-code">${esc(cert.code)}</p>
          <div class="admin-gift-figures">
            <div><span>Value</span><strong>${usd(cert.amountCents)}</strong></div>
            <div><span>Used</span><strong>${usd(cert.redeemedCents)}</strong></div>
            <div><span>Remaining</span><strong class="admin-gift-balance">${usd(cert.balanceCents)}</strong></div>
          </div>
          <p class="admin-gift-meta">Bought ${esc(bought)}${cert.buyerEmail ? ` by ${esc(cert.buyerEmail)}` : ''}${cert.to ? ` · For ${esc(cert.to)}` : ''}${cert.from ? ` · From ${esc(cert.from)}` : ''}</p>
          ${warn.length ? `<p class="admin-gift-warn">${warn.map(esc).join(' ')}</p>` : ''}
          ${cert.log ? `<p class="admin-gift-log"><strong>History:</strong> ${esc(cert.log)}</p>` : ''}
          ${notice ? `<p class="admin-gift-ok">${esc(notice)}</p>` : ''}
          ${canRedeem ? `
          <form class="admin-gift-redeem" id="gift-redeem-form">
            <label>Amount to use
              <span class="admin-price-input"><span class="admin-price-prefix" aria-hidden="true">$</span>
              <input type="text" inputmode="decimal" id="gift-redeem-amount" value="${(cert.balanceCents / 100).toFixed(cert.balanceCents % 100 ? 2 : 0)}" /></span>
            </label>
            <label>Note <span class="admin-hint">(optional — e.g. which piece)</span>
              <input type="text" id="gift-redeem-note" maxlength="60" placeholder="e.g. Blue heron print" />
            </label>
            <button type="submit" class="btn btn-primary">Record as used</button>
          </form>` : ''}
        </div>`;
      const redeemForm = document.getElementById('gift-redeem-form');
      if (redeemForm) {
        redeemForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          const amount = document.getElementById('gift-redeem-amount').value;
          const note = document.getElementById('gift-redeem-note').value;
          if (!window.confirm(`Record $${amount} as used from ${cert.code}?`)) return;
          // One id per redemption: pressing again after an error (a dropped
          // connection) re-sends the SAME id, so the server records it once.
          const key = `${cert.code}|${amount}|${note}`;
          if (!pendingRedeem || pendingRedeem.key !== key) {
            pendingRedeem = { key, id: (window.crypto && window.crypto.randomUUID) ? window.crypto.randomUUID() : `r${Date.now()}${Math.random().toString(36).slice(2)}` };
          }
          try {
            const updated = await call({ action: 'redeem', code: cert.code, amount, note, requestId: pendingRedeem.id });
            pendingRedeem = null;
            show(updated, updated.duplicate ? `Already recorded. ${usd(updated.balanceCents)} remains.` : `Recorded. ${usd(updated.balanceCents)} remains.`);
          } catch (err) {
            show(cert, '', err.message);
          }
        });
      }
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const code = document.getElementById('gift-code-input').value;
      out.innerHTML = '<p class="admin-gift-meta">Looking up…</p>';
      try {
        show(await call({ action: 'lookup', code }));
      } catch (err) {
        out.innerHTML = `<p class="admin-gift-warn">${esc(err.message)}</p>`;
      }
    });
  }

  /* ---------------- Collaborator editor ---------------- */
  function initCollabEditor() {
    document.getElementById('collab-headline-input').value = state.collaborator.headline;
    document.getElementById('collab-bio-input').value = state.collaborator.bio;
    renderCollabPhoto();

    document.getElementById('collab-headline-input').addEventListener('input', (e) => {
      state.collaborator.headline = e.target.value;
    });
    document.getElementById('collab-bio-input').addEventListener('input', (e) => {
      state.collaborator.bio = e.target.value;
    });
  }

  // Generic single-photo-slot editor, shared by the bio photo and the
  // collaborator photo — both are "one optional image" fields rather than
  // galleries. `getPhoto`/`setPhoto` read and write the relevant state slice.
  function renderSinglePhoto(slotId, altText, folder, getPhoto, setPhoto) {
    const slot = document.getElementById(slotId);
    slot.innerHTML = '';
    const rerender = () => renderSinglePhoto(slotId, altText, folder, getPhoto, setPhoto);

    const photo = getPhoto();
    if (photo) {
      const img = document.createElement('img');
      img.src = photo;
      img.alt = altText;
      slot.appendChild(img);

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'admin-photo-remove';
      removeBtn.setAttribute('aria-label', 'Remove photo');
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', () => {
        setPhoto('');
        rerender();
      });
      slot.appendChild(removeBtn);
    } else {
      const empty = document.createElement('label');
      empty.className = 'admin-photo-empty';
      empty.innerHTML = `<span class="plus">+</span><small>Upload Photo</small>`;
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        empty.classList.add('is-uploading');
        empty.querySelector('small').textContent = 'Uploading…';
        try {
          const url = await uploadFile(file, folder);
          setPhoto(url);
          rerender();
        } catch (err) {
          empty.classList.remove('is-uploading');
          empty.querySelector('small').textContent = (err && err.message) || 'Failed — try again';
          empty.title = (err && err.message) || '';
        }
      });
      empty.appendChild(input);
      slot.appendChild(empty);
    }
  }

  function renderCollabPhoto() {
    renderSinglePhoto(
      'collab-photo-slot', 'Collaborator photo', 'collaborator',
      () => state.collaborator.photo, (url) => { state.collaborator.photo = url; },
    );
  }

  function renderBioPhoto() {
    renderSinglePhoto(
      'bio-photo-slot', 'Artist bio photo', 'bio',
      () => state.bio.photo, (url) => { state.bio.photo = url; },
    );
  }

  /* ---------------- Save ---------------- */
  // The revision of the listings this page loaded. Sent with every save so
  // the server can refuse one that would overwrite something newer (a sale,
  // another device). null = the load failed, and saving is blocked, because
  // saving a page that loaded nothing would wipe the live site.
  let baseRev = null;
  let loadError = '';

  function showReload(status, message) {
    status.textContent = message + ' ';
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-secondary';
    b.textContent = 'Reload';
    b.addEventListener('click', () => location.reload());
    status.appendChild(b);
  }

  function initSave() {
    const btn = document.getElementById('save-btn');
    btn.addEventListener('click', async () => {
      const status = document.getElementById('save-status');
      if (baseRev === null) {
        showReload(status, `Not saved: ${loadError || 'your listings didn’t load'}, so saving now could wipe the live site.`);
        return;
      }
      status.textContent = 'Saving…';
      btn.disabled = true;
      try {
        const res = await fetch('/api/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ ...state, baseRev }),
        });
        const body = await res.json().catch(() => ({}));
        if (res.status === 409 && body.reload) { showReload(status, body.error); return; }
        if (!res.ok) {
          const message = [body.error, body.detail].filter(Boolean).join(': ') || `Save failed (${res.status})`;
          throw new Error(message);
        }
        if (Number.isInteger(body.rev)) baseRev = body.rev;
        status.textContent = 'Saved! It shows on the live site within about a minute (refresh the page if you don’t see it yet).';
        renderInventory();
      } catch (err) {
        status.textContent = `Save failed: ${(err && err.message) || 'unknown error'}`;
      } finally {
        btn.disabled = false;
      }
    });
  }

  /* ---------------- Load existing manifest ---------------- */
  async function loadManifest() {
    try {
      // Cache-busting query bypasses the edge cache so the admin always loads
      // the very latest saved manifest.
      const res = await fetch(`/api/gallery?t=${Date.now()}`, { cache: 'no-store', headers: authHeaders() });
      if (!res.ok) {
        loadError = `your listings didn’t load (${res.status})`;
        const status = document.getElementById('save-status');
        if (status) showReload(status, 'Your listings didn’t load, so saving is blocked until they do.');
        return;
      }
      const data = await res.json();
      // Every gallery the site defines (js/config.js), so a new one can't be
      // missing here: a gallery missing from state crashed the whole admin.
      new Set([...Object.keys(state.galleries), ...Object.keys(cfg.galleries || {})]).forEach((key) => {
        state.galleries[key] = Array.isArray(data.galleries?.[key]) ? data.galleries[key] : [];
      });
      state.background = Array.isArray(data.background) ? data.background : [];
      const loadPieces = (list) => (Array.isArray(list) ? list : []).map((p) => ({
        id: (p && p.id) || newId(),
        url: (p && p.url) || '',
        title: (p && p.title) || '',
        medium: (p && p.medium) || '',
        size: (p && p.size) || '',
        story: (p && p.story) || '',
        alt: (p && p.alt) || '',
        price: (p && p.price) || '',
        buyUrl: (p && p.buyUrl) || '',
        stripePriceId: (p && p.stripePriceId) || '',
        status: (p && p.status) || 'available',
        hasMaster: Boolean(p && p.hasMaster),
        masterW: (p && p.masterW) || 0,
        masterH: (p && p.masterH) || 0,
        prints: Array.isArray(p && p.prints) ? p.prints : [],
        download: Boolean(p && p.download),
        // Carried through so saving doesn't wipe the print-prep crops.
        printCrops: (p && p.printCrops && typeof p.printCrops === 'object') ? p.printCrops : {},
      })).filter((p) => p.url);
      state.paintings = loadPieces(data.paintings);
      state.sculptures = loadPieces(data.sculptures);
      state.projects = (Array.isArray(data.projects) ? data.projects : []).map((p) => ({
        id: (p && p.id) || newId(),
        url: (p && p.url) || '',
        alt: (p && p.alt) || '',
        tag: (p && p.tag) || '',
        title: (p && p.title) || '',
        blurb: (p && p.blurb) || '',
        ctaLabel: (p && p.ctaLabel) || '',
        ctaUrl: (p && p.ctaUrl) || '',
      })).filter((p) => p.url);
      if (data.collaborator) {
        state.collaborator = {
          photo: data.collaborator.photo || '',
          headline: data.collaborator.headline || '',
          bio: data.collaborator.bio || '',
        };
      }
      if (data.bio) {
        state.bio = { photo: data.bio.photo || '' };
      }
      state.windowHero = typeof data.windowHero === 'string' ? data.windowHero : '';
      baseRev = Number.isInteger(data.rev) ? data.rev : 0;
    } catch (err) {
      // Show an empty page, but block saving: see baseRev.
      loadError = 'your listings didn’t load';
    }
  }

  /* ---------------- Inventory & sales ---------------- */
  const money = (cents) => (cents == null ? '—' : `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  const dollars = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
  const priceNum = (p) => {
    const n = parseFloat(String(p == null ? '' : p).replace(/[^0-9.]/g, ''));
    return isFinite(n) && n > 0 ? n : 0;
  };
  const escHtml = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // On hand, from the pieces as loaded (and as last saved).
  function renderInventory() {
    if (isHelper()) return;
    const box = document.getElementById('inventory-summary');
    if (!box) return;
    const rows = [['Paintings', state.paintings], ['Carvings', state.sculptures]].map(([label, list]) => {
      const count = (s) => list.filter((p) => (p.status || 'available') === s);
      const avail = count('available');
      const noPrice = avail.filter((p) => !priceNum(p.price)).length;
      return `<tr><th scope="row">${label}</th><td>${avail.length}</td><td>${count('reserved').length}</td><td>${count('sold').length}</td><td>${dollars(avail.reduce((t, p) => t + priceNum(p.price), 0))}${noPrice ? ` <small>(${noPrice} with no price)</small>` : ''}</td></tr>`;
    });
    const all = [...state.paintings, ...state.sculptures].filter((p) => (p.status || 'available') === 'available');
    box.innerHTML = `<table class="admin-table"><thead><tr><th></th><th>Available</th><th>Reserved</th><th>Sold</th><th>Asking value of what's available</th></tr></thead><tbody>${rows.join('')}</tbody>
      <tfoot><tr><th scope="row">Total</th><td>${all.length}</td><td colspan="2"></td><td>${dollars(all.reduce((t, p) => t + priceNum(p.price), 0))}</td></tr></tfoot></table>`;
  }

  const KIND_LABEL = { original: 'Original', print: 'Print', download: 'Download', gift: 'Gift certificate', 'payment-link': 'Payment link', other: 'Other' };
  let finSales = [];
  let finYear = 0;

  function initFinance() {
    const select = document.getElementById('fin-year');
    const now = new Date().getFullYear();
    for (let y = now; y >= 2025; y -= 1) select.insertAdjacentHTML('beforeend', `<option value="${y}">${y}</option>`);
    const status = document.getElementById('fin-status');
    const csvBtn = document.getElementById('fin-csv');
    document.getElementById('fin-load').addEventListener('click', async () => {
      status.textContent = 'Reading Stripe…';
      document.getElementById('fin-result').innerHTML = '';
      csvBtn.hidden = true;
      try {
        const res = await fetch('/api/studio', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ action: 'finance', year: Number(select.value) }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `Failed (${res.status})`);
        finSales = data.sales || [];
        finYear = data.year;
        status.textContent = `${finSales.length} sale${finSales.length === 1 ? '' : 's'} in ${data.year}.${data.truncated ? ' Only the first 2,000 checkouts were read.' : ''}${data.unverified && data.unverified.length ? ` Not counted: ${data.unverified.length} untagged payment${data.unverified.length === 1 ? '' : 's'} with no sign ${data.unverified.length === 1 ? 'it' : 'they'} came from this site (a Payment Link, or another site on the same Stripe account); check ${data.unverified.length === 1 ? 'it' : 'them'} in Stripe.` : ''}`;
        renderFinance();
        csvBtn.hidden = !finSales.length;
      } catch (err) {
        status.textContent = (err && err.message) || 'Couldn’t load sales.';
      }
    });
    csvBtn.addEventListener('click', downloadCsv);
  }

  function totals(list) {
    const t = { count: list.length, subtotal: 0, shipping: 0, tax: 0, total: 0, fee: 0, refunded: 0, net: 0, unknown: 0 };
    list.forEach((s) => {
      t.subtotal += s.subtotal; t.shipping += s.shipping; t.tax += s.tax; t.total += s.total; t.refunded += s.refunded;
      if (s.fee == null) t.unknown += 1; else { t.fee += s.fee; t.net += s.net; }
    });
    return t;
  }

  function renderFinance() {
    const out = document.getElementById('fin-result');
    if (!finSales.length) { out.innerHTML = '<p class="admin-section-help">No sales in this year yet.</p>'; return; }
    const yearT = totals(finSales);
    const gifts = finSales.filter((s) => s.kind === 'gift');
    const head = '<tr><th></th><th>Sales</th><th>Price</th><th>Shipping</th><th>Sales tax</th><th>Total paid</th><th>Stripe fees</th><th>Refunded</th><th>Deposited</th></tr>';
    const row = (label, t) => `<tr><th scope="row">${label}</th><td>${t.count}</td><td>${money(t.subtotal)}</td><td>${money(t.shipping)}</td><td>${money(t.tax)}</td><td>${money(t.total)}</td><td>${money(t.fee)}</td><td>${money(t.refunded)}</td><td>${money(t.net)}${t.unknown ? '*' : ''}</td></tr>`;
    const months = [];
    for (let m = 0; m < 12; m += 1) {
      const list = finSales.filter((s) => new Date(s.date).getMonth() === m);
      if (list.length) months.push(row(new Date(finYear, m, 1).toLocaleString('en-US', { month: 'long' }), totals(list)));
    }
    const kinds = Object.keys(KIND_LABEL).map((k) => {
      const list = finSales.filter((s) => s.kind === k);
      return list.length ? row(KIND_LABEL[k], totals(list)) : '';
    }).join('');
    const detail = finSales.slice().reverse().map((s) => `<tr${s.refunded || s.disputed ? ' class="is-flag"' : ''}><td>${new Date(s.date).toLocaleDateString('en-US')}</td><td class="l">${escHtml(KIND_LABEL[s.kind] || s.kind)}</td><td class="l">${escHtml(s.item)}${s.detail ? ` <small>${escHtml(s.detail)}</small>` : ''}</td><td class="l">${escHtml(s.buyer)}</td><td>${money(s.subtotal)}</td><td>${money(s.tax)}</td><td>${money(s.total)}</td><td>${money(s.fee)}</td><td>${money(s.net)}${s.disputed ? ' <small>disputed</small>' : ''}</td></tr>`).join('');
    out.innerHTML = `
      <div class="admin-fin-cards">
        <div><span>Sales (price)</span><strong>${money(yearT.subtotal)}</strong></div>
        <div><span>Sales tax collected (owed to the state)</span><strong>${money(yearT.tax)}</strong></div>
        <div><span>Stripe fees</span><strong>${money(yearT.fee)}</strong></div>
        <div><span>Deposited, after fees and refunds</span><strong>${money(yearT.net)}</strong></div>
      </div>
      ${gifts.length ? `<p class="admin-section-help">Gift certificates sold this year: ${money(totals(gifts).subtotal)}. That money is owed in art until it's redeemed, so it isn't earned yet.</p>` : ''}
      <h3>By month</h3><div class="admin-table-wrap"><table class="admin-table"><thead>${head}</thead><tbody>${months.join('')}</tbody><tfoot>${row(`All of ${finYear}`, yearT)}</tfoot></table></div>
      <h3>By kind</h3><div class="admin-table-wrap"><table class="admin-table"><thead>${head}</thead><tbody>${kinds}</tbody></table></div>
      <h3>Every sale</h3><div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Date</th><th>Kind</th><th>Item</th><th>Buyer</th><th>Price</th><th>Tax</th><th>Total</th><th>Fee</th><th>Deposited</th></tr></thead><tbody>${detail}</tbody></table></div>
      ${yearT.unknown ? '<p class="admin-section-help">* Stripe hadn’t finished settling some payments, so their fee isn’t known yet and they aren’t in the deposited total.</p>' : ''}`;
  }

  function downloadCsv() {
    const cell = (v) => {
      const s = String(v == null ? '' : v);
      // Quote everything; a leading = + - @ is neutralised so a spreadsheet
      // never runs a buyer's name as a formula.
      return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
    };
    const d = (c) => (c == null ? '' : (c / 100).toFixed(2));
    const lines = [['Date', 'Kind', 'Item', 'Detail', 'Buyer', 'Price', 'Shipping', 'Sales tax', 'Total paid', 'Stripe fee', 'Refunded', 'Deposited', 'Disputed', 'Stripe checkout id']]
      .concat(finSales.map((s) => [s.date.slice(0, 10), KIND_LABEL[s.kind] || s.kind, s.item, s.detail, s.buyer, d(s.subtotal), d(s.shipping), d(s.tax), d(s.total), d(s.fee), d(s.refunded), d(s.net), s.disputed ? 'yes' : '', s.id]))
      .map((r) => r.map(cell).join(','));
    const blob = new Blob([lines.join('\r\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${String((cfg.site && cfg.site.domain) || 'site').replace(/[^a-z0-9]+/gi, '-')}-sales-${finYear}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // Who signed in: the owner, or a helper (api/_helpers.js). A helper sees
  // only the screens for adding and editing work. The server enforces this
  // on every request; hiding screens here just keeps the page tidy.
  let role = { role: 'owner' };
  const isHelper = () => role.role === 'helper';
  const HELPER_SECTIONS = /^admin-(paintings|sculptures|projects|gallery-.+|background|bio|collaborator|blueprint)$/;
  function applyRole(info) {
    role = info && info.role === 'helper' ? info : { role: 'owner' };
    window.STUDIO_ROLE = role;
    document.documentElement.dataset.role = role.role;
    const all = document.getElementById('logout-all-btn');
    if (all) all.hidden = isHelper();
    if (!isHelper()) return;
    document.querySelectorAll('#admin-dashboard section.admin-section').forEach((sec) => {
      if (!HELPER_SECTIONS.test(sec.id)) sec.remove();
    });
    const header = document.querySelector('.admin-header');
    if (header && !header.querySelector('.admin-who')) {
      const who = document.createElement('p');
      who.className = 'admin-who';
      who.textContent = `Signed in as ${role.name}, a helper. You can add and edit work${role.prices ? ' and prices' : ''}; money, records and settings stay with the owner.`;
      header.appendChild(who);
    }
  }

  async function showDashboard(info) {
    applyRole(info);
    document.getElementById('admin-gate').hidden = true;
    const dashboard = document.getElementById('admin-dashboard');
    dashboard.hidden = false;
    await loadManifest();
    if (!isHelper()) initGiftTool();
    renderProjects();
    renderStore('sculptures');
    renderStore('paintings');
    renderBackground();
    buildGalleryEditors();
    renderBioPhoto();
    initCollabEditor();
    initSave();
    renderInventory();
    if (!isHelper()) initFinance();
  }

  /* ---------------- Sign-in ---------------- */
  // Password + the 6-digit code from the authenticator app (or a recovery
  // code). Before two-step sign-in is set up, the password alone opens only
  // the setup screen (js/admin-2fa.js).
  async function verify(body) {
    const res = await fetch('/api/verify', {
      method: 'POST',
      headers: window.studioAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  }

  async function enter(data) {
    if (data.role === 'enroll') {
      document.getElementById('admin-gate').hidden = true;
      if (window.StudioTwoFactor) window.StudioTwoFactor.start();
      return;
    }
    await showDashboard(data);
  }

  function initGate() {
    const form = document.getElementById('gate-form');
    const status = document.getElementById('gate-status');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const password = document.getElementById('gate-password').value;
      const code = document.getElementById('gate-code').value.trim();
      status.textContent = 'Checking…';
      store.clear();
      try {
        const { res, data } = await verify({ password, code });
        if (!res.ok) {
          status.textContent = data.error || 'That password or code isn’t right.';
          if (data.needCode) document.getElementById('gate-code').focus();
          return;
        }
        if (data.role === 'helper') store.set(HELPER_KEY, password);
        else if (data.token) store.set(SESSION_KEY, data.token);
        status.textContent = '';
        document.getElementById('gate-password').value = '';
        document.getElementById('gate-code').value = '';
        if (data.recoveryLeft !== undefined) {
          window.alert(`You used a recovery code. ${data.recoveryLeft} left. If you lost your phone, set up your app again: in Vercel add RESET_2FA = 1, Redeploy and sign in.`);
        }
        await enter(data);
      } catch {
        status.textContent = 'Couldn’t reach the site. Check your connection and try again.';
      }
    });

    document.getElementById('logout-btn').addEventListener('click', () => {
      store.clear();
      window.location.reload();
    });
    const everywhere = document.getElementById('logout-all-btn');
    if (everywhere) {
      everywhere.addEventListener('click', async () => {
        if (!window.confirm('Sign out on every phone and computer, including this one?')) return;
        await verify({ action: 'signout-everywhere' }).catch(() => null);
        store.clear();
        window.location.reload();
      });
    }
  }

  /* ---------------- Init ---------------- */
  document.addEventListener('DOMContentLoaded', async () => {
    initGate();
    try { sessionStorage.removeItem('cc_admin_password'); } catch (e) { /* the old way kept the password; never again */ }
    // A session (or helper key) already in this tab skips the sign-in form.
    if (store.get(SESSION_KEY) || store.get(HELPER_KEY)) {
      try {
        const { res, data } = await verify({ action: 'check' });
        if (res.ok) { await enter(data); return; }
      } catch {
        // fall through to the sign-in form
      }
      store.clear();
    }
  });
})();
