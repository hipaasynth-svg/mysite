// Print prep: turn an iPad photo of a painting into a clean, straight master
// image, then choose how each print size is cropped. Loaded on demand by
// /admin (js/admin.js). Everything happens in the browser; the result is
// uploaded with the existing hi-res scan upload, and the server cuts the exact
// Printful file from it when a print sells (api/_prints.js).
//
//   openPrintPrep({ file, sizeText, products })     → new photo: straighten + crop
//   openPrintPrep({ imageUrl, crops, products })    → adjust the crops only
// Resolves { blob?, width, height, crops } or null when cancelled.
import {
  defaultCorners, flattenedSize, homography, warpRows, cornersValid,
  centeredCrop, cleanCrop, enlargement, shortOverLong, parseSize,
} from './print-prep-math.js';

// iPad Safari refuses canvases much over 16.7 million pixels.
const MAX_CANVAS_PIXELS = 16000000;

const STYLE = `
.pp-overlay { position: fixed; inset: 0; z-index: 1000; background: #0d0c0b; color: #f3efe6; display: flex; flex-direction: column; font-family: Inter, system-ui, sans-serif; -webkit-user-select: none; user-select: none; }
.pp-head { display: flex; align-items: center; gap: 12px; padding: 10px 16px; border-bottom: 1px solid rgba(255,255,255,.1); }
.pp-head h2 { font-size: 1.05rem; margin: 0; flex: 1; font-weight: 600; }
.pp-head small { display: block; font-weight: 400; color: rgba(243,239,230,.7); font-size: .8rem; margin-top: 2px; }
.pp-stage { position: relative; flex: 1; min-height: 0; overflow: hidden; touch-action: none; }
.pp-stage img { position: absolute; display: block; max-width: none; pointer-events: none; }
.pp-layer { position: absolute; }
.pp-layer svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.pp-handle { position: absolute; width: 44px; height: 44px; margin: -22px 0 0 -22px; border-radius: 50%; touch-action: none; cursor: grab; }
.pp-handle::after { content: ""; position: absolute; left: 13px; top: 13px; width: 18px; height: 18px; border-radius: 50%; background: rgba(200,168,105,.35); border: 2px solid #c8a869; box-shadow: 0 0 0 1px rgba(0,0,0,.6); }
.pp-loupe { position: absolute; top: 12px; width: 132px; height: 132px; border-radius: 50%; border: 2px solid #c8a869; box-shadow: 0 4px 16px rgba(0,0,0,.6); display: none; pointer-events: none; background: #000; }
.pp-foot { padding: 10px 16px calc(10px + env(safe-area-inset-bottom)); border-top: 1px solid rgba(255,255,255,.1); display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; }
.pp-foot p { margin: 0; flex: 1 1 260px; font-size: .85rem; color: rgba(243,239,230,.8); line-height: 1.35; }
.pp-btn { font: inherit; font-size: .95rem; padding: 10px 16px; border-radius: 8px; border: 1px solid rgba(200,168,105,.6); background: transparent; color: #f3efe6; cursor: pointer; min-height: 44px; }
.pp-btn.primary { background: #c8a869; color: #0d0c0b; border-color: #c8a869; font-weight: 600; }
.pp-btn:disabled { opacity: .45; cursor: default; }
.pp-tabs { display: flex; gap: 6px; flex-wrap: wrap; padding: 8px 16px 0; }
.pp-tab { font: inherit; font-size: .85rem; padding: 8px 12px; border-radius: 999px; border: 1px solid rgba(255,255,255,.2); background: transparent; color: inherit; min-height: 40px; cursor: pointer; }
.pp-tab[aria-selected="true"] { background: rgba(200,168,105,.2); border-color: #c8a869; }
.pp-crop { position: absolute; border: 2px solid #c8a869; box-shadow: 0 0 0 9999px rgba(0,0,0,.6); touch-action: none; cursor: move; }
.pp-crop .pp-handle { cursor: nwse-resize; }
.pp-quality { font-size: .85rem; padding: 6px 16px 0; min-height: 1.4em; }
.pp-size { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; flex: 1 1 100%; font-size: .95rem; }
.pp-size select, .pp-size input { font: inherit; min-height: 44px; padding: 6px 10px; border-radius: 8px; border: 1px solid rgba(200,168,105,.6); background: #1d1a17; color: #f3efe6; }
.pp-size input { width: 9em; }
.pp-tabs-note { align-self: center; font-size: .8rem; color: rgba(243,239,230,.7); margin-right: 2px; }
.pp-tab-more { border-style: dashed; }
.pp-tab[hidden] { display: none; }
.pp-quality.soft { color: #e0c070; }
.pp-quality.bad { color: #ef8a6a; }
.pp-busy { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(13,12,11,.82); font-size: 1rem; text-align: center; padding: 24px; }
.pp-error { color: #ef8a6a; }
`;

function injectStyle() {
  if (document.getElementById('pp-style')) return;
  const el = document.createElement('style');
  el.id = 'pp-style';
  el.textContent = STYLE;
  document.head.appendChild(el);
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('This file couldn’t be opened as a photo. Try a JPG or PNG.'));
    img.src = src;
  });
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

// Fit an image of iw×ih inside the stage with a margin; returns its on-screen box.
function fitRect(stage, iw, ih, pad = 24) {
  const sw = stage.clientWidth - pad * 2;
  const sh = stage.clientHeight - pad * 2;
  const scale = Math.min(sw / iw, sh / ih);
  const w = iw * scale;
  const h = ih * scale;
  return { left: (stage.clientWidth - w) / 2, top: (stage.clientHeight - h) / 2, w, h, scale };
}

function place(el, r) {
  Object.assign(el.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.w}px`, height: `${r.h}px` });
}

// Common canvas and panel sizes, in inches. "Other size…" takes anything.
const PAINTING_SIZES = ['8x10', '9x12', '11x14', '11x16', '12x12', '12x16', '12x18', '16x16', '16x20', '18x24', '20x20', '20x24', '20x30', '24x24', '24x30', '24x36', '30x40', '36x48'];

// "16 x 20", '16"x20"', "16×20 in" → "16x20" (as typed: width then height).
function normalSize(text) {
  const m = parseSize(text);
  if (!m) return '';
  const fmt = (n) => String(Math.round(n * 100) / 100);
  return `${fmt(m[0])}x${fmt(m[1])}`;
}

export function openPrintPrep(opts) {
  injectStyle();
  return new Promise((resolve) => {
    const ui = document.createElement('div');
    ui.className = 'pp-overlay';
    ui.setAttribute('role', 'dialog');
    ui.setAttribute('aria-modal', 'true');
    document.body.appendChild(ui);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const urls = [];
    const cleanups = [];
    const finish = (result) => {
      cleanups.forEach((fn) => fn());
      urls.forEach((u) => URL.revokeObjectURL(u));
      document.body.style.overflow = prevOverflow;
      ui.remove();
      resolve(result);
    };
    const objectUrl = (blob) => { const u = URL.createObjectURL(blob); urls.push(u); return u; };
    // The painting's real size, chosen in step 1 ("16x20"), or '' for "use the photo".
    let chosenSize = normalSize(opts.sizeText) || '';
    const onResize = (fn) => {
      window.addEventListener('resize', fn);
      cleanups.push(() => window.removeEventListener('resize', fn));
    };

    function frame(title, sub) {
      ui.innerHTML = `
        <div class="pp-head"><h2>${title}<small>${sub}</small></h2><button type="button" class="pp-btn" data-act="cancel">Cancel</button></div>
        <div class="pp-tabs" hidden></div>
        <div class="pp-quality" hidden></div>
        <div class="pp-stage"></div>
        <div class="pp-foot"></div>`;
      ui.querySelector('[data-act="cancel"]').addEventListener('click', () => finish(null));
      return {
        stage: ui.querySelector('.pp-stage'),
        foot: ui.querySelector('.pp-foot'),
        tabs: ui.querySelector('.pp-tabs'),
        quality: ui.querySelector('.pp-quality'),
      };
    }

    function busy(stage, text) {
      let el = stage.querySelector('.pp-busy');
      if (!el) { el = document.createElement('div'); el.className = 'pp-busy'; stage.appendChild(el); }
      el.textContent = text;
      return el;
    }

    function fail(message) {
      const { stage, foot } = frame('Print prep', 'Something went wrong');
      busy(stage, message).classList.add('pp-error');
      foot.innerHTML = '<p></p><button type="button" class="pp-btn primary" data-act="close">Close</button>';
      foot.querySelector('[data-act="close"]').addEventListener('click', () => finish(null));
    }

    /* ---------- Step 1: corners ---------- */
    function cornersStep(img, file) {
      const W = img.naturalWidth;
      const H = img.naturalHeight;
      const { stage, foot } = frame('1. Line up the corners', 'Drag each dot onto a corner of the painted area, not the wall or easel.');
      stage.appendChild(img);
      const layer = document.createElement('div');
      layer.className = 'pp-layer';
      layer.innerHTML = '<svg><polygon fill="rgba(200,168,105,.12)" stroke="#c8a869" stroke-width="2"/></svg>';
      stage.appendChild(layer);
      const poly = layer.querySelector('polygon');
      const loupe = document.createElement('canvas');
      loupe.className = 'pp-loupe';
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      loupe.width = loupe.height = 132 * dpr;
      stage.appendChild(loupe);
      const lctx = loupe.getContext('2d');

      const corners = defaultCorners(W, H);
      let rect = null;
      const handles = corners.map((_, i) => {
        const h = document.createElement('div');
        h.className = 'pp-handle';
        h.setAttribute('aria-label', ['Top-left', 'Top-right', 'Bottom-right', 'Bottom-left'][i] + ' corner');
        layer.appendChild(h);
        return h;
      });
      const draw = () => {
        rect = fitRect(stage, W, H);
        place(img, rect);
        place(layer, rect);
        poly.setAttribute('points', corners.map((p) => `${p.x * rect.scale},${p.y * rect.scale}`).join(' '));
        corners.forEach((p, i) => { handles[i].style.left = `${p.x * rect.scale}px`; handles[i].style.top = `${p.y * rect.scale}px`; });
        nextBtn.disabled = !cornersValid(corners, W, H);
      };
      const showLoupe = (p) => {
        // Sits in the corner away from the finger, magnifying 4x around the dot.
        loupe.style.display = 'block';
        const leftHalf = p.x * rect.scale + rect.left < stage.clientWidth / 2;
        loupe.style.left = leftHalf ? '' : '12px';
        loupe.style.right = leftHalf ? '12px' : '';
        const span = 132 / (rect.scale * 4);
        lctx.fillStyle = '#000';
        lctx.fillRect(0, 0, loupe.width, loupe.height);
        lctx.imageSmoothingQuality = 'high';
        lctx.drawImage(img, p.x - span / 2, p.y - span / 2, span, span, 0, 0, loupe.width, loupe.height);
        const c = loupe.width / 2;
        lctx.strokeStyle = '#c8a869';
        lctx.lineWidth = 1.5 * dpr;
        lctx.beginPath();
        lctx.moveTo(c - 14 * dpr, c); lctx.lineTo(c + 14 * dpr, c);
        lctx.moveTo(c, c - 14 * dpr); lctx.lineTo(c, c + 14 * dpr);
        lctx.stroke();
      };
      handles.forEach((h, i) => {
        h.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          h.setPointerCapture(e.pointerId);
          // Relative drag: the dot moves with the finger without jumping under
          // it, so the finger never hides the exact corner.
          const start = { x: e.clientX, y: e.clientY, px: corners[i].x, py: corners[i].y };
          showLoupe(corners[i]);
          const move = (ev) => {
            corners[i] = {
              x: Math.min(W, Math.max(0, start.px + (ev.clientX - start.x) / rect.scale)),
              y: Math.min(H, Math.max(0, start.py + (ev.clientY - start.y) / rect.scale)),
            };
            draw();
            showLoupe(corners[i]);
          };
          const up = () => {
            loupe.style.display = 'none';
            h.removeEventListener('pointermove', move);
            h.removeEventListener('pointerup', up);
            h.removeEventListener('pointercancel', up);
          };
          h.addEventListener('pointermove', move);
          h.addEventListener('pointerup', up);
          h.addEventListener('pointercancel', up);
        });
      });

      foot.innerHTML = `
        <label class="pp-size">Painting size
          <select data-act="size">
            <option value="">Not sure: use the photo</option>
            ${PAINTING_SIZES.map((sz) => `<option value="${sz}">${sz.replace('x', ' × ')}</option>`).join('')}
            <option value="other">Other size…</option>
          </select>
          <input type="text" data-act="size-other" inputmode="decimal" placeholder="e.g. 20x30" maxlength="20" hidden />
        </label>
        <p>Best results: shoot straight on in daylight, no flash, with the painting filling most of the frame. Hold a dot to see a close-up.</p>
        <button type="button" class="pp-btn" data-act="flat">It’s already straight</button>
        <button type="button" class="pp-btn primary" data-act="next">Straighten</button>`;
      const sizeSel = foot.querySelector('[data-act="size"]');
      const sizeOther = foot.querySelector('[data-act="size-other"]');
      const given = normalSize(opts.sizeText);
      if (given && PAINTING_SIZES.includes(given)) sizeSel.value = given;
      else if (given) { sizeSel.value = 'other'; sizeOther.hidden = false; sizeOther.value = given; }
      const readSize = () => {
        chosenSize = sizeSel.value === 'other' ? (normalSize(sizeOther.value) || '') : sizeSel.value;
      };
      sizeSel.addEventListener('change', () => { sizeOther.hidden = sizeSel.value !== 'other'; if (!sizeOther.hidden) sizeOther.focus(); readSize(); });
      sizeOther.addEventListener('input', readSize);
      readSize();
      const nextBtn = foot.querySelector('[data-act="next"]');
      foot.querySelector('[data-act="flat"]').addEventListener('click', () => keepAsIs(img, file));
      nextBtn.addEventListener('click', () => flatten(img, corners, stage));
      onResize(draw);
      draw();
    }

    // A flat scan (or a photo already cropped to the painting): keep every
    // pixel. JPG/PNG goes up untouched; anything else (HEIC) is re-saved as JPG.
    async function keepAsIs(img, file) {
      const W = img.naturalWidth;
      const H = img.naturalHeight;
      if (file && ['image/jpeg', 'image/png'].includes(file.type)) {
        cropStep({ src: img.src, W, H, blob: file });
        return;
      }
      if (W * H > MAX_CANVAS_PIXELS) {
        fail('This file is too big to convert on this device. Save it as a JPG first, then add it again.');
        return;
      }
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      canvas.getContext('2d').drawImage(img, 0, 0);
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.92));
      canvas.width = canvas.height = 0;
      if (!blob) { fail('Couldn’t save the image on this device.'); return; }
      cropStep({ src: objectUrl(blob), W, H, blob });
    }

    async function flatten(img, corners, stage) {
      const W = img.naturalWidth;
      const H = img.naturalHeight;
      const out = flattenedSize(corners, chosenSize || opts.sizeText, MAX_CANVAS_PIXELS);
      const status = busy(stage, 'Straightening… 0%');
      ui.querySelectorAll('.pp-foot button').forEach((b) => { b.disabled = true; });
      await nextFrame();
      try {
        const H8 = homography(corners, out.w, out.h);
        const src = document.createElement('canvas');
        src.width = W;
        src.height = H;
        const sctx = src.getContext('2d', { willReadFrequently: true });
        sctx.drawImage(img, 0, 0);
        const srcData = sctx.getImageData(0, 0, W, H).data;
        src.width = src.height = 0; // hand the memory back before the next big buffer
        const dst = document.createElement('canvas');
        dst.width = out.w;
        dst.height = out.h;
        const dctx = dst.getContext('2d');
        const outImg = dctx.createImageData(out.w, out.h);
        const step = Math.max(16, Math.round(400000 / out.w));
        for (let row = 0; row < out.h; row += step) {
          warpRows(srcData, W, H, outImg.data, out.w, out.h, H8, row, Math.min(out.h, row + step));
          status.textContent = `Straightening… ${Math.round((row / out.h) * 100)}%`;
          await nextFrame();
        }
        dctx.putImageData(outImg, 0, 0);
        status.textContent = 'Saving…';
        await nextFrame();
        const blob = await new Promise((r) => dst.toBlob(r, 'image/jpeg', 0.92));
        dst.width = dst.height = 0;
        if (!blob) throw new Error('Couldn’t save the straightened image on this device.');
        cropStep({ src: objectUrl(blob), W: out.w, H: out.h, blob });
      } catch (err) {
        fail((err && err.message) || 'Straightening failed.');
      }
    }

    /* ---------- Step 2: crop per print size ---------- */
    async function cropStep({ src, W, H, blob }) {
      const products = (opts.products || []).filter((p) => p && p.id && shortOverLong(p.aspect));
      const crops = {};
      products.forEach((p) => {
        crops[p.id] = cleanCrop(opts.crops && opts.crops[p.id]) || centeredCrop(p.aspect, W, H);
      });
      const { stage, foot, tabs, quality } = frame(
        blob ? '2. Choose each print’s crop' : 'Adjust print crops',
        'Prints are a fixed shape, so a little of the painting may be trimmed. Drag the box to choose what stays.',
      );
      const img = await loadImage(src).catch(() => null);
      if (!img) { fail('Couldn’t show the image.'); return; }
      stage.appendChild(img);
      const layer = document.createElement('div');
      layer.className = 'pp-layer';
      stage.appendChild(layer);
      const box = document.createElement('div');
      box.className = 'pp-crop';
      layer.appendChild(box);
      const corners = ['nw', 'ne', 'se', 'sw'].map((k) => {
        const h = document.createElement('div');
        h.className = 'pp-handle';
        h.dataset.k = k;
        box.appendChild(h);
        return h;
      });
      let rect = null;
      let current = products[0] ? products[0].id : null;

      // Print sizes the same shape as the painting come first (nothing is
      // trimmed); the rest sit behind "More sizes".
      const shape = Math.min(W, H) / Math.max(W, H);
      const fits = (p) => Math.abs(shortOverLong(p.aspect) - shape) / shape <= 0.04;
      const matching = products.filter(fits);
      const others = products.filter((p) => !fits(p));
      if (matching.length) current = matching[0].id;
      tabs.hidden = products.length === 0;
      quality.hidden = products.length === 0;
      tabs.setAttribute('role', 'tablist');
      const addTab = (p, extra) => {
        const t = document.createElement('button');
        t.type = 'button';
        t.className = 'pp-tab' + (extra ? ' pp-tab-other' : '');
        t.setAttribute('role', 'tab');
        t.textContent = p.label.replace(/,\s*/, ' ');
        t.addEventListener('click', () => { current = p.id; draw(); });
        t.dataset.id = p.id;
        if (extra && matching.length) t.hidden = true;
        tabs.appendChild(t);
      };
      if (matching.length) {
        const note = document.createElement('span');
        note.className = 'pp-tabs-note';
        note.textContent = 'Same shape as the painting:';
        tabs.appendChild(note);
      }
      matching.forEach((p) => addTab(p, false));
      others.forEach((p) => addTab(p, true));
      if (matching.length && others.length) {
        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'pp-tab pp-tab-more';
        more.textContent = `More sizes (${others.length}, trims the edges)`;
        more.addEventListener('click', () => {
          tabs.querySelectorAll('.pp-tab-other').forEach((t) => { t.hidden = false; });
          more.remove();
        });
        tabs.appendChild(more);
      }

      const draw = () => {
        rect = fitRect(stage, W, H);
        place(img, rect);
        place(layer, rect);
        tabs.querySelectorAll('.pp-tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.id === current)));
        if (!current) { box.style.display = 'none'; return; }
        const c = crops[current];
        Object.assign(box.style, {
          display: 'block',
          left: `${c.x * rect.w}px`, top: `${c.y * rect.h}px`, width: `${c.w * rect.w}px`, height: `${c.h * rect.h}px`,
        });
        corners.forEach((h) => {
          h.style.left = h.dataset.k.includes('w') ? '0' : '100%';
          h.style.top = h.dataset.k.includes('n') ? '0' : '100%';
        });
        const product = products.find((p) => p.id === current);
        const e = enlargement(product, c.w * W, c.h * H);
        quality.className = `pp-quality ${e.level}`;
        quality.textContent = `${product.label}: ${e.text}`;
      };

      // Move the whole box.
      box.addEventListener('pointerdown', (e) => {
        if (e.target !== box || !current) return;
        e.preventDefault();
        box.setPointerCapture(e.pointerId);
        const c0 = { ...crops[current] };
        const sx = e.clientX;
        const sy = e.clientY;
        const move = (ev) => {
          const c = { ...c0 };
          c.x = Math.min(1 - c.w, Math.max(0, c0.x + (ev.clientX - sx) / rect.w));
          c.y = Math.min(1 - c.h, Math.max(0, c0.y + (ev.clientY - sy) / rect.h));
          crops[current] = c;
          draw();
        };
        const up = () => { box.removeEventListener('pointermove', move); box.removeEventListener('pointerup', up); box.removeEventListener('pointercancel', up); };
        box.addEventListener('pointermove', move);
        box.addEventListener('pointerup', up);
        box.addEventListener('pointercancel', up);
      });

      // Resize from a corner, keeping the print's shape; the opposite corner stays put.
      corners.forEach((h) => {
        h.addEventListener('pointerdown', (e) => {
          if (!current) return;
          e.preventDefault();
          e.stopPropagation();
          h.setPointerCapture(e.pointerId);
          const k = h.dataset.k;
          const c0 = { ...crops[current] };
          const ratio = (c0.w * W) / (c0.h * H); // crop width/height in image pixels
          const ax = k.includes('w') ? c0.x + c0.w : c0.x; // anchor, fractions
          const ay = k.includes('n') ? c0.y + c0.h : c0.y;
          const move = (ev) => {
            const fx = (ev.clientX - stage.getBoundingClientRect().left - rect.left) / rect.w;
            const fy = (ev.clientY - stage.getBoundingClientRect().top - rect.top) / rect.h;
            // Width the finger asks for, limited by the image edge on each side.
            let wPx = Math.abs(fx - ax) * W;
            const hFromY = Math.abs(fy - ay) * H;
            wPx = Math.max(wPx, hFromY * ratio);
            const maxW = (k.includes('w') ? ax : 1 - ax) * W;
            const maxH = (k.includes('n') ? ay : 1 - ay) * H;
            wPx = Math.min(wPx, maxW, maxH * ratio);
            wPx = Math.max(wPx, 0.15 * Math.min(W, H * ratio)); // never smaller than 15% of the largest box
            const hPx = wPx / ratio;
            const c = { w: wPx / W, h: hPx / H, x: 0, y: 0 };
            c.x = k.includes('w') ? ax - c.w : ax;
            c.y = k.includes('n') ? ay - c.h : ay;
            crops[current] = cleanCrop(c) || crops[current];
            draw();
          };
          const up = () => { h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up); };
          h.addEventListener('pointermove', move);
          h.addEventListener('pointerup', up);
          h.addEventListener('pointercancel', up);
        });
      });

      foot.innerHTML = `
        <p>Check each size with the buttons above. The box always keeps that print’s shape.</p>
        <button type="button" class="pp-btn" data-act="reset">Center</button>
        <button type="button" class="pp-btn primary" data-act="done">${blob ? 'Use this photo' : 'Save crops'}</button>`;
      foot.querySelector('[data-act="reset"]').addEventListener('click', () => {
        if (!current) return;
        crops[current] = centeredCrop(products.find((p) => p.id === current).aspect, W, H);
        draw();
      });
      foot.querySelector('[data-act="done"]').addEventListener('click', () => {
        finish({ blob: blob || null, width: W, height: H, crops, sizeText: chosenSize || '' });
      });
      onResize(draw);
      draw();
    }

    /* ---------- Start ---------- */
    (async () => {
      try {
        if (opts.imageUrl) {
          const probe = await loadImage(opts.imageUrl);
          cropStep({ src: opts.imageUrl, W: probe.naturalWidth, H: probe.naturalHeight, blob: null });
          return;
        }
        const file = opts.file;
        const { stage } = frame('Print prep', 'Opening the photo…');
        busy(stage, 'Opening the photo…');
        const img = await loadImage(objectUrl(file));
        if (img.naturalWidth * img.naturalHeight > MAX_CANVAS_PIXELS) {
          // Too big to straighten in a browser: treat it as a finished scan.
          if (!['image/jpeg', 'image/png'].includes(file.type)) {
            fail('This file is too big to straighten on this device. Save it as a JPG first, then add it again.');
            return;
          }
          cropStep({ src: img.src, W: img.naturalWidth, H: img.naturalHeight, blob: file });
          return;
        }
        cornersStep(img, file);
      } catch (err) {
        fail((err && err.message) || 'Couldn’t open that file.');
      }
    })();
  });
}
