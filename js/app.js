import { classify, Smoother, TurnTimer, Geometry, Movement, pressureZones, torsoSeen, advice, NAMES, nextName } from "./body.js";
import { Waves, Pointer, steady, wristSquare, isPaw, ANIMALS, ANIMAL_BONES, ANIMAL_BONY, ANIMAL_SPOTS } from "./hands.js";
import * as W from "./wound.js";
import * as alarm from "./alarm.js";
import * as store from "./store.js";
import * as V from "./voice.js";

const $ = (id) => document.getElementById(id), root = document.documentElement;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const html = (el, h) => { if (el._h !== h) el.innerHTML = el._h = h; };
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const mins = (m) => m >= 60 ? `${Math.floor(m / 60)} h ${Math.floor(m % 60)} min` : `${Math.floor(m)} min`;
const set = { turn: 120, phone: "", wave: true, lines: true, front: false, point: true, voice: false, find: true, ...read("settings", {}) };
const saveSet = () => write("settings", set);
const log = read("log", []);
function note(text) { log.unshift({ t: Date.now(), text }); log.length = Math.min(log.length, 200); write("log", log); if (tab === "records") renderLog(); }

/* ---------- screens, dark mode ---------- */
let tab = "watch";
function show(t) {
  tab = document.body.dataset.tab = t;
  for (const b of $("tabs").children) b.classList.toggle("on", b.dataset.t === t);
  document.querySelector("main").scrollTop = 0;
  if (t === "records") { renderRecords(); renderLog(); } found = []; live = 0;
  if (cam.on) $("msg").hidden = true; else idle(t);
}
$("tabs").onclick = (e) => { const b = e.target.closest("button"); if (b) show(b.dataset.t); };
$("theme").onclick = () => { const d = root.classList.toggle("dark"); try { localStorage.setItem("theme", d ? "dark" : "light"); } catch { /* private mode */ } bar(); };
const bar = () => { document.querySelector("meta[name=theme-color]").content = root.classList.contains("dark") ? "#1B1C1E" : "#FFFFFF"; };
bar();
addEventListener("pointerdown", alarm.unlock, true);

/* ---------- camera ---------- */
const video = $("video"), over = $("over"), cam = { on: false, stream: null, lock: null };
function message(t, s, btn) { $("msg").hidden = false; $("msg-t").textContent = t; $("msg-s").textContent = s; $("start").hidden = !btn; if (btn) $("start").textContent = btn; }
const idle = (t) => t === "wound" ? message("Photograph the wound", "Or choose a photo you already have, below.", "Start camera")
  : message("Watch the patient with this phone", "Prop the phone up so it sees the whole bed. The video stays on this phone.", "Start camera");
let tries = 0;
const flipName = () => { $("flip-t").textContent = set.front ? "Front camera" : "Back camera"; }; flipName();
async function startCamera() {
  const n = ++tries;                                     // only the newest tap counts
  if (!navigator.mediaDevices?.getUserMedia) return message("The camera can't be used here", "Open Derma with its https:// address in Safari or Chrome.", null);
  message("Starting the camera", "If the phone asks, tap Allow.", null);
  stopCamera();
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: set.front ? "user" : "environment", width: { ideal: 1920 }, height: { ideal: 1080 } } });
    if (n !== tries) return s.getTracks().forEach((t) => t.stop());
    cam.stream = s; video.srcObject = s; await video.play();
    if (n !== tries) return;
    s.getVideoTracks()[0].onended = () => { if (cam.stream === s) { stopCamera(); message("The camera stopped", "Another app may be using it.", "Start again"); } };
  } catch (e) {
    if (n !== tries) return;
    return message("No camera", e.name === "NotAllowedError" ? "Allow the camera for this page, then try again. In the Claude app it can't be used: open this page in Safari or Chrome. Choosing a photo works everywhere." : "The camera could not be opened. Close other apps that use it.", "Try again");
  }
  cam.on = true; $("stage").classList.toggle("front", set.front); $("msg").hidden = true;
  awake(); loadWatch(); if (set.voice && V.voice.state === "off") voiceOn(true);
}
function stopCamera() { cam.on = false; cam.stream?.getTracks().forEach((t) => t.stop()); cam.stream = null; }
async function awake() { try { cam.lock = await navigator.wakeLock?.request("screen"); } catch { /* low battery, older phone */ } }
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !cam.on) return;
  awake(); if (cam.stream?.getVideoTracks()[0]?.readyState !== "live") startCamera(); else video.play().catch(() => {});
});
$("start").onclick = startCamera;
$("flip").onclick = () => { set.front = !set.front; saveSet(); flipName(); body = null; animals = []; if (cam.on || $("start").hidden) startCamera(); };

/* ---------- models ---------- */
const ai = { state: "off", pose: null, hands: null, things: null, detail: "" };
const file = (f) => new URL(`../${f}`, import.meta.url).href;
async function loadWatch() {
  if (ai.state !== "off" && ai.state !== "error") return;
  ai.state = "loading";
  try {
    const M = await import("../vendor/mediapipe/vision_bundle.mjs");
    const wasm = { wasmLoaderPath: file("vendor/mediapipe/vision_wasm_internal.js"), wasmBinaryPath: file("vendor/mediapipe/vision_wasm_internal.wasm") };
    const make = ai.make = async (C, model, opts, small) => {             // the phone's graphics chip, or the processor (with the smaller model) if that fails
      let err; for (const delegate of ["GPU", "CPU"]) try { return await C.createFromOptions(wasm, { baseOptions: { modelAssetPath: file(`models/${delegate === "CPU" && small || model}`), delegate }, runningMode: "VIDEO", ...opts }); } catch (e) { err = e; }
      throw err;
    };
    ai.makePose = (m) => make(M.PoseLandmarker, m, { numPoses: 1 }, "pose_landmarker_lite.task"); ai.pose = await ai.makePose("pose_landmarker_full.task"); ai.state = "ready"; ai.far = null; farOff = false;
    ai.hands = await make(M.HandLandmarker, "hand_landmarker.task", { numHands: 2 }).catch(() => null); ai.makeFar = () => make(M.HandLandmarker, "hand_landmarker.task", { numHands: 1, runningMode: "IMAGE", minHandDetectionConfidence: 0.4 });
    ai.things = await make(M.ObjectDetector, "efficientdet_lite0.tflite", { scoreThreshold: 0.45, maxResults: 5, categoryAllowlist: ANIMALS }).catch(() => null);
  } catch (e) { ai.state = "error"; ai.detail = String(e?.message || e); console.error(e); }
}
let worker = null, jobId = 0; const waiting = new Map();
function heavy(job, img) {
  if (!worker) {
    worker = new Worker(new URL("worker.js", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }) => { const p = waiting.get(data.id); waiting.delete(data.id); data.error ? p[1](new Error(data.error)) : p[0](data.ok); };
    worker.onerror = (e) => { for (const p of waiting.values()) p[1](new Error(e.message || "worker failed")); waiting.clear(); worker = null; };
  }
  return new Promise((ok, no) => { const id = ++jobId; waiting.set(id, [ok, no]); worker.postMessage({ id, job, img }); });
}
/** A square cut out of a picture (black outside it), scaled to n x n. */
const cut = new OffscreenCanvas(1, 1), cg = cut.getContext("2d", { willReadFrequently: true });
function square(src, cx, cy, side, n) { cut.width = cut.height = n; cg.fillStyle = "#000"; cg.fillRect(0, 0, n, n); const s = n / side; cg.imageSmoothingQuality = "high"; cg.setTransform(s, 0, 0, s, (side / 2 - cx) * s, (side / 2 - cy) * s); cg.drawImage(src, 0, 0); cg.setTransform(1, 0, 0, 1, 0, 0); return cg.getImageData(0, 0, n, n); }

/* ---------- watching ---------- */
const smooth = new Smoother(), geometry = new Geometry(), waves = new Waves(), move = new Movement(), timer = new TurnTimer(set.turn);
timer.restore(read("timer", null), Date.now());
let body = null, posture = "unknown", animals = [], animalAt = 0, joints = null, jointsBusy = false, jointsAt = 0, still = null, chimed = false;
let last = -1, frame = 0, stamp = 0, thingsAt = 0, uiAt = 0, fault = 0;

function tick() {
  requestAnimationFrame(tick);
  const now = performance.now(), t = Date.now();
  const watching = cam.on && ai.pose && (tab !== "wound" || ringing) && video.readyState >= 2;
  if (watching && video.currentTime !== last) {
    last = video.currentTime; frame++; stamp = Math.max(stamp + 1, Math.round(now));
    try { look(now, t); fault = 0; } catch (e) { if (++fault === 1) console.error(e); if (fault > 30) { ai.state = "error"; ai.pose = null; ai.detail = String(e?.message || e); } }
    draw();
  }
  if (cam.on && tab === "wound" && !ringing && !shot && video.readyState >= 2) { if (set.find && now > live) findLive(now); draw(); }
  stepHand(now, watching);
  if (now - uiAt > 500) { uiAt = now; if (timer.update(watching ? posture : "unknown", t)) { chimed = false; note(`Now: ${NAMES[timer.posture].toLowerCase()}`); } write("timer", timer.save()); render(t); }
}
function look(now, t) {
  const aspect = video.videoWidth / video.videoHeight;
  const t0 = performance.now(), lm = ai.pose.detectForVideo(video, stamp).landmarks[0] || null;
  if (!ai.lite && ++looks > 5) { slow = 0.9 * slow + 0.1 * (performance.now() - t0); if (looks > 40 && slow > 90) goLite(); }
  if (ai.things && now - thingsAt > 500) { thingsAt = now; seeAnimals(ai.things.detectForVideo(video, stamp).detections, aspect, now, t); }
  // the pose model sometimes takes an animal for a person
  const onAnimal = lm && animals.some((a) => { const c = [11, 12, 23, 24].reduce((s, i) => [s[0] + lm[i].x / 4, s[1] + lm[i].y / 4], [0, 0]), ys = lm.map((p) => p.y); return c[0] > a.box[0] && c[0] < a.box[2] && c[1] > a.box[1] && c[1] < a.box[3] && Math.max(...ys) - Math.min(...ys) < 1.2 * (a.box[3] - a.box[1]); });
  body = lm && !onAnimal && torsoSeen(lm) ? lm : null;
  posture = smooth.update(classify(body, aspect).label);
  geo = geometry.update(body, aspect, posture); still = body ? move.update(body, t) : still;
  if (ai.hands && frame % 2 === 0 && (set.wave || ringing || pointing())) {
    let seen = ai.hands.detectForVideo(video, stamp).landmarks; if (seen.length < 2 && body) seen = seen.concat(farHands(seen, aspect, now));
    const hands = seen.filter((h) => !isPaw(h, animals, lm && !onAnimal ? lm : null, aspect));
    handsSeen = hands; handsAt = now; const p = pointing() ? pointer.update(hands, body, aspect) : null; if (p) { if (hand.p) hand.gap = Math.min(500, 0.8 * hand.gap + 0.2 * (now - hand.seen)); hand.p = p; hand.seen = now; }
    const w = set.wave || ringing ? waves.update(hands, aspect, ringing, now) : null;
    if (w === "call") callNurse("Called by waving"); else if (w === "stop") stopNurse("both hands waved");
    $("nurse").style.setProperty("--w", ringing ? 0 : waves.progress); $("wave2").style.setProperty("--w", ringing ? waves.progress : 0);
  }
}
let looks = 0, slow = 0;
/** A slower phone: carry on with the lighter body model. */
async function goLite() { ai.lite = true; try { const m = await ai.makePose("pose_landmarker_lite.task"), old = ai.pose; ai.pose = m; old.close(); } catch (e) { console.warn(e.message); } }
/* Far away a hand is only a few dots: look again at a close-up of each wrist the body model sees. */
let handsSeen = [], handsAt = 0, farOff = false, farArm = 0, farWait = 0; const near = new OffscreenCanvas(256, 256), ng = near.getContext("2d");
function farHands(seen, aspect, now) {
  if (farOff || now < farWait) return [];
  if (!ai.far) { farOff = true; ai.makeFar().then((f) => { ai.far = f; farOff = false; }).catch(() => {}); return []; }
  farArm = 1 - farArm; const q = wristSquare(body, farArm, aspect), vh = video.videoHeight, vw = video.videoWidth;
  if (!q || seen.some((h) => Math.hypot((h[9].x - q.x) * aspect, h[9].y - q.y) < 0.6 * q.side)) return [];
  const s = q.side * vh; ng.fillRect(0, 0, 256, 256); ng.drawImage(video, q.x * vw - s / 2, q.y * vh - s / 2, s, s, 0, 0, 256, 256);
  const h = ai.far.detect(near).landmarks[0]; if (h) farArm = 1 - farArm; else farWait = now + 150;                    // found: stay with this arm
  return h ? [h.map((p) => ({ x: q.x + (p.x - 0.5) * s / vw, y: q.y + (p.y - 0.5) * q.side, z: p.z }))] : [];
}
let geo = {}, animalMove = { box: null, at: 0 };
function seeAnimals(found, aspect, now, t) {
  const vw = video.videoWidth, vh = video.videoHeight;
  const list = found.map((d) => { const b = d.boundingBox; return { name: d.categories[0].categoryName, score: d.categories[0].score, box: [b.originX / vw, b.originY / vh, (b.originX + b.width) / vw, (b.originY + b.height) / vh] }; })
    .sort((a, b) => (b.box[2] - b.box[0]) * (b.box[3] - b.box[1]) - (a.box[2] - a.box[0]) * (a.box[3] - a.box[1]));
  if (list.length) { animals = list; animalAt = now; } else if (now - animalAt > 1200) { animals = []; joints = null; animalMove.box = null; return; }
  const a = animals[0]; if (!a) return;
  if (!animalMove.box || a.box.some((v, i) => Math.abs(v - animalMove.box[i]) > 0.05)) animalMove = { box: a.box, at: t };
  if (joints && joints.name === a.name && now - jointsAt < 2500) a.joints = joints.points;
  if (a.name === "bird" || jointsBusy === "off" || jointsBusy) return;
  jointsBusy = true;
  const [x1, y1, x2, y2] = a.box, side = 1.25 * Math.max((x2 - x1) * vw, (y2 - y1) * vh), cx = (x1 + x2) / 2 * vw, cy = (y1 + y2) / 2 * vh;
  heavy("animal", square(video, cx, cy, side, 256)).then((p) => {
    joints = { name: a.name, points: p.map(([x, y, s]) => [(cx + (x - 0.5) * side) / vw, (cy + (y - 0.5) * side) / vh, s]) }; jointsAt = performance.now();
    if (animals[0]?.name === a.name) animals[0].joints = joints.points; jointsBusy = false;
  }).catch((e) => { console.error(e); jointsBusy = "off"; });                     // no joints on this phone: animals are still found
}

/* ---------- the hand cursor: point one finger, hold still on a button or pinch to press it ---------- */
// Only with the front camera: with the back one, the person in front of the phone can't see the screen.
const pointing = () => set.point && set.front, pointer = new Pointer(), HOLD = 650;
const hand = { p: null, seen: 0, gap: 60, on: false, x: 0, y: 0, fx: steady(), fy: steady(), at: 0, el: null, t0: 0, done: null, cool: 0, pinch: false, list: [], listT: 0, hover: null };
function targets(now) {
  if (now - hand.listT < 250) return hand.list;
  hand.listT = now; hand.list = [];
  for (const el of document.querySelectorAll("button:not(:disabled):not([data-del]), .check")) {
    const r = el.getBoundingClientRect(); if (r.width < 2 || r.bottom < 0 || r.top > innerHeight) continue;
    const top = document.elementFromPoint(Math.max(0, Math.min(innerWidth - 1, r.left + r.width / 2)), Math.max(0, Math.min(innerHeight - 1, r.top + r.height / 2)));
    if (top && (top === el || el.contains(top))) hand.list.push({ el, r });
  }
  return hand.list;
}
function hover(el) { if (hand.hover === el) return; hand.hover?.classList.remove("aimed"); hand.hover = el; el?.classList.add("aimed"); }
function press(el, now) { hand.cool = now + 700; hand.el = null; hand.listT = 0; hand.done = el; el.classList.add("hit"); setTimeout(() => el.classList.remove("hit"), 350); el.click(); }
function stepHand(now, watching) {
  const box = $("hand"), dt = Math.min(0.1, (now - hand.at) / 1000), p = hand.p; hand.at = now;
  if (!watching || !pointing() || !p || now - hand.seen > Math.max(400, 3 * hand.gap)) { if (hand.on) { hand.on = false; box.hidden = true; hover(null); hand.fx.reset(); hand.fy.reset(); hand.p = hand.el = hand.done = null; hand.pinch = false; } return; }
  const cl = (v, a, b) => Math.max(a, Math.min(b, v)), x = hand.fx(p.sx * innerWidth, dt), y = hand.fy(p.sy * innerHeight, dt); let best = null, bd = 40;
  for (const t of targets(now)) { const e = Math.hypot(Math.max(t.r.left - x, 0, x - t.r.right), Math.max(t.r.top - y, 0, y - t.r.bottom)) - (t.el === hand.el ? 20 : 0); if (e < bd) { bd = e; best = t; } }
  const el = best?.el || null, tx = best ? cl(x, best.r.left + 6, best.r.right - 6) : x, ty = best ? cl(y, best.r.top + 6, best.r.bottom - 6) : y, k = hand.on ? 1 - Math.exp(-dt / 0.05) : 1;
  hand.on = true; box.hidden = false; hand.x += (tx - hand.x) * k; hand.y += (ty - hand.y) * k; box.style.transform = `translate(${hand.x.toFixed(1)}px, ${hand.y.toFixed(1)}px)`; hover(el);
  if (el !== hand.done) hand.done = null;
  let prog = 0; const ready = now > hand.cool && !hand.done;
  if (el && p.pointing && ready) { if (el !== hand.el) { hand.el = el; hand.t0 = now; } prog = (now - hand.t0) / HOLD; if (prog >= 1) { press(el, now); prog = 0; } } else hand.el = null;
  if (el && p.pinch && !hand.pinch && now > hand.cool) press(el, now);
  hand.pinch = p.pinch; box.style.setProperty("--p", cl(prog, 0, 1).toFixed(3)); box.classList.toggle("open", !p.pointing && !p.pinch);
}

/* ---------- finding open wounds in the live picture ---------- */
let found = [], live = 0, misses = 0, hits = 0, finding = false;
/** Wounds in a picture, in its own pixels. */
async function findWounds(src, w, h) {
  if (src === video) { still2.width = w; still2.height = h; still2.getContext("2d").drawImage(video, 0, 0); src = still2; }      // both looks at the same moment
  const side = Math.max(w, h), put = ([x, y]) => [Math.max(0, Math.min(w - 1, w / 2 + (x - 0.5) * side)), Math.max(0, Math.min(h - 1, h / 2 + (y - 0.5) * side))], out = [];
  for (const f of await heavy("find", square(src, w / 2, h / 2, side, 416))) {       // alone, the finder also takes pizza and red ties for wounds: unless it is very sure, the bedsore model must see something too
    const poly = f.poly.map(put); if (f.score >= 0.8 || await heavy("sore", closeUp(src, w, h, poly)) >= 0.1) out.push({ ...f, poly });
  }
  return out;
}
const still2 = document.createElement("canvas");
/** The square around an outline that the bedsore models look at, kept inside the photo. */
function closeUp(src, w, h, poly) {
  const [x1, y1, x2, y2] = bounds(poly), side = Math.min(2.2 * Math.max(x2 - x1, y2 - y1), Math.max(w, h)), fit = (c, n) => side >= n ? n / 2 : Math.max(side / 2, Math.min(n - side / 2, c));
  return square(src, fit((x1 + x2) / 2, w), fit((y1 + y2) / 2, h), side, 224);
}
async function findLive(now) {
  if (finding) return; finding = true; const w = video.videoWidth, h = video.videoHeight;
  try {
    const list = await findWounds(video, w, h);
    if (list.length) { misses = 0; hits++; if (hits > 1) found = list.map((f) => ({ ...f, poly: f.poly.map(([x, y]) => [x / w, y / h]) })); } else if (++misses > 1) { found = []; hits = 0; }
    live = performance.now() + 150; findState = "on";
  } catch (e) { console.error(e); live = Infinity; findState = "failed"; } finally { finding = false; }
}
let findState = "loading";

/** The 33 body points, and more worked out between them. */
const POINT_BONES = [[11, 13], [13, 15], [12, 14], [14, 16], [11, 12], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28]];
function bodyPoints(lm) {
  const ok = (i) => lm[i].visibility >= 0.5, out = [], mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], at = (i) => [lm[i].x, lm[i].y];
  lm.forEach((p, i) => ok(i) && out.push([p.x, p.y, i <= 10 || (i >= 17 && i <= 22) || i >= 29 ? 2 : 3.5]));
  for (const [a, b] of POINT_BONES) if (ok(a) && ok(b)) for (const t of [1 / 3, 2 / 3]) out.push([...mix(at(a), at(b), t), 2]);
  if ([11, 12, 23, 24].every(ok)) { const n = mix(at(11), at(12), 0.5), p = mix(at(23), at(24), 0.5); for (const t of [0, 0.25, 0.5, 0.75, 1]) out.push([...mix(n, p, t), 2.5]); if (ok(0)) out.push([...mix(n, at(0), 0.5), 2]); }
  return out;
}
const FINGER_BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [9, 10], [10, 11], [11, 12], [13, 14], [14, 15], [15, 16], [0, 17], [17, 18], [18, 19], [19, 20], [5, 9], [9, 13], [13, 17]];
const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [27, 31], [28, 32]];
function draw() {
  const g = over.getContext("2d"), r = devicePixelRatio || 1, cw = over.clientWidth, ch = over.clientHeight; if (!cw) return;
  if (over.width !== Math.round(cw * r) || over.height !== Math.round(ch * r)) { over.width = Math.round(cw * r); over.height = Math.round(ch * r); }
  g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, cw, ch);
  const s = Math.min(cw / video.videoWidth, ch / video.videoHeight), w = video.videoWidth * s, h = video.videoHeight * s, ox = (cw - w) / 2, oy = (ch - h) / 2;
  const P = (x, y) => [ox + (set.front ? 1 - x : x) * w, oy + y * h];
  const bones = (list, pt, ok) => { g.lineCap = "round"; for (const [lw, c] of [[5, "rgba(17,17,17,.5)"], [2.5, "#fff"]]) { g.lineWidth = lw; g.strokeStyle = c; g.beginPath(); for (const [a, b] of list) if (ok(a) && ok(b)) { g.moveTo(...pt(a)); g.lineTo(...pt(b)); } g.stroke(); } };
  const dot = ([x, y], c, R) => { g.beginPath(); g.arc(x, y, R, 0, 7); g.fillStyle = c; g.fill(); g.lineWidth = 1.5; g.strokeStyle = "#fff"; g.stroke(); };
  if (tab === "wound") {
    for (const f of found) {
      const p = f.poly.map(([x, y]) => P(x, y)); g.beginPath(); p.forEach((q, i) => i ? g.lineTo(...q) : g.moveTo(...q)); g.closePath(); g.lineJoin = "round"; g.fillStyle = "rgba(220,38,38,.18)"; g.fill();
      for (const [lw, c] of [[5, "#fff"], [2.5, "#DC2626"]]) { g.lineWidth = lw; g.strokeStyle = c; g.stroke(); }
    }
    return;
  }
  if (tab !== "watch") return;
  if (body && set.lines) for (const [x, y, R] of bodyPoints(body)) { g.beginPath(); g.arc(...P(x, y), R, 0, 7); g.fillStyle = "#93C5FD"; g.fill(); }
  if (set.lines && performance.now() - handsAt < 400) for (const h of handsSeen) { bones(FINGER_BONES, (i) => P(h[i].x, h[i].y), () => true); for (const q of h) { g.beginPath(); g.arc(...P(q.x, q.y), 2.2, 0, 7); g.fillStyle = "#4ADE80"; g.fill(); } }
  if (body && set.lines) bones(BONES, (i) => P(body[i].x, body[i].y), (i) => body[i].visibility >= 0.5);
  if (body) for (const z of pressureZones(body, posture)) { const k = timer.risk(z.name); dot(P(z.x, z.y), k >= 1 ? "#DC2626" : k >= 0.6 ? "#D97706" : "#16A34A", 6); }
  for (const a of animals) {
    const [x1, y1] = P(set.front ? a.box[2] : a.box[0], a.box[1]), bw = (a.box[2] - a.box[0]) * w, bh = (a.box[3] - a.box[1]) * h;
    g.strokeStyle = "#60A5FA"; g.lineWidth = 2; g.beginPath(); g.roundRect ? g.roundRect(x1, y1, bw, bh, 8) : g.rect(x1, y1, bw, bh); g.stroke();
    if (a.joints && set.lines) { const j = a.joints, ok = (i) => j[i][2] >= 0.4; bones(ANIMAL_BONES, (i) => P(j[i][0], j[i][1]), ok); j.forEach((p, i) => ok(i) && dot(P(p[0], p[1]), ANIMAL_BONY.has(i) ? "#F59E0B" : "#60A5FA", ANIMAL_BONY.has(i) ? 5 : 3.5)); }
    g.font = "600 13px Geist, sans-serif"; const text = a.name[0].toUpperCase() + a.name.slice(1), tw = g.measureText(text).width + 12, ty = Math.max(0, y1 - 22); g.fillStyle = "#2563EB"; g.fillRect(x1, ty, tw, 20); g.fillStyle = "#fff"; g.fillText(text, x1 + 6, ty + 14.5);
  }
}
function render(t) {
  const known = timer.posture !== "unknown", left = timer.left(t), due = timer.due(t);
  $("tag").hidden = !cam.on || ai.state === "off"; $("tag").textContent = ai.state === "loading" ? "Getting ready…" : ai.state === "error" ? "AI not working" : NAMES[posture];
  $("pos").textContent = ai.state === "loading" ? "Getting ready" : NAMES[posture];
  $("pos-sub").textContent = !cam.on ? "Start the camera to begin" : ai.state === "loading" ? "The first time takes a minute (about 45 MB)" : ai.state === "error" ? `This phone could not run the AI. ${ai.detail}`
    : posture === "unknown" ? "Point the camera at the whole body. The timer keeps running." : posture === timer.posture ? `In this position for ${mins(timer.held(t))}` : "Just moved";
  const b = $("turn-bar"), k = known ? Math.min(1, timer.held(t) / timer.interval) : 0;
  $("turn").textContent = !known ? "--" : due ? "Now" : mins(Math.ceil(left)); $("turn").style.color = due ? "var(--bad)" : k > 0.8 ? "var(--warn)" : "";
  b.className = `bar ${due ? "bad" : k > 0.8 ? "warn" : ""}`; b.firstElementChild.style.width = `${100 * k}%`;
  $("next").textContent = known ? `Then: ${nextName(timer.next())}` : "";
  const list = cam.on && body ? advice(posture, geo, timer, still ?? 0, t) : due ? [`Time to turn: ${nextName(timer.next()).toLowerCase()}`] : [];
  const a = animals[0], turnAnimal = a && a.name !== "bird" ? (["cat", "dog", "bear"].includes(a.name) ? 240 : 120) : 0, lying = a && animalMove.box ? (t - animalMove.at) / 60000 : 0;
  if (turnAnimal && lying >= turnAnimal) list.push(`The ${a.name} has not moved for ${mins(lying)}. Turn it to the other side`);
  html($("alerts"), list.length ? list.map((x) => `<div class="alert">${esc(x)}</div>`).join("") : `<div class="fineok">No alerts</div>`);
  if (due && !chimed) { chimed = true; alarm.chime(); navigator.vibrate?.([200, 100, 200]); }
  $("animal-card").hidden = !a;
  if (a) { $("animal").textContent = a.name[0].toUpperCase() + a.name.slice(1); $("animal-sub").textContent = `${a.joints ? `${a.joints.filter((j) => j[2] >= 0.4).length} of 17 joints in view. ` : ""}Still for ${mins(lying)}. Check these spots: ${ANIMAL_SPOTS[a.name]}.`; }
  checks(t); aimText(); voiceText();
  const p = $("pill"), [c, s] = !cam.on ? ["", "Camera off"] : ai.state === "loading" ? ["", "Getting ready"] : ai.state === "error" ? ["bad", "AI not working"] : tab === "wound" ? found.length ? ["bad", "Wound in view"] : ["", "Looking for wounds"] : due ? ["bad", "Turn now"] : list.length ? ["warn", list.length === 1 ? "1 alert" : `${list.length} alerts`] : body ? ["ok", "All good"] : ["", "Nobody in view"];
  p.className = `pill ${c}`; p.lastElementChild.textContent = s;
}
/** How the body is lying, line by line. */
function checks(t) {
  const on = cam.on && body && posture !== "unknown"; $("checks-card").hidden = !on; $("spots-card").hidden = !Object.values(timer.loads).some((m) => m >= 1); if (on) {
    const side = posture === "left" || posture === "right", row = (n, v, c, w) => v == null ? "" : `<span>${n}</span><b class="${c}">${v} <small>${w}</small></b>`, d = (v) => `${Math.round(v)}°`;
    html($("checks"), (side ? row("Turned over", d(geo.tilt), geo.tilt > 40 || geo.tilt < 20 ? "warn" : "ok", geo.tilt > 40 ? "too far, aim for 30°" : geo.tilt < 20 ? "too little, aim for 30°" : "good") : "")
      + row("Upper body raised", geo.head == null ? null : d(geo.head), posture !== "prone" && geo.head > 30 ? "warn" : "ok", geo.head > 30 ? "over 30°" : "good")
      + (side ? "" : row("Body twist", geo.twist == null ? null : d(geo.twist), geo.twist > 20 ? "warn" : "ok", geo.twist > 20 ? "line up shoulders and hips" : "straight"))
      + row("Last moved", still == null ? null : still < 1 ? "just now" : mins(still), still >= 30 ? "warn" : "ok", still < 1 ? "" : "ago"));
  }
  html($("spots"), Object.entries(timer.loads).filter(([, m]) => m >= 1).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n, m]) => { const k = m / timer.interval; return `<div class="spot"><span>${esc(n[0].toUpperCase() + n.slice(1))}</span><div class="bar ${k >= 1 ? "bad" : k >= 0.6 ? "warn" : ""}"><i style="width:${Math.min(100, 100 * k)}%"></i></div><b>${mins(m)}</b></div>`; }).join(""));
}
function aimText() {
  const e = $("aim-t"); e.hidden = tab !== "wound" || !cam.on || !!shot;
  e.textContent = !set.find ? "Hold the wound inside the square" : findState === "failed" ? "Finding wounds doesn't work on this phone. Take a photo" : findState === "loading" ? "Getting ready to look for wounds…" : found.length ? "Possible wound found. Take a photo to check it" : "Move closer. Hold the wound inside the square";
  $("stage").classList.toggle("got", tab === "wound" && found.length > 0);
}
$("turned").onclick = () => { note("Marked as turned"); timer.turn(posture !== "unknown" ? posture : null, Date.now()); chimed = false; render(Date.now()); };

/* ---------- nurse ---------- */
let ringing = false;
function callNurse(why) { if (ringing) return; ringing = true; $("why").textContent = why; note(`Nurse called (${why.toLowerCase()})`); hand.listT = 0; $("alarm").hidden = false; const n = set.phone.replace(/[^\d+*#]/g, ""); $("tel").hidden = !n; if (n) { $("tel").href = `tel:${n}`; $("tel").textContent = `Phone ${set.phone}`; } alarm.start(); waves.pause(0); }
function stopNurse(how) { if (!ringing) return; ringing = false; note(`Alarm stopped (${how})`); hand.listT = 0; $("alarm").hidden = true; alarm.stop(); waves.pause(performance.now()); $("wave2").style.setProperty("--w", 0); }
$("nurse").onclick = () => callNurse("Called with the button"); $("stop").onclick = () => stopNurse("button");

/* ---------- voice ---------- */
const heard = (w) => { if (w === "help") callNurse("Called by voice"); else if (w === "stop") stopNurse("voice"); };
function voiceOn(on) { set.voice = $("s-voice").checked = on; saveSet(); if (on) V.start(heard).then(voiceText); else V.stop(); voiceText(); }
function voiceText() {
  const s = V.voice.state; $("voice").hidden = s === "on" || s === "loading"; $("say-stop").hidden = s !== "on";
  $("voice-t").textContent = s === "loading" ? "Getting voice ready (first time about 40 MB)" : s === "on" ? "Listening. Say “help” to call the nurse" : s === "denied" ? "The microphone isn't allowed here. Allow it for this page, or open the github.io address" : s === "failed" ? "Voice could not start on this phone" : "Call the nurse by saying “help”";
  $("ear").classList.toggle("on", s === "on"); $("ear").style.setProperty("--v", s === "on" ? V.voice.level.toFixed(2) : 0);
}
$("voice").onclick = () => voiceOn(true); $("s-voice").onchange = (e) => voiceOn(e.target.checked);

/* ---------- wound check ---------- */
const SITES = ["Tailbone", "Left hip", "Right hip", "Left heel", "Right heel", "Left ankle", "Right ankle", "Left elbow", "Right elbow", "Left shoulder blade", "Right shoulder blade", "Back of head", "Somewhere else"];
$("site").innerHTML = SITES.map((s) => `<option>${s}</option>`).join("");
const photo = $("photo"), pg = photo.getContext("2d");
let shot = null;       // { pic: canvas, line: my drawing, snapped, poly, mode: draw | scale | done, scale: [[x, y], [x, y]], ai }
function takePhoto(src, w, h) {
  const s = Math.min(1, 1600 / Math.max(w, h)), pic = document.createElement("canvas"); pic.width = Math.round(w * s); pic.height = Math.round(h * s); pic.getContext("2d", { willReadFrequently: true }).drawImage(src, 0, 0, pic.width, pic.height);
  shot = { pic, line: [], poly: null, snapped: null, mode: "draw", scale: null, ai: null };
  found = []; hits = 0; photo.width = pic.width; photo.height = pic.height; document.body.classList.add("editing"); $("w-take").hidden = true; $("w-edit").hidden = false; $("fluid").value = "none"; $("save").disabled = false; $("save").textContent = "Save this check"; step(); document.querySelector("main").scrollTop = 0;
  if (set.find) autoOutline(shot);
}
/** Outline the wound without drawing. */
async function autoOutline(s) {
  const { width: w, height: h } = s.pic, mine = () => shot === s && s.mode === "draw" && !s.line.length && finger === null; s.busy = true; step();
  try {
    const list = await findWounds(s.pic, w, h);
    s.busy = false; if (!mine()) return;
    if (!list.length) { s.warn = "No wound found. If you see one, draw a circle around it"; return step(); }
    s.all = list.map((f) => f.poly).sort((a, b) => W.area(b) - W.area(a)); s.line = s.poly = s.all[0]; s.auto = true;      // the biggest first
    s.mode = "done"; step(); classifyWound(s);
  } catch (e) { console.error(e); s.busy = false; if (mine()) step(); }
}
$("shoot").onclick = async () => { if (!cam.on) await startCamera(); else if (video.videoWidth) takePhoto(video, video.videoWidth, video.videoHeight); };
$("pick").onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  const url = URL.createObjectURL(f), im = new Image(); im.src = url;
  try { await im.decode(); takePhoto(im, im.naturalWidth, im.naturalHeight); } catch { $("pick-t").textContent = "That photo could not be opened. Choose another"; } finally { URL.revokeObjectURL(url); }
};
$("again").onclick = () => { shot = null; found = []; live = 0; document.body.classList.remove("editing"); $("w-take").hidden = false; $("w-edit").hidden = true; };
$("redo").onclick = () => { Object.assign(shot, { mode: "draw", line: [], poly: null, snapped: null, ai: null, auto: false }); step(); };
$("other").onclick = () => { const a = shot.all; shot.line = shot.poly = a[(a.indexOf(shot.line) + 1) % a.length]; step(); classifyWound(shot); };
$("own").onclick = () => { shot.poly = shot.poly === shot.line ? shot.snapped : shot.line; step(); };
$("scale").onclick = () => { shot.mode = shot.mode === "scale" ? "done" : "scale"; step(); };
$("fluid").onchange = () => step();

function step() {
  const m = shot.mode, h = $("w-hint");
  h.hidden = m === "done"; h.className = "hint" + (shot.warn ? " warn" : ""); h.textContent = shot.warn || (m === "scale" ? "Draw a line along the long side of the bank card" : shot.busy ? "Looking for the wound… or circle it with your finger" : "Draw a circle around the wound with your finger"); shot.warn = "";
  const many = shot.auto && shot.all.length > 1; $("other").hidden = !many; if (many) $("other").textContent = `Wound ${shot.all.indexOf(shot.line) + 1} of ${shot.all.length}. Next`;
  $("redo").textContent = shot.auto ? "Draw it myself" : "Draw again"; $("w-tools").hidden = m === "draw"; $("own").hidden = !shot.snapped; $("own").textContent = shot.poly === shot.line ? "Find the edge" : "Use my line"; $("scale").textContent = m === "scale" ? "Cancel" : shot.scale ? "Measure again" : "Measure size";
  $("save-card").hidden = m !== "done"; photo.parentElement.classList.toggle("done", m === "done"); paint();
  if (m === "done") measure(); else html($("result"), "");
}
function paint() {
  pg.drawImage(shot.pic, 0, 0); const lw = photo.width / Math.max(1, photo.clientWidth), poly = shot.poly || shot.line;
  const trace = (p, close) => { pg.beginPath(); p.forEach(([x, y], i) => i ? pg.lineTo(x, y) : pg.moveTo(x, y)); if (close) pg.closePath(); };
  const two = (c) => { pg.lineJoin = pg.lineCap = "round"; pg.strokeStyle = "#fff"; pg.lineWidth = 5 * lw; pg.stroke(); pg.strokeStyle = c; pg.lineWidth = 2.5 * lw; pg.stroke(); };
  if (shot.auto) for (const p of shot.all) if (p !== shot.line) { trace(p, true); pg.strokeStyle = "#fff"; pg.lineWidth = 2 * lw; pg.stroke(); }
  if (poly.length > 1) { trace(poly, !!shot.poly); two("#DC2626"); }
  if (shot.scale) { trace(shot.scale); two("#2563EB"); }
}
const where = (e) => { const r = photo.getBoundingClientRect(), k = photo.width / r.width; return [Math.max(0, Math.min(photo.width - 1, (e.clientX - r.left) * k)), Math.max(0, Math.min(photo.height - 1, (e.clientY - r.top) * k))]; };
let finger = null;
photo.onpointerdown = (e) => { if (!shot || shot.mode === "done" || finger !== null) return; finger = e.pointerId; photo.setPointerCapture(finger); const p = where(e); if (shot.mode === "draw") shot.line = [p]; else shot.scale = [p, p]; paint(); };
photo.onpointermove = (e) => { if (e.pointerId !== finger || !shot) return; const p = where(e); if (shot.mode === "draw") shot.line.push(p); else shot.scale[1] = p; paint(); };
photo.onpointercancel = () => { finger = null; if (shot?.mode === "draw") { shot.line = []; paint(); } };
photo.onpointerup = (e) => {
  if (e.pointerId !== finger || !shot) return; finger = null;
  if (shot.mode === "scale") { const [a, b] = shot.scale; if (Math.hypot(a[0] - b[0], a[1] - b[1]) < photo.width * 0.05) { shot.scale = null; shot.warn = "That line is too short. Draw it along the whole card"; } else shot.mode = "done"; return step(); }
  if (W.area(shot.line) < (photo.width * 0.02) ** 2) { shot.line = []; shot.warn = "Draw all the way around the wound"; return step(); }
  findEdge(); shot.mode = "done"; step(); classifyWound(shot);
};
function bounds(p) { const x = p.map((q) => q[0]), y = p.map((q) => q[1]); return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)]; }
/** A small copy of the picture around an outline, with the outline moved onto it. */
function around(poly, margin, most) {
  const [x1, y1, x2, y2] = bounds(poly), m = margin * Math.max(x2 - x1, y2 - y1), X = Math.max(0, Math.floor(x1 - m)), Y = Math.max(0, Math.floor(y1 - m)), w = Math.min(shot.pic.width, Math.ceil(x2 + m)) - X, h = Math.min(shot.pic.height, Math.ceil(y2 + m)) - Y, s = Math.min(1, most / Math.max(w, h));
  const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s)); const g = c.getContext("2d", { willReadFrequently: true }); g.imageSmoothingQuality = "high"; g.drawImage(shot.pic, X, Y, w, h, 0, 0, c.width, c.height);
  return { img: g.getImageData(0, 0, c.width, c.height), poly: poly.map(([x, y]) => [(x - X) * s, (y - Y) * s]), back: ([x, y]) => [x / s + X, y / s + Y], s };
}
function findEdge() { const a = around(shot.line, 0.5, 320), p = W.snap(a.img, a.poly); shot.snapped = p && p.map(a.back); shot.poly = shot.snapped || shot.line; }
async function classifyWound(s) {
  s.ai = "busy"; measure();
  try { s.ai = await heavy("wound", closeUp(s.pic, s.pic.width, s.pic.height, s.line)); } catch (e) { console.error(e); s.ai = "failed"; }
  if (shot === s && s.mode === "done") measure();
}
const STAGE = ["", "red skin, not open", "shallow open sore", "deep sore", "very deep sore"];
const label = (a) => !a || a === "busy" || a === "failed" ? "Wound" : a.sore >= 0.5 ? a.conf >= 0.5 ? `Bedsore, stage ${a.stage}` : "Bedsore, stage not sure" : "Wound";
function measure() {
  const a = around(shot.poly, 1.2, 640), px = shot.scale ? Math.hypot(shot.scale[0][0] - shot.scale[1][0], shot.scale[0][1] - shot.scale[1][1]) / 8.56 * a.s : null;     // a bank card is 8.56 cm long
  const r = shot.result = W.assess(a.img, a.poly, px, $("fluid").value), k = shot.ai, sore = k?.sore >= 0.5;
  const title = k === "busy" || !k ? "Checking…" : k === "failed" ? "Wound measured" : sore ? k.conf >= 0.5 ? `Looks like a bedsore, stage ${k.stage}` : "Looks like a bedsore" : shot.auto ? "Looks like an open wound" : "Doesn't look like a bedsore";
  const text = k === "busy" || !k ? "The first check takes longer (about 45 MB)" : k === "failed" ? "The bedsore AI could not run on this phone. The colours and size still work." : sore && k.conf < 0.5 ? `The AI isn't sure which stage. Best guess: stage ${k.stage}, ${STAGE[k.stage]}.` : sore ? `${STAGE[k.stage][0].toUpperCase() + STAGE[k.stage].slice(1)}. The AI is ${Math.round(100 * k.conf)}% sure of the stage.` : shot.auto ? "It doesn't look like a bedsore. Show it to a nurse or doctor." : "The AI doesn't see a bedsore here. It can be wrong, so keep an eye on it.";
  const t = W.TISSUES.filter(([n]) => r.tissue[n] >= 0.01);
  html($("result"), `<div class="card"><h2>${title}</h2><div class="sub">${text}</div>
    <div class="tissue">${t.map(([n, , c]) => `<i style="width:${100 * r.tissue[n]}%;background:${c}"></i>`).join("")}</div><div class="key">${t.map(([n, l, c]) => `<span><i style="background:${c}"></i>${l} ${Math.round(100 * r.tissue[n])}%</span>`).join("")}</div>
    <div class="kv">${r.area ? `<span>Size</span><b>${r.length.toFixed(1)} × ${r.width.toFixed(1)} cm (${r.area.toFixed(1)} cm²)</b><span>Healing score (PUSH)</span><b>${r.push.total} of 17 (low is good)</b>` : `<span>Size</span><b>Tap Measure size</b>`}<span>Skin around it</span><b${r.red ? ` style="color:var(--bad)"` : ""}>${r.red ? "Red. Show a nurse" : "Not extra red"}</b></div></div>`);
}
$("save").onclick = async () => {
  const [x1, y1, x2, y2] = bounds(shot.poly), c = document.createElement("canvas"), side = 1.5 * Math.max(x2 - x1, y2 - y1); c.width = c.height = 200; const k = 200 / side; c.getContext("2d").setTransform(k, 0, 0, k, 100 - (x1 + x2) / 2 * k, 100 - (y1 + y2) / 2 * k); c.getContext("2d").drawImage(shot.pic, 0, 0);
  const r = shot.result; $("save").disabled = true;
  try { await store.add({ time: Date.now(), site: $("site").value, label: label(shot.ai), area: r.area || null, length: r.length || null, width: r.width || null, push: r.push?.total ?? null, tissue: r.tissue, thumb: c.toDataURL("image/jpeg", 0.8) }); navigator.storage?.persist?.(); $("save").textContent = "Saved"; note(`Wound check saved (${$("site").value.toLowerCase()})`); } catch (e) { console.error(e); $("save").disabled = false; $("save").textContent = "Could not save. Try again"; }
};

/* ---------- records ---------- */
async function renderRecords() {
  let list = []; try { list = await store.all(); } catch { /* private mode */ }
  if (!list.length) return html($("records"), `<div class="card"><h2>No checks yet</h2><div class="sub">Take a photo of a wound and save it. Check again every day to see if it is healing.</div></div>`);
  const by = {}; for (const c of list.sort((a, b) => b.time - a.time)) (by[c.site] ||= []).push(c);
  html($("records"), Object.entries(by).map(([site, cs]) => { const t = W.trend(cs); return `<div class="card"><h2>${esc(site)}</h2>${t ? `<div class="trend ${t.pct <= -5 ? "good" : t.pct >= 5 ? "poor" : ""}">${t.status} (${t.pct > 0 ? "+" : ""}${t.pct.toFixed(0)}% a week)</div>` : `<div class="sub">Measure the size on two different days to see if it is healing.</div>`}
    ${cs.map((c) => `<div class="rec"><img src="${c.thumb}" alt=""><div><b>${esc(c.label)}</b><div class="sub">${new Date(c.time).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}${c.area ? ` · ${c.area.toFixed(1)} cm²` : ""}</div></div><button data-del="${c.id}" aria-label="Delete">×</button></div>`).join("")}</div>`; }).join(""));
}
$("records").onclick = async (e) => { const b = e.target.closest("[data-del]"); if (!b) return; if (!b.classList.contains("sure")) { b.classList.add("sure"); b.textContent = "Delete?"; setTimeout(() => { b.classList.remove("sure"); b.textContent = "×"; }, 3000); } else { await store.remove(+b.dataset.del); renderRecords(); } };

function renderLog() {
  const day = (t) => new Date(t).toDateString();
  html($("log"), log.length ? log.slice(0, 40).map((e, i) => `${!i || day(e.t) !== day(log[i - 1].t) ? `<h3>${day(e.t) === day(Date.now()) ? "Today" : new Date(e.t).toLocaleDateString([], { weekday: "long", day: "numeric", month: "short" })}</h3>` : ""}<div class="ev"><span>${new Date(e.t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>${esc(e.text)}</div>`).join("") : `<div class="sub">Turns and nurse calls show up here.</div>`);
}

/* ---------- settings ---------- */
$("s-point").checked = set.point; $("s-find").checked = set.find; $("s-voice").checked = set.voice; $("s-point").onchange = (e) => { set.point = e.target.checked; saveSet(); }; $("s-find").onchange = (e) => { set.find = e.target.checked; found = []; saveSet(); };
$("s-turn").value = set.turn; $("s-phone").value = set.phone; $("s-wave").checked = set.wave; $("s-lines").checked = set.lines;
$("s-turn").onchange = (e) => { timer.interval = set.turn = +e.target.value; chimed = false; saveSet(); }; $("s-phone").oninput = (e) => { set.phone = e.target.value.trim(); saveSet(); };
$("s-wave").onchange = (e) => { set.wave = e.target.checked; saveSet(); }; $("s-lines").onchange = (e) => { set.lines = e.target.checked; saveSet(); };
let sw = null; try { sw = navigator.serviceWorker; } catch { /* not allowed on this page */ }
sw?.register("sw.js").catch(() => { $("offline-card").hidden = true; });
if (!sw) $("offline-card").hidden = true;
sw?.addEventListener("message", ({ data: { offline: p } }) => { if (p === undefined) return; $("offline").disabled = p >= 0; $("offline").textContent = p < 0 ? "Stopped. Try again" : p >= 1 ? "Saved. Works without internet" : `Saving ${Math.round(100 * p)}%`; });
$("offline").onclick = async () => { if (!sw?.controller) return void ($("offline").textContent = "Reload the page, then try again"); $("offline").disabled = true; $("offline").textContent = "Saving 0%"; navigator.storage?.persist?.(); sw.controller.postMessage("offline"); };

show("watch"); render(Date.now()); requestAnimationFrame(tick);
