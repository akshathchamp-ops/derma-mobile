// Keeps the page and its models on this computer (works without internet afterwards), then starts Derma.
// Where the graphics chip can't be used for the AI, the page is opened once more: then sw.js lets it use several processor cores.
const sw = navigator.serviceWorker, wait = (p, ms) => Promise.race([p, new Promise((ok) => setTimeout(ok, ms))]);
try {
  await sw?.register("../sw.js", { scope: "../" });
  if (sw && !crossOriginIsolated && !sessionStorage.getItem("again") && !(await navigator.gpu?.requestAdapter().catch(() => null))) {
    if (!sw.controller) await wait(new Promise((ok) => sw.addEventListener("controllerchange", ok, { once: true })), 5000);
    if (sw.controller) { sessionStorage.setItem("again", "1"); location.reload(); await new Promise(() => {}); }
  }
} catch (e) { console.warn("Not saved for offline:", e.message); }
import("./app.js");
