"use strict";
// Feedback en ideeën in de browser (overlay/src/shared/feedback-form.js): wat het
// formulier uit het gepubliceerde bestand overneemt, welk onderdeel bij een pagina
// hoort en welke onderdelen de keuzelijst toont. Het formulier zelf controleert
// tests/overlay/feedback-form-browser.cjs.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const root = path.resolve(__dirname, "../..");
const load = () => import(pathToFileURL(path.join(root, "overlay/src/shared/feedback-form.js")).href);

test("alleen een bekende vorm zet het formulier aan", async () => {
  const { validSettings } = await load();
  assert.deepEqual(validSettings({ version: 1, enabled: true, allowContact: true, intro: " Meld een storing bij de servicedesk. ", maxLength: 2000 }),
    { enabled: true, allowContact: true, intro: "Meld een storing bij de servicedesk.", maxLength: 2000 });
  assert.deepEqual(validSettings({ version: 1, enabled: true }), { enabled: true, allowContact: false, intro: "", maxLength: 2000 });
  assert.equal(validSettings({ version: 1, enabled: true, intro: "x".repeat(301) }).intro, "");
  assert.equal(validSettings({ version: 1, enabled: true, maxLength: 5 }).maxLength, 2000);
  for (const value of [null, "aan", { version: 2, enabled: true }, { version: 1, enabled: "true" }, { version: 1, enabled: false }]) {
    assert.deepEqual(validSettings(value), { enabled: false });
  }
});

test("het onderdeel volgt de pagina", async () => {
  const { partFromPath } = await load();
  assert.equal(partFromPath("/c/new"), "chat");
  assert.equal(partFromPath("/c/6f1c2a40-0000-4000-8000-000000000471"), "chat");
  assert.equal(partFromPath("/vertaler/"), "vertaler");
  assert.equal(partFromPath("/alt-teksten/"), "alt-teksten");
  assert.equal(partFromPath("/start/"), "algemeen");
  assert.equal(partFromPath("/"), "algemeen");
  assert.equal(partFromPath("/a/b/c"), "algemeen");
});

test("de keuzelijst toont algemeen, de chat en de apps uit het appmenu", async () => {
  const { partOptions, TYPES } = await load();
  const apps = JSON.parse(fs.readFileSync(path.join(root, "overlay/defaults/apps.json"), "utf8")).apps;
  const options = partOptions(apps);
  assert.deepEqual(options.slice(0, 2).map(option => option.id), ["algemeen", "chat"]);
  assert.equal(options.some(option => option.id === "start"), false);
  assert.equal(options.some(option => option.id === "vertaler"), true);
  assert.equal(new Set(options.map(option => option.id)).size, options.length);
  // Een app met een vreemd id of zonder naam komt niet in de lijst.
  assert.deepEqual(partOptions([{ id: "../x", name: "Vreemd" }, { id: "leeg", name: " " }, null]).map(option => option.id), ["algemeen", "chat"]);
  assert.deepEqual(partOptions(undefined).map(option => option.id), ["algemeen", "chat"]);
  // Dezelfde soorten als de server kent.
  const { TYPES: known } = require(path.join(root, "services/admin-overlay/admin/lib/feedback-form-store"));
  assert.deepEqual(TYPES.map(type => [type.id, type.label]), Object.entries(known));
});

test("de overlay laadt het formulier en het appmenu heeft de regel alleen als het aan staat", () => {
  const overlay = fs.readFileSync(path.join(root, "overlay/src/overlay.js"), "utf8");
  assert.match(overlay, /initializeFeedbackForm\(\{ headerButton: !launcherMount \}\)/);
  assert.match(overlay, /feedbackFormEnabled\(\) \? `<button id="gc-app-feedback"/);
});
