"use strict";

// Ontvangt van nginx (de proxy voor de chat) per bezoek, aanmelding en
// aanmelding via de identiteitsprovider één korte regel via syslog (UDP).
// Er komt geen bestand aan te pas: de regel wordt meteen omgezet in een telling
// per plaats en daarna vergeten. Zie docs/beveiliging.md.
//
// Vorm van de regel (log_format govchat_bezoek in nginx/librechat-overlay.conf):
//   <adres> <soort> <uitkomst>
// soort: bezoek | aanmelding | sso; uitkomst: ok | fout.

const dgram = require("node:dgram");
const net = require("node:net");

const TAG = "govchat_bezoek:";
const LAYER = Object.freeze({
  "bezoek ok": "chat_bezoek",
  "aanmelding ok": "chat_gelukt",
  "aanmelding fout": "chat_mislukt",
  "sso ok": "chat_gelukt",
  "sso fout": "chat_mislukt",
});

/** Haalt laag en adres uit één syslog-bericht, of null. */
function parseLine(message) {
  const text = String(message || "");
  const at = text.indexOf(TAG);
  if (at < 0) return null;
  const parts = text.slice(at + TAG.length).trim().split(/\s+/);
  if (parts.length !== 3) return null;
  const [address, kind, result] = parts;
  if (!net.isIP(address)) return null;
  const layer = LAYER[`${kind} ${result}`];
  return layer ? { layer, address } : null;
}

/**
 * Start de ontvanger. `allowed(adres)` bepaalt van welke afzenders regels
 * worden geaccepteerd (standaard alleen interne netwerken: de proxy).
 */
function startVisitLog({ port, host = "0.0.0.0", record, allowed = () => true, onError = (error) => console.error(`[beveiliging] Bezoekregels: ${error.message}`) }) {
  const socket = dgram.createSocket({ type: net.isIPv6(host) ? "udp6" : "udp4", reuseAddr: false });
  const stats = { received: 0, accepted: 0, refused: 0, lastAt: null };
  socket.on("message", (message, remote) => {
    stats.received += 1;
    if (message.length > 1024 || !allowed(remote.address)) { stats.refused += 1; return; }
    const parsed = parseLine(message.toString("utf8"));
    if (!parsed) { stats.refused += 1; return; }
    try { record(parsed.layer, parsed.address); stats.accepted += 1; stats.lastAt = new Date().toISOString(); }
    catch (error) { stats.refused += 1; onError(error); }
  });
  socket.on("error", onError);
  socket.bind(port, host);
  socket.unref();
  return { stats: () => ({ ...stats }), close: () => new Promise(resolve => socket.close(resolve)), socket };
}

module.exports = { parseLine, startVisitLog };
