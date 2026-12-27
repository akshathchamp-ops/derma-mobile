// Optional: Gemma names the kind of wound, as on the Mac. It is far too big for a web page (about 10 GB), so it runs in the Ollama app
// on this same computer (derma/wounds/llm.py, prompts.py). The photo goes to that app only, never to the internet.
const HOME = "http://localhost:11434", MODEL = () => localStorage.getItem("gemma-model") || "gemma4:e4b";
const TYPES = ["pressure injury", "surgical wound", "diabetic foot ulcer", "venous leg ulcer", "arterial ulcer", "burn", "laceration", "abrasion", "skin tear", "other open wound"], STAGES = ["Stage I", "Stage II", "Stage III", "Stage IV", "DTI", "Unstageable"], EXUDATE = ["none", "light", "moderate", "heavy"];
const say = (a) => `[${a.map((s) => `'${s}'`).join(", ")}]`;
const PROMPT = `You are helping with a research prototype that finds and outlines skin wounds in photos:
pressure injuries (bedsores) and other open wounds.
The patient may be a person or an animal (for example a dog, cat, horse or cow). On animals, look
through the fur, and do not count normal paw pads, calluses, nipples or skin folds as wounds.
Look at this image. If a wound or pressure injury is visible, outline the edge of the largest one.

Return ONLY a JSON object, with no other text and no code fences:
{
  "present": true or false,
  "wound_type": one of ${say(TYPES)} or "unknown",
  "stage": for a pressure injury one of ${say(STAGES)}, otherwise "n/a",
  "open": true if the skin is broken (dermis or deeper exposed), false for intact skin such as Stage I or DTI,
  "exudate": one of ${say(EXUDATE)},
  "confidence": a number from 0 to 1,
  "polygon": a list of 12 to 30 [x, y] points tracing the wound edge, with x and y as fractions of image width and height (0 to 1), clockwise. Use [] if not present.
}
`;
/** Is Ollama running here, does it let this page in, and does it have the model? In plain words. */
export async function probe() {
  try {
    const r = await fetch(`${HOME}/api/tags`), names = (await r.json()).models.map((m) => m.name);
    return names.includes(MODEL()) ? `Gemma is ready (${MODEL()})` : `Ollama is running but has no ${MODEL()}. In Terminal: ollama pull ${MODEL()}`;
  } catch { return "Ollama did not answer. Open the Ollama app, and let this website use it (see below)"; }
}
/** The biggest wound in the picture, or null. Throws when Gemma can't be reached. */
export async function check(img) {
  const c = new OffscreenCanvas(img.width, img.height); c.getContext("2d").drawImage(img, 0, 0);
  const b = new Uint8Array(await (await c.convertToBlob({ type: "image/jpeg", quality: 0.92 })).arrayBuffer()); let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  let r; try { r = await fetch(`${HOME}/api/chat`, { method: "POST", body: JSON.stringify({ model: MODEL(), stream: false, format: "json", options: { temperature: 0 }, messages: [{ role: "user", content: PROMPT, images: [btoa(s)] }] }) }); } catch { throw new Error("Ollama is not running or does not let this website in"); }
  if (!r.ok) throw new Error(`Ollama error ${r.status}`);
  return parse(JSON.parse((await r.json()).message.content.replace(/```json|```/g, "").trim()), img.width, img.height);
}
export function parse(a, w, h) {
  const poly = (Array.isArray(a.polygon) ? a.polygon : []).map((p) => [Number(p?.[0]) * w, Number(p?.[1]) * h]); if (!a.present || poly.length < 3 || poly.flat().some((v) => !Number.isFinite(v))) return null;
  if (Math.abs(poly.reduce((s, [x, y], i) => { const [u, v] = poly[(i + 1) % poly.length]; return s + x * v - u * y; }, 0)) / 2 < 2000) return null;
  const stage = STAGES.includes(a.stage) ? a.stage : "n/a", type = TYPES.includes(a.wound_type) ? a.wound_type : stage !== "n/a" ? "pressure injury" : "wound";
  return { poly, stage, type, open: typeof a.open === "boolean" ? a.open : !["Stage I", "DTI"].includes(stage), exudate: EXUDATE.includes(a.exudate) ? a.exudate : "none", confidence: Math.max(0, Math.min(1, Number(a.confidence) || 0)) };
}
