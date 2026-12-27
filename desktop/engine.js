// The part that is Python on the Mac (derma/engine.py, derma/ui/server.py), here inside the browser. It takes pictures from the
// camera, asks the AI workers, and gives the page (app.js) the same state object the Mac server sends. Nothing leaves this computer.
import * as R from "./rules.js";
import { pickPointer, isPaw, palmOf, shape } from "./pointer.js";
import { ScreenGuard, blackOut } from "./guard.js";
import * as gemma from "./gemma.js";
import * as V from "../js/voice.js";

const time = () => Date.now() / 1000, r2 = (v) => v == null ? null : Math.round(v * 100) / 100;
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private window */ } };
const edition = document.documentElement.dataset.edition;

/** A worker that answers one question at a time: call(job, args). */
class Mind {
  constructor(url, module) { this.w = new Worker(new URL(url, import.meta.url), module ? { type: "module" } : undefined); this.open = new Map(); this.n = 0; this.busy = false; this.state = "loading"; this.detail = "";
    this.w.onmessage = ({ data }) => { const p = this.open.get(data.id); this.open.delete(data.id); data.error !== undefined ? p[1](new Error(data.error)) : p[0](data.ok); };
    this.w.onerror = (e) => { const err = new Error(e.message || "could not start"); for (const p of this.open.values()) p[1](err); this.open.clear(); }; }
  call(job, args = {}) { return new Promise((ok, no) => { const id = ++this.n; this.open.set(id, [ok, no]); this.w.postMessage({ id, job, args }, args.img ? [args.img] : []); }); }
  async start(args) { try { this.on = await this.call("start", args); this.state = "ready"; } catch (e) { console.error(e); this.state = "unavailable"; this.detail = e.message; } return this.state === "ready"; }
}

const pose = new Mind("body-worker.js"), hands = new Mind("body-worker.js"), net = new Mind("net-worker.js", true), eyes = new Mind("cv-worker.js");
const guard = new ScreenGuard(), smoother = new R.PostureSmoother(), geometry = new R.BodyGeometry(), zoo = new R.AnimalTracker(), last = { p: null, pinch: false, box: null };
const set = { turn: 120, scale: null, mic: true, gemma: false, camera: null, ...read("desk-settings", {}) }, save = () => write("desk-settings", set);
const mon = new R.RepositionMonitor(set.turn, time()), move = new R.MovementTracker(time());
if (edition !== "wound") { mon.restore(read("desk-timer", null), time()); }
const history = read("desk-wounds", {}), log = [];
let video = null, tell = null, frame = { w: 16, h: 9, n: 0, time: 0 };
let body = null, posture = R.UNKNOWN, reading = { label: R.UNKNOWN, confidence: 0, features: {} }, geom = {}, outline = null, twist = null, bodyAt = 0;
let people = [], animals = [], peopleAt = 0, animalsAt = 0;
let pointer = null, pointerAt = 0, palms = null, handPts = null, handsAt = 0, handsOn = true, far = 0;
let wound = null, fresh = null, scan = { state: "loading", detail: "" }, classifier = { state: "loading", label: "", conf: 0, detail: "" };
const alarm = { active: false, since: 0, source: "" }, heard = { word: "", at: 0 }, alerts = new Map();
const camera = { state: "starting", detail: "", source: "Camera", id: null, items: [], busy: false, stream: null, paused: false, fps: 0, ai: 0 };

function note(kind, text, at = time()) { log.unshift({ time: at, kind, text }); log.length = Math.min(log.length, 1000); }

/* ---------- camera ---------- */
let asked = 0;
async function openCamera(id = set.camera) {
  const n = ++asked; clearTimeout(camera.again);
  if (!navigator.mediaDevices?.getUserMedia) return fail("This browser gives no camera to this page. Open Derma with its https:// address in Chrome, Edge, Safari or Firefox.");
  camera.stream?.getTracks().forEach((t) => t.stop()); camera.stream = null; camera.state = "starting"; push();
  const want = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } };
  try {
    let s; try { s = await navigator.mediaDevices.getUserMedia({ audio: false, video: id ? { ...want, deviceId: { exact: id } } : want }); }
    catch (e) { if (!id || !["OverconstrainedError", "NotFoundError"].includes(e.name)) throw e; s = await navigator.mediaDevices.getUserMedia({ audio: false, video: want }); }     // that camera is unplugged: any other
    if (n !== asked) return s.getTracks().forEach((t) => t.stop());
    const t = s.getVideoTracks()[0]; camera.stream = s; camera.id = t.getSettings().deviceId || id; camera.source = t.label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)$/i, "") || "Camera"; camera.detail = "";
    video.srcObject = s; await video.play(); if (n !== asked) return;
    if (camera.paused) video.pause();
    t.onended = () => { if (camera.stream === s) { camera.stream = null; fail("The camera stopped sending pictures. Pick another camera above, or unplug and replug it.", true); } };
    camera.live = true; camera.state = pose.state === "loading" ? "starting" : camera.paused ? "paused" : "live"; note("session", `Camera: ${camera.source}`); listCameras(); awake();
    if (set.mic && V.voice.state === "off") listen(true);
  } catch (e) {
    if (n !== asked) return;
    const how = { NotAllowedError: "The camera is blocked. Click the camera or lock icon next to the web address, choose Allow, then press Try again.", NotFoundError: "No camera found. Plug one in; it starts by itself.", NotReadableError: "Another app is using the camera. Close it (Zoom, FaceTime, Teams, ...), then press Try again." };
    fail(how[e.name] || `The camera could not be opened. ${e.message}`, e.name !== "NotAllowedError");
  }
}
function fail(detail, retry) { camera.live = false; Object.assign(camera, { state: "error", detail, fps: 0, ai: 0 }); body = outline = pointer = null; if (retry) camera.again = setTimeout(() => openCamera(), 4000); push(); }
async function listCameras() {
  camera.busy = true;
  try { camera.items = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput" && d.deviceId).map((d, i) => ({ id: d.deviceId, label: d.label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)$/i, "") || `Camera ${i}`, size: null })); } catch { /* not allowed yet */ }
  camera.busy = false;
}
let lock = null; async function awake() { try { if (!lock || lock.released) lock = await navigator.wakeLock?.request("screen"); } catch { /* low battery */ } }

/* ---------- pictures to the workers: each gets the newest one when it is free ---------- */
let lastTime = -1, lastSeen = 0, aiAt = 0, bodies = 0;
/** The newest picture, at most this wide. */
function grab(most) { const w = video.videoWidth, h = video.videoHeight, k = Math.min(1, most / w); return createImageBitmap(video, k < 1 ? { resizeWidth: Math.round(w * k), resizeHeight: Math.round(h * k), resizeQuality: "medium" } : {}); }
async function ask(mind, job, make, use) {
  if (mind.state !== "ready" || mind.busy) return;
  mind.busy = true; try { const args = await make(); if (args) use(await mind.call(job, args)); mind.faults = 0; } catch (e) { if (camera.live && (mind.faults = (mind.faults || 0) + 1) > 20) { mind.state = "unavailable"; mind.detail = e.message; } if (mind.faults === 1) console.error(job, e); } finally { mind.busy = false; }
}
function picture() {
  if (!camera.live || video.readyState < 2 || !video.videoWidth) return;
  const now = time(), t = video.currentTime, isNew = t !== lastTime; lastTime = t;
  const k = Math.min(1, 1280 / video.videoWidth); frame.w = Math.round(video.videoWidth * k); frame.h = Math.round(video.videoHeight * k);
  if (isNew) { const dt = Math.max(1e-3, now - lastSeen); if (lastSeen) camera.fps = camera.fps && dt < 1 ? 0.95 * camera.fps + 0.05 / dt : 1 / dt; lastSeen = now; frame.n++; }
  if (!isNew && !camera.paused) return;
  ask(pose, "pose", async () => ({ img: await grab(960) }), sawBody);
  if (handsOn) ask(hands, "hands", handPicture, sawHands);
  if (guard.looking || wound) ask(eyes, "look", eyePicture, sawScreen);
}
async function handPicture() {
  const now = time(), old = body && now - bodyAt < 0.6 ? body : null, img = await grab(1280); if (!guard.active(now)) return { img, body: old };
  const c = new OffscreenCanvas(img.width, img.height), g = c.getContext("2d"); g.drawImage(img, 0, 0); img.close();                    // the TV's copy of a hand must not count
  const [ppl, spots] = kept(); blackOut(g, c.width, c.height, (x, y) => [x * c.width, y * c.height], guard.quad, ppl, spots, 0.035 * c.width); return { img: c.transferToImageBitmap(), body: old };
}
/** What stays visible in front of the screen: people, and hands the body model sees. */
const kept = () => [[outline, ...people.filter((p) => !p.reflection).map((p) => p.poly)].filter(Boolean), body ? [15, 16, 17, 18, 19, 20, 21, 22].filter((i) => body[i][3] >= 0.3).map((i) => body[i].slice(0, 2)) : []];
let eyeAt = 0;
async function eyePicture() {
  const now = time(), look = guard.looking && now - eyeAt > (guard.active(now) ? 0.1 : 0.25); if (!look && !wound) return null; if (look) eyeAt = now;
  if (fresh) { const f = fresh; fresh = null; return { img: f, layout: null, wound: { poly: wound.poly, scale: set.scale, exudate: wound.exudate }, fresh: true }; }
  return { img: await grab(1280), layout: look ? guard.layout : null, wound: wound && { poly: wound.poly, scale: set.scale, exudate: wound.exudate } };
}
/** Everyone in the room (people and animals), a few times a second; faster with an animal in view, so its joints follow. */
async function watchRoom() {
  for (;;) {
    await new Promise((ok) => setTimeout(ok, animals.length ? 30 : 250));
    if (net.state !== "ready" || !camera.live) continue;
    try {
      const t0 = time(), { people: p, animals: a } = await net.call("see", { img: await grab(1280), joints: jointsOn }), now = time(), mirror = (o) => guard.isReflection(o.poly || [[o.box[0], o.box[1]], [o.box[2], o.box[1]], [o.box[2], o.box[3]], [o.box[0], o.box[3]]], now);
      lookTook = now - t0; people = p.map((q) => ({ ...q, reflection: mirror(q) })); peopleAt = now;
      const real = a.filter((q) => !mirror(q)); for (const q of real) R.smoothJoints(q, animals); animals = real; if (real.length) animalsAt = now, held = real; sawAnimals(now);
      const main = people.find((q) => !q.reflection); if (!body && main) guard.track(main.poly || [main.box.slice(0, 2), main.box.slice(2)], now);
    } catch (e) { console.error(e); if (jointsOn && /animal/.test(e.message)) jointsOn = false; await new Promise((ok) => setTimeout(ok, 1000)); }
  }
}
let lookTook = 0, jointsOn = true, held = [], animalLogged = null;
/* ---------- what came back ---------- */
function sawBody({ landmarks: lm, outline: o }) {
  const now = time(), aspect = frame.w / frame.h; bodies++; const dt = Math.max(1e-3, now - aiAt); if (aiAt) camera.ai = camera.ai && dt < 2 ? 0.9 * camera.ai + 0.1 / dt : 1 / dt; aiAt = now;
  if (lm) {                                                                                         // the TV's copy of someone, or an animal taken for a person: nobody
    const seen = lm.filter((p) => p[3] >= 0.5), pts = seen.length < 4 ? lm : seen; if (guard.isReflection(pts, now) || onAnimal(lm)) lm = o = null; else guard.track(pts, now);
  }
  body = lm; outline = o; if (lm) bodyAt = now;
  reading = R.classifyPosture(lm, aspect); posture = smoother.update(reading.label); geom = geometry.update(lm, aspect, posture); twist = R.trunkTwist(lm, aspect); still = move.update(lm, now);
  if (camera.state === "starting") camera.state = camera.paused ? "paused" : "live";
  step(now);
}
let still = 0;
function onAnimal(lm) {
  const c = [11, 12, 23, 24].reduce((s, i) => [s[0] + lm[i][0] / 4, s[1] + lm[i][1] / 4], [0, 0]), ys = lm.map((p) => p[1]), tall = Math.max(...ys) - Math.min(...ys);
  return animals.some((a) => c[0] > a.box[0] && c[0] < a.box[2] && c[1] > a.box[1] && c[1] < a.box[3] && tall < 1.2 * (a.box[3] - a.box[1]) && !people.some((p) => R.boxIou(p.box, a.box) > 0.3 || (c[0] > p.box[0] && c[0] < p.box[2] && c[1] > p.box[1] && c[1] < p.box[3])));
}
function sawHands({ hands: list, far: n }) {
  const now = time(), aspect = frame.w / frame.h, keep = Math.max(1, 3 * lookTook), zooNow = animals.length ? animals : now - animalsAt < keep ? held : [], ppl = now - peopleAt < keep ? people : [];
  let own = zooNow.length ? list.filter((h) => !isPaw(palmOf(h), zooNow, ppl, aspect)) : list; far = own.length ? n : 0;          // paws never control anything
  if (net.state === "loading" || (net.state === "ready" && !peopleAt)) own = [];                       // nobody knows yet whether that is a hand or a paw
  handsAt = now; handPts = own; palms = own.length ? { t: now, hands: own.map((h) => { const [px, py] = palmOf(h); const f = shape(h, frame.w, frame.h); return { px, py, open: f.open, flat: f.open && f.pinch > 0.35 }; }).sort((a, b) => a.px - b.px) } : null;
  const p = handsOn ? pickPointer(own, frame.w, frame.h, guard.toPage(now), last, now - bodyAt < 0.6 ? body : null) : null; if (p) { pointer = { ...p, t: now }; pointerAt = now; }
  push();
}
function sawScreen(r) {
  if (r.screen) guard.found(r.screen, time());
  if (r.poly && wound && !fresh) { wound.poly = r.poly; if (r.assessment) { wound.assessment = r.assessment; place(wound); if (wound.hits >= 4 && time() - wound.kept > 6 * 3600) keepCheck(); } }
}
const siteOf = (poly) => { const c = poly.reduce((s, p) => [s[0] + p[0] / poly.length / frame.w, s[1] + p[1] / poly.length / frame.h], [0, 0]); return R.nearestZone(c, body, posture); };
function sawAnimals(now) {
  const s = zoo.update(animals, now); if (s === animalLogged) return;
  if (s) note("animal", `${R.cap(s)} detected${zoo.main?.species === s ? `, confidence ${zoo.main.confidence.toFixed(2)}` : ""}`); else note("animal", `${R.cap(animalLogged)} out of view`); animalLogged = s;
}

/* ---------- wounds: looked for all the time, nobody has to press anything ---------- */
const ROMAN = ["", "I", "II", "III", "IV"], rest = (ms) => new Promise((ok) => setTimeout(ok, ms));
const edges = (poly) => { const x = poly.map((p) => p[0]), y = poly.map((p) => p[1]); return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)]; };
const overlap = (a, b) => R.boxIou(edges(a), edges(b));
let hunt = { n: 0, poly: null }, misses = 0, ignored = [];
async function watchWounds() {
  let took = 0, faults = 0;
  for (;;) {
    await rest(wound ? 2000 : hunt.n ? 100 : Math.max(edition === "wound" ? 150 : 600, 1500 * took));      // a slow computer gets a pause as well
    if (net.state === "unavailable" || woundFault) { classifier = { state: "unavailable", label: "", conf: 0, detail: net.detail || woundFault }; scan = { state: "error", detail: `The wound models could not run in this browser. ${classifier.detail}` }; return push(); }
    if (net.state !== "ready" || loadingWounds || !camera.live || camera.paused || video.readyState < 2) continue;
    try { const t0 = time(), stream = camera.stream, img = await grab(1280), r = await net.call("check", { img: await createImageBitmap(img) }); took = time() - t0; if (stream === camera.stream) judge(r, img); else img.close(); faults = 0; }
    catch (e) { console.error(e); if (++faults >= 5) { scan = { state: "error", detail: e.message }; push(); await rest(5000); } }
  }
}
/** One look at the picture. A new wound counts after three looks in a row at the same place; one that is gone for three looks is let go. */
function judge(r, img) {
  const now = time(); classifier = { state: "ready", label: r.sore >= 0.5 ? "pressure sore" : "not pressure sore", conf: Math.max(r.sore, 1 - r.sore), detail: "" }; if (!wound) scan = { state: "watching", detail: "" };
  ignored = ignored.filter((q) => now < q.until);
  const p = r.poly, ok = p && (r.score >= 0.8 || r.sore >= 0.5) && !ignored.some((q) => overlap(q.poly, p) > 0.3) && !guard.isReflection(p.map(([x, y]) => [x / frame.w, y / frame.h]), now);
  if (wound && ok && overlap(p, wound.poly) > 0.25) {
    misses = 0; hunt.n = 0; wound.hits++; vote(wound, r);
    if (overlap(p, wound.poly) < 0.6) { wound.poly = p; fresh?.close(); fresh = img; img = null; }                  // the camera moved too fast to follow: start again from here
  } else {
    if (ok) hunt = { n: hunt.n && overlap(p, hunt.poly) > 0.3 ? hunt.n + 1 : 1, poly: p }; else hunt.n = Math.max(0, hunt.n - 1);
    if (wound && ++misses >= 3) { if (wound.kept) note("scan", `${wound.label} out of view`); dropWound(); }
    if (!wound && hunt.n >= 3) {
      wound = { poly: p, exudate: null, hits: 3, kept: 0, sore: 0, looks: 0, stages: [0, 0, 0, 0, 0], assessment: null, trend: null, site: null, sites: [] }; place(wound); vote(wound, r);
      misses = hunt.n = 0; fresh?.close(); fresh = img; img = null; if (eyes.state === "unavailable") { wound.kept = now; note("scan", `${wound.label} (${wound.type}). Measuring does not work in this browser`); }
    }
  }
  img?.close(); push();
}
/** What it is: all looks at this wound together, so the label doesn't jump. */
function vote(w, r) {
  w.looks++; w.sore += r.sore; if (r.stage) w.stages[r.stage] += r.stageConf; if (w.by) return;
  const sore = w.sore / w.looks, k = w.stages.indexOf(Math.max(...w.stages)), conf = w.stages[k] / w.looks, sure = sore >= 0.5 && conf >= 0.5;
  Object.assign(w, { type: sore >= 0.5 ? "pressure injury" : "other open wound", stage: sure ? `Stage ${ROMAN[k]}` : "n/a", open: !(sure && k === 1), confidence: sure ? conf : sore >= 0.5 ? sore : r.score }); w.label = sure ? w.stage : w.type; scan = { state: "found", detail: w.label };
}
/** Where on the body: the spot most of the last 20 looks agree on, so it doesn't jump either. */
function place(w) {
  w.sites.push(siteOf(w.poly)); if (w.sites.length > 20) w.sites.shift(); const n = new Map(); for (const q of w.sites) n.set(q, (n.get(q) || 0) + 1);
  const [q, k] = [...n].sort((a, b) => b[1] - a[1])[0]; w.site = k > 0.6 * w.sites.length ? q : null;
}
function dropWound() { wound = null; misses = 0; fresh?.close(); fresh = null; scan = { state: "watching", detail: "" }; }
/** A wound that stays in view goes into the history: once, then every 6 hours (numbers only, no pictures). */
function keepCheck() {
  const w = wound, a = w.assessment, now = time(), site = w.site || "unspecified site", old = history[site]?.at(-1), rec = { time: now, label: w.label }; w.kept = now;
  for (const k of ["area_cm2", "length_cm", "width_cm", "area_px", "erythema_index"]) if (k in a) rec[k] = Math.round(a[k] * 1000) / 1000; if (a.push) rec.push = a.push.total;
  if (w.site) mon.wounds.add(w.site); if (!(old && now - old.time < 3600 && old.label === rec.label)) (history[site] ||= []).push(rec);        // the same one, back in view: not a new check
  write("desk-wounds", history); w.trend = R.trend(history[site]); keepTimer();
  note("scan", `${w.label} (${w.type}) at ${site}, confidence ${w.confidence.toFixed(2)}${rec.push ? `, PUSH ${rec.push}` : ""}`);
  if (set.gemma && !w.by) grab(1280).then((img) => gemma.check(img).finally(() => img.close())).then((f) => { if (!f || wound !== w) return; Object.assign(w, { type: f.type, stage: f.stage, open: f.open, exudate: f.exudate, confidence: f.confidence, by: "Gemma", label: R.STAGES.includes(f.stage) ? f.stage : f.type }); note("scan", `Gemma: ${w.label} (${w.type})`); push(); }).catch((e) => note("scan", `Gemma could not answer (${e.message})`));
}

/* ---------- nurse, microphone ---------- */
function nurse(on, source) {
  if (on && !alarm.active) { Object.assign(alarm, { active: true, since: time(), source }); note("alert", `Nurse called: bedsore pain alert (${source})`); }
  else if (!on && alarm.active) { alarm.active = false; note("alert", `Nurse alert stopped after ${(time() - alarm.since).toFixed(0)} s (${source})`); }
}
function listen(on) { set.mic = on; save(); if (on) V.start((w) => { heard.word = w; heard.at = time(); nurse(w === "help", `said "${w}"`); push(); }).then(push); else V.stop(); push(); }
const voiceState = () => {
  const s = V.voice.state, wait = s === "loading" && V.voice.waiting;
  return { state: { on: "listening", loading: "loading", off: "off", denied: "unavailable", failed: "unavailable" }[s], waiting: !!wait, level: V.voice.level / 3, device: V.voice.device || "", heard: heard.word, heard_ago: heard.at ? time() - heard.at : null, enabled: set.mic,
    detail: wait ? "Click anywhere once: browsers only let a page listen after a click." : s === "denied" ? "The microphone is blocked. Click the lock icon next to the web address and allow it." : s === "failed" ? "The microphone listener could not start in this browser." : "" };
};

/* ---------- one step: timers, alerts, state ---------- */
let warnings = [], checks = [], savedAt = 0;
const keepTimer = () => { if (edition !== "wound") write("desk-timer", mon.save()); };
function step(now) {
  mon.update(posture, now); for (const e of mon.events.splice(0)) note("posture", `${e.from} to ${e.to} after ${e.held_min} min (${e.source})`);
  warnings = [...R.postureWarnings(posture, geom, mon, still, now), ...R.animalWarnings(zoo.species, zoo.still(now)), ...(wound?.kept ? [`Wound in view${wound.site ? ` at ${wound.site}` : ""}: ${wound.label}`] : [])]; checks = R.checkPosition(posture, geom, twist);
  if (edition !== "wound") {                                                                        // each alert once, then every 10 minutes while it lasts
    const on = new Map(warnings.map((w) => [w.startsWith("Wound in view") ? "wound" : w.replace(/[\d.~]+/g, "#"), w])); for (const [k, w] of on) if (!(now - alerts.get(k) < 600)) { note("alert", w); alerts.set(k, now); } for (const k of alerts.keys()) if (!on.has(k)) alerts.delete(k);
  }
  if (now - savedAt > 5) { savedAt = now; keepTimer(); }
  frame.time = now; push();
}
function state() {
  const now = time(), turning = mon.turnDue(now) || mon.loadedWounds.length > 0, target = turning ? mon.suggestNext() : posture, w = wound, site = w && (w.site || "unspecified site");
  const s = {
    edition, camera: { state: camera.state, detail: camera.detail, source: camera.source, fps: camera.fps, ai_fps: camera.ai, paused: camera.paused, id: camera.id },
    cameras: { items: camera.items, names: [], busy: camera.busy, current: camera.id },
    screen: eyes.state === "ready" ? { ...guard.state(now), keep: guard.active(now) ? kept() : null } : { available: false, enabled: false, active: false, quad: null },
    hands: { state: hands.state, detail: hands.detail, enabled: handsOn, far }, pointer: handsOn && now - pointerAt < 0.4 ? pointer : null, palms: now - handsAt < 0.4 ? palms : null, hand_pts: handsOn && now - handsAt < 0.4 && handPts?.length ? handPts : null,
    people: now - peopleAt < 1.5 ? people : [], nurse: { active: alarm.active, source: alarm.active ? alarm.source : "", seconds: alarm.active ? now - alarm.since : 0 }, voice: voiceState(),
    classifier, scan, settings: { turn_minutes: set.turn, px_per_cm: set.scale, mic: set.mic, gemma: set.gemma },
    loading: [pose, hands, eyes, net].some((m) => m.state === "loading") || loadingWounds,
  };
  if (!bodies) return s;
  const loads = Object.entries(mon.loads).filter(([, l]) => l > 0.05).sort((a, b) => b[1] - a[1]);
  return Object.assign(s, {
    frame: { ...frame }, landmarks: body && body.map((p) => [p[0], p[1], p[3]]), outline, geometry: geom,
    posture: { label: posture, raw: reading.label, confidence: r2(reading.confidence), features: reading.features, minutes: mon.minutes(now), until_turn: mon.untilTurn(now), interval: mon.interval, turn_due: mon.turnDue(now), next: mon.suggestNext(), loaded_wounds: mon.loadedWounds, still_min: still },
    zones: R.pressureZones(body, posture).map((z) => ({ ...z, risk: mon.risk(z.name), load_min: mon.loads[z.name] || 0, wound: mon.wounds.has(z.name) })), zone_loads: loads.map(([name, l]) => ({ name, load_min: l, risk: mon.risk(name), wound: mon.wounds.has(name) })),
    wound_sites: [...mon.wounds].sort(), known_sites: R.KNOWN_SITES, warnings, checks, guide: { posture: target, turning, steps: R.STEPS[target] || [] },
    wound: w && { ...w, poly: w.poly.map(([x, y]) => [x / frame.w, y / frame.h]), history: (history[site] || []).map((r) => ({ time: r.time, area: r.area_cm2 ?? r.area_px })).filter((r) => r.area != null) },
    animals: { state: net.state, detail: net.detail, joints: { state: jointsOn ? net.state : "unavailable", detail: "" }, species: zoo.species, still_min: zoo.still(now), turn_minutes: R.TURN_MINUTES[zoo.species] ?? null, points: R.PRESSURE_POINTS[zoo.species] || [], items: animals },
    events: log.slice(0, 60),
  });
}
let told = 0, due = 0;
/** Tell the page, at most 30 times a second, as the Mac does; the drawing in between is smoothed there. */
function push() { const now = performance.now(); if (now - told >= 32) { told = now; tell?.(state()); } else due ||= setTimeout(() => { due = 0; told = performance.now(); tell?.(state()); }, 33 - (now - told)); }

/* ---------- the page's buttons ---------- */
const acts = {
  retry: () => openCamera(), refresh_cameras: listCameras, camera: ({ id }) => { if (id === camera.id && camera.live) return; set.camera = id; save(); dropWound(); hunt.n = 0; body = outline = pointer = null; openCamera(id); },
  turn() { mon.commit(posture === R.UNKNOWN ? mon.posture : posture, time(), "manual"); keepTimer(); step(time()); },
  not_wound() { if (!wound) return; ignored.push({ poly: wound.poly, until: time() + 1800 }); note("scan", `${wound.label}: marked as not a wound, ignored here for 30 min`); dropWound(); },
  add_site({ site }) { mon.wounds.add(site); keepTimer(); note("wound_site", `Marked ${site} as an existing wound site`); }, remove_site({ site }) { mon.wounds.delete(site); keepTimer(); note("wound_site", `Removed ${site} from wound sites`); },
  pause({ value }) { camera.paused = value; if (camera.state !== "error") camera.state = value ? "paused" : "live"; if (value) video.pause(); else video.play().catch(() => {}); },
  settings(a) { if (a.turn_minutes) mon.interval = set.turn = Math.max(5, Math.min(480, a.turn_minutes)); if ("px_per_cm" in a) set.scale = a.px_per_cm > 0 ? a.px_per_cm : null; save(); note("settings", `Turn interval ${set.turn.toFixed(0)} min, scale ${set.scale || "not set"} px/cm`); },
  screen_layout: ({ w, h, markers }) => guard.setLayout(w, h, markers), guard({ value }) { guard.enabled = value; if (!value) guard.quad = null; }, hands({ value }) { handsOn = value; if (!value) pointer = palms = handPts = null; },
  nurse: ({ value, source }) => nurse(value, source || "button"), voice: ({ value }) => listen(value),
  async gemma({ value }) { set.gemma = value; save(); if (value) { const s = await gemma.probe(); note("session", s); engine.gemmaText = s; } push(); },
};
let loadingWounds = true, woundFault = "";
export const engine = {
  gemmaText: "", state, action(a) { const r = acts[a.action]?.(a); push(); return r; }, log: () => log, voiceNudge: () => V.nudge(),
  async start(el, onState) {
    video = el; tell = onState; note("session", edition === "wound" ? "Open Wound Detection started" : `Session started. Turn interval ${set.turn.toFixed(0)} min`);
    // every new picture, also when this tab is behind another one (then a worker keeps the time)
    const beat = new Worker(URL.createObjectURL(new Blob(["setInterval(() => postMessage(0), 100)"], { type: "text/javascript" }))); let beats = 0;
    beat.onmessage = () => { if (document.hidden || camera.paused) picture(); if (++beats % 5 === 0) { if (pose.state !== "ready" || time() - aiAt > 1) { if (bodies) step(time()); } push(); } };
    const next = () => { if (!document.hidden && !camera.paused) picture(); requestAnimationFrame(next); }; next();
    navigator.mediaDevices?.addEventListener?.("devicechange", () => { listCameras(); if (!camera.live) openCamera(); }); navigator.permissions?.query({ name: "camera" }).then((p) => { p.onchange = () => { if (p.state === "granted" && !camera.live) openCamera(); }; }).catch(() => {});
    document.addEventListener("visibilitychange", () => { if (!document.hidden) { awake(); if (!camera.paused) video.play().catch(() => {}); } }); addEventListener("pagehide", keepTimer);
    if (set.gemma) gemma.probe().then((s) => { engine.gemmaText = s; });
    openCamera(); watchRoom(); watchWounds();
    const ok = await pose.start({ what: "pose" }); if (!ok) { fail(`This browser could not run the AI. ${pose.detail}`); return; }
    push(); hands.start({ what: "hands" }).then(push); eyes.start({ markers: true }).then(push);
    await net.start({ names: ["people-animals", "sore"] }); push(); try { if (net.state === "ready") await net.call("start", { names: ["wound", "stage", "animal"] }); } catch (e) { console.error(e); woundFault = e.message; } loadingWounds = false; push();
  },
};
