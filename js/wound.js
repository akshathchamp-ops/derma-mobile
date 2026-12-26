// Measuring a wound inside an outline: snapping to its edge, size, colours, redness, PUSH score, healing trend.
// Same rules as Derma for the computer (derma/wounds/assess.py and history.py). Pictures are ImageData, outlines [[x, y], ...] in pixels.

export const area = (p) => Math.abs(p.reduce((s, [x, y], i) => { const [u, v] = p[(i + 1) % p.length]; return s + x * v - u * y; }, 0)) / 2;

/** 1 inside the outline, 0 outside. */
export function mask(w, h, poly) {
  const m = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const xs = [];
    for (let i = 0; i < poly.length; i++) {
      const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length];
      if ((y1 <= y) !== (y2 <= y)) xs.push(x1 + (y - y1) / (y2 - y1) * (x2 - x1));
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) for (let x = Math.max(0, Math.ceil(xs[i])); x <= Math.min(w - 1, xs[i + 1]); x++) m[y * w + x] = 1;
  }
  return m;
}
const count = (m) => m.reduce((s, v) => s + v, 0);
/** Grow (or shrink, with r < 0) by a square of radius |r|. */
export function grow(m, w, h, r) {
  const want = r > 0 ? 1 : 0; r = Math.abs(Math.round(r));
  const pass = (src, n, len, step, jump) => {
    const out = new Uint8Array(src.length);
    for (let a = 0; a < n; a++) for (let b = 0, last = -1e9, next = -1; b < len; b++) {
      const at = (i) => src[a * jump + i * step];
      if (at(b) === want) last = b;
      if (next < b) { next = b; while (next < len && at(next) !== want) next++; if (next >= len) next = 1e9; }
      out[a * jump + b * step] = (b - last <= r || next - b <= r) ? want : 1 - want;
    }
    return out;
  };
  return pass(pass(m, h, w, 1, w), w, h, w, 1);
}

const lin = Float32Array.from({ length: 256 }, (_, i) => { const c = i / 255; return c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92; });
const f = (t) => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
export function lab(r, g, b) {
  const R = lin[r], G = lin[g], B = lin[b];
  const x = f((0.412453 * R + 0.35758 * G + 0.180423 * B) / 0.950456), y = f(0.212671 * R + 0.71516 * G + 0.072169 * B), z = f((0.019334 * R + 0.119193 * G + 0.950227 * B) / 1.088754);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

export const TISSUES = [["granulation", "Red (healing)", "#C2413B"], ["epithelial", "Pink (new skin)", "#E9A6B5"], ["slough", "Yellow (dead layer)", "#E3B341"], ["necrotic", "Black (dead)", "#2B2B2B"], ["other", "Other", "#A9A9A3"]];
export function tissueOf(r, g, b) {
  const v = Math.max(r, g, b), c = v - Math.min(r, g, b), s = v ? Math.round(255 * c / v) : 0;
  let h = 0; if (c) h = v === r ? 60 * (g - b) / c : v === g ? 120 + 60 * (b - r) / c : 240 + 60 * (r - g) / c;
  h = Math.round((h < 0 ? h + 360 : h) / 2) % 180;                 // 0..179, as in OpenCV
  if (v < 60) return "necrotic";
  if (h >= 18 && h <= 35 && s >= 90 && v >= 100) return "slough";
  if ((h <= 10 || h >= 165) && s >= 90) return "granulation";
  if ((h <= 10 || h >= 165) && s >= 25 && v >= 150) return "epithelial";
  return "other";
}

function hull(p) {
  p = [...p].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (q) => { const o = []; for (const c of q) { while (o.length > 1 && (o.at(-1)[0] - o.at(-2)[0]) * (c[1] - o.at(-2)[1]) - (o.at(-1)[1] - o.at(-2)[1]) * (c[0] - o.at(-2)[0]) <= 0) o.pop(); o.push(c); } o.pop(); return o; };
  return [...half(p), ...half([...p].reverse())];
}
/** Length and width of the smallest rectangle around the outline. */
export function lengthWidth(poly) {
  const H = hull(poly); let best = [Infinity, 0, 0];
  for (let i = 0; i < H.length; i++) {
    const [a, b] = [H[i], H[(i + 1) % H.length]], n = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ux = (b[0] - a[0]) / n, uy = (b[1] - a[1]) / n;
    const s = H.map(([x, y]) => x * ux + y * uy), t = H.map(([x, y]) => y * ux - x * uy);
    const w = Math.max(...s) - Math.min(...s), h = Math.max(...t) - Math.min(...t);
    if (w * h < best[0]) best = [w * h, w, h];
  }
  return [Math.max(best[1], best[2]), Math.min(best[1], best[2])];
}

const BINS = [[0.6, 2], [1, 3], [2, 4], [3, 5], [4, 6], [8, 7], [12, 8], [24, 9]];
export function push(l, w, fluid, t) {
  const lw = l * w, a = lw <= 0 ? 0 : lw < 0.3 ? 1 : (BINS.find(([u]) => lw <= u + 1e-9) || [0, 10])[1];
  const e = { none: 0, light: 1, moderate: 2, heavy: 3 }[fluid] || 0;
  const s = a === 0 ? 0 : t.necrotic >= 0.05 ? 4 : t.slough >= 0.1 ? 3 : t.granulation >= 0.1 ? 2 : 1;
  return { area: a, fluid: e, tissue: s, total: a + e + s };
}

/** Everything measured inside one outline. pxPerCm: null when the size is not known. */
export function assess(img, poly, pxPerCm = null, fluid = "none") {
  const { data, width: w, height: h } = img, m = mask(w, h, poly), n = Math.max(1, count(m));
  const tissue = Object.fromEntries(TISSUES.map(([k]) => [k, 0]));
  for (let i = 0; i < m.length; i++) if (m[i]) tissue[tissueOf(data[4 * i], data[4 * i + 1], data[4 * i + 2])] += 1 / n;
  const k = Math.max(3, Math.floor(Math.sqrt(n) * 0.25)), r1 = grow(m, w, h, k / 2), r2 = grow(m, w, h, k), r4 = grow(m, w, h, 2 * k);
  let near = 0, nn = 0, far = 0, nf = 0;
  for (let i = 0; i < m.length; i++) {
    const isNear = r1[i] && !m[i], isFar = r4[i] && !r2[i];
    if (!isNear && !isFar) continue;
    const a = lab(data[4 * i], data[4 * i + 1], data[4 * i + 2])[1];
    if (isNear) { near += a; nn++; } else { far += a; nf++; }
  }
  const redness = nn && nf ? near / nn - far / nf : 0, out = { tissue, redness, red: redness > 8 };
  if (pxPerCm) {
    const [l, wd] = lengthWidth(poly).map((v) => v / pxPerCm);
    Object.assign(out, { length: l, width: wd, area: area(poly) / pxPerCm ** 2 });
    out.push = push(l, wd, fluid, tissue);
  }
  return out;
}

function simplify(p, eps) {
  if (p.length < 3) return p;
  const [a, b] = [p[0], p.at(-1)], n = Math.hypot(b[0] - a[0], b[1] - a[1]); let k = 0, far = 0;
  for (let i = 1; i < p.length - 1; i++) {
    const e = n ? Math.abs((b[0] - a[0]) * (a[1] - p[i][1]) - (a[0] - p[i][0]) * (b[1] - a[1])) / n : Math.hypot(p[i][0] - a[0], p[i][1] - a[1]);
    if (e > far) { far = e; k = i; }
  }
  return far <= eps ? [a, b] : [...simplify(p.slice(0, k + 1), eps).slice(0, -1), ...simplify(p.slice(k), eps)];
}
/** Outline of the biggest patch in a mask. */
export function contour(m, w, h) {
  const seen = new Uint8Array(m.length); let best = [];
  for (let s = 0; s < m.length; s++) if (m[s] && !seen[s]) {
    const q = [s]; seen[s] = 1;
    for (let i = 0; i < q.length; i++) { const c = q[i], x = c % w; for (const t of [x > 0 ? c - 1 : -1, x < w - 1 ? c + 1 : -1, c - w, c + w]) if (t >= 0 && t < m.length && m[t] && !seen[t]) { seen[t] = 1; q.push(t); } }
    if (q.length > best.length) best = q;
  }
  if (best.length < 9) return null;
  const on = new Uint8Array(m.length); for (const i of best) on[i] = 1;
  const N = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]], at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && on[y * w + x];
  const first = Math.min(...[best.reduce((a, b) => a < b ? a : b)]), sx = first % w, sy = (first / w) | 0, out = []; let x = sx, y = sy, dir = 0;
  for (let i = 0; i < 8 * best.length; i++) {
    out.push([x, y]); let k = 0;
    for (; k < 8; k++) { const [dx, dy] = N[(dir + 6 + k) % 8]; if (at(x + dx, y + dy)) { x += dx; y += dy; dir = (dir + 6 + k) % 8; break; } }
    if (k === 8 || (x === sx && y === sy)) break;
  }
  return simplify(out, 0.8);
}

/** Snap a rough circle drawn with a finger to the wound's edge, by colour: the middle of the circle is wound,
 *  the skin around it is not. Returns null when no clear edge is found (then the drawn line is used).
 *  img should be small (a few hundred pixels wide): see app.js. */
export function snap(img, poly) {
  const { data, width: w, height: h } = img, drawn = mask(w, h, poly), total = count(drawn), r = Math.sqrt(total / Math.PI);
  if (r < 6) return null;
  const core = grow(drawn, w, h, -0.45 * r), room = grow(drawn, w, h, 0.15 * r), out1 = grow(drawn, w, h, 0.2 * r), out2 = grow(drawn, w, h, 0.7 * r);
  const L = new Float32Array(w * h * 3), fg = [], bg = [];
  for (let i = 0; i < w * h; i++) {
    if (!out2[i]) continue;
    const c = lab(data[4 * i], data[4 * i + 1], data[4 * i + 2]); c[0] *= 0.6; L.set(c, 3 * i);     // brightness counts less: shadows
    if (core[i]) fg.push(i); else if (!out1[i]) bg.push(i);
  }
  if (fg.length < 20 || bg.length < 20) return null;
  const at = (i) => L.subarray(3 * i, 3 * i + 3), d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const means = (idx, k = 4) => {                                     // k-means: the few main colours
    let c = Array.from({ length: k }, (_, j) => [...at(idx[Math.floor((j + 0.5) * idx.length / k)])]);
    for (let it = 0; it < 8; it++) {
      const s = c.map(() => [0, 0, 0, 0]);
      for (let n = 0; n < idx.length; n += Math.ceil(idx.length / 3000)) { const p = at(idx[n]); let b = 0; for (let j = 1; j < k; j++) if (d2(p, c[j]) < d2(p, c[b])) b = j; for (let q = 0; q < 3; q++) s[b][q] += p[q]; s[b][3]++; }
      c = s.map((v, j) => v[3] ? [v[0] / v[3], v[1] / v[3], v[2] / v[3]] : c[j]);
    }
    return c;
  };
  const B = means(bg), near = (p, c) => Math.min(...c.map((m) => d2(p, m)));
  const F = means(fg).filter((c) => near(c, B) > 64);                 // colours in the middle that are not just skin
  if (!F.length) return null;
  let score = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) if (room[i]) { const p = at(i), a = Math.sqrt(near(p, F)), b = Math.sqrt(near(p, B)); score[i] = (b - a) / (a + b + 1); } else score[i] = -1;
  const k = Math.max(1, Math.round(0.06 * r));                        // even out hair, shine and noise
  for (const [step, len, n, jump] of [[1, w, h, w], [w, h, w, 1]]) {
    const o = new Float32Array(w * h);
    for (let a = 0; a < n; a++) for (let b = 0; b < len; b++) { let s = 0, c = 0; for (let q = Math.max(0, b - k); q <= Math.min(len - 1, b + k); q++) { s += score[a * jump + q * step]; c++; } o[a * jump + b * step] = s / c; }
    score = o;
  }
  let m = Uint8Array.from(score, (v, i) => v > 0 && room[i] ? 1 : 0);
  m = grow(grow(m, w, h, k), w, h, -k); m = grow(grow(m, w, h, -k), w, h, k);      // close small holes, drop specks
  const c = contour(m, w, h), ratio = c ? area(c) / total : 0;
  return ratio > 0.2 && ratio < 1.4 ? c : null;
}

/** Healing of one spot: % change in area per week, a straight line through the checks (needs a day between them). */
export function trend(checks) {
  const p = checks.filter((c) => c.area).map((c) => [c.time / 6048e5, c.area]).sort((a, b) => a[0] - b[0]);
  if (p.length < 2 || p.at(-1)[0] - p[0][0] < 1 / 7) return null;
  const mt = p.reduce((s, q) => s + q[0], 0) / p.length, ma = p.reduce((s, q) => s + q[1], 0) / p.length;
  const slope = p.reduce((s, q) => s + (q[0] - mt) * (q[1] - ma), 0) / p.reduce((s, q) => s + (q[0] - mt) ** 2, 0), pct = 100 * slope / p[0][1];
  return { pct, status: pct <= -5 ? "Getting smaller" : pct >= 5 ? "Getting bigger" : "Not changing much" };
}
