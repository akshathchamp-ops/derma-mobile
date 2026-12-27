// Position, pressure spots, turn timer, animals and healing: the rules of Derma for the Mac
// (derma/patient/posture.py, guidance.py, animals.py, derma/wounds/history.py), number for number.
// Body points are [x, y, z, visibility], 0..1 of the picture. Times are seconds.
const NOSE = 0, L_EYE = 2, R_EYE = 5, L_EAR = 7, R_EAR = 8, L_SH = 11, R_SH = 12, L_ELB = 13, R_ELB = 14, L_HIP = 23, R_HIP = 24,
  L_KNEE = 25, R_KNEE = 26, L_ANK = 27, R_ANK = 28, L_HEEL = 29, R_HEEL = 30, L_TOE = 31, R_TOE = 32;
export const SUPINE = "supine", PRONE = "prone", LEFT = "left lateral", RIGHT = "right lateral", SITTING = "sitting", UNKNOWN = "unknown";
const POSTURES = [SUPINE, PRONE, LEFT, RIGHT, SITTING], VIS = 0.5, LATERAL_RATIO = 0.42, SIT_ANGLE = 135;

const clip = (v, a, b) => Math.max(a, Math.min(b, v)), deg = (r) => r * 180 / Math.PI;
const round = (v, n) => Number(v.toFixed(n));
const pt = (lm, i, a) => [lm[i][0] * a, lm[i][1]];
const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
const minVis = (lm, idx) => Math.min(...idx.map((i) => lm[i][3]));
const TORSO = [L_SH, R_SH, L_HIP, R_HIP];
function angle(u, v) {
  const n = Math.hypot(...u) * Math.hypot(...v);
  return n < 1e-9 ? null : deg(Math.acos(clip((u[0] * v[0] + u[1] * v[1]) / n, -1, 1)));
}
const sub = (p, q) => [p[0] - q[0], p[1] - q[1]];

/** One picture's position: {label, confidence, features}. aspect = width / height. */
export function classifyPosture(lm, aspect = 1) {
  const none = { label: UNKNOWN, confidence: 0, features: {} };
  if (!lm || lm.length < 33 || minVis(lm, TORSO) < VIS) return none;
  const ls = pt(lm, L_SH, aspect), rs = pt(lm, R_SH, aspect), sh = mid(ls, rs), hip = mid(pt(lm, L_HIP, aspect), pt(lm, R_HIP, aspect)), torso = dist(sh, hip);
  if (torso < 1e-6) return none;
  const ratio = dist(ls, rs) / torso, features = { shoulder_torso_ratio: round(ratio, 3) };
  if (minVis(lm, [L_KNEE, R_KNEE]) >= VIS) {                                       // sitting: trunk bent against the thighs
    const knee = mid(pt(lm, L_KNEE, aspect), pt(lm, R_KNEE, aspect)), bend = angle(sub(sh, hip), sub(knee, hip)) ?? 180;
    features.hip_angle = round(bend, 1);
    if (bend < SIT_ANGLE) return { label: SITTING, confidence: Math.min(1, 0.6 + (SIT_ANGLE - bend) / 90), features };
  }
  if (ratio < LATERAL_RATIO) {                                                     // on a side: the side nearer the camera is up
    const zl = lm[L_SH][2] + lm[L_HIP][2], zr = lm[R_SH][2] + lm[R_HIP][2];
    features.z_left_minus_right = round(zl - zr, 3);
    return { label: zl < zr ? RIGHT : LEFT, confidence: Math.min(1, 0.55 + (LATERAL_RATIO - ratio) / LATERAL_RATIO * 0.45 + Math.min(Math.abs(zl - zr), 0.4) * 0.5), features };
  }
  const r2l = sub(ls, rs), down = sub(hip, sh), chirality = Math.sign(r2l[0] * down[1] - r2l[1] * down[0]);
  const face = (lm[NOSE][3] + lm[L_EYE][3] + lm[R_EYE][3]) / 3;
  let vote = chirality + (face >= 0.6 ? 1 : face < 0.3 ? -1 : 0);
  Object.assign(features, { chirality, face_visibility: round(face, 2) });
  if (vote === 0) vote = face >= 0.45 ? 1 : -1;
  return { label: vote > 0 ? SUPINE : PRONE, confidence: Math.abs(vote) >= 2 ? 0.9 : 0.65, features };
}

const mostCommon = (buf) => { const n = new Map(); for (const v of buf) n.set(v, (n.get(v) || 0) + 1); let top = null, k = 0; for (const [v, c] of n) if (c > k) { top = v; k = c; } return [top, k]; };
/** Majority vote over recent pictures, so the label does not flicker. */
export class PostureSmoother {
  constructor(window = 30, share = 0.6) { this.window = window; this.share = share; this.buf = []; this.current = UNKNOWN; }
  update(label) {
    this.buf.push(label); if (this.buf.length > this.window) this.buf.shift();
    const [top, n] = mostCommon(this.buf);
    if (n / this.buf.length >= this.share && top !== UNKNOWN) this.current = top;
    else if (top === UNKNOWN && n === this.buf.length) this.current = UNKNOWN;
    return this.current;
  }
}

const lateral = (s, ear, sh, elb, hip, knee, ank) => [[`ear ${s}`, [ear]], [`shoulder ${s}`, [sh]], [`elbow ${s}`, [elb]], [`greater trochanter ${s}`, [hip]], [`knee ${s}`, [knee]], [`ankle ${s}`, [ank]]];
/** Bony spots that carry the weight in each position: [name, points, blend toward another point]. */
export const ZONES = {
  [SUPINE]: [["occiput", [L_EAR, R_EAR]], ["scapula L", [L_SH], [L_HIP, 0.15]], ["scapula R", [R_SH], [R_HIP, 0.15]], ["elbow L", [L_ELB]], ["elbow R", [R_ELB]], ["sacrum", [L_HIP, R_HIP]], ["heel L", [L_HEEL]], ["heel R", [R_HEEL]]],
  [PRONE]: [["forehead / face", [NOSE]], ["chest", [L_SH, R_SH], [L_HIP, 0.25]], ["iliac crest L", [L_HIP]], ["iliac crest R", [R_HIP]], ["knee L", [L_KNEE]], ["knee R", [R_KNEE]], ["toes L", [L_TOE]], ["toes R", [R_TOE]]],
  [LEFT]: lateral("L", L_EAR, L_SH, L_ELB, L_HIP, L_KNEE, L_ANK),
  [RIGHT]: lateral("R", R_EAR, R_SH, R_ELB, R_HIP, R_KNEE, R_ANK),
  [SITTING]: [["sacrum", [L_HIP, R_HIP]], ["ischial tuberosity L", [L_HIP]], ["ischial tuberosity R", [R_HIP]], ["scapula L", [L_SH]], ["scapula R", [R_SH]], ["heel L", [L_HEEL]], ["heel R", [R_HEEL]]],
};
export const KNOWN_SITES = [...new Set(Object.values(ZONES).flat().map((z) => z[0]))].sort();
const zoneNames = (p) => (ZONES[p] || []).map((z) => z[0]);

export function pressureZones(lm, posture) {
  const out = [];
  if (!lm) return out;
  for (const [name, idx, blend] of ZONES[posture] || []) {
    if (minVis(lm, idx) < VIS * 0.6) continue;
    let x = 0, y = 0; for (const i of idx) { x += lm[i][0] / idx.length; y += lm[i][1] / idx.length; }
    if (blend) { const [j, w] = blend; x = x * (1 - w) + lm[j][0] * w; y = y * (1 - w) + lm[j][1] * w; }
    out.push({ name, x, y });
  }
  return out;
}
/** The body spot nearest a point (a wound's middle). Lying on the back wins ties. */
export function nearestZone([px, py], lm, posture, maxDist = 0.15) {
  let best = null, bd = maxDist;
  for (const p of ZONES[posture] ? [SUPINE, posture] : POSTURES) for (const z of pressureZones(lm, p)) { const d = Math.hypot(px - z.x, py - z.y); if (d < bd) { best = z.name; bd = d; } }
  return best;
}

/** Time in this position and load per spot: +1 a minute under weight, -2 a minute off it. A change counts after a minute. */
export class RepositionMonitor {
  constructor(interval, now) { this.interval = interval; this.posture = UNKNOWN; this.since = this.last = now; this.loads = {}; this.events = []; this.pending = null; this.wounds = new Set(); }
  update(posture, now) {
    const dt = Math.max(0, now - this.last) / 60, on = new Set(zoneNames(this.posture)); this.last = now;
    for (const n of on) this.loads[n] = (this.loads[n] || 0) + dt;
    for (const n in this.loads) if (!on.has(n)) this.loads[n] = Math.max(0, this.loads[n] - 2 * dt);
    if (posture === UNKNOWN || posture === this.posture) { this.pending = null; return; }
    if (!this.pending || this.pending[0] !== posture) this.pending = [posture, now];
    else if (now - this.pending[1] >= 60) this.commit(posture, this.pending[1], "auto");
  }
  commit(posture, at, source) {
    this.events.push({ time: at, from: this.posture, to: posture, held_min: round((at - this.since) / 60, 1), source });
    this.posture = posture; this.since = at; this.pending = null;
  }
  minutes(now) { return (now - this.since) / 60; }
  untilTurn(now) { return this.interval - this.minutes(now); }
  turnDue(now) { return this.posture !== UNKNOWN && this.untilTurn(now) <= 0; }
  risk(zone) { const r = (this.loads[zone] || 0) / this.interval; return this.wounds.has(zone) ? 2 * r : r; }
  get loadedWounds() { return zoneNames(this.posture).filter((n) => this.wounds.has(n)).sort(); }
  suggestNext() {
    let opts = [SUPINE, LEFT, RIGHT, PRONE].filter((p) => p !== this.posture); const safe = opts.filter((p) => !zoneNames(p).some((n) => this.wounds.has(n)));
    if (safe.length) opts = safe;
    const key = (p) => (p === PRONE ? 1e9 : 0) + zoneNames(p).reduce((s, n) => s + (this.loads[n] || 0), 0);        // on the front only as a last resort
    return opts.reduce((a, b) => key(b) < key(a) ? b : a);
  }
  save() { return { posture: this.posture, since: this.since, last: this.last, loads: this.loads, wounds: [...this.wounds] }; }
  /** Carry on after the page was closed for a moment; after a longer gap nobody knows, so only the wound spots stay. */
  restore(s, now) {
    if (!s) return false;
    this.wounds = new Set(s.wounds || []);
    if (!(now >= s.last && now - s.last < 600)) return false;
    Object.assign(this, { posture: s.posture, since: s.since, last: s.last, loads: s.loads }); return true;
  }
}

const pct95 = (a) => { const s = Float64Array.from(a).sort(), i = 0.95 * (s.length - 1), k = Math.floor(i); return s[k] + ((s[k + 1] ?? s[k]) - s[k]) * (i - k); };
/** Side tilt and head-of-bed angle, from how much narrower or shorter the body looks from above. */
export class BodyGeometry {
  constructor() { this.sh = [0.85]; this.tt = [1.25]; }
  update(lm, aspect, posture) {
    if (!lm || minVis(lm, TORSO) < VIS) return {};
    const ls = pt(lm, L_SH, aspect), rs = pt(lm, R_SH, aspect), hip = mid(pt(lm, L_HIP, aspect), pt(lm, R_HIP, aspect)), torso = dist(mid(ls, rs), hip);
    if (torso < 1e-6) return {};
    const keep = (a, v) => { a.push(v); if (a.length > 900) a.shift(); }, ratio = dist(ls, rs) / torso, out = {};
    if (posture === SUPINE || posture === PRONE) keep(this.sh, ratio);
    out.tilt_deg = deg(Math.acos(clip(ratio / pct95(this.sh), 0, 1)));
    if (minVis(lm, [L_KNEE, R_KNEE]) >= VIS) {
      const thigh = dist(hip, mid(pt(lm, L_KNEE, aspect), pt(lm, R_KNEE, aspect)));
      if (thigh > 1e-6) {
        if (posture !== SITTING && posture !== UNKNOWN) keep(this.tt, torso / thigh);
        out.head_of_bed_deg = deg(Math.acos(clip(torso / thigh / pct95(this.tt), 0, 1)));
      }
    }
    return out;
  }
}
/** Minutes since the patient last moved noticeably. */
export class MovementTracker {
  constructor(now) { this.prev = null; this.at = now; }
  update(lm, now) {
    if (lm) {
      const torso = dist(mid(lm[L_SH], lm[R_SH]), mid(lm[L_HIP], lm[R_HIP]));
      if (this.prev && torso > 1e-6) {
        let n = 0, s = 0; lm.forEach((p, i) => { const q = this.prev[i]; if (p[3] >= VIS && q[3] >= VIS) { n++; s += dist(p, q); } });
        if (n >= 6 && s / n / torso >= 0.04) this.at = now;
      }
      this.prev = lm;
    }
    return (now - this.at) / 60;
  }
}
export function postureWarnings(posture, geom, mon, still, now) {
  const w = [];
  if ((posture === LEFT || posture === RIGHT) && (geom.tilt_deg || 0) > 60) w.push(`Side tilt ~${geom.tilt_deg.toFixed(0)} deg: use a 30 deg tilt to spare the trochanter`);
  if ((geom.head_of_bed_deg || 0) > 30 || posture === SITTING) w.push("Head of bed above 30 deg: shear on sacrum - lower if allowed");
  for (const z of mon.loadedWounds) w.push(`Lying on existing wound at ${z} - off-load now`);
  if (mon.turnDue(now)) w.push(`Turn overdue: reposition to ${mon.suggestNext()}`);
  if (still >= 30) w.push(`No movement for ${still.toFixed(0)} min`);
  return w;
}

/* ---------- how to lie: steps and what the camera can check ---------- */
const side = (s) => [`Tilt about 30 deg onto the ${s} side, wedge or pillow behind the back`, `Not a full 90 deg: keep weight off the ${s} hip bone`, "Pillow between knees and between ankles", "Lower leg straight, upper leg bent slightly forward", `${s === "left" ? "Left" : "Right"} shoulder eased forward; ear not folded`];
export const STEPS = {
  [SUPINE]: ["Head of bed 30 deg or lower", "Float heels: pillow under calves, heels off the mattress", "Knees slightly bent (5-10 deg)", "Shoulders and hips in line, arms supported", "Nothing under the sacrum; no creased sheets"],
  [LEFT]: side("left"), [RIGHT]: side("right"),
  [PRONE]: ["Only if tolerated and allowed", "Face turned, cushioned forehead/cheek; check face often", "Pillow under shins so toes hang free", "Check knees, chest and pelvis for redness"],
  [SITTING]: ["Limit time with head raised; lower to 30 deg when allowed", "Raise the knee section so the patient does not slide down", "Feet supported, heels floated", "Check sacrum and sitting bones for redness"],
};
export function trunkTwist(lm, aspect = 1) {
  if (!lm || minVis(lm, TORSO) < VIS) return null;
  const s = sub(pt(lm, L_SH, aspect), pt(lm, R_SH, aspect)), h = sub(pt(lm, L_HIP, aspect), pt(lm, R_HIP, aspect));
  return Math.hypot(...s) < 1e-6 || Math.hypot(...h) < 1e-6 ? null : angle(s, h);
}
export function checkPosition(posture, geom, twist) {
  const out = [], add = (ok, text) => out.push({ ok, text }), t = geom.tilt_deg, h = geom.head_of_bed_deg;
  if ((posture === LEFT || posture === RIGHT) && t != null) {
    const d = `Tilt ${t.toFixed(0)} deg: `;
    if (t > 60) add(false, d + "too far, ease back toward 30 deg"); else if (t > 40) add(false, d + "a bit far, aim for 30 deg"); else if (t < 20) add(false, d + "add a wedge to reach about 30 deg"); else add(true, d + "good (about 30)");
  }
  if (h != null && posture !== PRONE) add(h <= 30, `Head of bed ~${h.toFixed(0)} deg${h <= 30 ? "" : ": lower to 30 or less"}`);
  if (twist != null && [SUPINE, SITTING, PRONE].includes(posture)) add(twist <= 20, `Trunk twist ${twist.toFixed(0)} deg${twist <= 20 ? "" : ": line up shoulders and hips"}`);
  return out;
}

/* ---------- animals ---------- */
export const COCO = { 0: "person", 14: "bird", 15: "cat", 16: "dog", 17: "horse", 18: "sheep", 19: "cow", 20: "elephant", 21: "bear", 22: "zebra", 23: "giraffe" };
const SMALL = ["elbow", "hip (greater trochanter)", "hock", "shoulder", "ischium", "stifle", "carpus"], HOOFED = ["hip (tuber coxae)", "hock", "carpus (knee)", "stifle", "shoulder", "elbow", "fetlock"];
export const PRESSURE_POINTS = {
  dog: SMALL, cat: SMALL, cow: HOOFED, sheep: HOOFED, horse: ["hip (tuber coxae)", "shoulder (point)", "elbow", "hock", "fetlock", "face and eye (when down)"], zebra: ["hip (tuber coxae)", "shoulder (point)", "elbow", "hock", "fetlock"],
  giraffe: ["hip", "shoulder", "carpus", "hock", "sternum"], elephant: ["hip", "shoulder", "elbow", "cheek and temple (side lying)", "ear edge"], bear: ["elbow", "hip", "hock", "shoulder", "ischium"], bird: ["keel", "hock", "foot pads (bumblefoot)", "wing tips"],
};
export const TURN_MINUTES = { bird: 0, cat: 240, dog: 240, horse: 120, cow: 120, sheep: 120, elephant: 120, bear: 240, zebra: 120, giraffe: 120 };
export const cap = (s) => s[0].toUpperCase() + s.slice(1);
export const boxIou = (a, b) => {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]); if (w <= 0 || h <= 0) return 0;
  const s = (r) => (r[2] - r[0]) * (r[3] - r[1]); return w * h / (s(a) + s(b) - w * h);
};
/** Steady joints: small jitter is averaged away, a real movement is followed at once. */
export function smoothJoints(a, before) {
  if (!a.joints) return;
  const old = before.filter((b) => b.joints).map((b) => [boxIou(a.box, b.box), b]).sort((p, q) => q[0] - p[0])[0]; if (!old || old[0] <= 0.3) return;
  const size = Math.max(a.box[2] - a.box[0], a.box[3] - a.box[1], 1e-6);
  a.joints = a.joints.map((p, i) => { const o = old[1].joints[i], k = clip(dist(p, o) / size / 0.05, 0.35, 1); return [o[0] + k * (p[0] - o[0]), o[1] + k * (p[1] - o[1]), p[2]]; });
}
export class AnimalTracker {
  constructor() { this.votes = []; this.species = null; this.anchor = null; this.since = null; this.main = null; }
  update(animals, now) {
    const m = this.main = animals[0] || null; this.votes.push(m ? m.species : null); if (this.votes.length > 9) this.votes.shift();
    const [top, n] = mostCommon(this.votes); if (n > Math.floor(this.votes.length / 2)) this.species = top;
    if (!m) { this.anchor = this.since = null; return this.species; }
    const c = [(m.box[0] + m.box[2]) / 2, (m.box[1] + m.box[3]) / 2], size = Math.sqrt((m.box[2] - m.box[0]) * (m.box[3] - m.box[1]));
    if (!this.anchor || dist(c, this.anchor[0]) > 0.04 || Math.abs(size - this.anchor[1]) > 0.04) { this.anchor = [c, size]; this.since = now; }
    return this.species;
  }
  still(now) { return this.since === null ? 0 : (now - this.since) / 60; }
}
export function animalWarnings(species, still) {
  const limit = species ? TURN_MINUTES[species] ?? 120 : 0;
  return limit && still >= limit ? [`${cap(species)} has not moved for ${still.toFixed(0)} min. Turn to the other side and pad ${PRESSURE_POINTS[species].slice(0, 3).map((p) => p.split(" (")[0]).join(", ")}.`] : [];
}

export const STAGES = ["Stage I", "Stage II", "Stage III", "Stage IV", "DTI", "Unstageable"];
/* ---------- healing: % change in area a week, a straight line through the checks ---------- */
export function trend(recs) {
  const key = recs.length && recs.every((r) => "area_cm2" in r) ? "area_cm2" : "area_px", p = recs.filter((r) => key in r).map((r) => [r.time / 604800, r[key]]);
  if (p.length < 2 || p.at(-1)[0] - p[0][0] < 1 / 7) return { status: "insufficient data", n: p.length };
  const mt = p.reduce((s, q) => s + q[0], 0) / p.length, ma = p.reduce((s, q) => s + q[1], 0) / p.length;
  const slope = p.reduce((s, q) => s + (q[0] - mt) * (q[1] - ma), 0) / p.reduce((s, q) => s + (q[0] - mt) ** 2, 0), pct = p[0][1] > 0 ? 100 * slope / p[0][1] : 0;
  const sums = recs.filter((r) => "push" in r).map((r) => r.push);
  return { status: pct <= -5 ? "improving" : pct >= 5 ? "deteriorating" : "stalled", n: p.length, area_change_pct_per_week: round(pct, 1), first: p[0][1], latest: p.at(-1)[1], unit: key, ...(sums.length > 1 ? { push_change: sums.at(-1) - sums[0] } : {}) };
}
