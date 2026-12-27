// The hand cursor: which hand, where it points, and what is a paw. The rules of Derma for the Mac (derma/ui/pointer.py,
// derma/patient/animal_pose.py). Hands are 21 points [x, y], 0..1 of the picture; w, h: the picture's size.
import { outside } from "./outline.js";
import { boxIou } from "./rules.js";
const FINGERS = [[6, 8], [10, 12], [14, 16], [18, 20]], PALM = [0, 5, 9, 13, 17], PAWS = [7, 10, 13, 16], ARMS = [[13, 15, 17, 19], [14, 16, 18, 20]];
const clip = (v) => Math.max(0, Math.min(1, v)), r4 = (v) => Math.round(v * 1e4) / 1e4;
const px = (p, w, h) => [p[0] * w, p[1] * h], gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const palmOf = (hand) => [0, 1].map((k) => PALM.reduce((s, i) => s + hand[i][k] / 5, 0));

/** Straight fingers, pointing, open hand, pinch: from the hand in dots. */
export function shape(hand, w, h) {
  const p = hand.map((q) => px(q, w, h)), reach = (i) => gap(p[i], p[0]), f = FINGERS.map(([a, b]) => reach(b) > 1.12 * reach(a)), size = gap(p[9], p[0]);
  const [i, m, r, l] = FINGERS.map(([, t]) => reach(t));
  return { p, size, open: f.every(Boolean), pinch: size > 1e-6 ? gap(p[4], p[8]) / size : 9,
    pointing: f[0] && (f.slice(1).filter((v) => !v).length >= 2 || (i > 1.15 * r && i > 1.15 * l && i > 1.05 * m)) };
}

/** A fast hand can be reported twice, where it was and where it is now: keep the surer one, or a wave would look like two hands. */
export function single(hands, sure, w, h) {
  const size = (q) => gap(px(q[9], w, h), px(q[0], w, h)), out = [];
  for (const i of hands.map((_, i) => i).sort((a, b) => sure[b] - sure[a])) if (out.every((j) => gap(px(palmOf(hands[i]), w, h), px(palmOf(hands[j]), w, h)) > 0.9 * Math.max(size(hands[i]), size(hands[j])))) out.push(i);
  return out.sort((a, b) => a - b).map((i) => hands[i]);
}

/** The box in front of the body that the whole screen maps to, for the arm nearest this hand: [x0, y0, x1, y1, facing] in dots. */
export function bodyBox(pose, palm, w, h) {
  if (!pose || Math.min(pose[11][3], pose[12][3]) < 0.4) return null;
  const at = (i) => px(pose[i], w, h), ls = at(11), rs = at(12), sw = gap(ls, rs); if (sw < 0.03 * w) return null;
  const wr = [15, 16].filter((i) => pose[i][3] >= 0.3).sort((a, b) => gap(palm, at(a)) - gap(palm, at(b)));
  const sh = (wr.length ? wr[0] === 15 : gap(palm, ls) <= gap(palm, rs)) ? ls : rs, out = sh[0] - (ls[0] + rs[0]) / 2 >= 0 ? 1 : -1;
  const cx = sh[0] + out * 0.25 * sw, cy = sh[1] - 0.2 * sw, bw = 1.4 * sw, bh = 1.2 * sw;
  return [cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2, pose[11][0] > pose[12][0]];
}

/** The pointing hand. toPage: maps dots to the page when the camera sees the screen (touching it), or null (pointing in the air). */
export function pickPointer(hands, w, h, toPage, last, pose) {
  const wrists = pose ? [15, 16].filter((i) => pose[i][3] >= 0.3).map((i) => px(pose[i], w, h)) : []; let best = null;
  hands.forEach((hand, i) => {
    const s = shape(hand, w, h), tip = hand[8], palm = palmOf(hand), page = toPage && toPage(s.p[8]);
    if (toPage && !(page && page[0] >= -0.02 && page[0] <= 1.02 && page[1] >= -0.02 && page[1] <= 1.02)) return;      // the screen is in view: only hands over it count
    const pinch = s.pinch < (last.pinch ? 0.5 : 0.35), near = !!last.p && gap(tip, last.p) < 0.12, own = wrists.some((q) => gap(px(palm, w, h), q) < Math.max(60, 2.5 * s.size));
    const key = [near, own, s.pointing || pinch, -tip[1]].map(Number), k = best ? key.findIndex((v, n) => v !== best.key[n]) : 0;
    if (!best || (k >= 0 && key[k] > best.key[k])) best = { key, s, tip, palm, page, pinch, i, hand };
  });
  if (!best) return null;
  const { s, tip, palm, page, pinch, i, hand } = best, cam = { cx: r4(tip[0]), cy: r4(tip[1]), px: r4(palm[0]), py: r4(palm[1]), open: s.open && !pinch, hand: i, pinch, pointing: s.pointing };
  last.p = tip; last.pinch = pinch;
  if (page) { last.box = null; return { mode: "touch", x: clip(page[0]), y: clip(page[1]), ...cam }; }
  const knuckle = px(hand[5], w, h); let b = bodyBox(pose, px(palm, w, h), w, h), sx, sy;       // the knuckle moves the cursor: steadier than the fingertip
  if (b) {
    const o = last.box; if (o && o[4] === b[4]) b = b.map((v, n) => n < 4 ? 0.85 * o[n] + 0.15 * v : v);
    const bx = (knuckle[0] - b[0]) / (b[2] - b[0]); sx = b[4] ? 1 - bx : bx; sy = (knuckle[1] - b[1]) / (b[3] - b[1]);
  } else { sx = 1 - (hand[5][0] - 0.2) / 0.6; sy = (hand[5][1] - 0.15) / 0.55; }
  last.box = b;
  return { mode: "air", x: cam.cx, y: cam.cy, sx: r4(clip(sx)), sy: r4(clip(sy)), body: !!b, ...cam };
}

/** Squares around each wrist the body model sees but the hand model missed: usually a hand far away. [arm, x, y, side] in dots. */
export function handCrops(pose, w, h, found) {
  const out = []; if (!pose) return out;
  ARMS.forEach(([el, wr, pk, ix], arm) => {
    if (pose[wr][3] < 0.4) return;
    const q = px(pose[wr], w, h), tip = px([(pose[pk][0] + pose[ix][0]) / 2, (pose[pk][1] + pose[ix][1]) / 2], w, h);
    const side = Math.max(64, 4 * gap(tip, q), pose[el][3] >= 0.3 ? 1.2 * gap(q, px(pose[el], w, h)) : 0), c = [q[0] + 0.6 * (tip[0] - q[0]), q[1] + 0.6 * (tip[1] - q[1])];
    if (c[0] < -0.25 * side || c[0] > w + 0.25 * side || c[1] < -0.25 * side || c[1] > h + 0.25 * side) return;
    if (found.some((f) => gap(px(palmOf(f), w, h), c) < 0.6 * side)) return;
    out.push([arm, ...c, side]);
  });
  return out;
}

const corners = ([a, b, c, d]) => [[a, b], [c, b], [c, d], [a, d]];
/** True when this "hand" is part of an animal: a paw never moves the cursor, presses, calls the nurse or stops the alarm. */
export function isPaw(palm, animals, people, aspect) {
  for (const a of animals) {
    const twin = people.filter((p) => boxIou(a.box, p.box) > 0.7); if (twin.some((p) => p.confidence >= a.confidence)) continue;       // one body seen as both: the surer one counts
    const size = Math.max((a.box[2] - a.box[0]) * aspect, a.box[3] - a.box[1]), far = (o) => outside(palm, o.poly && o.poly.length > 2 ? o.poly : corners(o.box), aspect);
    if (a.joints && a.confidence >= 0.5 && PAWS.some((i) => a.joints[i][2] >= 0.4 && Math.hypot((palm[0] - a.joints[i][0]) * aspect, palm[1] - a.joints[i][1]) < 0.06 * size)) return true;
    if (far(a) < 0.04 * size && !people.some((p) => !twin.includes(p) && far(p) < 0)) return true;
  }
  return false;
}
