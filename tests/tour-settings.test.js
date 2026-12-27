"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const { createTourStore, settingsFromEnv, validateOverride } = require("../services/admin-overlay/admin/lib/tour");
const { registerTourRoutes } = require("../services/admin-overlay/admin/lib/tour-routes");
const { DEFAULT_CONTENT, LIMITS, validateContent } = require("../services/admin-overlay/admin/lib/tour-content");
const clone = value => JSON.parse(JSON.stringify(value));

function tempStore(env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tour-"));
  return { root, store: createTourStore({ dataDir: root, publishDir: path.join(root, "publish"), env }) };
}

test("default is a tour on first use with questions and what is new; environment and admin override take precedence in that order", t => {
  const env = {};
  const { root, store } = tempStore(env);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(store.read(), { version: 1, mode: "first-use", quiz: true, whatsNew: true, sources: { mode: "default", quiz: "default", whatsNew: "default" } });
  env.GOVCHAT_TOUR_MODE = " On-Request ";
  env.GOVCHAT_TOUR_QUIZ = "false";
  env.GOVCHAT_TOUR_WHATS_NEW = " False ";
  assert.deepEqual(store.read(), { version: 1, mode: "on-request", quiz: false, whatsNew: false, sources: { mode: "environment", quiz: "environment", whatsNew: "environment" } });
  // An override of one setting leaves the other following the environment.
  assert.deepEqual(store.save({ quiz: true }), { version: 1, mode: "on-request", quiz: true, whatsNew: false, sources: { mode: "environment", quiz: "admin", whatsNew: "environment" } });
  assert.deepEqual(store.save({ mode: "off" }), { version: 1, mode: "off", quiz: true, whatsNew: false, sources: { mode: "admin", quiz: "admin", whatsNew: "environment" } });
  assert.deepEqual(store.save({ whatsNew: true }), { version: 1, mode: "off", quiz: true, whatsNew: true, sources: { mode: "admin", quiz: "admin", whatsNew: "admin" } });
  env.GOVCHAT_TOUR_MODE = "first-use";
  assert.equal(store.read().mode, "off", "admin wins over a changed environment");
  assert.deepEqual(store.reset(), { version: 1, mode: "first-use", quiz: false, whatsNew: false, sources: { mode: "environment", quiz: "environment", whatsNew: "environment" } });
  env.GOVCHAT_TOUR_MODE = "  "; env.GOVCHAT_TOUR_QUIZ = ""; env.GOVCHAT_TOUR_WHATS_NEW = "";
  assert.deepEqual(store.read().sources, { mode: "default", quiz: "default", whatsNew: "default" });
});

test("invalid values are rejected instead of silently replaced", () => {
  assert.throws(() => settingsFromEnv({ GOVCHAT_TOUR_MODE: "altijd" }), /first-use, on-request, off/);
  assert.throws(() => settingsFromEnv({ GOVCHAT_TOUR_QUIZ: "ja" }), /GOVCHAT_TOUR_QUIZ/);
  assert.throws(() => settingsFromEnv({ GOVCHAT_TOUR_WHATS_NEW: "aan" }), /GOVCHAT_TOUR_WHATS_NEW/);
  for (const value of [null, [], {}, { mode: "aan" }, { quiz: "true" }, { whatsNew: 1 }, { mode: "off", extra: 1 }, "off"]) {
    assert.throws(() => validateOverride(value), undefined, JSON.stringify(value));
  }
  assert.deepEqual(validateOverride({ mode: "OFF", quiz: false }), { mode: "off", quiz: false });
  assert.deepEqual(validateOverride({ whatsNew: false }), { whatsNew: false });
});

test("only effective values and their origin are published; the override stays private", t => {
  const { root, store } = tempStore({ GOVCHAT_TOUR_MODE: "on-request" });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  store.save({ quiz: false });
  const published = JSON.parse(fs.readFileSync(store.publicFilename, "utf8"));
  assert.deepEqual(published, { version: 1, mode: "on-request", quiz: false, whatsNew: true, sources: { mode: "environment", quiz: "admin", whatsNew: "default" } });
  assert.deepEqual(JSON.parse(fs.readFileSync(store.filename, "utf8")), { version: 1, quiz: false });
  assert.equal(fs.statSync(store.filename).mode & 0o777, 0o600);
  assert.ok(!store.filename.startsWith(path.dirname(store.publicFilename) + path.sep));
  assert.throws(() => createTourStore({ dataDir: path.join(root, "publish"), publishDir: path.join(root, "publish") }), /niet publiek/);
});

test("a damaged override is an error, not a silent fall back; reset repairs it", t => {
  const { root, store } = tempStore({});
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  store.save({ quiz: false });
  fs.writeFileSync(path.join(root, "private", "tour.json"), '{"version":1,"mode":"altijd"}');
  assert.throws(() => store.read(), /herstel of reset/);
  assert.deepEqual(store.reset().sources, { mode: "default", quiz: "default", whatsNew: "default" });
});

test("the store refuses symlinked storage", t => {
  const { root, store } = tempStore({});
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  store.read();
  fs.mkdirSync(path.join(root, "private"), { recursive: true });
  fs.writeFileSync(path.join(root, "elsewhere.json"), "{}");
  fs.symlinkSync(path.join(root, "elsewhere.json"), store.filename);
  assert.throws(() => store.read(), /symlink/);
  assert.throws(() => store.save({ mode: "off" }), /symlink/);
});

test("admin routes require a session, block cross-site writes and only accept the three settings", async t => {
  const { root, store } = tempStore({});
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let authenticated = false;
  const app = express();
  app.use(express.json());
  registerTourRoutes(app, { store, isAuthenticated: () => authenticated });
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/tour`;
  const post = (body, headers = {}) => fetch(base, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  assert.equal((await fetch(base)).status, 401);
  assert.equal((await post({ mode: "off" })).status, 401);
  authenticated = true;
  const initial = await fetch(base);
  assert.equal(initial.headers.get("cache-control"), "no-store");
  assert.ok(initial.headers.get("ratelimit-policy"), "admin route is rate-limited");
  const data = await initial.json();
  assert.equal(data.mode, "first-use");
  assert.deepEqual(data.choices.map(choice => choice.value), ["first-use", "on-request", "off"]);
  assert.equal((await post({ mode: "off" }, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await post({ mode: "off" }, { "Sec-Fetch-Site": "cross-site" })).status, 403);
  assert.equal((await post({ mode: "off", extra: true })).status, 400);
  assert.equal((await post({ mode: "soms" })).status, 400);
  assert.equal((await post({})).status, 400);
  assert.equal((await fetch(base, { method: "POST", headers: { "Content-Type": "text/plain" }, body: "mode=off" })).status, 415);
  assert.equal((await post({ whatsNew: "ja" })).status, 400);
  const saved = await post({ mode: "on-request", quiz: false, whatsNew: false });
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).sources, { mode: "admin", quiz: "admin", whatsNew: "admin" });
  const reset = await (await fetch(base, { method: "DELETE" })).json();
  assert.equal(reset.mode, "first-use");
  assert.equal(reset.quiz, true);
  assert.equal(reset.whatsNew, true);
});

test("own texts are validated strictly, stored privately and published as one set", t => {
  const { root, store } = tempStore({});
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(store.readContent(), { content: DEFAULT_CONTENT, source: "default" });
  assert.equal("content" in store.read(), false, "defaults are not published; the chat carries them");
  const own = clone(DEFAULT_CONTENT);
  own.steps.invoer.title = "  Vraag het hier  ";
  own.questions = [{ question: "Mag dit?", answers: [{ text: "Ja", correct: false, why: "Nee, niet zomaar." }, { text: "Eerst nagaan", correct: true, why: "Klopt, ga het eerst na." }] }];
  const saved = store.saveContent(own);
  assert.equal(saved.source, "admin");
  assert.equal(saved.content.steps.invoer.title, "Vraag het hier", "outer spaces are removed");
  const published = JSON.parse(fs.readFileSync(store.publicFilename, "utf8"));
  assert.deepEqual(published.content, saved.content);
  assert.equal(published.mode, "first-use");
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, "private", "tour-content.json"), "utf8")).version, 1);
  // Settings and texts are saved and reset independently.
  store.save({ mode: "off" });
  assert.deepEqual(store.read().content, saved.content);
  store.reset();
  assert.equal(store.readContent().source, "admin");
  assert.deepEqual(store.resetContent(), { content: DEFAULT_CONTENT, source: "default" });
  assert.equal("content" in JSON.parse(fs.readFileSync(store.publicFilename, "utf8")), false);
  const invalid = change => { const copy = clone(DEFAULT_CONTENT); change(copy); return () => validateContent(copy); };
  // Texts saved before a step existed stay valid; the new step gets its default text.
  const older = clone(DEFAULT_CONTENT); older.steps.invoer.title = "Vraag het hier"; delete older.steps.model;
  assert.deepEqual(validateContent(older).steps.model, DEFAULT_CONTENT.steps.model);
  assert.equal(validateContent(older).steps.invoer.title, "Vraag het hier");
  assert.throws(invalid(copy => { copy.steps.extra = { title: "a", text: "b" }; }), /stappen/);
  assert.throws(invalid(copy => { copy.steps.model.title = "   "; }), /niet leeg/);
  assert.throws(invalid(copy => { copy.steps.model.title = "x".repeat(LIMITS.title + 1); }), /hoogstens 80/);
  assert.throws(invalid(copy => { copy.steps.model.text = "een\ntwee"; }), /regeleinden/);
  assert.throws(invalid(copy => { copy.questions = []; }), /1 tot 8/);
  assert.throws(invalid(copy => { copy.questions[0].answers[0].correct = true; }), /precies één antwoord goed/);
  assert.throws(invalid(copy => { copy.questions[0].answers = copy.questions[0].answers.slice(0, 1); }), /2 tot 4 antwoorden/);
  assert.throws(invalid(copy => { copy.questions[0].answers[0].correct = "ja"; }), /goed of fout/);
  assert.throws(invalid(copy => { copy.extra = true; }), /onbekende/);
  assert.throws(() => validateContent(null), /ongeldig/);
  // Texts of the start page and the apps: older sets without them, or without a screen, get the defaults.
  const withoutPages = clone(DEFAULT_CONTENT); delete withoutPages.pages;
  assert.deepEqual(validateContent(withoutPages).pages, DEFAULT_CONTENT.pages);
  const ownPage = clone(DEFAULT_CONTENT); ownPage.pages["vertaler-talen"].title = " Talen kiezen "; delete ownPage.pages["start-welkom"];
  assert.equal(validateContent(ownPage).pages["vertaler-talen"].title, "Talen kiezen");
  assert.deepEqual(validateContent(ownPage).pages["start-welkom"], DEFAULT_CONTENT.pages["start-welkom"]);
  assert.throws(invalid(copy => { copy.pages["onbekend-scherm"] = { title: "a", text: "b" }; }), /onbekende onderdelen/);
  assert.throws(invalid(copy => { copy.pages["start-keuze"].text = ""; }), /niet leeg/);
  assert.throws(invalid(copy => { copy.pages = []; }), /onbekende onderdelen/);
});

test("a damaged file with own texts is an error until it is reset", t => {
  const { root, store } = tempStore({});
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  store.saveContent(clone(DEFAULT_CONTENT));
  fs.writeFileSync(path.join(root, "private", "tour-content.json"), '{"version":1,"content":{"steps":{}}}');
  assert.throws(() => store.read(), /herstel of reset/);
  assert.throws(() => store.readContent(), /herstel of reset/);
  assert.equal(store.resetContent().source, "default");
  assert.equal(store.read().mode, "first-use");
});

test("the text routes require a session, block cross-site writes and return what the editor needs", async t => {
  const { root, store } = tempStore({});
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let authenticated = false;
  const app = express();
  app.use(express.json());
  registerTourRoutes(app, { store, isAuthenticated: () => authenticated, requireAdmin: (req, res, next) => authenticated ? next() : res.redirect("login"), sendView: (res, name) => res.send(name) });
  const server = app.listen(0);
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const base = origin + "/api/tour/content";
  const post = (body, headers = {}) => fetch(base, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  assert.equal((await fetch(base)).status, 401);
  assert.equal((await post(DEFAULT_CONTENT)).status, 401);
  assert.equal((await fetch(base, { method: "DELETE" })).status, 401);
  assert.equal((await fetch(origin + "/tour-editor", { redirect: "manual" })).status, 302);
  authenticated = true;
  assert.equal(await (await fetch(origin + "/tour-editor")).text(), "tour-editor.html");
  const initial = await fetch(base);
  assert.equal(initial.headers.get("cache-control"), "no-store");
  const data = await initial.json();
  assert.equal(data.source, "default");
  assert.deepEqual(data.content, DEFAULT_CONTENT);
  assert.deepEqual(data.defaults, DEFAULT_CONTENT);
  assert.deepEqual(data.limits, { ...LIMITS });
  assert.equal(data.steps.length, 13);
  assert.ok(data.steps.every(step => step.id && step.label));
  // The start page and the apps: groups with a label per screen, the same screens as the defaults.
  assert.deepEqual(data.pageGroups.map(group => group.id), ["start", "vertaler", "versimpelaar", "anonimiseren", "alt-teksten", "vergelijken", "transcriptie", "beleidskompas"]);
  assert.deepEqual(data.pageGroups.flatMap(group => group.pages.map(page => page.id)), Object.keys(DEFAULT_CONTENT.pages));
  const own = clone(DEFAULT_CONTENT);
  own.done.title = "Succes!";
  assert.equal((await post(own, { Origin: "https://evil.example" })).status, 403);
  const refused = await post({ ...own, questions: [] });
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /controlevragen/);
  const saved = await post(own);
  assert.equal(saved.status, 200);
  const body = await saved.json();
  assert.equal(body.source, "admin");
  assert.equal(body.content.done.title, "Succes!");
  // The settings route tells the dashboard whether own texts are active, without sending them.
  const settings = await (await fetch(origin + "/api/tour")).json();
  assert.equal(settings.ownTexts, true);
  assert.equal("content" in settings, false);
  assert.equal((await (await fetch(base, { method: "DELETE" })).json()).source, "default");
  assert.equal((await (await fetch(origin + "/api/tour")).json()).ownTexts, false);
});
