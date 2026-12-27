// People, animals and their joints, bedsore or not, its stage, and the wound finder (ONNX Runtime): on the graphics chip
// when the browser allows it (WebGPU), else on the processor.
import * as ort from "../vendor/ort/ort.webgpu.min.mjs";
import { decode, both } from "../js/finder.js";
import { decodeSeg } from "./outline.js";
import { COCO, cap } from "./rules.js";
ort.env.wasm.wasmPaths = new URL("../vendor/ort/", import.meta.url).href; ort.env.logLevel = "error";
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, Math.floor(navigator.hardwareConcurrency / 2))) : 1;
let gpu = null; const nets = {}, canvas = new OffscreenCanvas(1, 1), g = canvas.getContext("2d", { willReadFrequently: true });
const url = (n) => new URL(`../models/${n}.onnx`, import.meta.url).href;
const plain = new Set(["animal"]);                                                                // on the processor: the joints model is 8 bit, faster there
async function open(name) {
  gpu ??= await navigator.gpu?.requestAdapter().then((a) => !!a && !(a.info?.isFallbackAdapter ?? a.isFallbackAdapter) && a.info?.architecture !== "swiftshader", () => false) ?? false;
  if (gpu && !plain.has(name)) try { return await ort.InferenceSession.create(url(name), { executionProviders: ["webgpu"] }); } catch (e) { console.warn(name, "without the graphics chip:", e.message); plain.add(name); }
  return ort.InferenceSession.create(url(name), { executionProviders: ["wasm"] });
}
const net = (n) => nets[n] ||= open(n).catch((e) => { delete nets[n]; throw e; });
const ZERO = [0, 0, 0], FULL = [255, 255, 255], MEAN = [123.675, 116.28, 103.53], STD = [58.395, 57.12, 57.375];
/** Part of the picture (the square around cx, cy) as n x n dots; outside the picture: pad. */
function square(img, cx, cy, side, n, pad = "#000") { canvas.width = canvas.height = n; g.fillStyle = pad; g.fillRect(0, 0, n, n); const k = n / side; g.imageSmoothingQuality = "high"; g.drawImage(img, (side / 2 - cx) * k, (side / 2 - cy) * k, img.width * k, img.height * k); return g.getImageData(0, 0, n, n); }
async function run(name, d, mean = ZERO, std = FULL) {
  const n = d.width, x = new Float32Array(3 * n * n), q = d.data; for (let c = 0; c < 3; c++) for (let i = 0, o = c * n * n; i < n * n; i++) x[o + i] = (q[4 * i + c] - mean[c]) / std[c];
  const go = async () => { const s = await net(name), t = new ort.Tensor("float32", x, [1, 3, n, n]); try { return await s.run({ [s.inputNames[0]]: t }); } finally { t.dispose(); } };
  try { return await go(); } catch (e) { if (!gpu || plain.has(name)) throw e; console.warn(name, "without the graphics chip:", e.message); plain.add(name); delete nets[name]; return go(); }        // the chip gave up
}
const list = (o) => Object.values(o), seg = (o) => [list(o).find((t) => t.dims.length === 3), list(o).find((t) => t.dims.length === 4)];
const flip = (d) => { const n = d.width, out = new ImageData(n, n), a = new Uint32Array(d.data.buffer), b = new Uint32Array(out.data.buffer); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) b[y * n + x] = a[y * n + n - 1 - x]; return out; };
const sore = async (d) => list(await run("sore", d))[0].data[1];
/** The square the bedsore models look at around an outline (in dots), kept inside the picture. */
function closeUp(img, poly) {
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]), x1 = Math.min(...xs), x2 = Math.max(...xs), y1 = Math.min(...ys), y2 = Math.max(...ys), { width: w, height: h } = img;
  const side = Math.min(2.2 * Math.max(x2 - x1, y2 - y1), Math.max(w, h)), fit = (c, n) => side >= n ? n / 2 : Math.max(side / 2, Math.min(n - side / 2, c)); return square(img, fit((x1 + x2) / 2, w), fit((y1 + y2) / 2, h), side, 224);
}
const jobs = {
  async start({ names }) { for (const n of names) await net(n); return gpu; },
  /** Everyone in view: people with outlines, animals with outlines and joints. */
  async see({ img, joints }) {
    const { width: w, height: h } = img, n = 640, side = Math.max(w, h), k = n / side, fit = { x: (n - w * k) / 2, y: (n - h * k) / 2, w: w * k, h: h * k };
    const all = decodeSeg(...seg(await run("people-animals", square(img, w / 2, h / 2, side, n, "#727272"))), n, fit, Object.keys(COCO).map(Number), 0.35);
    const out = { people: [], animals: [] };
    for (const { cls, conf, box, poly } of all) if (cls) out.animals.push({ species: COCO[cls], label: cap(COCO[cls]), confidence: conf, box, poly, joints: null }); else if (conf >= 0.4) out.people.push({ box, confidence: conf, poly });
    if (joints) for (const a of out.animals.filter((a) => a.species !== "bird").slice(0, 3)) {
      const [x1, y1, x2, y2] = a.box, s = 1.25 * Math.max((x2 - x1) * w, (y2 - y1) * h, 8), cx = (x1 + x2) / 2 * w, cy = (y1 + y2) / 2 * h, { simcc_x: X, simcc_y: Y } = await run("animal", square(img, cx, cy, s, 256), MEAN, STD), m = X.dims[2];
      const top = (d, j) => { let b = j * m; for (let i = b; i < (j + 1) * m; i++) if (d[i] > d[b]) b = i; return [(b - j * m) / m, d[b]]; };
      a.joints = Array.from({ length: 17 }, (_, j) => { const [x, p] = top(X.data, j), [y, q] = top(Y.data, j); return [(cx + (x - 0.5) * s) / w, (cy + (y - 0.5) * s) / h, Math.max(0, Math.min(1, p, q))]; });
    }
    return out;
  },
  /** The live look: does the middle of the picture show a bedsore? */
  async look({ img }) { return sore(square(img, img.width / 2, img.height / 2, Math.min(img.width, img.height), 224)); },
  /** Check wound: find the biggest wound, then what kind it is. The outline is in dots of the picture. */
  async check({ img }) {
    const { width: w, height: h } = img, side = Math.max(w, h), look = async (d) => decode(...seg(await run("wound", d)), d.width), d = square(img, w / 2, h / 2, side, 416), one = await look(d); let best = null, most = 1000;
    for (const f of one.length ? both(one, await look(flip(d))) : []) {
      const poly = f.poly.map(([x, y]) => [Math.max(0, Math.min(w - 1, w / 2 + (x - 0.5) * side)), Math.max(0, Math.min(h - 1, h / 2 + (y - 0.5) * side))]), a = Math.abs(poly.reduce((s, [x, y], i) => { const [u, v] = poly[(i + 1) % poly.length]; return s + x * v - u * y; }, 0)) / 2;
      if (a <= most || (f.score < 0.8 && await sore(closeUp(img, poly)) < 0.1)) continue;                    // alone, the finder also takes pizza for a wound
      most = a; best = { poly, score: f.score };
    }
    if (!best) return { sore: await jobs.look({ img }) };
    const c = closeUp(img, best.poly), s = await sore(c), p = [...list(await run("stage", c))[0].data], k = p.indexOf(Math.max(...p));
    return { ...best, sore: s, stage: k + 1, stageConf: p[k] };
  },
};
let queue = Promise.resolve();                                                                             // one at a time
onmessage = ({ data: { id, job, args } }) => { queue = queue.then(async () => { try { postMessage({ id, ok: await jobs[job](args) }); } catch (e) { postMessage({ id, error: String(e?.message || e) }); } finally { args.img?.close(); } }); };
