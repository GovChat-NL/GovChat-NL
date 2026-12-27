"use strict";
// Feedback en ideeën (docs/feedback-en-ideeen.md): instellingen (standaard uit, het
// beheerpaneel wint van .env), de opslag van inzendingen en de routes voor gebruikers
// en beheerders. Alle teksten en personen zijn verzonnen.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const express = require("express");
const { createFeedbackFormSettings, publicFeedbackForm, fromEnvironment, PUBLISHED } = require("../../services/admin-overlay/admin/lib/feedback-form-settings");
const { createFeedbackFormStore, validateSubmission, csvCell, MAX_TEXT } = require("../../services/admin-overlay/admin/lib/feedback-form-store");
const { registerFeedbackFormRoutes } = require("../../services/admin-overlay/admin/lib/feedback-form-routes");
const { writeArea } = require("../../services/admin-overlay/admin/lib/admin-accounts");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "govchat-feedback-"));
const published = dir => JSON.parse(fs.readFileSync(path.join(dir, PUBLISHED), "utf8"));
const anna = { id: "user-anna", name: "Anna Voorbeeld", email: "anna@example.org" };
const idea = { type: "idee", part: "vertaler", text: "Een app die een vergaderverslag omzet in een actielijst." };

test("instellingen: standaard uit, .env is de standaard en het beheerpaneel wint", () => {
  const dataDir = tmp(), publishDir = tmp();
  const off = createFeedbackFormSettings({ dataDir: tmp(), publishDir, env: {} });
  assert.equal(off.values().enabled, false);
  off.publish();
  assert.deepEqual(published(publishDir), { version: 1, enabled: false });

  const settings = createFeedbackFormSettings({ dataDir, publishDir, env: { GOVCHAT_FEEDBACK_FORM_ENABLED: "true", GOVCHAT_FEEDBACK_FORM_RETENTION_DAYS: "90", GOVCHAT_FEEDBACK_FORM_INTRO: "Een storing meld je bij de servicedesk." } });
  assert.deepEqual(settings.describe().map(row => [row.key, row.value, row.source]), [
    ["enabled", true, "environment"], ["allowContact", true, "default"], ["retentionDays", 90, "environment"], ["perUserPerDay", 5, "default"], ["intro", "Een storing meld je bij de servicedesk.", "environment"],
  ]);
  settings.publish();
  assert.deepEqual(published(publishDir), { version: 1, enabled: true, allowContact: true, intro: "Een storing meld je bij de servicedesk.", maxLength: MAX_TEXT });

  const saved = settings.save({ allowContact: false, retentionDays: 30 });
  assert.deepEqual(saved.filter(row => row.source === "admin").map(row => [row.key, row.value]), [["allowContact", false], ["retentionDays", 30]]);
  assert.equal(published(publishDir).allowContact, false);
  assert.equal(fs.statSync(settings.filename).mode & 0o777, 0o600);
  settings.reset();
  assert.equal(settings.values().retentionDays, 90);
});

test("instellingen: ongeldige waarden worden geweigerd en de browser krijgt alleen wat het formulier nodig heeft", () => {
  const settings = createFeedbackFormSettings({ dataDir: tmp(), publishDir: tmp(), env: {} });
  assert.throws(() => settings.save({ retentionDays: 7 }), error => error.status === 400 && /30 tot en met 1825/.test(error.message));
  assert.throws(() => settings.save({ onbekend: true }), /Onbekende instelling/);
  assert.throws(() => settings.save({ intro: "regel\nregel" }), /regeleinden/);
  assert.throws(() => fromEnvironment({ GOVCHAT_FEEDBACK_FORM_MAX_PER_DAY: "0" }), /GOVCHAT_FEEDBACK_FORM_MAX_PER_DAY/);
  assert.deepEqual(Object.keys(publicFeedbackForm({ enabled: true, allowContact: true, retentionDays: 365, perUserPerDay: 5, intro: "" })).sort(), ["allowContact", "enabled", "intro", "maxLength", "version"]);
  assert.deepEqual(publicFeedbackForm(null), { version: 1, enabled: false });
});

test("instellingen: onleesbare opslag zet het formulier uit", () => {
  const dataDir = tmp(), publishDir = tmp();
  const settings = createFeedbackFormSettings({ dataDir, publishDir, env: { GOVCHAT_FEEDBACK_FORM_ENABLED: "true" } });
  settings.save({ perUserPerDay: 3 });
  fs.writeFileSync(settings.filename, "{kapot");
  assert.throws(() => settings.publish(), /ongeldig of onleesbaar/);
  assert.deepEqual(published(publishDir), { version: 1, enabled: false });
});

test("invoer: alleen bekende velden, een bekende soort en een bericht van redelijke lengte", () => {
  assert.deepEqual(validateSubmission({ type: "idee", text: "  Een idee\r\nmet twee regels.  " }), { type: "idee", part: "algemeen", text: "Een idee\nmet twee regels.", contact: false });
  assert.equal(validateSubmission({ ...idea, text: "Tekst met\u202e een verborgen teken." }).text, "Tekst met een verborgen teken.");
  for (const [input, code] of [
    [{ ...idea, type: "klacht" }, "INVALID_TYPE"], [{ ...idea, part: "../etc" }, "INVALID_PART"], [{ ...idea, text: "kort" }, "TOO_SHORT"],
    [{ ...idea, text: "a".repeat(MAX_TEXT + 1) }, "TOO_LONG"], [{ ...idea, status: "afgehandeld" }, "INVALID"], [{ ...idea, contact: "ja" }, "INVALID"], [null, "INVALID"],
  ]) assert.throws(() => validateSubmission(input), error => error.code === code && error.status === 400, code);
});

test("opslag: naam en e-mailadres alleen met toestemming, en nooit het gebruikers-id", () => {
  const dataDir = tmp();
  const store = createFeedbackFormStore({ dataDir });
  const anonymous = store.add(anna, idea, { allowContact: true });
  const named = store.add(anna, { ...idea, type: "probleem", contact: true }, { allowContact: true });
  const refused = store.add(anna, { ...idea, contact: true }, { allowContact: false });
  assert.equal(anonymous.contact, null);
  assert.deepEqual(named.contact, { name: "Anna Voorbeeld", email: "anna@example.org" });
  assert.equal(refused.contact, null, "de beheerder zette contact uit");
  assert.equal(anonymous.status, "nieuw");
  assert.equal("user" in anonymous, false);
  const raw = fs.readFileSync(store.filename, "utf8");
  assert.equal(raw.includes("user-anna"), false, "het gebruikers-id staat alleen als afdruk in het bestand");
  assert.equal(fs.statSync(store.filename).mode & 0o777, 0o600);
  // Na een herstart staat alles er nog.
  assert.equal(createFeedbackFormStore({ dataDir }).list().length, 3);
});

test("opslag: maximum per gebruiker per dag, filters, status, notitie en verwijderen", () => {
  let clock = Date.parse("2026-12-01T10:00:00Z");
  const store = createFeedbackFormStore({ dataDir: tmp(), now: () => clock });
  const first = store.add(anna, idea, { perUserPerDay: 2 });
  clock += 60_000;
  store.add(anna, { ...idea, type: "compliment" }, { perUserPerDay: 2 });
  assert.throws(() => store.add(anna, idea, { perUserPerDay: 2 }), error => error.code === "TOO_MANY" && error.status === 429);
  store.add({ id: "user-bram" }, idea, { perUserPerDay: 2 });
  clock += 86_400_000;
  store.add(anna, idea, { perUserPerDay: 2 });

  assert.equal(store.list().length, 4);
  assert.equal(store.list()[0].createdAt > store.list()[3].createdAt, true, "nieuwste eerst");
  assert.equal(store.list({ type: "compliment" }).length, 1);
  const updated = store.update(first.id, { status: "opgepakt", note: "Besproken in het overleg." });
  assert.deepEqual([updated.status, updated.statusLabel, updated.note], ["opgepakt", "Opgepakt", "Besproken in het overleg."]);
  assert.deepEqual(store.counts(), { total: 4, status: { nieuw: 3, opgepakt: 1, afgehandeld: 0 }, type: { idee: 3, probleem: 0, compliment: 1, anders: 0 } });
  assert.throws(() => store.update(first.id, { status: "weg" }), error => error.code === "INVALID");
  assert.throws(() => store.update(first.id, { text: "Andere tekst" }), error => error.code === "INVALID");
  assert.throws(() => store.update("bestaat-niet", { status: "nieuw" }), error => error.status === 404);
  store.remove(first.id);
  assert.equal(store.list({ status: "opgepakt" }).length, 0);
  assert.throws(() => store.remove(first.id), error => error.status === 404);
});

test("opslag: bewaartermijn, AVG-verzoeken en een veilige CSV", () => {
  let clock = Date.parse("2026-12-01T10:00:00Z");
  const store = createFeedbackFormStore({ dataDir: tmp(), now: () => clock });
  store.add(anna, { ...idea, text: "=HYPERLINK(\"https://example.org\";\"klik\") met \"aanhalingstekens\"", contact: true }, { allowContact: true });
  store.add({ id: "user-bram" }, idea);
  clock += 40 * 86_400_000;
  store.add(anna, idea);

  assert.equal(store.privacyCount("user-anna"), 2);
  const exported = store.privacyExport("user-anna");
  assert.equal(exported.length, 2);
  assert.equal(exported.every(file => !file.data.includes("user-anna")), true);
  const csv = store.csv();
  assert.equal(csv.startsWith("\ufeff\"Datum\";\"Soort\""), true);
  assert.match(csv, /"'=HYPERLINK\(""https:\/\/example\.org"";""klik""\) met ""aanhalingstekens"""/);
  assert.match(csv, /"Anna Voorbeeld";"anna@example\.org"/);
  assert.equal(csvCell("@som"), "\"'@som\"");

  assert.equal(store.prune(30), 2, "ouder dan dertig dagen");
  assert.equal(store.list().length, 1);
  assert.equal(store.privacyRemove("user-anna"), 1);
  assert.equal(store.privacyCount("user-anna"), 0);
  assert.equal(store.privacyRemove("user-anna"), 0);
});

async function panel({ env = { GOVCHAT_FEEDBACK_FORM_ENABLED: "true" }, admin = true } = {}) {
  const settings = createFeedbackFormSettings({ dataDir: tmp(), publishDir: tmp(), env });
  const store = createFeedbackFormStore({ dataDir: tmp() });
  const app = express();
  app.use(express.json());
  registerFeedbackFormRoutes(app, {
    store, settings,
    // Zoals in server.js: de gebruiker komt uit het token dat LibreChat bevestigde.
    requireUser: (req, res, next) => {
      const token = /^Bearer (anna|bram)$/.exec(req.get("authorization") || "");
      if (!token) return res.status(401).json({ ok: false, error: { code: "UNAUTHORIZED", message: "Niet ingelogd" } });
      req.librechatUser = token[1] === "anna" ? anna : { id: "user-bram", name: "Bram Voorbeeld", email: "bram@example.org" };
      next();
    },
    requireAdmin: (req, res, next) => (admin ? next() : res.redirect("/login")),
    isAuthenticated: () => admin,
    sendView: (res, name) => res.type("html").send(fs.readFileSync(path.join(__dirname, "../../services/admin-overlay/admin/views", name), "utf8")),
  });
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, route, { body, token, headers = {} } = {}) => {
    const response = await fetch(base + route, { method, redirect: "manual", headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const text = await response.text();
    let json = null; try { json = JSON.parse(text); } catch { /* geen JSON */ }
    return { status: response.status, json, text, headers: response.headers };
  };
  return { store, settings, call, close: () => new Promise(resolve => server.close(resolve)) };
}

test("route voor gebruikers: alleen ingelogd, alleen als het aan staat, en de gebruiker komt uit het token", async () => {
  const on = await panel();
  try {
    assert.equal((await on.call("POST", "/api/feedback", { body: idea })).status, 401);
    assert.equal((await on.call("POST", "/api/feedback", { body: idea, token: "anna", headers: { origin: "https://elders.example" } })).status, 403);
    assert.equal((await on.call("POST", "/api/feedback", { token: "anna", headers: { "content-type": "text/plain" } })).status, 415);
    const short = await on.call("POST", "/api/feedback", { body: { ...idea, text: "kort" }, token: "anna" });
    assert.deepEqual([short.status, short.json.error.code], [400, "TOO_SHORT"]);
    // Een meegestuurde naam of gebruiker wordt geweigerd; die komt uit het token.
    assert.equal((await on.call("POST", "/api/feedback", { body: { ...idea, user: "user-bram" }, token: "anna" })).status, 400);
    const sent = await on.call("POST", "/api/feedback", { body: { ...idea, contact: true }, token: "anna" });
    assert.deepEqual([sent.status, sent.json.ok, sent.json.contact], [201, true, true]);
    assert.deepEqual(Object.keys(sent.json).sort(), ["contact", "id", "ok"]);
    assert.deepEqual(on.store.list()[0].contact, { name: "Anna Voorbeeld", email: "anna@example.org" });
    on.settings.save({ perUserPerDay: 1 });
    const again = await on.call("POST", "/api/feedback", { body: idea, token: "anna" });
    assert.deepEqual([again.status, again.json.error.code], [429, "TOO_MANY"]);
    assert.equal((await on.call("POST", "/api/feedback", { body: idea, token: "bram" })).status, 201);
  } finally { await on.close(); }

  const off = await panel({ env: {} });
  try {
    const refused = await off.call("POST", "/api/feedback", { body: idea, token: "anna" });
    assert.deepEqual([refused.status, refused.json.error.code], [404, "DISABLED"]);
    assert.equal(off.store.list().length, 0, "staat het uit, dan wordt er niets bewaard");
  } finally { await off.close(); }
});

test("routes voor beheerders: lijst, filter, status, verwijderen, export en instellingen", async () => {
  const p = await panel();
  try {
    await p.call("POST", "/api/feedback", { body: idea, token: "anna" });
    await p.call("POST", "/api/feedback", { body: { ...idea, type: "probleem", part: "chat" }, token: "bram" });
    const list = await p.call("GET", "/api/admin/feedback");
    assert.equal(list.status, 200);
    assert.deepEqual([list.json.enabled, list.json.entries.length, list.json.counts.status.nieuw, list.json.retentionDays], [true, 2, 2, 365]);
    assert.equal(list.headers.get("cache-control"), "no-store");
    assert.equal(list.json.entries.some(entry => "user" in entry), false);
    assert.equal((await p.call("GET", "/api/admin/feedback?type=probleem")).json.entries.length, 1);
    assert.equal((await p.call("GET", "/api/admin/feedback?type=onzin")).json.entries.length, 2, "een onbekend filter telt niet");

    const id = list.json.entries[0].id;
    assert.equal((await p.call("PUT", `/api/admin/feedback/${id}`, { body: { status: "afgehandeld" }, headers: { origin: "https://elders.example" } })).status, 403);
    const changed = await p.call("PUT", `/api/admin/feedback/${id}`, { body: { status: "afgehandeld", note: "Staat op de planning." } });
    assert.deepEqual([changed.status, changed.json.entry.status, changed.json.counts.status.afgehandeld], [200, "afgehandeld", 1]);
    assert.equal((await p.call("PUT", "/api/admin/feedback/bestaat-niet", { body: { status: "nieuw" } })).status, 404);

    const csv = await p.call("GET", "/api/admin/feedback/export.csv?status=afgehandeld");
    assert.match(csv.headers.get("content-type"), /^text\/csv/);
    assert.match(csv.headers.get("content-disposition"), /attachment; filename="feedback-en-ideeen-\d{4}-\d{2}-\d{2}\.csv"/);
    assert.equal(csv.text.trim().split("\r\n").length, 2);

    assert.equal((await p.call("DELETE", `/api/admin/feedback/${id}`)).json.counts.total, 1);

    const settings = await p.call("GET", "/api/admin/feedback/settings");
    assert.deepEqual(settings.json.settings.map(row => row.env), ["GOVCHAT_FEEDBACK_FORM_ENABLED", "GOVCHAT_FEEDBACK_FORM_CONTACT", "GOVCHAT_FEEDBACK_FORM_RETENTION_DAYS", "GOVCHAT_FEEDBACK_FORM_MAX_PER_DAY", "GOVCHAT_FEEDBACK_FORM_INTRO"]);
    assert.equal((await p.call("PUT", "/api/admin/feedback/settings", { body: { overrides: { retentionDays: 5 } } })).status, 400);
    const saved = await p.call("PUT", "/api/admin/feedback/settings", { body: { overrides: { enabled: false } } });
    assert.equal(saved.json.settings.find(row => row.key === "enabled").source, "admin");
    assert.equal((await p.call("GET", "/api/admin/feedback")).json.enabled, false);
    assert.equal((await p.call("DELETE", "/api/admin/feedback/settings")).json.settings.find(row => row.key === "enabled").value, true);

    const page = await p.call("GET", "/feedback");
    assert.match(page.text, /<h1>Feedback en ideeën<\/h1>/);
  } finally { await p.close(); }
});

test("zonder beheerderssessie is er geen toegang, en de route voor gebruikers vraagt geen beheerrol", async () => {
  const p = await panel({ admin: false });
  try {
    for (const [method, route] of [["GET", "/api/admin/feedback"], ["GET", "/api/admin/feedback/export.csv"], ["GET", "/api/admin/feedback/settings"], ["PUT", "/api/admin/feedback/settings"], ["DELETE", "/api/admin/feedback/x"]]) {
      assert.equal((await p.call(method, route)).status, 401, `${method} ${route}`);
    }
    assert.equal((await p.call("GET", "/feedback")).status, 302);
  } finally { await p.close(); }
  assert.equal(writeArea("/api/feedback"), null);
  assert.equal(writeArea("/api/admin/feedback/settings"), "beheer");
});
