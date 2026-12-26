// Saved wound checks, kept only on this phone (IndexedDB).
let db;
const open = () => db ||= new Promise((ok, no) => { const r = indexedDB.open("derma", 1); r.onupgradeneeded = () => r.result.createObjectStore("checks", { keyPath: "id", autoIncrement: true }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const run = async (mode, f) => { const d = await open(); return new Promise((ok, no) => { const t = d.transaction("checks", mode), r = f(t.objectStore("checks")); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error); }); };
export const add = (c) => run("readwrite", (s) => s.add(c));
export const all = () => run("readonly", (s) => s.getAll());
export const remove = (id) => run("readwrite", (s) => s.delete(id));
