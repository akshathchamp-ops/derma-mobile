// Works without internet: the app's own files come from the network when there is one (always the newest
// version), the big model files are kept after the first use.
const CACHE = "derma-3";
const SHELL = ["./", "index.html", "app.css", "manifest.webmanifest", "js/app.js", "js/body.js", "js/hands.js", "js/wound.js", "js/alarm.js", "js/store.js", "js/worker.js", "js/voice.js", "js/finder.js", "fonts/Geist-Variable.woff2", "icons/icon-192.png"];
const DESK = ["desktop/", ...["app.css", "boot.js", "app.js", "engine.js", "rules.js", "outline.js", "pointer.js", "guard.js", "gemma.js", "body-worker.js", "net-worker.js", "cv-worker.js"].map((f) => `desktop/${f}`)];
const BIG = ["vendor/mediapipe/vision_bundle.mjs", "vendor/mediapipe/vision_wasm_internal.js", "vendor/mediapipe/vision_wasm_internal.wasm", "models/pose_landmarker_full.task", "models/pose_landmarker_lite.task", "models/wound.onnx", "models/voice-en.tar.gz", "vendor/vosk/vosk.js", "models/hand_landmarker.task", "models/efficientdet_lite0.tflite",
  "vendor/ort/ort.wasm.min.mjs", "vendor/ort/ort-wasm-simd-threaded.mjs", "vendor/ort/ort-wasm-simd-threaded.wasm", "models/sore.onnx", "models/stage.onnx", "models/animal.onnx"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll([...SHELL, ...DESK])).then(() => skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith("derma-") && n !== CACHE).map((n) => caches.delete(n)))).then(() => clients.claim())));
// The computer version may use several processor cores only when the page and its workers carry these two headers.
const several = (r) => { const h = new Headers(r.headers); h.set("Cross-Origin-Opener-Policy", "same-origin"); h.set("Cross-Origin-Embedder-Policy", "require-corp"); return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h }); };
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (/^http/.test(u.protocol) && u.origin !== location.origin && u.origin !== "http://localhost:11434") return e.respondWith(Response.error());      // nothing goes to any other site (Ollama is an app on this computer)
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  const keep = async (c, r) => { if (r.status === 200) await c.put(e.request, r.clone()).catch(() => {}); return r; };   // storage full: just use it
  const big = /\/(vendor|models|fonts)\//.test(u.pathname), desk = u.pathname.startsWith(new URL("desktop/", registration.scope).pathname);
  const get = async () => {
    const c = await caches.open(CACHE); if (big) return (await c.match(e.request)) || keep(c, await fetch(e.request));
    try { return await keep(c, await fetch(e.request, { cache: "no-cache" })); } catch (err) { const hit = await c.match(e.request, { ignoreSearch: true }); if (hit) return hit; throw err; }
  };
  e.respondWith(get().then((r) => r.status === 200 && (desk || (big && u.pathname.endsWith("js"))) ? several(r) : r));
});
self.addEventListener("message", async (e) => {
  if (e.data !== "offline") return;
  const c = await caches.open(CACHE); let n = 0;
  try { for (const f of BIG) { if (!(await c.match(f))) await c.add(f); e.source.postMessage({ offline: ++n / BIG.length }); } } catch { e.source.postMessage({ offline: -1 }); }
});
