// Smooth outlines from a soft mask (marching squares, exact to a part of a dot), and fewer points along them.
/** The biggest outline where f >= level. f: w x h values. Points are in dots, the middle of the first dot is (0.5, 0.5). */
export function march(f, w, h, level) {
  const W = w + 2, at = (x, y) => x < 1 || y < 1 || x > w || y > h ? -1e9 : f[(y - 1) * w + x - 1] - level, next = new Map();
  // edges: 2 * i = from dot i to its right neighbour, 2 * i + 1 = from dot i down. Inside is always on the same hand.
  for (let y = 0; y <= h; y++) for (let x = 0; x <= w; x++) {
    const c = (at(x, y) >= 0) | (at(x + 1, y) >= 0) << 1 | (at(x + 1, y + 1) >= 0) << 2 | (at(x, y + 1) >= 0) << 3; if (!c || c === 15) continue;
    const i = y * W + x, T = 2 * i, R = 2 * (i + 1) + 1, B = 2 * (i + W), L = T + 1;
    for (const [a, b] of { 1: [[L, T]], 2: [[T, R]], 3: [[L, R]], 4: [[R, B]], 5: [[L, T], [R, B]], 6: [[T, B]], 7: [[L, B]], 8: [[B, L]], 9: [[B, T]], 10: [[T, R], [B, L]], 11: [[B, R]], 12: [[R, L]], 13: [[R, T]], 14: [[T, L]] }[c]) next.set(a, b);
  }
  const where = (e) => {
    const i = e >> 1, x = i % W, y = (i / W) | 0, down = e & 1, a = at(x, y), b = down ? at(x, y + 1) : at(x + 1, y), t = a < -1e8 || b < -1e8 ? 0.5 : a / (a - b);
    return [Math.max(0, Math.min(w, x - 0.5 + (down ? 0 : t))), Math.max(0, Math.min(h, y - 0.5 + (down ? t : 0)))];
  };
  let best = null, most = 0;
  while (next.size) {
    const start = next.keys().next().value, loop = []; let e = start;
    do { loop.push(where(e)); const n = next.get(e); next.delete(e); e = n; } while (e !== undefined && e !== start);
    const a = Math.abs(area(loop)); if (a > most) { most = a; best = loop; }
  }
  return best;
}
export const area = (p) => p.reduce((s, [x, y], i) => { const [u, v] = p[(i + 1) % p.length]; return s + x * v - u * y; }, 0) / 2;
/** Fewer points, never more than eps away from the full outline. */
export function simplify(p, eps, most = Infinity) {
  if (p.length < 4) return p;
  let far = 0, fd = 0; p.forEach((q, i) => { const d = Math.hypot(q[0] - p[0][0], q[1] - p[0][1]); if (d > fd) { fd = d; far = i; } });
  const ring = [...p, p[0]], keep = new Uint8Array(ring.length), todo = [[0, far], [far, p.length]]; keep[0] = keep[far] = keep[p.length] = 1;
  while (todo.length) {
    const [a, b] = todo.pop(), [ax, ay] = ring[a], [bx, by] = ring[b], n = Math.hypot(bx - ax, by - ay); let k = 0, e = eps;
    for (let i = a + 1; i < b; i++) { const d = n ? Math.abs((bx - ax) * (ay - ring[i][1]) - (ax - ring[i][0]) * (by - ay)) / n : Math.hypot(ring[i][0] - ax, ring[i][1] - ay); if (d > e) { e = d; k = i; } }
    if (k) { keep[k] = 1; todo.push([a, k], [k, b]); }
  }
  const out = p.filter((_, i) => keep[i]); return out.length > most ? simplify(p, eps * 1.5, most) : out;
}
/** Is the point inside the outline? */
export function inside([x, y], p) { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > y) !== (p[j][1] > y) && x < (p[j][0] - p[i][0]) * (y - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; }
/** How far a point is outside an outline (negative inside). kx stretches x first. */
export function outside([x, y], p, kx = 1) {
  let d = Infinity; x *= kx;
  p.forEach(([ax, ay], i) => { let [bx, by] = p[(i + 1) % p.length]; ax *= kx; bx *= kx; const l = (bx - ax) ** 2 + (by - ay) ** 2, t = l ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l)) : 0; d = Math.min(d, Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay))); });
  return inside([x, y], p.map(([a, b]) => [a * kx, b])) ? -d : d;
}

/** People and animals from YOLO11n-seg: [{ cls, conf, box, poly }] as parts of the picture. fit: how the picture was put in the square. */
export function decodeSeg(det, proto, n, fit, classes, sure) {
  const [, rows, N] = det.dims, D = det.data, [, K, mh, mw] = proto.dims, M = proto.data, C = rows - 4 - K, found = [], keep = [];
  for (let i = 0; i < N; i++) {
    let c = -1, s = sure; for (const k of classes) if (k < C && D[(4 + k) * N + i] >= s) { s = D[(4 + k) * N + i]; c = k; }
    if (c < 0) continue;
    const x = D[i], y = D[N + i], w = D[2 * N + i], h = D[3 * N + i]; found.push({ i, cls: c, conf: s, b: [x - w / 2, y - h / 2, x + w / 2, y + h / 2] });
  }
  const over = (a, b) => { const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]); return w > 0 && h > 0 ? w * h / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - w * h) : 0; };
  for (const f of found.sort((a, b) => b.conf - a.conf)) if (keep.length < 20 && keep.every((k) => k.cls !== f.cls || over(k.b, f.b) < 0.7)) keep.push(f);
  const s = n / mw, norm = ([x, y]) => [Math.max(0, Math.min(1, (x - fit.x) / fit.w)), Math.max(0, Math.min(1, (y - fit.y) / fit.h))];
  return keep.map(({ i, cls, conf, b }) => {
    const x0 = Math.max(0, Math.floor(b[0] / s)), y0 = Math.max(0, Math.floor(b[1] / s)), x1 = Math.min(mw, Math.ceil(b[2] / s)), y1 = Math.min(mh, Math.ceil(b[3] / s)), w = x1 - x0, h = y1 - y0; let poly = null;
    if (w > 1 && h > 1) {
      const v = new Float32Array(w * h);
      for (let k = 0; k < K; k++) { const q = D[(4 + C + k) * N + i]; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) v[y * w + x] += q * M[(k * mh + y0 + y) * mw + x0 + x]; }
      const o = march(v, w, h, 0); if (o && o.length > 5) poly = simplify(o.map(([x, y]) => norm([(x + x0) * s, (y + y0) * s])), 0.0005, cls === 0 ? 120 : 80);
    }
    return { cls, conf, box: [...norm([b[0], b[1]]), ...norm([b[2], b[3]])], poly };
  }).sort((p, q) => (q.box[2] - q.box[0]) * (q.box[3] - q.box[1]) - (p.box[2] - p.box[0]) * (p.box[3] - p.box[1]));
}
