// The body and hand models (MediaPipe), each in its own worker so the video never waits for them.
// A plain worker, not a module: MediaPipe loads its engine with importScripts.
let model = null, far = [], P = null, O = null, avg = null, stamp = 0; const wait = [0, 0], last = [null, null], NEAR = 256;
const near = new OffscreenCanvas(NEAR, NEAR), ng = near.getContext("2d");
const file = (f) => new URL(`../${f}`, self.location.href).href;

async function start(what) {
  const M = await import(file("vendor/mediapipe/vision_bundle.mjs"));
  const wasm = { wasmLoaderPath: file("vendor/mediapipe/vision_wasm_internal.js"), wasmBinaryPath: file("vendor/mediapipe/vision_wasm_internal.wasm") };
  const make = async (C, name, opts) => {                         // the graphics chip, or the processor when that doesn't work
    let err; for (const delegate of ["GPU", "CPU"]) try { const m = await C.createFromOptions(wasm, { baseOptions: { modelAssetPath: file(`models/${name}.task`), delegate }, runningMode: "VIDEO", ...opts }); m.on = delegate; return m; } catch (e) { err = e; }
    throw err;
  };
  const { on } = model = what === "pose" ? await make(M.PoseLandmarker, "pose_landmarker_full", { numPoses: 1, outputSegmentationMasks: true }) : await make(M.HandLandmarker, "hand_landmarker", { numHands: 2 });
  if (what === "pose") O = await import(file("desktop/outline.js"));
  else { P = await import(file("desktop/pointer.js")); for (let i = 0; i < 2; i++) far.push(await make(M.HandLandmarker, "hand_landmarker", { numHands: 1, minHandDetectionConfidence: 0.4, minHandPresenceConfidence: 0.4, minTrackingConfidence: 0.4 })); }
  return on;
}
const tick = () => stamp = Math.max(stamp + 1, Math.round(performance.now()));

/** The body's 33 points and the person's outline, evened out over the last pictures. */
function pose(img) {
  const r = model.detectForVideo(img, tick()), lm = r.landmarks[0]; let outline = null;
  const mask = r.segmentationMasks?.[0];
  if (lm && mask) {
    const full = mask.getAsFloat32Array(), k = Math.max(1, Math.round(mask.width / 256)), w = Math.floor(mask.width / k), h = Math.floor(mask.height / k), fresh = !avg || avg.length !== w * h;
    if (fresh) avg = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0; for (let j = 0; j < k; j += 2) for (let i = 0; i < k; i += 2) s += full[(y * k + j) * mask.width + x * k + i];
      s /= Math.ceil(k / 2) ** 2; const i = y * w + x; avg[i] = fresh ? s : 0.4 * s + 0.6 * avg[i];
    }
    const o = O.march(avg, w, h, 0.5); if (o && Math.abs(O.area(o)) >= 0.01 * w * h) outline = O.simplify(o, 0.35).map(([x, y]) => [x / w, y / h]);
  } else avg = null;
  r.segmentationMasks?.forEach((m) => m.close());
  return { landmarks: lm ? lm.map((p) => [p.x, p.y, p.z, p.visibility ?? 1]) : null, outline };
}
/** Hands in the whole picture, then a close-up of each wrist the body model sees without a hand: finds hands twice as far away. */
function hands(img, body) {
  const w = img.width, h = img.height, now = performance.now(), r = model.detectForVideo(img, tick()), extra = [];
  const found = P.single(r.landmarks.map((q) => q.map((p) => [p.x, p.y])), r.handedness.map((c) => c[0]?.score ?? 0), w, h);
  for (let [arm, x, y, side] of P.handCrops(body, w, h, found)) {
    if (now < wait[arm]) continue;
    const o = last[arm]; if (o && now - o.at < 300 && Math.hypot(x - o.x, y - o.y) < 0.5 * o.side) { x = (x + o.x) / 2; y = (y + o.y) / 2; side = 0.7 * o.side + 0.3 * side; }
    last[arm] = { x, y, side, at: now }; ng.fillStyle = "#000"; ng.fillRect(0, 0, NEAR, NEAR); const k = NEAR / side; ng.drawImage(img, (side / 2 - x) * k, (side / 2 - y) * k, w * k, h * k);
    const q = far[arm].detectForVideo(near, tick()).landmarks[0]; if (!q) { wait[arm] = now + 300; continue; }
    const hand = q.map((p) => [(x + (p.x - 0.5) * side) / w, (y + (p.y - 0.5) * side) / h]), c = P.palmOf(hand);
    if ([...found, ...extra].every((f) => { const d = P.palmOf(f); return Math.hypot((c[0] - d[0]) * w, (c[1] - d[1]) * h) > 0.3 * side; })) extra.push(hand);
  }
  return { hands: [...found, ...extra], far: extra.length };
}
onmessage = async ({ data: { id, job, args: a } }) => {
  try { postMessage({ id, ok: job === "start" ? await start(a.what) : job === "pose" ? pose(a.img) : hands(a.img, a.body) }); }
  catch (e) { postMessage({ id, error: String(e?.message || e) }); } finally { a.img?.close(); }
};
