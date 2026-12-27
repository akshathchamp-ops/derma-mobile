// Screen guard: when the camera can see this screen, its picture is blacked out so it doesn't repeat inside itself forever,
// and touching the screen works like a touchscreen. The rules of Derma for the Mac (derma/screen.py). The markers are found in cv-worker.js.
import { inside } from "./outline.js";
import { boxIou } from "./rules.js";
/** The four corner markers (ArUco 4x4, numbers 0 to 3): 1 = black. */
export const MARKERS = { quiet: 1, bits: ["111111 101001 110101 111001 111011 111111", "111111 111111 100001 101101 101011 111111", "111111 111001 111001 111011 100101 111111", "111111 101101 101101 110111 110011 111111"].map((m) => m.split(" ").map((r) => [...r].map(Number))) };
const QUIET = 1 / 8, bounds = (p) => { const x = p.map((q) => q[0]), y = p.map((q) => q[1]); return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)]; };

export class ScreenGuard {
  constructor() { this.enabled = true; this.layout = {}; this.quad = this.inv = null; this.seen = 0; this.ids = []; this.module = 0; this.trackBox = null; this.trackT = 0; }
  setLayout(w, h, markers) {
    this.layout = {};
    for (const [i, x, y, s] of markers) if (i in MARKERS.bits && s > 0 && w > 0 && h > 0) this.layout[i] = [(x + s * QUIET) / w, (y + s * QUIET) / h, s * (1 - 2 * QUIET) / w, s * (1 - 2 * QUIET) / h];
  }
  get looking() { return this.enabled && Object.keys(this.layout).length > 0; }
  /** What cv-worker.js found: the page's outline as parts of the picture, and the way back from a dot to the page. */
  found({ quad, inv, ids, module }, now) { if (this.enabled && !this.quad) this.trackBox = null;            // a body seen before the screen was found may be the copy
    if (this.enabled) Object.assign(this, { quad, inv, ids, module, seen: now }); }
  active(now) { return this.enabled && !!this.quad && now - this.seen < 4; }
  /** A body inside the screen's outline is the TV's copy, unless it follows on from the real person's last place. */
  isReflection(pts, now) {
    if (!this.active(now) || !pts.length || pts.filter((p) => inside(p, this.quad)).length / pts.length < 0.93) return false;
    return !(this.trackBox && now - this.trackT < 1.5 && boxIou(bounds(pts), this.trackBox) >= 0.3);
  }
  track(pts, now) { if (pts.length) { this.trackBox = bounds(pts); this.trackT = now; } }
  /** Dots of the picture -> the page (0..1), when the screen is in view. */
  toPage(now) { const m = this.active(now) && this.inv; return m ? ([x, y]) => { const w = m[6] * x + m[7] * y + m[8]; return Math.abs(w) < 1e-9 ? null : [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w]; } : null; }
  state(now) { const on = this.active(now); return { available: true, enabled: this.enabled, active: on, markers: on ? this.ids : [], layout: this.looking, quad: on ? this.quad : null, module_px: on ? Math.round(this.module * 10) / 10 : null }; }
}
const sheet = typeof OffscreenCanvas === "undefined" ? null : new OffscreenCanvas(1, 1);
/** Black over the screen's place in the picture; people and hands in front of it stay. at: maps 0..1 to the canvas. */
export function blackOut(g, W, H, at, quad, people, spots, radius) {
  sheet.width = W; sheet.height = H; const s = sheet.getContext("2d");
  const path = (p) => { s.beginPath(); p.forEach((q, i) => i ? s.lineTo(...at(...q)) : s.moveTo(...at(...q))); s.closePath(); };
  path(quad); s.fillStyle = "#000"; s.fill(); s.globalCompositeOperation = "destination-out"; s.lineJoin = "round"; s.lineWidth = radius * 0.4;
  for (const p of people) { path(p); s.fill(); s.stroke(); }
  for (const q of spots) { s.beginPath(); s.arc(...at(...q), radius, 0, 7); s.fill(); }
  g.drawImage(sheet, 0, 0);
}
