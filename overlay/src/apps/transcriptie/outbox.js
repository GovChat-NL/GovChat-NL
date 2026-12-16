// Durable send queue for audio chunks. Every chunk is first stored in
// IndexedDB and only removed once the server confirmed it. So a dropped
// Wi-Fi connection, a sleeping laptop or a reloaded page loses nothing:
// sending resumes when the connection or the page is back.
import { api } from "./api.js";

const DB = "gc-transcriptie"; const STORE = "chunks";
const BACKOFF = [1000, 2000, 5000, 10000, 20000, 30000];

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: ["sessionId", "index"] });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function tx(db, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const result = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(result?.result ?? result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export class Outbox extends EventTarget {
  constructor({ send = (c) => api.putChunk(c.sessionId, c.index, c.wav, c.startMs, c.durationMs) } = {}) {
    super();
    this.send = send; this.running = false; this.memory = new Map(); this.failures = 0; this.lastError = null;
    this.ready = openDb().then(db => { this.db = db; }).catch(() => { this.db = null; });
    window.addEventListener("online", () => this.kick());
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") this.kick(); });
  }
  key(c) { return `${c.sessionId}/${c.index}`; }
  async add(chunk) {
    await this.ready;
    const item = { ...chunk, wav: new Blob([chunk.wav], { type: "audio/wav" }), addedAt: Date.now() };
    if (this.db) { try { await tx(this.db, "readwrite", s => s.put(item)); } catch { this.memory.set(this.key(item), item); } }
    else this.memory.set(this.key(item), item);
    this.emitCount();
    this.kick();
  }
  async all() {
    await this.ready;
    let items = [];
    if (this.db) { try { items = await tx(this.db, "readonly", s => s.getAll()); } catch { items = []; } }
    return [...items, ...this.memory.values()].sort((a, b) => a.addedAt - b.addedAt);
  }
  async remove(item) {
    this.memory.delete(this.key(item));
    if (this.db) { try { await tx(this.db, "readwrite", s => s.delete([item.sessionId, item.index])); } catch { /* gone */ } }
  }
  async count(sessionId) { const all = await this.all(); return sessionId ? all.filter(i => i.sessionId === sessionId).length : all.length; }
  async emitCount() { this.dispatchEvent(new CustomEvent("count", { detail: { count: await this.count(), error: this.lastError } })); }
  kick() { clearTimeout(this.timer); if (!this.running) this.loop(); }
  async loop() {
    this.running = true;
    try {
      for (;;) {
        const items = await this.all();
        if (!items.length) { this.failures = 0; this.lastError = null; break; }
        const item = items[0];
        try {
          await this.send(item);
          await this.remove(item);
          this.failures = 0; this.lastError = null;
          this.dispatchEvent(new CustomEvent("sent", { detail: { sessionId: item.sessionId, index: item.index } }));
        } catch (e) {
          // Client errors other than auth/timeouts/limits will not get better: drop.
          if (e.status >= 400 && e.status < 500 && ![401, 408, 409, 429].includes(e.status)) {
            await this.remove(item);
            this.dispatchEvent(new CustomEvent("dropped", { detail: { sessionId: item.sessionId, index: item.index, error: e } }));
            continue;
          }
          this.lastError = e; this.failures++;
          this.emitCount();
          const wait = BACKOFF[Math.min(BACKOFF.length - 1, this.failures - 1)];
          this.timer = setTimeout(() => this.kick(), wait);
          break;
        }
        this.emitCount();
      }
    } finally { this.running = false; this.emitCount(); }
  }
}
