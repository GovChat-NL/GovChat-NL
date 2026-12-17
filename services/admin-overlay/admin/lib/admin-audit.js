"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");

// Wijzigingslogboek van het beheerpaneel. Elke wijziging die met een
// beheerderssessie wordt gedaan, en elke aan- en afmelding, krijgt een regel:
// tijdstip, wat er gebeurde, de route, de uitkomst, een korte sessiecode, de
// naam van de beheerder (bij aanmelden via de identiteitsprovider) en het
// adres. Inhoud (prompts, teksten, wachtwoorden) komt er nooit in.
// Het bestand groeit tot maxBytes; daarna blijft de nieuwste helft bewaard.

// AVG-inzage en AVG-verwijdering: een afgehandeld verzoek, met alleen een korte code voor de gebruiker.
// Sessie beëindigd: een beheerder meldde een andere sessie af op de pagina Beveiliging.
// Toegang geweigerd: een aanmelding of sessie van buiten de toegestane netwerken.
const EVENTS = new Set(["wijziging", "aanmelding", "mislukte aanmelding", "afmelding", "AVG-inzage", "AVG-verwijdering", "sessie beëindigd", "toegang geweigerd"]);
const MAX_PATH = 200;
const MAX_ACTOR = 120;

function cleanActor(value) {
  return String(value || "").replace(/[\x00-\x1f\x7f]/g, "").trim().slice(0, MAX_ACTOR);
}

function sessionCode(sid) {
  const value = String(sid || "");
  return value ? crypto.createHash("sha256").update(value).digest("hex").slice(0, 8) : "";
}

function cleanPath(value) {
  const pathOnly = String(value || "").split("?")[0];
  // Geen stuurtekens en een vaste maximale lengte.
  return pathOnly.replace(/[\x00-\x1f\x7f]/g, "").slice(0, MAX_PATH);
}

function createAdminAudit({ dataDir, fileName = "admin-audit.jsonl", maxBytes = 2 * 1024 * 1024, now = () => new Date() }) {
  const file = path.join(dataDir, fileName);
  // Luisteraars krijgen elke nieuwe regel (beveiligingsoverzicht, kaart).
  const listeners = new Set();

  function shrinkIfNeeded() {
    // Grootte en inhoud komen van dezelfde geopende handle.
    let fd;
    try { fd = fs.openSync(file, "r"); } catch { return; }
    let text = "";
    try {
      if (fs.fstatSync(fd).size <= maxBytes) return;
      text = fs.readFileSync(fd, "utf8");
    } finally {
      fs.closeSync(fd);
    }
    const lines = text.split("\n").filter(Boolean);
    const keep = lines.slice(Math.floor(lines.length / 2));
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, keep.join("\n") + "\n", { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  function record({ event, method = "", route = "", status = 0, session = "", actor = "", ip = "", detail = "" }) {
    if (!EVENTS.has(event)) throw new TypeError(`Onbekende gebeurtenis: ${event}`);
    const entry = {
      at: now().toISOString(),
      event,
      method: String(method || "").toUpperCase().slice(0, 10),
      route: cleanPath(route),
      status: Number.isInteger(status) ? status : 0,
      session: String(session || "").slice(0, 8),
      actor: cleanActor(actor),
      ip: net.isIP(String(ip || "")) ? String(ip) : "",
      ...(detail ? { detail: String(detail).replace(/[\x00-\x1f\x7f]/g, "").slice(0, MAX_PATH) } : {}),
    };
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.appendFileSync(file, JSON.stringify(entry) + "\n", { mode: 0o600 });
      shrinkIfNeeded();
    } catch (error) {
      // Een volle schijf mag het beheerpaneel niet stilleggen; wel melden.
      console.error(`[audit] Kon niet schrijven: ${error.code || error.message}`);
    }
    for (const listener of listeners) {
      try { listener(entry); } catch (error) { console.error(`[audit] Luisteraar faalde: ${error.message}`); }
    }
    return entry;
  }

  function list(limit = 200) {
    const max = Math.max(1, Math.min(1000, Number.parseInt(limit, 10) || 200));
    let text = "";
    try { text = fs.readFileSync(file, "utf8"); } catch { return []; }
    const out = [];
    const lines = text.split("\n");
    for (let i = lines.length - 1; i >= 0 && out.length < max; i--) {
      if (!lines[i]) continue;
      try { out.push(JSON.parse(lines[i])); } catch { /* beschadigde regel overslaan */ }
    }
    return out;
  }

  /** Het hele logboek, oudste eerst. Het bestand blijft klein (maxBytes). */
  function all() {
    let text = "";
    try { text = fs.readFileSync(file, "utf8"); } catch { return []; }
    const out = [];
    for (const line of text.split("\n")) {
      if (!line) continue;
      try { out.push(JSON.parse(line)); } catch { /* beschadigde regel overslaan */ }
    }
    return out;
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  // Legt elke wijzigende aanvraag met een beheerderssessie vast, na afloop,
  // met de echte statuscode. Lezen (GET, HEAD) en verzoeken zonder
  // beheerderssessie (interne diensten, chatgebruikers) worden niet gelogd.
  function middleware({ isAdmin, sessionOf, actorOf = () => "" }) {
    return (req, res, next) => {
      if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
      const route = req.originalUrl || req.url;
      if (/^\/(login|logout)(\/|\?|$)/.test(route)) return next();
      let admin = false;
      try { admin = Boolean(isAdmin(req)); } catch { admin = false; }
      if (!admin) return next();
      const session = sessionCode(sessionOf(req));
      let actor = "";
      try { actor = actorOf(req); } catch { actor = ""; }
      res.on("finish", () => {
        record({ event: "wijziging", method: req.method, route, status: res.statusCode, session, actor, ip: req.ip });
      });
      return next();
    };
  }

  return { file, record, list, all, subscribe, middleware };
}

module.exports = { createAdminAudit, sessionCode };
