// The steady picture work, with OpenCV as on the Mac: following a wound's outline from picture to picture, snapping it to the
// edge, measuring it (derma/wounds/detect.py, assess.py), and finding the screen's corner markers (derma/screen.py).
let cv = null, finder = null, before = null, quad = null, count = 0, sheet = null;
const TISSUES = ["granulation", "epithelial", "slough", "necrotic", "other"];
async function start({ markers }) {
  importScripts("../vendor/opencv/opencv.js"); cv = self.cv; if (cv instanceof Promise) cv = await cv; if (!cv.Mat) await new Promise((ok) => { cv.onRuntimeInitialized = ok; });
  if (markers) {
    const p = new cv.aruco_DetectorParameters(); p.cornerRefinementMethod = cv.CORNER_REFINE_SUBPIX?.value ?? cv.CORNER_REFINE_SUBPIX ?? 1; p.minMarkerPerimeterRate = 0.01;       // small markers on a TV across the room
    finder = new cv.aruco_ArucoDetector(cv.getPredefinedDictionary(cv.DICT_4X4_50?.value ?? cv.DICT_4X4_50), p, new cv.aruco_RefineParameters(10, 3, true));
  }
}
/** Runs f with a list that collects what must be freed. */
function using(f) { const bin = [], keep = (m) => { bin.push(m); return m; }; try { return f(keep); } finally { for (const m of bin) try { m.delete(); } catch { /* already gone */ } } }
const points = (k, p, type = cv.CV_32FC2) => k(cv.matFromArray(p.length, 1, type, p.flat()));
const pairs = (m) => { const d = m.depth() === cv.CV_32S ? m.data32S : m.data32F, o = []; for (let i = 0; i + 1 < d.length; i += 2) o.push([d[i], d[i + 1]]); return o; };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const area = (p) => Math.abs(p.reduce((s, [x, y], i) => { const [u, v] = p[(i + 1) % p.length]; return s + x * v - u * y; }, 0)) / 2;
function fill(k, w, h, poly) { const m = k(cv.Mat.zeros(h, w, cv.CV_8UC1)), v = k(new cv.MatVector()); v.push_back(points(k, poly.map(([x, y]) => [Math.trunc(x), Math.trunc(y)]), cv.CV_32SC2)); cv.fillPoly(m, v, new cv.Scalar(255)); return m; }

/* ---------- following the wound ---------- */
/** Corners inside the outline that are easy to find again (Shi-Tomasi): up to 100, at least 5 dots apart. */
function corners(gray, poly) {
  const d = gray.data, W = gray.cols, H = gray.rows, xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]), x0 = Math.max(2, Math.floor(Math.min(...xs))), x1 = Math.min(W - 3, Math.ceil(Math.max(...xs))), y0 = Math.max(2, Math.floor(Math.min(...ys))), y1 = Math.min(H - 3, Math.ceil(Math.max(...ys))), w = x1 - x0 + 1, h = y1 - y0 + 1; if (w < 8 || h < 8) return [];
  const step = Math.max(1, Math.floor(Math.sqrt(w * h / 60000))), list = []; let most = 0;
  const grad = (x, y) => { const i = y * W + x; return [d[i - W + 1] + 2 * d[i + 1] + d[i + W + 1] - d[i - W - 1] - 2 * d[i - 1] - d[i + W - 1], d[i + W - 1] + 2 * d[i + W] + d[i + W + 1] - d[i - W - 1] - 2 * d[i - W] - d[i - W + 1]]; };
  using((k) => {
    const m = fill(k, W, H, poly).data;
    for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) {
      if (!m[y * W + x]) continue; let a = 0, b = 0, c = 0; for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) { const [gx, gy] = grad(x + i, y + j); a += gx * gx; b += gx * gy; c += gy * gy; }
      const e = (a + c) / 2 - Math.sqrt(((a - c) / 2) ** 2 + b * b); if (e > most) most = e; list.push([e, x, y]);
    }
  });
  const out = []; for (const [e, x, y] of list.filter((q) => q[0] > 0.01 * most).sort((p, q) => q[0] - p[0])) { if (out.every((o) => (o[0] - x) ** 2 + (o[1] - y) ** 2 >= 25)) out.push([x, y]); if (out.length === 100) break; }
  return out;
}
/** Shift, turn and size change that takes points a to b, ignoring the ones that went wrong. */
function similarity(a, b) {
  const fit = (idx) => {
    let ax = 0, ay = 0, bx = 0, by = 0; for (const i of idx) { ax += a[i][0]; ay += a[i][1]; bx += b[i][0]; by += b[i][1]; } const n = idx.length; ax /= n; ay /= n; bx /= n; by /= n; let c = 0, s = 0, q = 0;
    for (const i of idx) { const u = a[i][0] - ax, v = a[i][1] - ay, p = b[i][0] - bx, r = b[i][1] - by; c += u * p + v * r; s += u * r - v * p; q += u * u + v * v; } if (q < 1e-9) return null; c /= q; s /= q;
    return ([x, y]) => [c * (x - ax) - s * (y - ay) + bx, s * (x - ax) + c * (y - ay) + by];
  };
  let best = []; const good = (f) => a.map((p, i) => i).filter((i) => dist(f(a[i]), b[i]) < 3);
  for (let t = 0; t < 80; t++) { const i = Math.floor(Math.random() * a.length), j = Math.floor(Math.random() * a.length), f = i !== j && fit([i, j]); if (!f) continue; const g = good(f); if (g.length > best.length) best = g; if (best.length > 0.95 * a.length) break; }
  return best.length >= 2 ? fit(best) : null;
}
function follow(gray, poly) {
  const p0 = before ? corners(before, poly) : []; if (p0.length < 6 || before.cols !== gray.cols || before.rows !== gray.rows) return poly;
  return using((k) => {
    const a = points(k, p0), b = k(new cv.Mat()), ok = k(new cv.Mat()), err = k(new cv.Mat()); cv.calcOpticalFlowPyrLK(before, gray, a, b, ok, err, new cv.Size(21, 21), 3);
    const to = pairs(b), idx = p0.map((_, i) => i).filter((i) => ok.data[i] === 1); if (idx.length < 6) return poly;
    const f = similarity(idx.map((i) => p0[i]), idx.map((i) => to[i])); return f ? poly.map(f) : poly;
  });
}
/** Snaps an outline to the wound's edge (GrabCut); keeps it when that goes wrong. */
function refine(rgb, poly) {
  try {
    return using((k) => {
      const W = rgb.cols, H = rgb.rows, xs = poly.map((p) => Math.trunc(p[0])), ys = poly.map((p) => Math.trunc(p[1])), x = Math.min(...xs), y = Math.min(...ys), bw = Math.max(...xs) - x + 1, bh = Math.max(...ys) - y + 1, pad = Math.trunc(Math.max(bw, bh) * 0.3) + 5;
      const x0 = Math.max(0, x - pad), y0 = Math.max(0, y - pad), x1 = Math.min(W, x + bw + pad), y1 = Math.min(H, y + bh + pad); if (y1 - y0 < 20 || x1 - x0 < 20) return poly;
      const roi = k(rgb.roi(new cv.Rect(x0, y0, x1 - x0, y1 - y0))), s = Math.min(1, 300 / Math.max(roi.rows, roi.cols)), small = k(new cv.Mat()); cv.resize(roi, small, new cv.Size(0, 0), s, s, cv.INTER_LINEAR);
      const local = poly.map(([a, b]) => [Math.trunc((a - x0) * s), Math.trunc((b - y0) * s)]), inside = fill(k, small.cols, small.rows, local), outer = k(new cv.Mat()), core = k(new cv.Mat());
      cv.dilate(inside, outer, k(cv.Mat.ones(25, 25, cv.CV_8U))); cv.erode(inside, core, k(cv.Mat.ones(9, 9, cv.CV_8U)));
      const m = k(new cv.Mat(small.rows, small.cols, cv.CV_8UC1)), d = m.data; let fg = 0, bg = 0;
      for (let i = 0; i < d.length; i++) { d[i] = core.data[i] ? cv.GC_FGD : inside.data[i] ? cv.GC_PR_FGD : outer.data[i] ? cv.GC_PR_BGD : cv.GC_BGD; if (inside.data[i]) fg++; else bg++; } if (!fg || !bg) return poly;
      cv.grabCut(small, m, new cv.Rect(0, 0, 1, 1), k(new cv.Mat()), k(new cv.Mat()), 3, cv.GC_INIT_WITH_MASK);
      for (let i = 0; i < d.length; i++) d[i] = d[i] === cv.GC_FGD || d[i] === cv.GC_PR_FGD ? 255 : 0;
      const all = k(new cv.MatVector()); cv.findContours(m, all, k(new cv.Mat()), cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE); let c = null, most = 0;
      for (let i = 0; i < all.size(); i++) { const q = k(all.get(i)), a = cv.contourArea(q); if (a > most) { most = a; c = q; } } if (!c) return poly;
      const ratio = most / Math.max(1, area(local)); if (!(ratio > 0.5 && ratio < 2)) return poly;                 // changed a lot: probably went wrong
      const o = k(new cv.Mat()); cv.approxPolyDP(c, o, 0.004 * cv.arcLength(c, true), true); return o.rows < 3 ? poly : pairs(o).map(([a, b]) => [a / s + x0, b / s + y0]);
    });
  } catch (e) { return poly; }
}

/* ---------- measuring ---------- */
const BINS = [[0.6, 2], [1, 3], [2, 4], [3, 5], [4, 6], [8, 7], [12, 8], [24, 9]];
function assess(rgb, poly, scale, exudate) {
  return using((k) => {
    const w = rgb.cols, h = rgb.rows, p = points(k, poly), r = cv.minAreaRect(p).size, out = { area_px: area(poly), perimeter_px: cv.arcLength(p, true), length_px: Math.max(r.width, r.height), width_px: Math.min(r.width, r.height) };
    if (scale) Object.assign(out, { area_cm2: out.area_px / scale ** 2, length_cm: out.length_px / scale, width_cm: out.width_px / scale });
    const m = fill(k, w, h, poly), n = Math.max(1, cv.countNonZero(m)), size = Math.max(3, Math.trunc(Math.sqrt(n) * 0.25)), grown = (s) => { const o = k(new cv.Mat()); cv.dilate(m, o, k(cv.Mat.ones(s, s, cv.CV_8U))); return o.data; };
    const hsv = k(new cv.Mat()), lab = k(new cv.Mat()), t = Object.fromEntries(TISSUES.map((x) => [x, 0])); cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV); cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);
    const r1 = grown(size), r2 = grown(size * 2), r4 = grown(size * 4), M = m.data, H = hsv.data, L = lab.data; let near = 0, nn = 0, far = 0, nf = 0;
    for (let i = 0; i < M.length; i++) {
      if (M[i]) { const a = H[3 * i], s = H[3 * i + 1], v = H[3 * i + 2], red = a <= 10 || a >= 165; t[v < 60 ? "necrotic" : a >= 18 && a <= 35 && s >= 90 && v >= 100 ? "slough" : red && s >= 90 ? "granulation" : red && s >= 25 && v >= 150 ? "epithelial" : "other"] += 1 / n; }
      else if (r1[i]) { near += L[3 * i + 1]; nn++; } if (r4[i] && !r2[i]) { far += L[3 * i + 1]; nf++; }
    }
    out.tissue = t; out.erythema_index = nn && nf ? near / nn - far / nf : 0; out.periwound_erythema = out.erythema_index > 8;
    if (scale) {
      const lw = out.length_cm * out.width_cm, a = lw <= 0 ? 0 : lw < 0.3 ? 1 : (BINS.find(([u]) => lw <= u + 1e-9) || [0, 10])[1], e = { light: 1, moderate: 2, heavy: 3 }[exudate] || 0, s = !a ? 0 : t.necrotic >= 0.05 ? 4 : t.slough >= 0.1 ? 3 : t.granulation >= 0.1 ? 2 : 1;
      out.push = { area: a, exudate: e, tissue: s, total: a + e + s };
    }
    return out;
  });
}

/* ---------- finding this screen by its corner markers ---------- */
function screen(gray, layout) {
  return using((k) => {
    const W = gray.cols, H = gray.rows, all = k(new cv.MatVector()), ids = k(new cv.Mat()), no = k(new cv.MatVector()); finder.detectMarkers(gray, all, ids, no); const best = {};
    for (let i = 0; i < ids.data32S.length; i++) { const id = ids.data32S[i]; if (!layout[id]) continue; const c = pairs(k(all.get(i))); if (!best[id] || area(c) > area(best[id])) best[id] = c; }           // the biggest: not the copy inside the copy
    const found = Object.keys(best).map(Number); if (!found.length) return null; const src = [], dst = [];
    for (const i of found) { const [x, y, w, h] = layout[i]; src.push([x, y], [x + w, y], [x + w, y + h], [x, y + h]); dst.push(...best[i]); }
    const m = k(cv.findHomography(points(k, src), points(k, dst), found.length > 1 ? cv.RANSAC : 0, 4)); if (m.empty()) return null;
    const page = [[-0.012, -0.012], [1.012, -0.012], [1.012, 1.012], [-0.012, 1.012]], a = m.data64F; let q = page.map(([x, y]) => { const z = a[6] * x + a[7] * y + a[8]; return [(a[0] * x + a[1] * y + a[2]) / z, (a[3] * x + a[4] * y + a[5]) / z]; });
    const big = Math.max(W, H); if (area(q) < 0.005 * W * H || q.flat().some((v) => !(v > -2 * big && v < 3 * big)) || !cv.isContourConvex(points(k, q))) return null;
    if (quad && Math.max(...q.flat().map((v, i) => Math.abs(v - quad.flat()[i]))) < 0.05 * big) q = q.map((p, i) => [(p[0] + quad[i][0]) / 2, (p[1] + quad[i][1]) / 2]); quad = q;       // steady, but quick to follow a moved camera
    const inv = k(cv.getPerspectiveTransform(points(k, q), points(k, page)));
    return { quad: q.map(([x, y]) => [x / W, y / H]), inv: [...inv.data64F], ids: found, module: found.reduce((s, i) => s + best[i].reduce((t, p, j) => t + dist(p, best[i][(j + 1) % 4]) / 4, 0), 0) / found.length / 6 };
  });
}

function read(img) { if (!sheet || sheet.width !== img.width || sheet.height !== img.height) sheet = new OffscreenCanvas(img.width, img.height); const g = sheet.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0); return cv.matFromImageData(g.getImageData(0, 0, img.width, img.height)); }
const jobs = {
  start,
  /** One picture: where is the screen, and where did the wound's outline go? fresh: a new outline, found in this picture. */
  look({ img, layout, wound, fresh }) {
    return using((k) => {
      const rgba = k(read(img)), gray = new cv.Mat(), out = {}; cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
      if (layout) out.screen = screen(gray, layout);
      if (wound) {
        let poly = fresh ? wound.poly : follow(gray, wound.poly); count = fresh ? 0 : count + 1;
        if (count % 15 === 0) { const rgb = k(new cv.Mat()); cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB); poly = refine(rgb, poly); out.assessment = assess(rgb, poly, wound.scale, wound.exudate); }
        out.poly = poly;
      }
      before?.delete(); before = gray; return out;
    });
  },
};
onmessage = async ({ data: { id, job, args } }) => { try { postMessage({ id, ok: await jobs[job](args) }); } catch (e) { postMessage({ id, error: typeof e === "number" ? `OpenCV ${e}` : String(e?.message || e) }); } finally { args.img?.close(); } };
