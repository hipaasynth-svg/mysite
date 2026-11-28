// Geometry shared by the iPad print-prep editor (js/print-prep.js) and the
// server that builds Printful files (api/_prints.js). Pure functions, no DOM,
// so both sides compute crops the same way and node can test them.
//
// Coordinates: pixels of an image, origin top-left. A crop is stored as
// fractions of the master image ({ x, y, w, h }, each 0–1) so it survives the
// master being shown at any size.

// "16x20", '16" × 20"', "11 X 16 in" → [16, 20]. Anything else (a sculpture's
// three dimensions, free text, blank) → null.
export function parseSize(text) {
  const nums = String(text || '').match(/\d+(?:\.\d+)?/g);
  if (!nums || nums.length !== 2) return null;
  if (!/[x×]/i.test(String(text))) return null;
  const a = Number(nums[0]);
  const b = Number(nums[1]);
  return a > 0 && b > 0 ? [a, b] : null;
}

// "3:4" → 0.75 (short side over long side, so orientation never matters).
export function shortOverLong(aspect) {
  const [a, b] = String(aspect || '').split(':').map(Number);
  if (!(a > 0 && b > 0)) return null;
  return Math.min(a, b) / Math.max(a, b);
}

const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);

// Starting corners: the photo's edges pulled in a little, in the order
// top-left, top-right, bottom-right, bottom-left.
export function defaultCorners(w, h, inset = 0.06) {
  const dx = w * inset;
  const dy = h * inset;
  return [
    { x: dx, y: dy }, { x: w - dx, y: dy },
    { x: w - dx, y: h - dy }, { x: dx, y: h - dy },
  ];
}

// Size of the flattened painting, in pixels. The long side is what the photo
// actually captured (never invented); the shape comes from the painting's
// real dimensions when known ("16x20"), else from the corners as dragged.
// Capped at maxPixels because iPad Safari refuses bigger canvases.
export function flattenedSize(corners, sizeText, maxPixels = 16000000) {
  const [tl, tr, br, bl] = corners;
  const w = (dist(tl, tr) + dist(bl, br)) / 2;
  const h = (dist(tl, bl) + dist(tr, br)) / 2;
  const landscape = w >= h;
  const long = Math.max(w, h);
  const real = parseSize(sizeText);
  const ratio = real ? Math.min(...real) / Math.max(...real) : Math.min(w, h) / long;
  let L = long;
  let S = long * ratio;
  const area = L * S;
  if (area > maxPixels) {
    const k = Math.sqrt(maxPixels / area);
    L *= k;
    S *= k;
  }
  L = Math.max(1, Math.round(L));
  S = Math.max(1, Math.round(S));
  return landscape ? { w: L, h: S } : { w: S, h: L };
}

// The perspective transform taking output pixel (u, v) of a w×h rectangle to
// a point in the photo inside the quad `corners`. Returns 8 coefficients:
//   x = (a u + b v + c) / (g u + h v + 1),  y = (d u + e v + f) / (g u + h v + 1)
export function homography(corners, w, h) {
  const dst = [[0, 0], [w, 0], [w, h], [0, h]];
  const A = [];
  const B = [];
  for (let i = 0; i < 4; i += 1) {
    const [u, v] = dst[i];
    const { x, y } = corners[i];
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); B.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); B.push(y);
  }
  return solve(A, B);
}

// Gaussian elimination with partial pivoting, for the 8×8 system above.
function solve(A, B) {
  const n = B.length;
  const M = A.map((row, i) => [...row, B[i]]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < n; r += 1) if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    if (Math.abs(M[pivot][col]) < 1e-12) throw new Error('Those corners don’t make a usable shape. Spread them onto the painting’s four corners.');
    [M[col], M[pivot]] = [M[pivot], M[col]];
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const f = M[r][col] / M[col][col];
      if (f) for (let c = col; c <= n; c += 1) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

export function mapPoint(H, u, v) {
  const den = H[6] * u + H[7] * v + 1;
  return { x: (H[0] * u + H[1] * v + H[2]) / den, y: (H[3] * u + H[4] * v + H[5]) / den };
}

// True when the four corners make a sensible, non-twisted shape (convex, in
// clockwise order, not tiny), so the warp can't produce garbage.
export function cornersValid(corners, w, h) {
  if (!Array.isArray(corners) || corners.length !== 4) return false;
  let sign = 0;
  for (let i = 0; i < 4; i += 1) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    const c = corners[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-9) return false;
    const s = Math.sign(cross);
    if (sign && s !== sign) return false;
    sign = s;
  }
  if (sign < 0) return false; // must be clockwise on screen: TL, TR, BR, BL
  let area = 0;
  for (let i = 0; i < 4; i += 1) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    area += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area) / 2 >= 0.04 * w * h;
}

// Flatten: fill `out` (RGBA, ow×oh) by sampling `src` (RGBA, sw×sh) through
// the homography with bilinear filtering. `onRow` lets the browser yield.
export function warpRows(src, sw, sh, out, ow, oh, H, from = 0, to = oh) {
  for (let v = from; v < to; v += 1) {
    const vc = v + 0.5;
    let o = v * ow * 4;
    for (let u = 0; u < ow; u += 1, o += 4) {
      const uc = u + 0.5;
      const den = H[6] * uc + H[7] * vc + 1;
      let x = (H[0] * uc + H[1] * vc + H[2]) / den - 0.5;
      let y = (H[3] * uc + H[4] * vc + H[5]) / den - 0.5;
      if (x < 0) x = 0; else if (x > sw - 1) x = sw - 1;
      if (y < 0) y = 0; else if (y > sh - 1) y = sh - 1;
      const x0 = x | 0;
      const y0 = y | 0;
      const x1 = x0 + 1 < sw ? x0 + 1 : x0;
      const y1 = y0 + 1 < sh ? y0 + 1 : y0;
      const fx = x - x0;
      const fy = y - y0;
      const i00 = (y0 * sw + x0) * 4;
      const i10 = (y0 * sw + x1) * 4;
      const i01 = (y1 * sw + x0) * 4;
      const i11 = (y1 * sw + x1) * 4;
      for (let k = 0; k < 3; k += 1) {
        const top = src[i00 + k] + (src[i10 + k] - src[i00 + k]) * fx;
        const bot = src[i01 + k] + (src[i11 + k] - src[i01 + k]) * fx;
        out[o + k] = top + (bot - top) * fy;
      }
      out[o + 3] = 255;
    }
  }
}

// The largest crop of the given aspect ("3:4"), centred, oriented like the
// image (a landscape painting gets a landscape print). Fractions of the image.
export function centeredCrop(aspect, imgW, imgH) {
  const r = shortOverLong(aspect);
  if (!r || !(imgW > 0 && imgH > 0)) return { x: 0, y: 0, w: 1, h: 1 };
  const landscape = imgW >= imgH;
  const want = landscape ? 1 / r : r; // crop width / height in pixels
  let cw = imgW;
  let ch = cw / want;
  if (ch > imgH) { ch = imgH; cw = ch * want; }
  return { x: (imgW - cw) / 2 / imgW, y: (imgH - ch) / 2 / imgH, w: cw / imgW, h: ch / imgH };
}

// A stored crop, checked and clamped; null when it's unusable.
export function cleanCrop(c) {
  if (!c || typeof c !== 'object') return null;
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);
  let { x, y, w, h } = { x: n(c.x), y: n(c.y), w: n(c.w), h: n(c.h) };
  if ([x, y, w, h].some(Number.isNaN)) return null;
  if (!(w > 0.01 && h > 0.01 && w <= 1.0001 && h <= 1.0001)) return null;
  w = Math.min(w, 1);
  h = Math.min(h, 1);
  x = Math.min(Math.max(x, 0), 1 - w);
  y = Math.min(Math.max(y, 0), 1 - h);
  const r4 = (v) => Math.round(v * 10000) / 10000;
  return { x: r4(x), y: r4(y), w: r4(w), h: r4(h) };
}

// A crop in fractions → integer pixel rectangle inside a W×H image.
export function cropToPixels(crop, W, H) {
  const left = Math.max(0, Math.min(W - 1, Math.round(crop.x * W)));
  const top = Math.max(0, Math.min(H - 1, Math.round(crop.y * H)));
  const width = Math.max(1, Math.min(W - left, Math.round(crop.w * W)));
  const height = Math.max(1, Math.min(H - top, Math.round(crop.h * H)));
  return { left, top, width, height };
}

// The exact file Printful gets for a format: the format's shape, oriented like
// the crop, with a long side of at least minPx (150 dpi at that size). A crop
// with more detail than that keeps it, up to twice minPx.
export function printFileSize(product, cropW, cropH) {
  const r = shortOverLong(product.aspect) || Math.min(cropW, cropH) / Math.max(cropW, cropH);
  const minPx = product.minPx || 2400;
  const cropLong = Math.max(cropW, cropH);
  const long = Math.round(Math.min(Math.max(cropLong, minPx), minPx * 2));
  const short = Math.round(long * r);
  return cropW >= cropH ? { w: long, h: short } : { w: short, h: long };
}

// How much a crop gets enlarged for a format, and what that means in plain words.
export function enlargement(product, cropW, cropH) {
  const minPx = product.minPx || 2400;
  const factor = minPx / Math.max(cropW, cropH);
  if (factor <= 1) return { factor, level: 'ok', text: 'Sharp: no enlarging needed.' };
  const x = `×${factor.toFixed(1)}`;
  if (factor <= 1.5) return { factor, level: 'ok', text: `Enlarged ${x}. Looks sharp at normal viewing distance.` };
  if (factor <= 2) return { factor, level: 'soft', text: `Enlarged ${x}. A little soft up close; fine on a wall.` };
  return { factor, level: 'bad', text: `Enlarged ${x}. Will look soft. Use a closer photo or skip this size.` };
}
