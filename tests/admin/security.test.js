"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const dgram = require("node:dgram");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

const LIB = path.resolve(__dirname, "../../services/admin-overlay/admin/lib");
const { matcher, normalizeNetworks, parseNetworks, trustProxySetting, isPrivateAddress, plainAddress } = require(path.join(LIB, "client-address"));
const { createGeoLookup } = require(path.join(LIB, "geoip"));
const { createSecurityGeo } = require(path.join(LIB, "security-geo"));
const { parseLine, startVisitLog } = require(path.join(LIB, "visit-log"));
const { configChecks, loginSummary, sensitiveChanges, sensitiveLabel } = require(path.join(LIB, "security-overview"));
const { createSecuritySettings } = require(path.join(LIB, "security-settings"));
const { writeMmdb } = require("./helpers/mmdb-writer");

// Alleen documentatieadressen (RFC 5737) en verzonnen plaatsen.
const PLACES = [
  { cidr: "198.51.100.0/24", record: { city: { names: { nl: "Testdorp", en: "Test Village" } }, country: { iso_code: "NL", names: { nl: "Nederland" } }, location: { latitude: 50.85, longitude: 5.69 } } },
  { cidr: "203.0.113.0/24", record: { city: { names: { en: "Voorbeeldstad" } }, country: { iso_code: "BR", names: { en: "Brazil" } }, location: { latitude: -23.5, longitude: -46.6 } } },
];

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-security-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("networks: addresses, ranges and names are parsed; nonsense and /0 are refused", () => {
  assert.deepEqual(normalizeNetworks("192.0.2.0/24, 198.51.100.7 2001:db8::/32,192.0.2.0/24"), ["192.0.2.0/24", "198.51.100.7", "2001:db8::/32"]);
  assert.deepEqual(normalizeNetworks(["uniquelocal", "Loopback"]), ["uniquelocal", "loopback"]);
  for (const bad of ["192.0.2.0/33", "niet-een-adres", "192.0.2.1/24/1", "0.0.0.0/0", "::/0"]) assert.throws(() => parseNetworks(bad), undefined, bad);
  const allowed = matcher("192.0.2.0/24,2001:db8::/32");
  assert.equal(allowed("192.0.2.200"), true);
  assert.equal(allowed("::ffff:192.0.2.5"), true, "IPv4 achter een IPv6-socket");
  assert.equal(allowed("2001:db8::1"), true);
  assert.equal(allowed("198.51.100.1"), false);
  assert.equal(allowed("geen adres"), false);
  assert.equal(matcher(""), null);
  assert.equal(plainAddress("::ffff:10.1.2.3"), "10.1.2.3");
  assert.equal(isPrivateAddress("10.1.2.3"), true);
  assert.equal(isPrivateAddress("172.20.0.4"), true);
  assert.equal(isPrivateAddress("198.51.100.1"), false);
});

test("trusted proxies: empty trusts nobody, a list trusts only those addresses", () => {
  assert.deepEqual(trustProxySetting({}), { setting: false, configured: [] });
  const { setting, configured } = trustProxySetting({ GOVCHAT_ADMIN_TRUSTED_PROXIES: "uniquelocal, 192.0.2.10" });
  assert.deepEqual(configured, ["uniquelocal", "192.0.2.10"]);
  assert.equal(setting("172.18.0.3"), true);
  assert.equal(setting("192.0.2.10"), true);
  assert.equal(setting("198.51.100.1"), false);
  assert.throws(() => trustProxySetting({ GOVCHAT_ADMIN_TRUSTED_PROXIES: "*" }), /GOVCHAT_ADMIN_TRUSTED_PROXIES/);
});

test("place lookup reads a local MMDB file and never needs the network", (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, "plaatsen.mmdb");
  const missing = createGeoLookup({ file });
  assert.deepEqual(missing.lookup("198.51.100.7"), { kind: "onbekend" });
  assert.equal(missing.status().available, false);
  fs.writeFileSync(file, writeMmdb(PLACES));
  const lookup = createGeoLookup({ file });
  assert.deepEqual(lookup.lookup("198.51.100.7"), { kind: "plaats", city: "Testdorp", country: "Nederland", countryCode: "NL", lat: 50.85, lon: 5.69 });
  assert.equal(lookup.lookup("203.0.113.9").city, "Voorbeeldstad", "zonder Nederlandse naam de Engelse");
  assert.deepEqual(lookup.lookup("192.0.2.1"), { kind: "onbekend" });
  assert.deepEqual(lookup.lookup("10.0.0.1"), { kind: "intern" });
  assert.equal(lookup.status().available, true);
  fs.writeFileSync(path.join(dir, "kapot.mmdb"), "geen database");
  const broken = createGeoLookup({ file: path.join(dir, "kapot.mmdb") });
  const errors = []; const original = console.error; console.error = (m) => errors.push(m);
  try { assert.deepEqual(broken.lookup("198.51.100.7"), { kind: "onbekend" }); } finally { console.error = original; }
  assert.match(broken.status().reason, /geen geldige MMDB/);
});

test("counts per place keep no address on disk and hide small places behind the country", (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, "plaatsen.mmdb"), writeMmdb(PLACES));
  const lookup = createGeoLookup({ file: path.join(dir, "plaatsen.mmdb") });
  let now = Date.parse("2026-12-17T12:00:00Z");
  const geo = createSecurityGeo({ dataDir: dir, lookup: (ip) => lookup.lookup(ip), now: () => now, saveDelayMs: 60_000 });
  for (let i = 1; i <= 6; i++) geo.record("chat_bezoek", `198.51.100.${i}`);
  geo.record("chat_bezoek", "198.51.100.1"); // zelfde adres: telt mee, maar niet als nieuw adres
  geo.record("chat_bezoek", "203.0.113.5");
  geo.record("chat_bezoek", "10.0.0.8");
  geo.record("chat_bezoek", "192.0.2.44");
  geo.record("beheer_mislukt", "203.0.113.66");
  geo.flush();
  const stored = fs.readFileSync(geo.filename, "utf8");
  for (const ip of ["198.51.100.1", "203.0.113.5", "10.0.0.8", "192.0.2.44", "203.0.113.66"]) assert.equal(stored.includes(ip), false, `geen ${ip} op schijf`);
  assert.equal(fs.statSync(geo.filename).mode & 0o077, 0, "alleen leesbaar voor het paneel");

  const summary = geo.summary({ days: 7, minGroup: 5 });
  const visits = summary.layers.chat_bezoek;
  assert.equal(visits.count, 10);
  assert.deepEqual(visits.points.map(p => [p.city, p.count]), [["Testdorp", 7]]);
  assert.deepEqual(visits.countries, [{ country: "Brazil", countryCode: "BR", count: 1 }], "één adres in Voorbeeldstad: alleen het land");
  assert.equal(visits.intern, 1);
  assert.equal(visits.onbekend, 1);
  assert.equal(summary.layers.beheer_mislukt.points[0].city, "Voorbeeldstad", "mislukte beheeraanmeldingen: altijd de plaats");
  assert.equal(geo.summary({ days: 7, minGroup: 5, alwaysShowAdminFailures: false }).layers.beheer_mislukt.points.length, 0);
  assert.equal(geo.summary({ days: 7, minGroup: 8 }).layers.chat_bezoek.points.length, 0, "zes adressen < 8");
  assert.throws(() => geo.record("onzin", "198.51.100.1"), /Onbekende laag/);

  // Een nieuwe instantie leest de tellingen terug; oude dagen gaan weg.
  now += 40 * 86_400_000;
  const later = createSecurityGeo({ dataDir: dir, lookup: (ip) => lookup.lookup(ip), now: () => now });
  assert.equal(later.summary({ days: 90, minGroup: 5 }).layers.chat_bezoek.count, 10);
  later.prune(30);
  later.flush();
  assert.equal(later.summary({ days: 90, minGroup: 5 }).layers.chat_bezoek.count, 0);
});

test("visit lines from nginx: only the fixed form is accepted", () => {
  assert.deepEqual(parseLine("<190>Dec 17 20:00:00 govchat_bezoek: 198.51.100.7 bezoek ok"), { layer: "chat_bezoek", address: "198.51.100.7" });
  assert.deepEqual(parseLine("<190>govchat_bezoek: 2001:db8::5 aanmelding fout"), { layer: "chat_mislukt", address: "2001:db8::5" });
  assert.deepEqual(parseLine("govchat_bezoek: 198.51.100.7 sso ok"), { layer: "chat_gelukt", address: "198.51.100.7" });
  for (const bad of ["govchat_bezoek: niet-een-adres bezoek ok", "govchat_bezoek: 198.51.100.7 bezoek", "andere_tag: 198.51.100.7 bezoek ok", "govchat_bezoek: 198.51.100.7 bezoek ok extra", "govchat_bezoek: 198.51.100.7 bezoek fout"]) {
    assert.equal(parseLine(bad), null, bad);
  }
});

test("visit receiver counts lines over UDP and refuses other senders", async (t) => {
  const seen = [];
  const receiver = startVisitLog({ port: 0, host: "127.0.0.1", record: (layer, address) => seen.push([layer, address]), allowed: (address) => address === "127.0.0.1" });
  await new Promise(resolve => receiver.socket.once("listening", resolve));
  t.after(() => receiver.close());
  const port = receiver.socket.address().port;
  const client = dgram.createSocket("udp4");
  t.after(() => client.close());
  for (const line of ["<190>govchat_bezoek: 198.51.100.9 bezoek ok", "<190>govchat_bezoek: 198.51.100.9 aanmelding fout", "<190>rommel"]) {
    await new Promise((resolve, reject) => client.send(Buffer.from(line), port, "127.0.0.1", (error) => (error ? reject(error) : resolve())));
  }
  for (let i = 0; i < 50 && receiver.stats().received < 3; i++) await delay(10);
  assert.deepEqual(seen, [["chat_bezoek", "198.51.100.9"], ["chat_mislukt", "198.51.100.9"]]);
  assert.equal(receiver.stats().refused, 1);
});

test("login summary: counts, failures per hour, new addresses and the noisiest addresses", () => {
  const now = Date.parse("2026-12-17T12:00:00Z");
  const at = (hoursAgo) => new Date(now - hoursAgo * 3_600_000).toISOString();
  const entries = [
    { at: at(24 * 60), event: "aanmelding", actor: "Beheerder A", ip: "198.51.100.1" },
    { at: at(24 * 3), event: "aanmelding", actor: "Beheerder A", ip: "198.51.100.1" },
    { at: at(30), event: "mislukte aanmelding", ip: "203.0.113.5" },
    { at: at(5), event: "mislukte aanmelding", ip: "203.0.113.5" },
    { at: at(5), event: "mislukte aanmelding", ip: "203.0.113.5" },
    { at: at(1), event: "mislukte aanmelding", ip: "192.0.2.9" },
    { at: at(0.5), event: "aanmelding", actor: "Beheerder B", ip: "192.0.2.80" },
    { at: at(0.4), event: "wijziging", route: "/api/orchestrator/prompt", actor: "Beheerder B", status: 200 },
  ];
  const summary = loginSummary(entries, { now, place: (ip) => (ip === "203.0.113.5" ? "Voorbeeldstad, Brazil" : "") });
  assert.deepEqual(summary.counts.day, { gelukt: 1, mislukt: 3 });
  assert.deepEqual(summary.counts.week, { gelukt: 2, mislukt: 4 });
  assert.equal(summary.failuresPerHour.reduce((a, b) => a + b, 0), 3);
  assert.equal(summary.failuresPerHour[23 - 5], 2, "vijf uur geleden");
  assert.deepEqual(summary.newAddresses.map(r => [r.actor, r.ip]), [["Beheerder B", "192.0.2.80"]]);
  assert.deepEqual(summary.topFailedAddresses.map(r => [r.ip, r.count, r.place]), [["203.0.113.5", 3, "Voorbeeldstad, Brazil"], ["192.0.2.9", 1, ""]]);
  assert.equal(summary.recent[0].actor, "Beheerder B");
  assert.equal(summary.lastSuccess.actor, "Beheerder B");
});

test("sensitive changes are labelled; ordinary changes and reads are left out", () => {
  const now = Date.parse("2026-12-17T12:00:00Z");
  const entries = [
    { at: "2026-12-16T10:00:00Z", event: "wijziging", method: "PUT", route: "/api/orchestrator/prompt", status: 200, actor: "Beheerder A" },
    { at: "2026-12-16T11:00:00Z", event: "wijziging", method: "POST", route: "/api/config/help-content", status: 410, actor: "Beheerder A" },
    { at: "2026-12-16T12:00:00Z", event: "wijziging", method: "PUT", route: "/api/admin/app-access/rules?x=1", status: 403, actor: "Beheerder C" },
    { at: "2026-12-16T13:00:00Z", event: "sessie beëindigd", method: "DELETE", route: "/api/admin/security/sessies", status: 200, actor: "Beheerder A" },
    { at: "2026-10-01T13:00:00Z", event: "wijziging", method: "PUT", route: "/api/orchestrator/models", status: 200 },
  ];
  const changes = sensitiveChanges(entries, { now, days: 30 });
  assert.deepEqual(changes.map(c => [c.label, c.ok]), [
    ["Sessie van een beheerder beëindigd", true],
    ["Toegang tot apps", false],
    ["Masterprompt van de assistent", true],
  ]);
  assert.equal(sensitiveLabel("/api/orchestratorX"), "", "alleen een heel padsegment");
});

test("configuration check names weak spots and stays quiet when all is well", () => {
  const strong = "a".repeat(40), other = "b".repeat(40);
  const weak = configChecks({
    env: { CRAWLER_INTERNAL_TOKEN: "kort", VERSIMPELAAR_WEBHOOK_TOKEN: "kort" }, passwordLogin: true, passwordLength: 9, oidc: false,
    publicBaseUrl: "http://govchat.example", requestFromPrivate: true, forwardedHeaderSeen: true, metricsEnabled: true,
    backup: { state: "ok", detail: "Laatste back-up 3 uur geleden (niet versleuteld)" }, mapEnabled: true, geo: { available: false, reason: "bestand niet gevonden" },
  });
  const state = Object.fromEntries(weak.map(row => [row.id, row.state]));
  assert.deepEqual(state, { aanmelden: "waarschuwing", wachtwoord: "fout", https: "fout", proxy: "waarschuwing", netwerken: "info", sessie: "ok", tokens: "waarschuwing", metrics: "fout", backup: "waarschuwing", plaatsen: "waarschuwing" });
  assert.match(weak.find(row => row.id === "tokens").detail, /Dezelfde waarde voor: CRAWLER_INTERNAL_TOKEN en VERSIMPELAAR_WEBHOOK_TOKEN/);
  for (const row of weak) assert.equal(JSON.stringify(row).includes("kort"), false, "geen tokenwaarden in de uitkomst");

  const good = configChecks({
    env: { CRAWLER_INTERNAL_TOKEN: strong, VERSIMPELAAR_WEBHOOK_TOKEN: other }, passwordLogin: false, oidc: true,
    publicBaseUrl: "https://govchat.example", requestHttps: true, trustedProxies: ["uniquelocal"], allowedNetworks: ["192.0.2.0/24"],
    backup: { state: "ok", detail: "Laatste back-up 3 uur geleden (versleuteld)" },
  });
  assert.deepEqual(good.filter(row => row.state !== "ok").map(row => row.id), []);
  assert.equal(configChecks({ env: {} }).find(row => row.id === "tokens").state, "fout", "het interne token is verplicht");
});

test("security settings: panel wins over environment, networks are normalised", (t) => {
  const dir = tempDir(t);
  const settings = createSecuritySettings({ dataDir: dir, env: { GOVCHAT_SECURITY_MAP_ENABLED: "true", GOVCHAT_ADMIN_ALLOWED_NETWORKS: "192.0.2.0/24" } });
  assert.equal(settings.values().mapEnabled, true);
  assert.deepEqual(settings.values().allowedNetworks, ["192.0.2.0/24"]);
  assert.equal(settings.values().minGroup, 5);
  settings.save({ mapEnabled: false, allowedNetworks: "198.51.100.0/24, 198.51.100.0/24", minGroup: 7 });
  assert.deepEqual(settings.values(), { enabled: true, mapEnabled: false, minGroup: 7, adminFailureCities: true, retentionDays: 90, allowedNetworks: ["198.51.100.0/24"] });
  assert.equal(settings.describe(["mapEnabled"])[0].source, "admin");
  assert.throws(() => settings.save({ allowedNetworks: "0.0.0.0/0" }), /alles toelaat/);
  assert.throws(() => settings.save({ minGroup: 1 }), /2 tot en met 100/);
  assert.throws(() => settings.save({ onbekend: true }), /Onbekende instelling/);
  assert.deepEqual(settings.preview({ allowedNetworks: null }).allowedNetworks, ["192.0.2.0/24"], "null = terug naar de omgeving");
  settings.reset(["mapEnabled", "minGroup", "allowedNetworks"]);
  assert.equal(settings.values().mapEnabled, true);
  assert.throws(() => createSecuritySettings({ dataDir: dir, env: { GOVCHAT_SECURITY_MAP_MIN_GROUP: "nul" } }), /GOVCHAT_SECURITY_MAP_MIN_GROUP/);
});
