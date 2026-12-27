// Say "help" to call the nurse, "stop" to stop the alarm. Vosk runs on the phone and knows only these two words:
// nothing said in the room is kept or sent. Same rules as Derma for the computer (derma/ui/voice.py).
const WORDS = { help: 0.75, stop: 0.65 };            // how sure it must be. "help" starts an alarm: a little stricter
const file = (f) => new URL(`../${f}`, import.meta.url).href;
export const wordsIn = (r) => (r.result || []).filter((w) => w.conf >= (WORDS[w.word] ?? 2)).map((w) => w.word);

export const voice = { state: "off", level: 0 };      // off | loading | on | denied | failed
let mic = null, ctx = null, rec = null, model = null, turn = 0;
export async function start(onWord) {
  const n = ++turn; voice.state = "loading";
  try {
    if (navigator.audioSession) navigator.audioSession.type = "play-and-record";
    const m = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (n !== turn) return m.getTracks().forEach((t) => t.stop());
    mic = m; voice.device = m.getAudioTracks()[0]?.label || "";
  } catch (e) { if (n === turn) { voice.state = "denied"; if (navigator.audioSession) navigator.audioSession.type = "playback"; } return; }
  try {
    if (!window.Vosk) await new Promise((ok, no) => { const s = document.createElement("script"); s.src = file("vendor/vosk/vosk.js"); s.onload = ok; s.onerror = () => no(new Error("voice did not load")); document.head.append(s); });
    model ||= await window.Vosk.createModel(file("models/voice-en.tar.gz"), -1);
    if (n !== turn) return;
    ctx = new (window.AudioContext || window.webkitAudioContext)(); voice.waiting = ctx.state !== "running"; await ctx.resume(); voice.waiting = false; if (n !== turn) return;
    rec = new model.KaldiRecognizer(ctx.sampleRate, JSON.stringify([...Object.keys(WORDS), "[unk]"])); rec.setWords(true);
    const last = {}, mine = rec;
    rec.on("result", ({ result }) => { for (const w of wordsIn(result)) { const t = Date.now(); if (mine === rec && t - (last[w] || 0) > 2000) { last[w] = t; onWord(w); } } });
    const src = ctx.createMediaStreamSource(mic), tap = ctx.createScriptProcessor(4096, 1, 1), mute = ctx.createGain(); mute.gain.value = 0;
    tap.onaudioprocess = (e) => { if (mine !== rec) return; const x = e.inputBuffer.getChannelData(0); let s = 0; for (const v of x) s += v * v; voice.level = Math.min(1, 6 * Math.sqrt(s / x.length)); try { rec.acceptWaveformFloat(new Float32Array(x), e.inputBuffer.sampleRate); } catch (err) { console.error(err); } };
    src.connect(tap); tap.connect(mute); mute.connect(ctx.destination); voice.state = "on";
    mic.getTracks()[0].onended = () => { if (n === turn) { stop(); voice.state = "failed"; } };
  } catch (e) { console.error(e); if (n === turn) { stop(); voice.state = "failed"; } }
}
export function stop() {
  turn++; voice.state = "off"; voice.level = 0; mic?.getTracks().forEach((t) => t.stop()); mic = null; try { rec?.remove(); } catch { /* already gone */ } rec = null; ctx?.close().catch(() => {}); ctx = null;
  if (navigator.audioSession) navigator.audioSession.type = "playback";
}
/** After a click: browsers only then let the page hear and make sound. */
export const nudge = () => { if (ctx?.state === "suspended") ctx.resume().catch(() => {}); };
