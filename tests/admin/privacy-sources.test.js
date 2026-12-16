"use strict";
// Every place in the admin panel that keeps something per user must take part
// in AVG requests (docs/avg-verzoeken.md): counted, exported and removed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { LOCAL_SOURCES, createPrivacySources } = require("../../services/admin-overlay/admin/lib/privacy-sources");
const { createTourProgressStore } = require("../../services/admin-overlay/admin/lib/tour-progress");
const { createOfficeStore } = require("../../services/admin-overlay/admin/lib/office-store");
const { createVersimpelaarService } = require("../../services/admin-overlay/admin/lib/versimpelaar-service");
const { createVertalerSettings } = require("../../services/admin-overlay/admin/lib/vertaler-settings");
const { createVertalerService } = require("../../services/admin-overlay/admin/lib/vertaler-service");
const { createTranscriptieService } = require("../../services/admin-overlay/admin/lib/transcriptie-service");

const ADMIN = path.join(__dirname, "../../services/admin-overlay/admin");
const ANNA = "aaaaaaaaaaaaaaaaaaaaaaaa";
const BOB = "bbbbbbbbbbbbbbbbbbbbbbbb";
const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `govchat-avg-${name}-`));
const wait = async (predicate) => { for (let i = 0; i < 300; i++) { if (await predicate()) return; await new Promise(r => setTimeout(r, 10)); } throw new Error("Timed out"); };

// Signs that a module stores data per user: an owner hash, a folder per user,
// a key per user or a user id in a stored job.
const PER_USER = /createHash\(['"]sha256['"]\)\.update\(user\)|function userDir\(|function userKey\(|user_id:/;

test("every admin module that stores data per user is listed and can count, export and remove it", () => {
  const listed = new Set(LOCAL_SOURCES.map(source => source.module));
  const files = [...fs.readdirSync(path.join(ADMIN, "lib")).filter(name => name.endsWith(".js")).map(name => `lib/${name}`), "server.js"];
  const found = files.filter(file => PER_USER.test(fs.readFileSync(path.join(ADMIN, file), "utf8")));
  assert.ok(found.length >= 7, `expected the known stores, found ${found.join(", ")}`);
  for (const file of found) {
    const module = path.basename(file, ".js");
    assert.ok(listed.has(module), `${file} bewaart gegevens per gebruiker maar staat niet in LOCAL_SOURCES (lib/privacy-sources.js). Zie docs/avg-verzoeken.md.`);
    const text = fs.readFileSync(path.join(ADMIN, file), "utf8");
    for (const fn of ["privacyCount", "privacyExport", "privacyRemove"]) assert.match(text, new RegExp(fn), `${file} mist ${fn}`);
  }
  const server = fs.readFileSync(path.join(ADMIN, "server.js"), "utf8");
  for (const source of LOCAL_SOURCES) assert.match(server, new RegExp(`\\b${source.id}:`), `server.js geeft ${source.id} niet door aan createPrivacySources`);
});

test("an adapter without the three functions is refused", () => {
  assert.throws(() => createPrivacySources({ vertaler: { privacyCount() {} } }), /vertaler mist privacyExport/);
});

test("tour progress: count, export and remove for one user only", () => {
  const dir = tmp("tour");
  const store = createTourProgressStore({ dataDir: dir });
  store.add(ANNA, { done: true, seen: ["welkom"] });
  store.add(BOB, { seen: ["welkom"] });
  assert.equal(store.privacyCount(ANNA), 1);
  assert.deepEqual(JSON.parse(store.privacyExport(ANNA)[0].data), { version: 1, done: true, seen: ["welkom"] });
  assert.equal(store.privacyRemove(ANNA), 1);
  assert.equal(store.privacyCount(ANNA), 0);
  assert.equal(createTourProgressStore({ dataDir: dir }).privacyCount(ANNA), 0, "removal is persisted");
  assert.equal(store.privacyCount(BOB), 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("office documents: the user's generated files are exported and removed", () => {
  const dir = tmp("office");
  const store = createOfficeStore({ dataDir: dir, publishDir: path.join(dir, "publish"), env: {} });
  store.saveFile(ANNA, { type: "word", filename: "Nota.docx", buffer: Buffer.from("docx-inhoud") });
  store.saveFile(BOB, { type: "word", filename: "Bob.docx", buffer: Buffer.from("bob") });
  assert.equal(store.privacyCount(ANNA), 1);
  const names = store.privacyExport(ANNA).map(entry => entry.name);
  assert.equal(names.length, 2);
  assert.ok(names.some(name => name.endsWith("-Nota.docx")));
  assert.equal(store.privacyRemove(ANNA), 1);
  assert.equal(store.privacyCount(ANNA), 0);
  assert.equal(store.privacyCount(BOB), 1);
  assert.equal(store.privacyCount("../etc"), 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("Versimpelaar and Vertaler: history of the user is exported and removed, also after a restart", async (t) => {
  const dir = tmp("apps");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { VERSIMPELAAR_WEBHOOK_TOKEN: "secret", LITELLM_API_KEY: "synthetic-key", LITELLM_URL: "http://litellm.test/v1", JWT_SECRET: "a".repeat(32) };
  const versimpelaar = createVersimpelaarService({ dataDir: dir, env, fetchImpl: async (url, init) => {
    const body = JSON.parse(init.body);
    return Response.json({ ok: true, text: body.text, level: body.level, status: "unchanged", changes: [], warnings: [], checks: { numbers: true, terminology: true, legal_references: true, factual_equivalence: true } });
  } });
  const settings = createVertalerSettings({ dataDir: dir, env });
  const vertaler = createVertalerService({ dataDir: dir, settings, env, sleep: async () => {},
    fetchImpl: async (url, init) => Response.json({ choices: [{ finish_reason: "stop", message: { content: "EN: " + JSON.parse(init.body).messages[1].content } }] }) });
  t.after(() => { versimpelaar.close(); vertaler.close(); });
  const a = versimpelaar.createJob(ANNA, { text: "Tekst van Anna" });
  versimpelaar.createJob(BOB, { text: "Tekst van Bob" });
  const b = vertaler.createJob(ANNA, { text: "Hallo van Anna", target_language: "en" });
  await wait(() => versimpelaar.getJob(ANNA, a.id).status === "completed" && !["queued", "running"].includes(vertaler.getJob(ANNA, b.id).status));
  assert.equal(versimpelaar.privacyCount(ANNA), 1);
  assert.match(String(versimpelaar.privacyExport(ANNA)[0].data), /Tekst van Anna/);
  assert.doesNotMatch(versimpelaar.privacyExport(ANNA).map(e => e.data).join(""), /Bob/);
  assert.match(String(vertaler.privacyExport(ANNA)[0].data), /Hallo van Anna/);
  assert.equal(versimpelaar.privacyRemove(ANNA), 1);
  assert.equal(vertaler.privacyRemove(ANNA), 1);
  assert.equal(versimpelaar.privacyCount(ANNA), 0);
  assert.equal(versimpelaar.privacyCount(BOB), 1);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, "versimpelaar-state.json"), "utf8"), /Tekst van Anna/);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, "vertaler-state.json"), "utf8"), /Hallo van Anna/);
});

test("Transcriptie: the user's meetings and settings go, and the user is taken off someone else's share list", async (t) => {
  const dir = tmp("transcriptie");
  const svc = createTranscriptieService({ dataDir: dir, fetch: async () => new Response("nope", { status: 404 }), fastRetry: true, logger: { error() {}, log() {} } });
  svc.start();
  t.after(async () => { await svc.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const own = svc.create(ANNA, { source: "mic" });
  svc.patch(ANNA, own.id, { title: "Overleg van Anna" });
  svc.saveUserSettings(ANNA, { vocabulary: "Maasvallei" });
  const bobs = svc.create(BOB, { source: "mic" });
  svc.patch(BOB, bobs.id, { title: "Overleg van Bob" });
  svc.setShares(BOB, bobs.id, { users: [{ id: ANNA, name: "Anna", email: "anna@example.test" }] }, { name: "Bob" });
  assert.equal(svc.canRead(ANNA, bobs.id), true);
  assert.equal(svc.privacyCount(ANNA), 3, "own meeting, settings and one share");
  const names = (await svc.privacyExport(ANNA)).map(entry => entry.name);
  assert.ok(names.includes(`${own.id}/session.json`));
  assert.ok(names.includes("settings.json"));
  assert.ok(names.includes("gedeeld-met-deze-gebruiker.json"));
  assert.equal(await svc.privacyRemove(ANNA) > 0, true);
  assert.equal(svc.privacyCount(ANNA), 0);
  assert.equal(fs.existsSync(path.join(dir, "transcriptie", ANNA)), false);
  assert.equal(svc.canRead(ANNA, bobs.id), false);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, "transcriptie", BOB, bobs.id, "session.json"), "utf8"), /anna@example\.test/);
  assert.equal(svc.get(BOB, bobs.id).title, "Overleg van Bob");
});
