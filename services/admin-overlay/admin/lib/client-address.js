"use strict";

// Het echte adres van de bezoeker en de netwerken van waaruit het beheerpaneel
// bereikbaar is.
//
// Het paneel staat bijna altijd achter een proxy (nginx van GovChat-NL, de
// ingang van de organisatie of beide). Zonder vertrouwde proxy is req.ip het
// adres van die proxy: dan ziet het wijzigingslogboek één adres voor iedereen
// en telt de limiet op aanmeldpogingen alle beheerders samen.
// GOVCHAT_ADMIN_TRUSTED_PROXIES noemt de proxy's waarvan het paneel de kop
// X-Forwarded-For overneemt. Leeg betekent: niemand vertrouwen (het oude gedrag).
// Een adres dat niet in de lijst staat, kan de kop dus niet vervalsen.
//
// GOVCHAT_ADMIN_ALLOWED_NETWORKS (of de instelling op de pagina Beveiliging)
// beperkt het beheerpaneel tot vaste netwerken. Leeg betekent: overal vandaan.

const net = require("node:net");

const MAX_ENTRIES = 64;

// Express kent deze namen voor vaste reeksen (proxy-addr).
const NAMED = Object.freeze({
  loopback: ["127.0.0.0/8", "::1/128"],
  linklocal: ["169.254.0.0/16", "fe80::/10"],
  uniquelocal: ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7"],
});

// Een IPv4-adres achter een IPv6-socket ziet eruit als ::ffff:10.0.0.1.
function plainAddress(value) {
  const text = String(value || "").trim();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(text);
  return mapped ? mapped[1] : text;
}

function parseEntry(raw) {
  const text = String(raw || "").trim();
  if (!text) return null;
  if (Object.hasOwn(NAMED, text.toLowerCase())) return { name: text.toLowerCase(), ranges: NAMED[text.toLowerCase()].map(parseEntry).map(entry => entry.ranges[0]) };
  const [address, prefixText, extra] = text.split("/");
  if (extra !== undefined) throw new Error(`"${text}" is geen adres of netwerk`);
  const family = net.isIP(address);
  if (!family) throw new Error(`"${text}" is geen adres of netwerk`);
  const max = family === 4 ? 32 : 128;
  let prefix = max;
  if (prefixText !== undefined) {
    if (!/^\d{1,3}$/.test(prefixText) || Number(prefixText) > max) throw new Error(`"${text}" heeft een ongeldige netwerklengte`);
    prefix = Number(prefixText);
  }
  return { name: prefix === max ? address : `${address}/${prefix}`, ranges: [{ address, prefix, family: family === 4 ? "ipv4" : "ipv6" }] };
}

/** Leest een lijst met komma's of spaties. Gooit een fout bij een ongeldige regel. */
function parseNetworks(value) {
  const list = Array.isArray(value) ? value : String(value || "").split(/[\s,]+/);
  const entries = list.map(item => String(item || "").trim()).filter(Boolean);
  if (entries.length > MAX_ENTRIES) throw new Error(`maximaal ${MAX_ENTRIES} netwerken`);
  const parsed = entries.map(parseEntry);
  if (parsed.some(entry => entry.ranges.some(range => range.prefix === 0))) throw new Error("een netwerk dat alles toelaat (/0) is niet toegestaan; laat de lijst dan leeg");
  return parsed;
}

function blockListOf(parsed) {
  const list = new net.BlockList();
  for (const entry of parsed) for (const range of entry.ranges) list.addSubnet(range.address, range.prefix, range.family);
  return list;
}

/** Een functie (adres) → true als het adres in een van de netwerken valt. */
function matcher(value) {
  const parsed = parseNetworks(value);
  if (!parsed.length) return null;
  const list = blockListOf(parsed);
  return (address) => {
    const plain = plainAddress(address);
    const family = net.isIP(plain);
    if (!family) return false;
    return list.check(plain, family === 4 ? "ipv4" : "ipv6");
  };
}

/** Normaliseert een lijst voor opslag: dezelfde schrijfwijze, zonder dubbele. */
function normalizeNetworks(value) {
  return [...new Set(parseNetworks(value).map(entry => entry.name))];
}

/**
 * De waarde voor app.set("trust proxy"): een functie die alleen de genoemde
 * proxy's vertrouwt. Zonder lijst: false (niemand vertrouwen).
 */
function trustProxySetting(env = process.env) {
  const raw = String(env.GOVCHAT_ADMIN_TRUSTED_PROXIES || "").trim();
  if (!raw) return { setting: false, configured: [] };
  let check;
  try { check = matcher(raw); } catch (error) { throw new Error(`Ongeldige GOVCHAT_ADMIN_TRUSTED_PROXIES: ${error.message}`); }
  return { setting: (address) => check(address), configured: normalizeNetworks(raw) };
}

const PRIVATE = blockListOf(parseNetworks(["loopback", "linklocal", "uniquelocal", "100.64.0.0/10"]));

/** Een adres van een intern netwerk: dat heeft geen plaats op de kaart. */
function isPrivateAddress(address) {
  const plain = plainAddress(address);
  const family = net.isIP(plain);
  if (!family) return true;
  return PRIVATE.check(plain, family === 4 ? "ipv4" : "ipv6");
}

module.exports = { isPrivateAddress, matcher, normalizeNetworks, parseNetworks, plainAddress, trustProxySetting };
