// The heavier models, off the main thread so the video stays smooth: animal joints, pressure sore or not, and its stage.
import { decode } from "./finder.js";
import * as ort from "../vendor/ort/ort.wasm.min.mjs";
ort.env.wasm.numThreads = 1; ort.env.wasm.wasmPaths = new URL("../vendor/ort/", import.meta.url).href;
const nets = {};
const load = (n) => nets[n] ||= ort.InferenceSession.create(new URL(`../models/${n}.onnx`, import.meta.url).href).catch((e) => { delete nets[n]; throw e; });
const MEAN = [123.675, 116.28, 103.53], STD = [58.395, 57.12, 57.375];
async function run(name, img, mean, std) {
  const n = img.width, x = new Float32Array(3 * n * n);
  for (let i = 0; i < n * n; i++) for (let c = 0; c < 3; c++) x[c * n * n + i] = (img.data[4 * i + c] - mean[c]) / std[c];
  const net = await load(name);
  return net.run({ [net.inputNames[0]]: new ort.Tensor("float32", x, [1, 3, n, n]) });
}
const jobs = {
  // 17 joints, each [x, y, score] with x, y 0..1 of the square picture
  async animal(img) {
    const { simcc_x: X, simcc_y: Y } = await run("animal", img, MEAN, STD), n = X.dims[2], out = [];
    const top = (a, j) => { let b = 0; for (let i = 1; i < n; i++) if (a[j * n + i] > a[j * n + b]) b = i; return [b / n, a[j * n + b]]; };
    for (let j = 0; j < 17; j++) { const [x, a] = top(X.data, j), [y, b] = top(Y.data, j); out.push([x, y, Math.min(a, b)]); }
    return out;
  },
  // open wounds in a picture: [{ poly: [[x, y], ...] in 0..1, score }]. Seen twice, also mirrored.
  async find(img) {
    const n = img.width, zero = [0, 0, 0], full = [255, 255, 255], flip = new ImageData(n, n), px = new Uint32Array(img.data.buffer), fx = new Uint32Array(flip.data.buffer);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) fx[y * n + x] = px[y * n + n - 1 - x];
    const look = async (im) => { const o = Object.values(await run("wound", im, zero, full)); return decode(o.find((t) => t.dims.length === 3), o.find((t) => t.dims.length === 4), n); };
    const one = await look(img); if (!one.length) return [];
    const two = await look(flip), out = [];
    for (const f of one) {
      const g = two.find((t) => { const b = [1 - t.box[2], t.box[1], 1 - t.box[0], t.box[3]], w = Math.min(b[2], f.box[2]) - Math.max(b[0], f.box[0]), h = Math.min(b[3], f.box[3]) - Math.max(b[1], f.box[1]); return w > 0 && h > 0 && w * h > 0.4 * (f.box[2] - f.box[0]) * (f.box[3] - f.box[1]); });
      if (!g) continue;
      out.push({ poly: f.poly, box: f.box, score: Math.min(f.score, g.score) });
    }
    return out;
  },
  async sore(img) { return Object.values(await run("sore", img, [0, 0, 0], [255, 255, 255]))[0].data[1]; },
  async wound(img) {
    const zero = [0, 0, 0], full = [255, 255, 255];
    const sore = Object.values(await run("sore", img, zero, full))[0].data[1];
    const p = [...Object.values(await run("stage", img, zero, full))[0].data], k = p.indexOf(Math.max(...p));
    return { sore, stage: k + 1, conf: p[k] };
  },
};
onmessage = async ({ data: { id, job, img } }) => { try { postMessage({ id, ok: await jobs[job](img) }); } catch (e) { postMessage({ id, error: String(e?.message || e) }); } };
