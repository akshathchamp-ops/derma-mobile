// Waving, and animals. Same rules as Derma for the computer (derma/ui/pointer.py, app.js, animal_pose.py).
const PINCH = 0.35, FINGERS = [[6, 8], [10, 12], [14, 16], [18, 20]], PALM = [0, 5, 9, 13, 17], PAWS = [7, 10, 13, 16];
const d = (a, b, k) => Math.hypot((a.x - b.x) * k, a.y - b.y);
export const isOpen = (h, aspect) => FINGERS.every(([p, t]) => d(h[t], h[0], aspect) > 1.12 * d(h[p], h[0], aspect));
export const palm = (h) => ({ x: PALM.reduce((s, i) => s + h[i].x / 5, 0), y: PALM.reduce((s, i) => s + h[i].y / 5, 0) });

/** Direction changes of a side to side movement bigger than amp. */
export function reversals(hist, amp) {
  let rev = 0, dir = 0, ext = hist.length ? hist[0][1] : 0;
  for (const [, x] of hist) {
    if (!dir) { if (Math.abs(x - ext) > amp) { dir = Math.sign(x - ext); ext = x; } continue; }
    if ((x - ext) * dir > 0) ext = x;
    else if (Math.abs(x - ext) > amp) { rev++; dir = -dir; ext = x; }
  }
  return rev;
}

/** update() -> "call" (one open hand waved), "stop" (both hands waved while the alarm sounds) or null. */
export class Waves {
  constructor() { this.one = []; this.L = []; this.R = []; this.seen = 0; this.cool = 0; this.progress = 0; }
  update(hands, aspect, alarm, now) {
    const open = hands.filter((h) => isOpen(h, aspect)).map(palm).sort((a, b) => a.x - b.x);
    if (now - this.seen > 500) { this.one = []; this.L = []; this.R = []; this.progress = 0; }
    if (alarm) {
      this.one = [];
      if (hands.length < 2 || open.length < 2 || open.at(-1).x - open[0].x < 0.08) return null;
      this.seen = now; this.L.push([now, open[0].x]); this.R.push([now, open.at(-1).x]);
      for (const h of [this.L, this.R]) while (now - h[0][0] > 2500) h.shift();
      const r = Math.min(reversals(this.L, 0.035), reversals(this.R, 0.035));
      this.progress = Math.min(1, r / 2);
      if (r < 2) return null;
      this.L = []; this.R = []; this.pause(now); return "stop";
    }
    if (hands.length !== 1 || open.length !== 1 || now < this.cool) return null;
    this.seen = now; this.one.push([now, open[0].x]);
    while (now - this.one[0][0] > 2000) this.one.shift();
    const r = reversals(this.one, 0.05);
    this.progress = Math.min(1, r / 3);
    if (r < 3) return null;
    this.pause(now); return "call";
  }
  pause(now) { this.cool = now + 8000; this.one = []; this.progress = 0; }     // the same waving must not count twice
}

const inside = (p, b, m = 0) => p.x > b[0] - m && p.x < b[2] + m && p.y > b[1] - m && p.y < b[3] + m;
/** True when this "hand" is really an animal's paw: paws never call the nurse or stop the alarm.
 *  Someone stroking the animal keeps their hand: it is at the wrist of a person (pose) who is not the animal. */
export function isPaw(hand, animals, pose, aspect) {
  const c = palm(hand);
  for (const a of animals) {
    const size = Math.max((a.box[2] - a.box[0]) * aspect, a.box[3] - a.box[1]);
    if (a.joints && PAWS.some((i) => a.joints[i][2] >= 0.4 && Math.hypot((c.x - a.joints[i][0]) * aspect, c.y - a.joints[i][1]) < 0.06 * size)) return true;
    if (!inside(c, a.box, 0.03)) continue;
    if (pose) {
      const body = { x: (pose[11].x + pose[12].x + pose[23].x + pose[24].x) / 4, y: (pose[11].y + pose[12].y + pose[23].y + pose[24].y) / 4 };
      const reach = Math.max(0.08, 2.5 * d(hand[0], hand[9], aspect));
      if (!inside(body, a.box) && [15, 16].some((i) => pose[i].visibility >= 0.5 && Math.hypot((c.x - pose[i].x) * aspect, c.y - pose[i].y) < reach)) continue;
    }
    return true;
  }
  return false;
}

export const ANIMALS = ["bird", "cat", "dog", "horse", "sheep", "cow", "elephant", "bear", "zebra", "giraffe"];
export const ANIMAL_BONES = [[0, 1], [0, 2], [1, 2], [2, 3], [3, 4], [3, 5], [5, 6], [6, 7], [3, 8], [8, 9], [9, 10], [4, 11], [11, 12], [12, 13], [4, 14], [14, 15], [15, 16]];
export const ANIMAL_BONY = new Set([5, 6, 8, 9, 11, 12, 14, 15]);          // joints where pressure sores form
export const ANIMAL_SPOTS = {
  dog: "elbows, hips, hocks (back ankles), shoulders", cat: "elbows, hips, hocks (back ankles), shoulders", bear: "elbows, hips, hocks, shoulders",
  horse: "hips, shoulders, elbows, hocks, side of the face", cow: "hips, hocks, front knees, shoulders", sheep: "hips, hocks, front knees, shoulders",
  zebra: "hips, shoulders, elbows, hocks", giraffe: "hips, shoulders, front knees, chest", elephant: "hips, shoulders, elbows, cheek", bird: "breastbone, hocks, foot pads",
};

/* ---------- the hand cursor ---------- */
const straight = (h, a) => FINGERS.map(([p, t]) => d(h[t], h[0], a) > 1.12 * d(h[p], h[0], a));
/** Index finger out, and either two of the others curled or the index clearly the longest. */
export function isPointing(h, a) {
  const [index, ...rest] = straight(h, a);
  if (!index) return false;
  if (rest.filter((v) => !v).length >= 2) return true;
  const [i, m, r, p] = FINGERS.map(([, t]) => d(h[t], h[0], a));
  return i > 1.15 * r && i > 1.15 * p && i > 1.05 * m;
}
export const pinchRatio = (h, a) => { const s = d(h[9], h[0], a); return s > 1e-9 ? d(h[4], h[8], a) / s : 9; };

/** The box in front of the body that the whole screen maps to, for the arm nearest this hand (x is multiplied by the aspect). */
export function bodyBox(pose, c, a) {
  if (!pose || Math.min(pose[11].visibility, pose[12].visibility) < 0.4) return null;
  const at = (i) => [pose[i].x * a, pose[i].y], far = ([x, y]) => Math.hypot(c.x * a - x, c.y - y), ls = at(11), rs = at(12), sw = Math.hypot(ls[0] - rs[0], ls[1] - rs[1]);
  if (sw < 0.03 * a) return null;
  const wrists = [15, 16].filter((i) => pose[i].visibility >= 0.3).sort((i, j) => far(at(i)) - far(at(j)));
  const sh = (wrists.length ? wrists[0] === 15 : far(ls) <= far(rs)) ? ls : rs, out = sh[0] - (ls[0] + rs[0]) / 2 >= 0 ? 1 : -1;
  const cx = sh[0] + out * 0.25 * sw, cy = sh[1] - 0.2 * sw, w = 1.4 * sw, h = 1.2 * sw;
  return { x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2, facing: pose[11].x > pose[12].x };
}

/** Which hand is the cursor and where it points: {sx, sy} 0..1 of the screen, pointing, pinch, open. Keeps to the same hand. */
export class Pointer {
  constructor() { this.prev = null; this.pinch = false; this.box = null; }
  update(hands, pose, a) {
    if (!hands.length) return null;
    const wrists = pose ? [15, 16].filter((i) => pose[i].visibility >= 0.3).map((i) => pose[i]) : [];
    const rank = hands.map((h) => {
      const c = palm(h), near = !!this.prev && Math.hypot(h[8].x - this.prev.x, h[8].y - this.prev.y) < 0.12, size = d(h[9], h[0], a);
      const pinch = pinchRatio(h, a) < (this.pinch ? 0.5 : PINCH), pointing = isPointing(h, a);
      return { h, c, pinch, pointing, key: [near, wrists.some((w) => d(c, w, a) < Math.max(0.08, 2.5 * size)), pointing || pinch, -h[8].y].map(Number) };
    }).sort((p, q) => { for (let i = 0; i < 4; i++) if (p.key[i] !== q.key[i]) return q.key[i] - p.key[i]; return 0; });
    const { h, c, pinch, pointing } = rank[0], k = h[5];               // the knuckle moves the cursor: steadier than the fingertip
    this.prev = h[8]; this.pinch = pinch;
    let b = bodyBox(pose, c, a), sx, sy;
    if (b) {
      const o = this.box; if (o && o.facing === b.facing) for (const n of ["x0", "y0", "x1", "y1"]) b[n] = 0.85 * o[n] + 0.15 * b[n];
      const bx = (k.x * a - b.x0) / (b.x1 - b.x0); sx = b.facing ? 1 - bx : bx; sy = (k.y - b.y0) / (b.y1 - b.y0);
    } else { sx = 1 - (k.x - 0.2) / 0.6; sy = (k.y - 0.15) / 0.55; }
    this.box = b;
    const cl = (v) => Math.max(0, Math.min(1, v));
    return { sx: cl(sx), sy: cl(sy), pinch, pointing, open: isOpen(h, a) && !pinch, hand: h };
  }
}
/** Steady when the hand is still, quick when it moves (one euro filter). */
export function steady(minCut = 1, beta = 0.01) {
  let x = null, dx = 0; const al = (c, dt) => 1 / (1 + 1 / (2 * Math.PI * c * dt));
  const f = (v, dt) => { if (x === null || dt <= 0) return x = v; dx += ((v - x) / dt - dx) * al(1, dt); return x += (v - x) * al(minCut + beta * Math.abs(dx), dt); };
  f.reset = () => { x = null; dx = 0; }; return f;
}
/** The square around a wrist the body model sees, to look for a hand that is far away and small. Sizes in parts of the height. */
export function wristSquare(pose, arm, a) {
  const [el, wr, pk, ix] = arm ? [14, 16, 18, 20] : [13, 15, 17, 19], w = pose[wr];
  if (w.visibility < 0.4) return null;
  const t = { x: (pose[pk].x + pose[ix].x) / 2, y: (pose[pk].y + pose[ix].y) / 2 }, side = Math.max(0.09, 4 * d(t, w, a), pose[el].visibility >= 0.3 ? 1.2 * d(w, pose[el], a) : 0);
  const x = w.x + 0.6 * (t.x - w.x), y = w.y + 0.6 * (t.y - w.y);
  return x > -0.05 && x < 1.05 && y > -0.05 && y < 1.05 ? { x, y, side } : null;
}
