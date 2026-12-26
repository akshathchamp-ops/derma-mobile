// Nurse alarm: siren and a spoken "Bedsore pain alert" until someone stops it. The phone's volume is never changed.
const MESSAGE = "Bedsore pain alert. Nurse needed.";
let ctx = null, nodes = null, timer = 0;

/** Phones only allow sound after a tap: call this from every tap. */
export function unlock() {
  try {
    if (navigator.audioSession) navigator.audioSession.type = "playback";       // iPhone: also with the silent switch on
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state !== "running") ctx.resume();
  } catch { /* no sound on this device: the screen still flashes */ }
}
function speak() {
  try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(MESSAGE); u.lang = "en-US"; u.rate = 0.95; speechSynthesis.speak(u); } catch { /* no voice */ }
  navigator.vibrate?.([400, 150, 400, 150, 400]);
}
export function start() {
  if (timer) return;
  unlock(); speak(); timer = setInterval(speak, 5000);
  if (!ctx) return;
  const out = ctx.createGain(), o = ctx.createOscillator(), lfo = ctx.createOscillator(), depth = ctx.createGain();
  o.type = "square"; o.frequency.value = 900; lfo.type = "triangle"; lfo.frequency.value = 1.6; depth.gain.value = 350; out.gain.value = 0.55;
  lfo.connect(depth); depth.connect(o.frequency); o.connect(out); out.connect(ctx.destination); o.start(); lfo.start(); nodes = [o, lfo];
}
export function stop() {
  clearInterval(timer); timer = 0; nodes?.forEach((n) => n.stop()); nodes = null;
  try { speechSynthesis.cancel(); } catch { /* no voice */ }
  navigator.vibrate?.(0);
}
/** Two soft beeps: time to turn. */
export function chime() {
  if (!ctx || timer) return;
  for (const [t, f] of [[0, 660], [0.35, 880]]) {
    const o = ctx.createOscillator(), g = ctx.createGain(), at = ctx.currentTime + t;
    o.frequency.value = f; g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.4, at + 0.02); g.gain.exponentialRampToValueAtTime(0.001, at + 0.3);
    o.connect(g); g.connect(ctx.destination); o.start(at); o.stop(at + 0.32);
  }
}
