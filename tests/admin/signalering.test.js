"use strict";

// Signalering: instellingen, leeftijd van sleutels, signalen, meldingen met
// rustperiode, mail, webhook en SIEM.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const dgram = require("node:dgram");

const LIB = path.resolve(__dirname, "../../services/admin-overlay/admin/lib");
const { createAlertSettings, emails, expiries } = require(path.join(LIB, "alert-settings"));
const { createSecretAges } = require(path.join(LIB, "secret-ages"));
const { computeSignals, costPerDay } = require(path.join(LIB, "security-signals"));
const { createAlerts } = require(path.join(LIB, "alerts"));
const { createAlertRules } = require(path.join(LIB, "alert-rules"));
const { createSiem, format, parseTarget } = require(path.join(LIB, "siem"));
const { smtpSettings, sendMail, buildMessage } = require(path.join(LIB, "smtp"));
const { webhookSettings, sendWebhook } = require(path.join(LIB, "alert-webhook"));
const { startFakeSmtp } = require("./helpers/fake-smtp");

const tmp = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-signalering-")); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const NOW = Date.parse("2026-06-15T12:00:00Z");
const ago = (ms) => new Date(NOW - ms).toISOString();

test("settings: environment as default, panel wins, lists are validated", (t) => {
  const dir = tmp(t);
  const settings = createAlertSettings({ dataDir: dir, env: { GOVCHAT_ALERT_RECIPIENTS: "Beheer@Example.org, soc@example.org", GOVCHAT_SECRET_EXPIRY: "azure_api_key=2027-03-31" } });
  assert.deepEqual(settings.values().recipients, ["beheer@example.org", "soc@example.org"]);
  assert.deepEqual(settings.values().secretExpiry, { AZURE_API_KEY: "2027-03-31" });
  assert.equal(settings.values().enabled, false);
  settings.save({ enabled: true, failedLoginsPerHour: 5, minSeverity: "ernstig" });
  assert.equal(settings.values().enabled, true);
  assert.equal(settings.describe(["enabled"])[0].source, "admin");
  assert.equal(fs.statSync(settings.filename).mode & 0o777, 0o600);
  assert.throws(() => settings.save({ minSeverity: "hoog" }), /een van deze/);
  assert.throws(() => emails("geen-adres"), /geen e-mailadres/);
  assert.throws(() => expiries("SLEUTEL=2026-02-30"), /JJJJ-MM-DD/);
  assert.throws(() => createAlertSettings({ dataDir: dir, env: { GOVCHAT_ALERT_COST_FACTOR: "veel" } }), /GOVCHAT_ALERT_COST_FACTOR/);
  settings.reset();
  assert.equal(fs.existsSync(settings.filename), false);
});

test("secret ages: only a fingerprint on disk, age restarts when a key changes", (t) => {
  const dir = tmp(t);
  let now = NOW;
  const env = { LITELLM_API_KEY: "fixture-only-litellm-key-aaaaaaaaaaaaaaaa", CRAWLER_INTERNAL_TOKEN: "fixture-only-crawler-token-bbbbbbbbbbbbbbbb" };
  const ages = createSecretAges({ dataDir: dir, env, now: () => now });
  ages.refresh();
  const stored = fs.readFileSync(ages.file, "utf8");
  assert.ok(!stored.includes("fixture-only"), "geen sleutel op schijf");
  assert.equal(fs.statSync(ages.file).mode & 0o777, 0o600);
  now += 400 * 86_400_000;
  let rows = ages.list({ maxAgeDays: 365, warnDays: 30, expiry: { AZURE_API_KEY: "2027-08-05" } });
  const litellm = rows.find((row) => row.name === "LITELLM_API_KEY");
  assert.equal(litellm.ageDays, 400);
  assert.equal(litellm.state, "waarschuwing");
  const azure = rows.find((row) => row.name === "AZURE_API_KEY");
  assert.equal(azure.tracked, false);
  assert.equal(azure.state, "waarschuwing");
  assert.match(azure.detail, /Verloopt over/);
  // Nieuwe sleutel: leeftijd begint opnieuw (ook na herstart).
  env.LITELLM_API_KEY = "fixture-only-litellm-key-cccccccccccccccc";
  const again = createSecretAges({ dataDir: dir, env, now: () => now });
  assert.equal(again.refresh(), true);
  rows = again.list({ maxAgeDays: 365 });
  assert.equal(rows.find((row) => row.name === "LITELLM_API_KEY").ageDays, 0);
  assert.equal(rows.find((row) => row.name === "CRAWLER_INTERNAL_TOKEN").ageDays, 400);
  rows = again.list({ maxAgeDays: 0, expiry: { CRAWLER_INTERNAL_TOKEN: "2026-01-01" } });
  assert.equal(rows[0].name, "CRAWLER_INTERNAL_TOKEN");
  assert.equal(rows[0].state, "ernstig");
  assert.ok(!JSON.stringify(rows).includes("fixture-only"));
});

const SETTINGS = { failedLoginsPerHour: 3, errorsPerHour: 2, filterBlocksPerDay: 2, costFactor: 3 };

test("signals: thresholds for failed logins, errors, provider filter and cost spikes", () => {
  const audit = [
    ...Array.from({ length: 4 }, (_, i) => ({ at: ago(i * 60_000), event: "mislukte aanmelding", ip: "203.0.113.9" })),
    { at: ago(2 * 3_600_000), event: "toegang geweigerd", ip: "198.51.100.7" },
  ];
  const errors = [
    { at: ago(10 * 60_000), part: "vertaler", source: "taak", code: "CONTENT_FILTERED" },
    { at: ago(20 * 60_000), part: "versimpelaar", source: "taak", code: "MODEL_REFUSED" },
    { at: ago(30 * 60_000), part: "chat", source: "server", code: "" },
    { at: ago(3 * 86_400_000), part: "vertaler", source: "taak", code: "CONTENT_FILTERED" },
  ];
  const day = (offset) => new Date(NOW - offset * 86_400_000).toISOString().slice(0, 10);
  const results = [{ date: day(1), metrics: { spend: 40 } }, ...Array.from({ length: 14 }, (_, i) => ({ date: day(i + 2), metrics: { spend: 5 } }))];
  const signals = computeSignals({ audit, errors, spend: { results }, secrets: [{ name: "X_KEY", state: "ernstig", detail: "Verlopen op 2026-01-01" }], backup: { state: "ok", detail: "Laatste back-up 3 uur geleden" }, settings: SETTINGS, now: NOW });
  const byId = Object.fromEntries(signals.map((s) => [s.id, s]));
  assert.equal(byId["aanmelden-mislukt"].state, "waarschuwing");
  assert.equal(byId["aanmelden-mislukt"].value, 4);
  assert.equal(byId["aanmelden-mislukt"].series.length, 24);
  assert.equal(byId["toegang-geweigerd"].state, "waarschuwing");
  assert.equal(byId.fouten.value, 3);
  assert.equal(byId.fouten.state, "waarschuwing");
  assert.equal(byId.filter.value, 2);
  assert.equal(byId.filter.state, "waarschuwing");
  assert.deepEqual(byId.filter.parts.map((p) => p.name).sort(), ["versimpelaar", "vertaler"]);
  assert.equal(byId.taken.value, 2);
  assert.equal(byId.kosten.state, "ernstig"); // 8× het gemiddelde, factor 3
  assert.equal(byId.kosten.ratio, 8);
  assert.equal(byId.sleutels.state, "ernstig");
  assert.equal(byId.backup.state, "ok");
  // Zonder kostensleutel en met signalen uit.
  const quiet = computeSignals({ settings: { failedLoginsPerHour: 0, errorsPerHour: 0, filterBlocksPerDay: 0, costFactor: 3 }, now: NOW });
  assert.equal(quiet.find((s) => s.id === "kosten").state, "onbekend");
  assert.equal(quiet.find((s) => s.id === "fouten").state, "uit");
  assert.equal(costPerDay([{ date: "2026-06-01", breakdown: { models: { a: { metrics: { spend: 1.5 } }, b: { metrics: { spend: 2 } } } } }]).get("2026-06-01"), 3.5);
});

function fakeSettings(values) {
  const base = { enabled: true, recipients: ["beheer@example.org"], minSeverity: "waarschuwing", cooldownMinutes: 60, siemEnabled: true, failedLoginsPerHour: 3, newCountryLogin: true, sensitiveChanges: true };
  return { values: () => ({ ...base, ...values }) };
}

test("alerts: delivery by level, cooldown, once per key, history without delivery secrets", async (t) => {
  const dir = tmp(t);
  let now = NOW;
  const mails = [], hooks = [], siem = [];
  const alerts = createAlerts({
    dataDir: dir, settings: fakeSettings({}), now: () => now,
    mail: { configured: () => true, send: async (message) => { mails.push(message); } },
    webhook: { configured: () => true, host: () => "hooks.example.org", send: async (item) => { hooks.push(item); throw new Error("status 500"); } },
    siem: { alert: (item) => { siem.push(item); return true; }, status: () => ({ configured: true, enabled: true }) },
  });
  const first = await alerts.raise({ rule: "fouten", severity: "waarschuwing", title: "Veel fouten", text: "Tekst\nmet regeleinde" });
  assert.equal(first.delivered.mail, "verstuurd");
  assert.match(first.delivered.webhook, /^mislukt: status 500/);
  assert.equal(first.delivered.siem, "verstuurd");
  assert.equal(first.text, "Tekst met regeleinde");
  assert.match(mails[0].subject, /^\[GovChat waarschuwing\] Veel fouten$/);
  assert.equal(await alerts.raise({ rule: "fouten", title: "Nog eens", text: "" }), null, "rustperiode");
  now += 61 * 60_000;
  assert.ok(await alerts.raise({ rule: "fouten", title: "Na de rustperiode", text: "" }));
  const info = await alerts.raise({ rule: "gevoelige-wijziging", key: "a", severity: "info", title: "Info", text: "" });
  assert.equal(info.delivered.mail, "onder het niveau");
  assert.equal(siem.length, 3, "SIEM krijgt alles");
  assert.ok(await alerts.raise({ rule: "kosten", key: "2026-06-14", once: true, title: "Kosten", text: "" }));
  now += 5 * 3_600_000;
  assert.equal(await alerts.raise({ rule: "kosten", key: "2026-06-14", once: true, title: "Kosten", text: "" }), null);
  const test = await alerts.test("Beheerder");
  assert.equal(test.test, true);
  const history = alerts.history();
  assert.equal(history[0].id, test.id);
  assert.equal(history.length, 5);
  assert.equal(fs.statSync(alerts.file).mode & 0o777, 0o600);
  // Na herstart staat de geschiedenis er nog, met de afleverstatus.
  const reloaded = createAlerts({ dataDir: dir, settings: fakeSettings({}), now: () => now });
  assert.equal(reloaded.history().find((item) => item.id === first.id).delivered.mail, "verstuurd");
  // Meldingen uit: wel in de geschiedenis, niet per mail.
  const off = createAlerts({ dataDir: tmp(t), settings: fakeSettings({ enabled: false }), now: () => now, mail: { configured: () => true, send: async () => { throw new Error("mag niet"); } } });
  assert.equal((await off.raise({ rule: "x", title: "Uit", text: "" })).delivered.mail, "uit");
});

test("alert rules: failed-login burst, new country and sensitive changes", async (t) => {
  const raised = [];
  const entries = [];
  const audit = { all: () => entries };
  const geoLookup = { lookup: (ip) => (ip.startsWith("192.0.2.") ? { kind: "plaats", countryCode: "NL", country: "Nederland", city: "Maastricht" } : ip.startsWith("203.0.113.") ? { kind: "plaats", countryCode: "BR", country: "Brazilië", city: "São Paulo" } : { kind: "onbekend" }) };
  const rules = createAlertRules({ alerts: { raise: async (input) => { raised.push(input); return input; } }, settings: fakeSettings({}), audit, geoLookup, now: () => NOW });
  const add = (entry) => { entries.push(entry); rules.onAudit(entry); };
  add({ at: ago(80 * 86_400_000), event: "aanmelding", ip: "192.0.2.10", actor: "A" });
  add({ at: ago(3000), event: "mislukte aanmelding", ip: "203.0.113.5" });
  add({ at: ago(2000), event: "mislukte aanmelding", ip: "203.0.113.5" });
  assert.equal(raised.length, 0);
  add({ at: ago(1000), event: "mislukte aanmelding", ip: "203.0.113.5" });
  assert.equal(raised.at(-1).rule, "aanmelden-mislukt");
  add({ at: ago(500), event: "aanmelding", ip: "192.0.2.11", actor: "B" });
  assert.notEqual(raised.at(-1).rule, "nieuw-land", "zelfde land");
  add({ at: ago(100), event: "aanmelding", ip: "203.0.113.6", actor: "C" });
  assert.equal(raised.at(-1).rule, "nieuw-land");
  assert.match(raised.at(-1).title, /Brazilië/);
  add({ at: ago(50), event: "wijziging", method: "PUT", route: "/api/admin/accounts", status: 200, actor: "C" });
  assert.equal(raised.at(-1).rule, "gevoelige-wijziging");
  assert.equal(raised.at(-1).severity, "waarschuwing");
  const before = raised.length;
  add({ at: ago(40), event: "wijziging", method: "POST", route: "/api/admin/alerts/test", status: 200 });
  add({ at: ago(30), event: "wijziging", method: "PUT", route: "/api/config/help-content", status: 200 });
  assert.equal(raised.length, before, "testmelding en gewone wijziging geven geen melding");
  rules.onSignals([{ id: "kosten", state: "waarschuwing", ratio: 4, date: "2026-06-14", detail: "d" }, { id: "fouten", state: "ok" }]);
  assert.equal(raised.at(-1).rule, "kosten");
  assert.equal(raised.at(-1).once, true);
});

test("siem: RFC 5424 with JSON over UDP, target only from the environment", async (t) => {
  assert.equal(parseTarget({}).configured, false);
  assert.match(parseTarget({ GOVCHAT_SIEM_SYSLOG: "siem" }).problem, /host:poort/);
  assert.match(parseTarget({ GOVCHAT_SIEM_SYSLOG: "siem:514", GOVCHAT_SIEM_PROTOCOL: "smtp" }).problem, /udp, tcp of tls/);
  const line = format({ severity: 4, msgid: "audit", data: { a: 1 }, at: new Date(NOW), hostname: "host" });
  assert.equal(line, `<108>1 2026-06-15T12:00:00.000Z host govchat-admin ${process.pid} audit - {"a":1}`);
  const socket = dgram.createSocket("udp4");
  await new Promise((resolve) => socket.bind(0, "127.0.0.1", resolve));
  t.after(() => socket.close());
  const received = new Promise((resolve) => socket.once("message", (message) => resolve(message.toString())));
  let enabled = true;
  const siem = createSiem({ env: { GOVCHAT_SIEM_SYSLOG: `127.0.0.1:${socket.address().port}` }, enabled: () => enabled });
  t.after(() => siem.close());
  assert.equal(siem.audit({ at: ago(0), event: "mislukte aanmelding", ip: "203.0.113.5" }), true);
  const message = await received;
  assert.match(message, /^<108>1 /);
  assert.equal(JSON.parse(message.slice(message.indexOf("{"))).event, "mislukte aanmelding");
  enabled = false;
  assert.equal(siem.alert({ severity: "ernstig", rule: "x", title: "t", text: "" }), false);
});

test("siem: TCP with octet counting and a queue while connecting", async (t) => {
  const net = require("node:net");
  const chunks = [];
  const sockets = new Set();
  const server = net.createServer((socket) => { sockets.add(socket); socket.on("data", (chunk) => chunks.push(chunk.toString())); });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const siem = createSiem({ env: { GOVCHAT_SIEM_SYSLOG: `127.0.0.1:${server.address().port}`, GOVCHAT_SIEM_PROTOCOL: "tcp" } });
  t.after(() => { siem.close(); for (const socket of sockets) socket.destroy(); return new Promise((resolve) => server.close(resolve)); });
  siem.alert({ at: ago(0), severity: "ernstig", rule: "r1", title: "Een", text: "" });
  siem.alert({ at: ago(0), severity: "info", rule: "r2", title: "Twee", text: "" });
  for (let i = 0; i < 100 && chunks.join("").split("govchat-admin").length < 3; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  const stream = chunks.join("");
  const first = /^(\d+) /.exec(stream);
  assert.ok(first);
  const length = Number(first[1]);
  const frame = Buffer.from(stream).subarray(first[0].length, first[0].length + length).toString();
  assert.match(frame, /^<106>1 .* melding - \{.*"signaal":"r1"/);
  assert.equal(siem.status().sent, 2);
});

test("mail: plain text message to a relay, refuses plain text without permission", async (t) => {
  const smtp = await startFakeSmtp();
  t.after(() => smtp.close());
  const message = buildMessage({ from: "govchat@example.org", to: ["a@example.org"], subject: "Melding: één", text: "Regel\n.punt" });
  assert.match(message, /Subject: =\?UTF-8\?B\?/);
  assert.match(message, /\r\n\.\.punt$/);
  const refused = smtpSettings({ GOVCHAT_SMTP_HOST: "127.0.0.1", GOVCHAT_SMTP_PORT: String(smtp.port), GOVCHAT_SMTP_FROM: "govchat@example.org" });
  await assert.rejects(sendMail(refused, { to: ["a@example.org"], subject: "x", text: "y" }), /STARTTLS/);
  const withLogin = smtpSettings({ GOVCHAT_SMTP_HOST: "127.0.0.1", GOVCHAT_SMTP_PORT: String(smtp.port), GOVCHAT_SMTP_FROM: "govchat@example.org", GOVCHAT_SMTP_ALLOW_PLAIN: "true", GOVCHAT_SMTP_USER: "u", GOVCHAT_SMTP_PASSWORD: "fixture-only" });
  await assert.rejects(sendMail(withLogin, { to: ["a@example.org"], subject: "x", text: "y" }), /zonder versleuteling/);
  const relay = smtpSettings({ GOVCHAT_SMTP_HOST: "127.0.0.1", GOVCHAT_SMTP_PORT: String(smtp.port), GOVCHAT_SMTP_FROM: "govchat@example.org", GOVCHAT_SMTP_ALLOW_PLAIN: "true" });
  assert.deepEqual(await sendMail(relay, { to: ["a@example.org", "b@example.org"], subject: "Test", text: "Hallo" }), { accepted: 2 });
  assert.equal(smtp.messages.length, 1);
  assert.deepEqual(smtp.messages[0].to, ["RCPT TO:<a@example.org>", "RCPT TO:<b@example.org>"]);
  assert.match(smtp.messages[0].data, /Auto-Submitted: auto-generated/);
  await assert.rejects(sendMail(relay, { to: ["geen adres"], subject: "x", text: "y" }), /Ongeldig/);
  assert.equal(smtpSettings({ GOVCHAT_SMTP_HOST: "mail.example.org" }).configured, false, "afzender verplicht");
});

test("webhook: JSON with a text field, https or http only, no credentials in the address", async () => {
  assert.equal(webhookSettings({}).configured, false);
  assert.match(webhookSettings({ GOVCHAT_ALERT_WEBHOOK_URL: "ftp://x.example.org" }).problem, /https/);
  assert.match(webhookSettings({ GOVCHAT_ALERT_WEBHOOK_URL: "https://u:p@x.example.org/hook" }).problem, /gebruikersnaam/);
  const settings = webhookSettings({ GOVCHAT_ALERT_WEBHOOK_URL: "https://hooks.example.org/abc" });
  let sent = null;
  await sendWebhook(settings, { severity: "ernstig", rule: "r", title: "Titel", text: "Tekst", at: ago(0) }, { fetcher: async (url, options) => { sent = { url, options }; return { ok: true, status: 200 }; } });
  const body = JSON.parse(sent.options.body);
  assert.equal(body.text, "[GovChat ernstig] Titel\nTekst");
  assert.equal(body.niveau, "ernstig");
  assert.equal(sent.options.redirect, "error");
  await assert.rejects(sendWebhook(settings, { severity: "info", title: "", text: "" }, { fetcher: async () => ({ ok: false, status: 403 }) }), /status 403/);
});
