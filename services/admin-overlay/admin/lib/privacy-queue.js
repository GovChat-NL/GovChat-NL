"use strict";

// Wachtrij naar de werker `govchat-retention` voor AVG-verzoeken.
// Het beheerpaneel heeft geen toegang tot MongoDB; de werker wel, met de
// datamodellen en de bestandsopslag van LibreChat. Een verzoek is een
// JSON-bestand in een gedeelde map; de werker schrijft de uitkomst terug.
// Zie scripts/govchat-user-data.js en docs/avg-verzoeken.md.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const ID_RE = /^[a-f0-9-]{36}$/;
// De werker meldt zich elke halve minuut; daarna geldt hij als niet actief.
const WORKER_FRESH_MS = 90_000;

class PrivacyQueueError extends Error {
  constructor(code, message, status = 503) { super(message); this.code = code; this.status = status; }
}

// Het beheerpaneel draait als root, de werker als gebruiker 1000. Een nieuw
// bestand of een nieuwe map krijgt daarom de eigenaar van de map erboven.
function ownLikeParent(target) {
  if (typeof process.getuid !== "function" || process.getuid() !== 0) return;
  try {
    const parent = fs.statSync(path.dirname(target));
    fs.chownSync(target, parent.uid, parent.gid);
  } catch { /* geen rechten om te wijzigen: de werker meldt het als hij niet kan lezen */ }
}

function createPrivacyQueue({ dir, now = () => Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms)), pollMs = 250 }) {
  const root = String(dir || "").trim();
  const requestsDir = root ? path.join(root, "requests") : "";
  const resultsDir = root ? path.join(root, "results") : "";

  function ensureDirs() {
    if (!root) throw new PrivacyQueueError("NOT_CONFIGURED", "De map voor AVG-verzoeken is niet ingesteld (GOVCHAT_PRIVACY_DIR)");
    for (const target of [requestsDir, resultsDir]) {
      if (fs.existsSync(target)) continue;
      fs.mkdirSync(target, { recursive: true, mode: 0o700 });
      ownLikeParent(target);
    }
  }

  function workerStatus() {
    if (!root) return { configured: false, active: false, seenAt: null };
    try {
      const beat = JSON.parse(fs.readFileSync(path.join(root, "worker.json"), "utf8"));
      const seenAt = Date.parse(beat.at);
      return { configured: true, active: Number.isFinite(seenAt) && now() - seenAt < WORKER_FRESH_MS, seenAt: Number.isFinite(seenAt) ? new Date(seenAt).toISOString() : null };
    } catch {
      return { configured: true, active: false, seenAt: null };
    }
  }

  function submit(action, fields = {}) {
    ensureDirs();
    const id = crypto.randomUUID();
    const file = path.join(requestsDir, `${id}.json`);
    const temporary = path.join(requestsDir, `.${id}.tmp`);
    fs.writeFileSync(temporary, JSON.stringify({ ...fields, id, action, createdAt: new Date(now()).toISOString() }), { mode: 0o600, flag: "wx" });
    ownLikeParent(temporary);
    fs.renameSync(temporary, file);
    return id;
  }

  function resultDir(id) {
    if (!root || !ID_RE.test(String(id))) throw new PrivacyQueueError("INVALID_ID", "Onbekend verzoek", 404);
    return path.join(resultsDir, id);
  }

  function read(id) {
    try { return JSON.parse(fs.readFileSync(path.join(resultDir(id), "result.json"), "utf8")); } catch { return null; }
  }

  async function wait(id, timeoutMs) {
    const until = now() + timeoutMs;
    for (;;) {
      const result = read(id);
      if (result) return result;
      if (now() >= until) return null;
      await sleep(pollMs);
    }
  }

  /** Stuurt een verzoek en wacht op het antwoord; een werker die niet reageert geeft een duidelijke fout. */
  async function ask(action, fields, timeoutMs = 30_000) {
    const id = submit(action, fields);
    const result = await wait(id, timeoutMs);
    if (!result) {
      try { fs.rmSync(path.join(requestsDir, `${id}.json`), { force: true }); } catch { /* al opgepakt */ }
      throw new PrivacyQueueError("WORKER_UNAVAILABLE", "De werker govchat-retention reageert niet. Controleer of die container draait.");
    }
    discard(id);
    if (!result.ok) throw new PrivacyQueueError(result.error?.code || "FAILED", result.error?.message || "Het verzoek is mislukt", 502);
    return result;
  }

  function discard(id) {
    try { fs.rmSync(resultDir(id), { recursive: true, force: true }); } catch { /* al weg */ }
  }

  return { configured: Boolean(root), workerStatus, submit, read, wait, ask, resultDir, discard };
}

module.exports = { PrivacyQueueError, WORKER_FRESH_MS, createPrivacyQueue };
