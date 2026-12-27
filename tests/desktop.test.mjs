// The computer version's rules against Derma for the Mac: desktop-reference.json holds the Mac's answers for the same input.
import test from "node:test"; import assert from "node:assert"; import { readFileSync } from "node:fs";
import * as R from "../desktop/rules.js"; import * as P from "../desktop/pointer.js"; import * as G from "../desktop/guard.js"; import { parse } from "../desktop/gemma.js"; import * as O from "../desktop/outline.js";
const D = JSON.parse(readFileSync(new URL("desktop-reference.json", import.meta.url)));
/** Same shape, numbers within tol. */
function same(a, b, tol = 1e-4, at = "") {
  if (typeof b === "number") return assert.ok(typeof a === "number" && Math.abs(a - b) <= tol, `${at}: ${a} is not ${b}`);
  if (b === null || typeof b !== "object") return assert.equal(a ?? null, b, at);
  assert.equal(a && typeof a, "object", at); assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), at); for (const k in b) same(a[k], b[k], tol, `${at}.${k}`);
}
const zones = (lm, p) => R.pressureZones(lm, p).map((z) => [z.name, z.x, z.y]);

test("position, spots, angles and checks", () => {
  for (const [i, p] of D.poses.entries()) {
    const c = R.classifyPosture(p.lm, p.aspect), g = new R.BodyGeometry().update(p.lm, p.aspect, c.label), t = R.trunkTwist(p.lm, p.aspect), m = new R.RepositionMonitor(120, 0);
    same([c.label, c.confidence, zones(p.lm, c.label), g, t], [p.label, p.conf, p.zones, p.geom, p.twist], 0.01, `pose ${i}`);
    same(R.checkPosition(c.label, g, t), p.checks); same(R.postureWarnings(c.label, g, m, 0, 0), p.warnings); same(p.pts.map((q) => R.nearestZone(q, p.lm, c.label)), p.near);
  }
  assert.ok(new Set(D.poses.map((p) => p.label)).size >= 5);
});
test("steadying over many pictures", () => {
  const g = new R.BodyGeometry(), m = new R.MovementTracker(1000), s = new R.PostureSmoother();
  for (const [n, [i, now, label, geom, still]] of D.run.entries()) { const p = i === null ? null : D.poses[i], l = s.update(p ? p.label : R.UNKNOWN); same([l, g.update(p && p.lm, p ? p.aspect : 1, l), m.update(p && p.lm, now)], [label, geom, still], 0.01, `picture ${n}`); }
});
test("turn timer", () => {
  const m = new R.RepositionMonitor(60, 0);
  for (const [n, [now, label, manual, wounds, posture, minutes, due, next, loaded, risk, warn]] of D.timer.entries()) {
    m.wounds = new Set(wounds); if (manual) m.commit(label === R.UNKNOWN ? m.posture : label, now, "manual"); m.update(label, now);
    same([m.posture, m.minutes(now), m.turnDue(now), m.suggestNext(), m.loadedWounds, Object.fromEntries(Object.keys(m.loads).map((z) => [z, m.risk(z)])), R.postureWarnings(label, {}, m, 0, now)], [posture, minutes, due, next, loaded, risk, warn], 1e-4, `step ${n}`);
  }
  same(Object.fromEntries(Object.entries(R.ZONES).map(([k, v]) => [k, v.map((z) => z[0])])), D.zone_names); same(R.STEPS, D.steps);
  const back = new R.RepositionMonitor(60, 0), end = D.timer.at(-1)[0]; assert.ok(back.restore(JSON.parse(JSON.stringify(m.save())), end + 300)); assert.equal(back.minutes(end), m.minutes(end)); assert.ok(!back.restore(m.save(), end + 900));
});
test("animals: paws, joints, how long still", () => {
  for (const [i, [q, animals, people, is]] of D.paws.entries()) assert.equal(P.isPaw(q, animals, people, 16 / 9), is, `paw ${i}`);
  const dog = { box: [0.1, 0.3, 0.4, 0.9], confidence: 0.67, poly: null, joints: null }, both = (c) => P.isPaw([0.25, 0.7], [dog], [{ ...dog, confidence: c }], 16 / 9); assert.ok(both(0.47) && !both(0.8));      // seen as dog and person: the surer one
  const t = new R.AnimalTracker(); for (const [now, list, s, still, w] of D.animals) { t.update(list, now); same([t.species, t.still(now), R.animalWarnings(t.species, t.still(now))], [s, still, w]); }
  const box = [0.1, 0.1, 0.5, 0.4]; for (const [o, n, is] of D.smooth) { const a = { box, joints: n }; R.smoothJoints(a, [{ box, joints: o }]); same(a.joints, is); }
});
test("hand cursor", () => {
  let last; for (const [i, [first, hands, pose, inv, is]] of D.picks.entries()) {
    if (first) last = { p: null, pinch: false, box: null }; const to = inv && (([x, y]) => { const w = inv[6] * x + inv[7] * y + inv[8]; return [(inv[0] * x + inv[1] * y + inv[2]) / w, (inv[3] * x + inv[4] * y + inv[5]) / w]; });
    same(P.pickPointer(hands, 1280, 720, to, last, pose === null ? null : D.poses[pose].lm), is, 1e-3, `hand ${i}`);
  }
  D.crops.forEach((is, i) => same(P.handCrops(D.poses[i].lm, 1280, 720, []), is, 0.01));
});
test("healing, the TV's copy, corner markers, Gemma's answers", () => {
  for (const [r, is] of D.trend) same(R.trend(r), is, 0.051);
  const g = new G.ScreenGuard(); for (const [p, now, follow, is] of D.reflect.list) { g.found({ quad: D.reflect.quad, inv: null, ids: [0], module: 9 }, now); if (follow) g.track(p, now); assert.equal(g.isReflection(p, now), is); }
  const f = new G.ScreenGuard(), copy = [[500, 300], [600, 450]]; f.track(copy, 1); f.found({ quad: D.reflect.quad, inv: null, ids: [0], module: 9 }, 1.2); assert.ok(f.isReflection(copy, 1.3));
  g.setLayout(1440, 900, D.layout[0]); same(g.layout, D.layout[1]); D.marks.forEach((m, i) => same(G.MARKERS.bits[i].map((r) => [...r].map(Number)), m, 0, `marker ${i}`));
  for (const [i, [a, is]] of D.gemma.entries()) same(parse(a, 1280, 720), is && { ...is, type: i === 1 ? "pressure injury" : is.type, exudate: i === 4 ? "none" : is.exudate, confidence: Math.min(1, is.confidence) }, 0.01, `answer ${i}`);     // here made-up words are dropped too
});
test("outline of a round patch", () => {
  const n = 40, f = Float32Array.from({ length: n * n }, (_, i) => 12 - Math.hypot(i % n - 20, Math.floor(i / n) - 20)), c = O.march(f, n, n, 0); same(Math.abs(O.area(c)), Math.PI * 144, 8);
  assert.ok(O.inside([20, 20], c) && !O.inside([35, 20], c)); same(O.outside([36, 20], c), 4, 0.6); assert.ok(O.simplify(c, 0.5).length < 24);
});
test("one fast hand reported twice stays one hand", () => {
  const h = D.picks.find((p) => p[1].length)[1][0], near = h.map(([x, y]) => [x + 0.03, y]), away = h.map(([x, y]) => [x + 0.4, y]);
  assert.deepEqual(P.single([h, near], [0.7, 0.9], 1280, 720), [near]); assert.equal(P.single([h, away], [0.7, 0.9], 1280, 720).length, 2);
});
