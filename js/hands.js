// Waving, and animals. Same rules as Derma for the computer (derma/ui/pointer.py, app.js, animal_pose.py).
const FINGERS = [[6, 8], [10, 12], [14, 16], [18, 20]], PALM = [0, 5, 9, 13, 17], PAWS = [7, 10, 13, 16];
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
