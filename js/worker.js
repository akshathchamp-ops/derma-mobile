// The heavier models, off the main thread so the video stays smooth: animal joints, pressure sore or not, and its stage.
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
  async wound(img) {
    const zero = [0, 0, 0], full = [255, 255, 255];
    const sore = Object.values(await run("sore", img, zero, full))[0].data[1];
    const p = [...Object.values(await run("stage", img, zero, full))[0].data], k = p.indexOf(Math.max(...p));
    return { sore, stage: k + 1, conf: p[k] };
  },
};
onmessage = async ({ data: { id, job, img } }) => { try { postMessage({ id, ok: await jobs[job](img) }); } catch (e) { postMessage({ id, error: String(e?.message || e) }); } };
