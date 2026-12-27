// Reads the wound finder's answer (YOLO11 segmentation): boxes and outlines, 0..1 of the square picture.
import { contour } from "./wound.js";
export const SURE = 0.35;
/** det: 1 x (5 + masks) x boxes, proto: 1 x masks x h x w, n: picture size. The best three wounds. */
export function decode(det, proto, n, sure = SURE) {
  const [, rows, N] = det.dims, D = det.data, [, K, h, w] = proto.dims, P = proto.data, at = (r, i) => D[r * N + i], c = [], keep = [];
  for (let i = 0; i < N; i++) if (at(4, i) >= sure) c.push({ i, score: at(4, i), box: [at(0, i) - at(2, i) / 2, at(1, i) - at(3, i) / 2, at(0, i) + at(2, i) / 2, at(1, i) + at(3, i) / 2].map((v) => Math.max(0, Math.min(1, v / n))) });
  const area = (b) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]), over = (a, b) => { const s = area([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]); return s / (area(a) + area(b) - s); };
  for (const x of c.sort((a, b) => b.score - a.score)) if (keep.length < 3 && keep.every((k) => over(k.box, x.box) < 0.5)) keep.push(x);
  return keep.map(({ i, score, box }) => {
    const v = new Float32Array(w * h), S = 4, W = w * S, H = h * S, m = new Uint8Array(W * H);
    for (let k = 0; k < K && k + 5 < rows; k++) { const q = at(5 + k, i); for (let j = 0; j < v.length; j++) v[j] += q * P[k * w * h + j]; }
    for (let y = Math.floor(box[1] * H); y < Math.min(H, box[3] * H + 1); y++) for (let x = Math.floor(box[0] * W); x < Math.min(W, box[2] * W + 1); x++) {      // four times as fine, blended between the points
      const fx = Math.max(0, Math.min(w - 1, (x + 0.5) / S - 0.5)), fy = Math.max(0, Math.min(h - 1, (y + 0.5) / S - 0.5)), x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), a = fx - x0, b = fy - y0;
      if ((v[y0 * w + x0] * (1 - a) + v[y0 * w + x1] * a) * (1 - b) + (v[y1 * w + x0] * (1 - a) + v[y1 * w + x1] * a) * b > 0) m[y * W + x] = 1;
    }
    const p = contour(m, W, H); return p && p.length > 2 ? { score, box, poly: p.map(([x, y]) => [(x + 0.5) / W, (y + 0.5) / H]) } : null;
  }).filter(Boolean);
}
/** Wounds seen in the picture and again in its mirror image: a real one is there both times. */
export const both = (one, two) => one.flatMap((f) => {
  const g = two.find((t) => { const b = [1 - t.box[2], t.box[1], 1 - t.box[0], t.box[3]], w = Math.min(b[2], f.box[2]) - Math.max(b[0], f.box[0]), h = Math.min(b[3], f.box[3]) - Math.max(b[1], f.box[1]); return w > 0 && h > 0 && w * h > 0.4 * (f.box[2] - f.box[0]) * (f.box[3] - f.box[1]); });
  return g ? [{ poly: f.poly, box: f.box, score: Math.min(f.score, g.score) }] : [];
});
