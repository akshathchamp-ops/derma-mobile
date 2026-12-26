import { classify, Smoother, TurnTimer, Geometry, Movement, pressureZones, torsoSeen, advice, NAMES, nextName } from "./body.js";
import { Waves, isPaw, ANIMALS, ANIMAL_BONES, ANIMAL_BONY, ANIMAL_SPOTS } from "./hands.js";
import * as W from "./wound.js";
import * as alarm from "./alarm.js";
import * as store from "./store.js";

const $ = (id) => document.getElementById(id), root = document.documentElement;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const html = (el, h) => { if (el._h !== h) el.innerHTML = el._h = h; };
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const mins = (m) => m >= 60 ? `${Math.floor(m / 60)} h ${Math.floor(m % 60)} min` : `${Math.floor(m)} min`;
const set = { turn: 120, phone: "", wave: true, lines: true, front: false, ...read("settings", {}) };
const saveSet = () => write("settings", set);

/* ---------- screens, dark mode ---------- */
let tab = "watch";
function show(t) {
  tab = document.body.dataset.tab = t;
  for (const b of $("tabs").children) b.classList.toggle("on", b.dataset.t === t);
  document.querySelector("main").scrollTop = 0;
  if (t === "records") renderRecords();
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
  awake(); loadWatch();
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
    const V = await import("../vendor/mediapipe/vision_bundle.mjs");
    const wasm = { wasmLoaderPath: file("vendor/mediapipe/vision_wasm_internal.js"), wasmBinaryPath: file("vendor/mediapipe/vision_wasm_internal.wasm") };
    const make = async (C, model, opts) => {                              // the phone's graphics chip, or the processor if that fails
      let err; for (const delegate of ["GPU", "CPU"]) try { return await C.createFromOptions(wasm, { baseOptions: { modelAssetPath: file(`models/${model}`), delegate }, runningMode: "VIDEO", ...opts }); } catch (e) { err = e; }
      throw err;
    };
    ai.pose = await make(V.PoseLandmarker, "pose_landmarker_lite.task", { numPoses: 1 }); ai.state = "ready";
    ai.hands = await make(V.HandLandmarker, "hand_landmarker.task", { numHands: 2 }).catch(() => null);
    ai.things = await make(V.ObjectDetector, "efficientdet_lite0.tflite", { scoreThreshold: 0.45, maxResults: 5, categoryAllowlist: ANIMALS }).catch(() => null);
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
  const watching = cam.on && ai.pose && (tab === "watch" || ringing) && video.readyState >= 2;
  if (watching && video.currentTime !== last) {
    last = video.currentTime; frame++; stamp = Math.max(stamp + 1, Math.round(now));
    try { look(now, t); fault = 0; } catch (e) { if (++fault === 1) console.error(e); if (fault > 30) { ai.state = "error"; ai.pose = null; ai.detail = String(e?.message || e); } }
    draw();
  }
  if (now - uiAt > 500) { uiAt = now; if (timer.update(watching ? posture : "unknown", t)) chimed = false; write("timer", timer.save()); render(t); }
}
function look(now, t) {
  const aspect = video.videoWidth / video.videoHeight;
  const lm = ai.pose.detectForVideo(video, stamp).landmarks[0] || null;
  if (ai.things && now - thingsAt > 500) { thingsAt = now; seeAnimals(ai.things.detectForVideo(video, stamp).detections, aspect, now, t); }
  // the pose model sometimes takes an animal for a person
  const onAnimal = lm && animals.some((a) => { const c = [11, 12, 23, 24].reduce((s, i) => [s[0] + lm[i].x / 4, s[1] + lm[i].y / 4], [0, 0]), ys = lm.map((p) => p.y); return c[0] > a.box[0] && c[0] < a.box[2] && c[1] > a.box[1] && c[1] < a.box[3] && Math.max(...ys) - Math.min(...ys) < 1.2 * (a.box[3] - a.box[1]); });
  body = lm && !onAnimal && torsoSeen(lm) ? lm : null;
  posture = smooth.update(classify(body, aspect).label);
  geo = geometry.update(body, aspect, posture); still = body ? move.update(body, t) : still;
  if (ai.hands && frame % 2 === 0 && (set.wave || ringing)) {
    const seen = ai.hands.detectForVideo(video, stamp).landmarks;
    const hands = seen.filter((h) => !isPaw(h, animals, lm && !onAnimal ? lm : null, aspect));
    const w = waves.update(hands, aspect, ringing, now);
    if (w === "call") callNurse(); else if (w === "stop") stopNurse();
    $("nurse").style.setProperty("--w", ringing ? 0 : waves.progress); $("wave2").style.setProperty("--w", ringing ? waves.progress : 0);
  }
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

const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [27, 31], [28, 32]];
function draw() {
  const g = over.getContext("2d"), r = devicePixelRatio || 1, cw = over.clientWidth, ch = over.clientHeight; if (!cw) return;
  if (over.width !== Math.round(cw * r) || over.height !== Math.round(ch * r)) { over.width = Math.round(cw * r); over.height = Math.round(ch * r); }
  g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, cw, ch); if (tab !== "watch") return;
  const s = Math.min(cw / video.videoWidth, ch / video.videoHeight), w = video.videoWidth * s, h = video.videoHeight * s, ox = (cw - w) / 2, oy = (ch - h) / 2;
  const P = (x, y) => [ox + (set.front ? 1 - x : x) * w, oy + y * h];
  const bones = (list, pt, ok) => { g.lineCap = "round"; for (const [lw, c] of [[5, "rgba(17,17,17,.5)"], [2.5, "#fff"]]) { g.lineWidth = lw; g.strokeStyle = c; g.beginPath(); for (const [a, b] of list) if (ok(a) && ok(b)) { g.moveTo(...pt(a)); g.lineTo(...pt(b)); } g.stroke(); } };
  const dot = ([x, y], c, R) => { g.beginPath(); g.arc(x, y, R, 0, 7); g.fillStyle = c; g.fill(); g.lineWidth = 1.5; g.strokeStyle = "#fff"; g.stroke(); };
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
  $("pos-sub").textContent = !cam.on ? "Start the camera to begin" : ai.state === "loading" ? "The first time takes a minute (about 35 MB)" : ai.state === "error" ? `This phone could not run the AI. ${ai.detail}`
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
  const p = $("pill"), [c, s] = !cam.on ? ["", "Camera off"] : ai.state === "loading" ? ["", "Getting ready"] : ai.state === "error" ? ["bad", "AI not working"] : tab === "wound" ? ["", "Not watching"] : due ? ["bad", "Turn now"] : list.length ? ["warn", list.length === 1 ? "1 alert" : `${list.length} alerts`] : body ? ["ok", "All good"] : ["", "Nobody in view"];
  p.className = `pill ${c}`; p.lastElementChild.textContent = s;
}
$("turned").onclick = () => { timer.turn(posture !== "unknown" ? posture : null, Date.now()); chimed = false; render(Date.now()); };

/* ---------- nurse ---------- */
let ringing = false;
function callNurse() { if (ringing) return; ringing = true; $("alarm").hidden = false; const n = set.phone.replace(/[^\d+*#]/g, ""); $("tel").hidden = !n; if (n) { $("tel").href = `tel:${n}`; $("tel").textContent = `Phone ${set.phone}`; } alarm.start(); waves.pause(0); }
function stopNurse() { ringing = false; $("alarm").hidden = true; alarm.stop(); waves.pause(performance.now()); $("wave2").style.setProperty("--w", 0); }
$("nurse").onclick = callNurse; $("stop").onclick = stopNurse;

/* ---------- wound check ---------- */
const SITES = ["Tailbone", "Left hip", "Right hip", "Left heel", "Right heel", "Left ankle", "Right ankle", "Left elbow", "Right elbow", "Left shoulder blade", "Right shoulder blade", "Back of head", "Somewhere else"];
$("site").innerHTML = SITES.map((s) => `<option>${s}</option>`).join("");
const photo = $("photo"), pg = photo.getContext("2d");
let shot = null;       // { pic: canvas, line: my drawing, snapped, poly, mode: draw | scale | done, scale: [[x, y], [x, y]], ai }
function takePhoto(src, w, h) {
  const s = Math.min(1, 1600 / Math.max(w, h)), pic = document.createElement("canvas"); pic.width = Math.round(w * s); pic.height = Math.round(h * s); pic.getContext("2d", { willReadFrequently: true }).drawImage(src, 0, 0, pic.width, pic.height);
  shot = { pic, line: [], poly: null, snapped: null, mode: "draw", scale: null, ai: null };
  photo.width = pic.width; photo.height = pic.height; document.body.classList.add("editing"); $("w-take").hidden = true; $("w-edit").hidden = false; $("fluid").value = "none"; $("save").disabled = false; $("save").textContent = "Save this check"; step(); document.querySelector("main").scrollTop = 0;
}
$("shoot").onclick = async () => { if (!cam.on) await startCamera(); else if (video.videoWidth) takePhoto(video, video.videoWidth, video.videoHeight); };
$("pick").onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  const url = URL.createObjectURL(f), im = new Image(); im.src = url;
  try { await im.decode(); takePhoto(im, im.naturalWidth, im.naturalHeight); } catch { $("pick-t").textContent = "That photo could not be opened. Choose another"; } finally { URL.revokeObjectURL(url); }
};
$("again").onclick = () => { shot = null; document.body.classList.remove("editing"); $("w-take").hidden = false; $("w-edit").hidden = true; };
$("redo").onclick = () => { Object.assign(shot, { mode: "draw", line: [], poly: null, snapped: null, ai: null }); step(); };
$("own").onclick = () => { shot.poly = shot.poly === shot.line ? shot.snapped : shot.line; step(); };
$("scale").onclick = () => { shot.mode = shot.mode === "scale" ? "done" : "scale"; step(); };
$("fluid").onchange = () => step();

function step() {
  const m = shot.mode, h = $("w-hint");
  h.hidden = m === "done"; h.className = "hint" + (shot.warn ? " warn" : ""); h.textContent = shot.warn || (m === "scale" ? "Draw a line along the long side of the bank card" : "Draw a circle around the wound with your finger"); shot.warn = "";
  $("w-tools").hidden = m === "draw"; $("own").hidden = !shot.snapped; $("own").textContent = shot.poly === shot.line ? "Find the edge" : "Use my line"; $("scale").textContent = m === "scale" ? "Cancel" : shot.scale ? "Measure again" : "Measure size";
  $("save-card").hidden = m !== "done"; photo.parentElement.classList.toggle("done", m === "done"); paint();
  if (m === "done") measure(); else html($("result"), "");
}
function paint() {
  pg.drawImage(shot.pic, 0, 0); const lw = photo.width / Math.max(1, photo.clientWidth), poly = shot.poly || shot.line;
  const trace = (p, close) => { pg.beginPath(); p.forEach(([x, y], i) => i ? pg.lineTo(x, y) : pg.moveTo(x, y)); if (close) pg.closePath(); };
  const two = (c) => { pg.lineJoin = pg.lineCap = "round"; pg.strokeStyle = "#fff"; pg.lineWidth = 5 * lw; pg.stroke(); pg.strokeStyle = c; pg.lineWidth = 2.5 * lw; pg.stroke(); };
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
  const [x1, y1, x2, y2] = bounds(s.line), side = Math.min(2.2 * Math.max(x2 - x1, y2 - y1), Math.max(s.pic.width, s.pic.height));
  const clampTo = (c, n) => side >= n ? n / 2 : Math.max(side / 2, Math.min(n - side / 2, c));        // stay inside the photo
  try { s.ai = await heavy("wound", square(s.pic, clampTo((x1 + x2) / 2, s.pic.width), clampTo((y1 + y2) / 2, s.pic.height), side, 224)); } catch (e) { console.error(e); s.ai = "failed"; }
  if (shot === s && s.mode === "done") measure();
}
const STAGE = ["", "red skin, not open", "shallow open sore", "deep sore", "very deep sore"];
const label = (a) => !a || a === "busy" || a === "failed" ? "Wound" : a.sore >= 0.5 ? a.conf >= 0.5 ? `Bedsore, stage ${a.stage}` : "Bedsore, stage not sure" : "Wound";
function measure() {
  const a = around(shot.poly, 1.2, 640), px = shot.scale ? Math.hypot(shot.scale[0][0] - shot.scale[1][0], shot.scale[0][1] - shot.scale[1][1]) / 8.56 * a.s : null;     // a bank card is 8.56 cm long
  const r = shot.result = W.assess(a.img, a.poly, px, $("fluid").value), k = shot.ai, sore = k?.sore >= 0.5;
  const title = k === "busy" || !k ? "Checking…" : k === "failed" ? "Wound measured" : sore ? k.conf >= 0.5 ? `Looks like a bedsore, stage ${k.stage}` : "Looks like a bedsore" : "Doesn't look like a bedsore";
  const text = k === "busy" || !k ? "The first check takes longer (about 45 MB)" : k === "failed" ? "The bedsore AI could not run on this phone. The colours and size still work." : sore && k.conf < 0.5 ? `The AI isn't sure which stage. Best guess: stage ${k.stage}, ${STAGE[k.stage]}.` : sore ? `${STAGE[k.stage][0].toUpperCase() + STAGE[k.stage].slice(1)}. The AI is ${Math.round(100 * k.conf)}% sure of the stage.` : "The AI doesn't see a bedsore here. It can be wrong, so keep an eye on it.";
  const t = W.TISSUES.filter(([n]) => r.tissue[n] >= 0.01);
  html($("result"), `<div class="card"><h2>${title}</h2><div class="sub">${text}</div>
    <div class="tissue">${t.map(([n, , c]) => `<i style="width:${100 * r.tissue[n]}%;background:${c}"></i>`).join("")}</div><div class="key">${t.map(([n, l, c]) => `<span><i style="background:${c}"></i>${l} ${Math.round(100 * r.tissue[n])}%</span>`).join("")}</div>
    <div class="kv">${r.area ? `<span>Size</span><b>${r.length.toFixed(1)} × ${r.width.toFixed(1)} cm (${r.area.toFixed(1)} cm²)</b><span>Healing score (PUSH)</span><b>${r.push.total} of 17 (low is good)</b>` : `<span>Size</span><b>Tap Measure size</b>`}<span>Skin around it</span><b${r.red ? ` style="color:var(--bad)"` : ""}>${r.red ? "Red. Show a nurse" : "Not extra red"}</b></div></div>`);
}
$("save").onclick = async () => {
  const [x1, y1, x2, y2] = bounds(shot.poly), c = document.createElement("canvas"), side = 1.5 * Math.max(x2 - x1, y2 - y1); c.width = c.height = 200; const k = 200 / side; c.getContext("2d").setTransform(k, 0, 0, k, 100 - (x1 + x2) / 2 * k, 100 - (y1 + y2) / 2 * k); c.getContext("2d").drawImage(shot.pic, 0, 0);
  const r = shot.result; $("save").disabled = true;
  try { await store.add({ time: Date.now(), site: $("site").value, label: label(shot.ai), area: r.area || null, length: r.length || null, width: r.width || null, push: r.push?.total ?? null, tissue: r.tissue, thumb: c.toDataURL("image/jpeg", 0.8) }); navigator.storage?.persist?.(); $("save").textContent = "Saved"; } catch (e) { console.error(e); $("save").disabled = false; $("save").textContent = "Could not save. Try again"; }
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

/* ---------- settings ---------- */
$("s-turn").value = set.turn; $("s-phone").value = set.phone; $("s-wave").checked = set.wave; $("s-lines").checked = set.lines;
$("s-turn").onchange = (e) => { timer.interval = set.turn = +e.target.value; chimed = false; saveSet(); }; $("s-phone").oninput = (e) => { set.phone = e.target.value.trim(); saveSet(); };
$("s-wave").onchange = (e) => { set.wave = e.target.checked; saveSet(); }; $("s-lines").onchange = (e) => { set.lines = e.target.checked; saveSet(); };
let sw = null; try { sw = navigator.serviceWorker; } catch { /* not allowed on this page */ }
sw?.register("sw.js").catch(() => { $("offline-card").hidden = true; });
if (!sw) $("offline-card").hidden = true;
sw?.addEventListener("message", ({ data: { offline: p } }) => { if (p === undefined) return; $("offline").disabled = p >= 0; $("offline").textContent = p < 0 ? "Stopped. Try again" : p >= 1 ? "Saved. Works without internet" : `Saving ${Math.round(100 * p)}%`; });
$("offline").onclick = async () => { if (!sw?.controller) return void ($("offline").textContent = "Reload the page, then try again"); $("offline").disabled = true; $("offline").textContent = "Saving 0%"; navigator.storage?.persist?.(); sw.controller.postMessage("offline"); };

show("watch"); render(Date.now()); requestAnimationFrame(tick);
