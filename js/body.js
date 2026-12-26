// The lying position, pressure spots, turn timer and checks. Same rules as Derma for the computer
// (derma/patient/posture.py and guidance.py). Works on 33 pose points: {x, y, z, visibility}, 0..1.

const NOSE = 0, L_EYE = 2, R_EYE = 5, L_EAR = 7, R_EAR = 8, L_SH = 11, R_SH = 12, L_ELB = 13, R_ELB = 14,
  L_HIP = 23, R_HIP = 24, L_KNEE = 25, R_KNEE = 26, L_ANK = 27, R_ANK = 28, L_HEEL = 29, R_HEEL = 30, L_TOE = 31, R_TOE = 32;
export const VIS = 0.5;
export const NAMES = { supine: "On the back", prone: "On the front", left: "Left side", right: "Right side", sitting: "Sitting up", unknown: "Nobody in view" };
export const nextName = (p) => p === "left" || p === "right" ? `${NAMES[p]}, tilted about 30°` : NAMES[p];

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const deg = (r) => r * 180 / Math.PI;
const pt = (lm, i, a) => [lm[i].x * a, lm[i].y];
const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
const minVis = (lm, idx) => Math.min(...idx.map((i) => lm[i].visibility));
function between(u, v) {
  const n = Math.hypot(...u) * Math.hypot(...v);
  return n < 1e-9 ? null : deg(Math.acos(clamp((u[0] * v[0] + u[1] * v[1]) / n, -1, 1)));
}
export const torsoSeen = (lm) => !!lm && lm.length >= 33 && minVis(lm, [L_SH, R_SH, L_HIP, R_HIP]) >= VIS;

/** One picture's position: {label, conf}. aspect = picture width / height. */
export function classify(lm, aspect = 1) {
  if (!torsoSeen(lm)) return { label: "unknown", conf: 0 };
  const ls = pt(lm, L_SH, aspect), rs = pt(lm, R_SH, aspect);
  const sh = mid(ls, rs), hip = mid(pt(lm, L_HIP, aspect), pt(lm, R_HIP, aspect)), torso = dist(sh, hip);
  if (torso < 1e-6) return { label: "unknown", conf: 0 };
  const ratio = dist(ls, rs) / torso;
  if (minVis(lm, [L_KNEE, R_KNEE]) >= VIS) {
    const knee = mid(pt(lm, L_KNEE, aspect), pt(lm, R_KNEE, aspect));
    const bend = between([sh[0] - hip[0], sh[1] - hip[1]], [knee[0] - hip[0], knee[1] - hip[1]]) ?? 180;
    if (bend < 135) return { label: "sitting", conf: Math.min(1, 0.6 + (135 - bend) / 90) };
  }
  if (ratio < 0.42) {                                  // narrow shoulders: on a side; the nearer side is up
    const dz = lm[L_SH].z + lm[L_HIP].z - lm[R_SH].z - lm[R_HIP].z;
    return { label: dz < 0 ? "right" : "left", conf: Math.min(1, 0.55 + (0.42 - ratio) / 0.42 * 0.45 + Math.min(Math.abs(dz), 0.4) * 0.5) };
  }
  const chir = Math.sign((ls[0] - rs[0]) * (hip[1] - sh[1]) - (ls[1] - rs[1]) * (hip[0] - sh[0]));
  const face = (lm[NOSE].visibility + lm[L_EYE].visibility + lm[R_EYE].visibility) / 3;
  let vote = chir + (face >= 0.6 ? 1 : face < 0.3 ? -1 : 0);
  if (vote === 0) vote = face >= 0.45 ? 1 : -1;
  return { label: vote > 0 ? "supine" : "prone", conf: Math.abs(vote) >= 2 ? 0.9 : 0.65 };
}

/** Majority vote over the last pictures, so the name does not flicker. */
export class Smoother {
  constructor(size = 30, share = 0.6) { this.size = size; this.share = share; this.buf = []; this.current = "unknown"; }
  update(label) {
    this.buf.push(label); if (this.buf.length > this.size) this.buf.shift();
    const n = {}; for (const l of this.buf) n[l] = (n[l] || 0) + 1;
    const top = Object.keys(n).reduce((a, b) => n[b] > n[a] ? b : a);
    if (top !== "unknown" && n[top] / this.buf.length >= this.share) this.current = top;
    else if (top === "unknown" && n[top] === this.buf.length) this.current = "unknown";
    return this.current;
  }
}

const side = (S, ear, sh, elb, hip, knee, ank) => [[`${S} ear`, [ear]], [`${S} shoulder`, [sh]], [`${S} elbow`, [elb]], [`${S} hip`, [hip]], [`${S} knee`, [knee]], [`${S} ankle`, [ank]]];
export const ZONES = {
  supine: [["back of head", [L_EAR, R_EAR]], ["left shoulder blade", [L_SH], [L_HIP, 0.15]], ["right shoulder blade", [R_SH], [R_HIP, 0.15]],
    ["left elbow", [L_ELB]], ["right elbow", [R_ELB]], ["tailbone", [L_HIP, R_HIP]], ["left heel", [L_HEEL]], ["right heel", [R_HEEL]]],
  prone: [["face", [NOSE]], ["chest", [L_SH, R_SH], [L_HIP, 0.25]], ["left front hip", [L_HIP]], ["right front hip", [R_HIP]],
    ["left knee", [L_KNEE]], ["right knee", [R_KNEE]], ["left toes", [L_TOE]], ["right toes", [R_TOE]]],
  left: side("left", L_EAR, L_SH, L_ELB, L_HIP, L_KNEE, L_ANK),
  right: side("right", R_EAR, R_SH, R_ELB, R_HIP, R_KNEE, R_ANK),
  sitting: [["tailbone", [L_HIP, R_HIP]], ["left sitting bone", [L_HIP]], ["right sitting bone", [R_HIP]], ["left shoulder blade", [L_SH]],
    ["right shoulder blade", [R_SH]], ["left heel", [L_HEEL]], ["right heel", [R_HEEL]]],
};
export function pressureZones(lm, posture) {
  if (!lm || !ZONES[posture]) return [];
  const out = [];
  for (const [name, idx, blend] of ZONES[posture]) {
    if (minVis(lm, idx) < VIS * 0.6) continue;
    let x = 0, y = 0; for (const i of idx) { x += lm[i].x / idx.length; y += lm[i].y / idx.length; }
    if (blend) { const [j, w] = blend; x = x * (1 - w) + lm[j].x * w; y = y * (1 - w) + lm[j].y * w; }
    out.push({ name, x, y });
  }
  return out;
}

/** Time in this position and the load on each spot: +1 a minute while lying on it, -2 a minute off it. */
export class TurnTimer {
  constructor(minutes = 120, now = Date.now()) { this.interval = minutes; this.posture = "unknown"; this.since = now; this.loads = {}; this.last = now; this.pending = null; }
  update(posture, now) {
    const dt = Math.max(0, now - this.last) / 60000; this.last = now;
    const on = new Set((ZONES[this.posture] || []).map((z) => z[0]));
    for (const z of on) this.loads[z] = (this.loads[z] || 0) + dt;
    for (const z in this.loads) if (!on.has(z)) this.loads[z] = Math.max(0, this.loads[z] - 2 * dt);
    if (posture === "unknown" || posture === this.posture) { this.pending = null; return false; }
    if (this.posture === "unknown") { this.turn(posture, now); return true; }          // first time seen
    if (!this.pending || this.pending[0] !== posture) this.pending = [posture, now];
    else if (now - this.pending[1] >= 60000) { this.turn(posture, this.pending[1]); return true; }   // held for a minute: a real turn
    return false;
  }
  turn(posture, at) { this.posture = posture || this.posture; this.since = at; this.pending = null; }
  held(now) { return (now - this.since) / 60000; }
  left(now) { return this.interval - this.held(now); }
  due(now) { return this.posture !== "unknown" && this.left(now) <= 0; }
  risk(zone) { return (this.loads[zone] || 0) / this.interval; }
  next() {
    const sum = (p) => ZONES[p].reduce((s, z) => s + (this.loads[z[0]] || 0), 0);
    return ["supine", "left", "right", "prone"].filter((p) => p !== this.posture)
      .sort((a, b) => (a === "prone") - (b === "prone") || sum(a) - sum(b))[0];
  }
  save() { const { posture, since, loads, last } = this; return { posture, since, loads, last }; }
  /** Carry on after the app was closed for a moment. After a longer gap nobody knows: start again. */
  restore(s, now) { if (s && now - s.last < 10 * 60000 && now >= s.last) { Object.assign(this, { posture: s.posture, since: s.since, loads: s.loads, last: s.last }); return true; } return false; }
}

const pct95 = (a) => { const s = [...a].sort((x, y) => x - y), i = 0.95 * (s.length - 1), k = Math.floor(i); return s[k] + ((s[k + 1] ?? s[k]) - s[k]) * (i - k); };
/** Side tilt and how far the head of the bed is raised, from how much narrower / shorter the body looks. */
export class Geometry {
  constructor() { this.sh = [0.85]; this.tt = [1.25]; }
  update(lm, aspect, posture) {
    if (!torsoSeen(lm)) return {};
    const ls = pt(lm, L_SH, aspect), rs = pt(lm, R_SH, aspect), lh = pt(lm, L_HIP, aspect), rh = pt(lm, R_HIP, aspect);
    const sh = mid(ls, rs), hip = mid(lh, rh), torso = dist(sh, hip);
    if (torso < 1e-6) return {};
    const keep = (a, v) => { a.push(v); if (a.length > 900) a.shift(); }, out = {}, r = dist(ls, rs) / torso;
    if (posture === "supine" || posture === "prone") keep(this.sh, r);
    out.tilt = deg(Math.acos(clamp(r / pct95(this.sh), 0, 1)));
    out.twist = between([ls[0] - rs[0], ls[1] - rs[1]], [lh[0] - rh[0], lh[1] - rh[1]]);
    if (minVis(lm, [L_KNEE, R_KNEE]) >= VIS) {
      const thigh = dist(hip, mid(pt(lm, L_KNEE, aspect), pt(lm, R_KNEE, aspect)));
      if (thigh > 1e-6) {
        if (posture !== "sitting" && posture !== "unknown") keep(this.tt, torso / thigh);
        out.head = deg(Math.acos(clamp(torso / thigh / pct95(this.tt), 0, 1)));
      }
    }
    return out;
  }
}

/** Minutes since the person last moved noticeably. */
export class Movement {
  constructor(now = Date.now()) { this.prev = null; this.at = now; }
  update(lm, now) {
    if (lm) {
      const torso = dist(mid(pt(lm, L_SH, 1), pt(lm, R_SH, 1)), mid(pt(lm, L_HIP, 1), pt(lm, R_HIP, 1)));
      if (this.prev && torso > 1e-6) {
        let n = 0, s = 0;
        lm.forEach((p, i) => { const q = this.prev[i]; if (p.visibility >= VIS && q.visibility >= VIS) { n++; s += Math.hypot(p.x - q.x, p.y - q.y); } });
        if (n >= 6 && s / n / torso >= 0.04) this.at = now;
      }
      this.prev = lm.map((p) => ({ ...p }));
    }
    return (now - this.at) / 60000;
  }
}

/** What to fix, in plain words. */
export function advice(posture, g, timer, still, now) {
  const w = [];
  if (timer.due(now)) w.push(`Time to turn: ${nextName(timer.next()).toLowerCase()}`);
  if (posture === "left" || posture === "right") {
    if (g.tilt > 60) w.push(`Turned too far (${g.tilt.toFixed(0)}°). Ease back to about 30° to spare the hip`);
    else if (g.tilt > 40) w.push(`Turned a bit far (${g.tilt.toFixed(0)}°). Aim for about 30°`);
    else if (g.tilt < 20) w.push(`Only tilted ${g.tilt.toFixed(0)}°. Add a pillow behind the back to reach about 30°`);
  }
  if (posture === "sitting" || (posture !== "prone" && g.head > 30)) w.push("Head of the bed is high. Lower it to 30° or less if allowed");
  if (g.twist > 20 && ["supine", "prone", "sitting"].includes(posture)) w.push("Body is twisted. Line up the shoulders and hips");
  if (still >= 30) w.push(`No movement for ${Math.floor(still)} minutes`);
  return w;
}
