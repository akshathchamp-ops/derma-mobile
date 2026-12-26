// node --test tests/      (reference.json: answers from Derma for the computer for the same input)
import test from "node:test"; import assert from "node:assert"; import { readFileSync } from "node:fs";
import * as B from "../js/body.js"; import * as W from "../js/wound.js"; import * as H from "../js/hands.js";
const R = JSON.parse(readFileSync(new URL("reference.json", import.meta.url)));
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m || ""} ${a} vs ${b}`);
const MIN = 60000;

test("positions match the computer version", () => {
  for (const p of R.poses) {
    const lm = p.lm.map(([x, y, z, visibility]) => ({ x, y, z, visibility })), c = B.classify(lm, p.aspect);
    assert.equal(c.label, p.label); near(c.conf, p.conf, 1e-6);
    const g = new B.Geometry().update(lm, p.aspect, p.label);
    if (p.tilt != null) near(g.tilt, p.tilt, 0.01, "tilt"); if (p.head != null) near(g.head, p.head, 0.01, "head");
    assert.equal(B.pressureZones(lm, p.label).length, p.zones);
  }
  assert.ok(new Set(R.poses.map((p) => p.label)).size === 6);
});
test("wound colours, size, redness and PUSH match the computer version", () => {
  R.tissue.rgb.forEach((c, i) => assert.equal(W.tissueOf(...c), R.tissue.is[i], String(c)));
  const w = R.wound, data = new Uint8ClampedArray(w.w * w.h * 4);
  for (let i = 0; i < w.w * w.h; i++) for (let k = 0; k < 3; k++) data[4 * i + k] = w.rgb[3 * i + k];
  const img = { data, width: w.w, height: w.h }, a = W.assess(img, w.poly, 20, "light");
  near(a.area, w.area, 0.01); near(a.length, w.length, 0.02); near(a.width, w.width, 0.02); near(a.redness, w.redness, 1.5); assert.equal(a.push.total, w.push);
  for (const k in w.tissue) near(a.tissue[k], w.tissue[k], 0.03, k);
  // a loose circle drawn with a finger snaps to the wound
  const loose = Array.from({ length: 40 }, (_, i) => { const t = i / 40 * 2 * Math.PI, r = 1.35 + 0.08 * Math.sin(3 * t); return [130 + 47 * r * Math.cos(t), 100 + 38 * r * Math.sin(t)]; });
  const s = W.snap(img, loose); assert.ok(s); near(W.area(s) / W.area(w.poly), 1, 0.15, "snapped size");
  const plain = { ...img, data: data.map((_, i) => [215, 175, 150, 255][i % 4]) };
  assert.equal(W.snap(plain, loose), null);
});
test("turn timer", () => {
  const t = new B.TurnTimer(120, 0); t.update("supine", 0); assert.equal(t.posture, "supine");
  t.update("supine", 30 * MIN); near(t.loads.tailbone, 30, 1e-9);
  t.update("left", 30 * MIN); t.update("left", 30.5 * MIN); assert.equal(t.posture, "supine");
  t.update("left", 31 * MIN); assert.equal(t.posture, "left"); near(t.held(31 * MIN), 1, 1e-9); assert.equal(t.next(), "right");
  assert.ok(!t.due(140 * MIN) && t.due(151 * MIN));
  const u = new B.TurnTimer(120, 0); assert.ok(!u.restore(t.save(), 60 * MIN) && u.restore(t.save(), 35 * MIN)); assert.equal(u.posture, "left");
});
const hand = (x, y, open = true) => { const h = Array.from({ length: 21 }, () => ({ x, y })); [1, 5, 9, 13, 17].forEach((b, f) => { for (let k = 0; k < 4; k++) h[b + k] = { x: x + (f - 2) * 0.01, y: y - (k < 2 || open ? 0.03 + 0.02 * k : 0.05 - 0.01 * k) }; }); return h; };
const wave = (w, alarm, xs, t0 = 1000, both) => { let r = null; for (let i = 0; i < 60 && !r; i++) { const dx = 0.08 * Math.sin(i / 3); r = w.update(xs.map((x) => hand(x + dx, 0.5)), 1, alarm, t0 + i * 33); } return r; };
test("one hand waves for the nurse, both hands stop the alarm", () => {
  assert.equal(wave(new H.Waves(), false, [0.5]), "call"); assert.equal(wave(new H.Waves(), true, [0.3, 0.7]), "stop");
  assert.equal(wave(new H.Waves(), true, [0.5]), null); assert.equal(wave(new H.Waves(), false, [0.3, 0.7]), null);
  const w = new H.Waves(); for (let i = 0; i < 60; i++) assert.equal(w.update([hand(0.5, 0.5)], 1, false, i * 33), null);
  assert.ok(!H.isOpen(hand(0.5, 0.5, false), 1));
});
test("a paw is never a hand, but someone stroking the animal keeps theirs", () => {
  const dog = { box: [0.1, 0.4, 0.5, 0.9] }, pose = Array.from({ length: 33 }, () => ({ x: 0.7, y: 0.4, visibility: 0.9 })); pose[15] = { x: 0.45, y: 0.6, visibility: 0.9 };
  assert.ok(H.isPaw(hand(0.3, 0.6), [dog], null, 1)); assert.ok(!H.isPaw(hand(0.8, 0.3), [dog], null, 1)); assert.ok(!H.isPaw(hand(0.45, 0.6), [dog], pose, 1));
  const joints = Array.from({ length: 17 }, () => [0, 0, 0]); joints[7] = [0.45, 0.57, 0.9]; assert.ok(H.isPaw(hand(0.45, 0.6), [{ ...dog, joints }], pose, 1));
  assert.ok(H.isPaw(hand(0.3, 0.6), [dog], pose.map(() => ({ x: 0.3, y: 0.6, visibility: 0.9 })), 1));      // the pose model followed the animal itself
});
test("healing trend", () => {
  const D = 864e5; assert.equal(W.trend([{ time: 0, area: 4 }]), null); assert.equal(W.trend([{ time: 0, area: 4 }, { time: D / 2, area: 3 }]), null);
  const t = W.trend([{ time: 0, area: 4 }, { time: 7 * D, area: 3 }]); near(t.pct, -25, 1e-6); assert.equal(t.status, "Getting smaller");
});
