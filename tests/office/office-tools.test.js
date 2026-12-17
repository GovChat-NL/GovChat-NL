"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const fixture = require("./template-fixture");
const { createOfficeStore, environmentDefaults, OfficeError, MAX_FILES_PER_USER } = require(fixture.admin + "/lib/office-store");
const { createOfficeTool, chooseTemplate, CREATES_PER_HOUR } = require(fixture.admin + "/lib/office-tools");
const word = require(fixture.admin + "/lib/office-word");

const USER = "user-aaaaaaaa";
const OTHER = "user-bbbbbbbb";

function setup(t, env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-office-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const clock = { now: Date.parse("2026-12-15T10:00:00Z") };
  const store = createOfficeStore({ dataDir: path.join(root, "data"), publishDir: path.join(root, "publish"), env, now: () => clock.now });
  fs.mkdirSync(path.join(root, "data"));
  const tool = createOfficeTool({ store, now: () => clock.now });
  const addTemplate = async (name, options) => store.addTemplate("word", `${name}.docx`, await word.inspectTemplate(await fixture.houseStyleTemplate(options)));
  return { root, store, tool, clock, addTemplate };
}
const rejects = (promise, code) => assert.rejects(promise, (error) => error instanceof OfficeError && error.code === code, code);
const create = (extra = {}) => ({ action: "create", title: "Memo laadpalen", markdown: "## Kop\nTekst", ...extra });

test("environment gives the defaults, the admin override wins and reset returns to the environment", (t) => {
  const { store, root } = setup(t, { GOVCHAT_OFFICE_WORD_TEMPLATE_MODE: "required", GOVCHAT_OFFICE_FILE_TTL_HOURS: "48" });
  assert.deepEqual(store.settings().word, { enabled: true, template_mode: "required", edit_enabled: true });
  assert.deepEqual(store.settings().sources, { file_ttl_hours: "env", watermark_default: "default", watermark_text: "default", word: { enabled: "default", template_mode: "env", edit_enabled: "default" }, powerpoint: { enabled: "default", template_mode: "default", edit_enabled: "default" }, excel: { enabled: "default", template_mode: "default", edit_enabled: "default" } });
  store.saveSettings({ word: { template_mode: "optional" } });
  store.saveSettings({ word: { enabled: false } });
  assert.deepEqual(store.settings().word, { enabled: false, template_mode: "optional", edit_enabled: true });
  assert.equal(store.settings().file_ttl_hours, 48);
  assert.deepEqual(store.settings().sources.word, { enabled: "admin", template_mode: "admin", edit_enabled: "default" });
  // Only the on/off switch is published for n8n; nothing else leaves the private store.
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, "publish/office-config.json"))), { schemaVersion: 1, word: { enabled: false, edit_enabled: false }, powerpoint: { enabled: true, edit_enabled: true }, excel: { enabled: true, edit_enabled: true } });
  store.resetSettings();
  assert.deepEqual(store.settings().word, { enabled: true, template_mode: "required", edit_enabled: true });
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, "publish/office-config.json"))).word.enabled, true);
});

test("invalid environment values and settings are refused, not silently replaced", (t) => {
  for (const env of [{ GOVCHAT_OFFICE_WORD_ENABLED: "ja" }, { GOVCHAT_OFFICE_WORD_TEMPLATE_MODE: "verplicht" }, { GOVCHAT_OFFICE_FILE_TTL_HOURS: "0" }, { GOVCHAT_OFFICE_FILE_TTL_HOURS: "1e3" }]) {
    assert.throws(() => environmentDefaults(env), /GOVCHAT_OFFICE_/);
  }
  assert.deepEqual(environmentDefaults({ GOVCHAT_OFFICE_WORD_ENABLED: "", GOVCHAT_OFFICE_WORD_TEMPLATE_MODE: "" }).values.word, { enabled: true, template_mode: "optional", edit_enabled: true });
  const { store } = setup(t);
  for (const input of [{ word: { enabled: "true" } }, { word: { template_mode: "soms" } }, { file_ttl_hours: 100000 }, { visio: {} }, { word: { other: 1 } }, []]) {
    assert.throws(() => store.saveSettings(input), OfficeError);
  }
});

test("optional: no template gives the neutral layout, a default template applies unless the user wants none", async (t) => {
  const { tool, store, addTemplate } = setup(t);
  assert.equal((await tool("word", USER, create())).file.template, null);
  const memo = await addTemplate("Memo");
  await addTemplate("Brief");
  assert.equal((await tool("word", USER, create())).file.template, null);
  store.updateTemplate(memo.id, { is_default: true });
  assert.equal((await tool("word", USER, create())).file.template, "Memo");
  assert.equal((await tool("word", USER, create({ template: "geen" }))).file.template, null);
  assert.equal((await tool("word", USER, create({ template: "brief" }))).file.template, "Brief");
  assert.equal((await tool("word", USER, create({ template: memo.id }))).file.template, "Memo");
  await rejects(tool("word", USER, create({ template: "Bestaat niet" })), "TEMPLATE_NOT_FOUND");
});

test("required: never a document without a template", async (t) => {
  const { tool, store, addTemplate } = setup(t, { GOVCHAT_OFFICE_WORD_TEMPLATE_MODE: "required" });
  await rejects(tool("word", USER, create()), "TEMPLATE_REQUIRED_UNAVAILABLE");
  const memo = await addTemplate("Memo");
  // The only template is used automatically.
  assert.equal((await tool("word", USER, create())).file.template, "Memo");
  await rejects(tool("word", USER, create({ template: "geen" })), "TEMPLATE_REQUIRED");
  const brief = await addTemplate("Brief");
  // With several templates and no default the assistant has to choose, and gets the options.
  await assert.rejects(tool("word", USER, create()), (error) => error.code === "TEMPLATE_REQUIRED" && error.details.templates.length === 2);
  store.updateTemplate(brief.id, { is_default: true });
  assert.equal((await tool("word", USER, create())).file.template, "Brief");
  // A disabled template is not available, and cannot stay the default.
  store.updateTemplate(brief.id, { enabled: false });
  store.updateTemplate(memo.id, { enabled: false });
  await rejects(tool("word", USER, create({ template: "Memo" })), "TEMPLATE_NOT_FOUND");
  await rejects(tool("word", USER, create()), "TEMPLATE_REQUIRED_UNAVAILABLE");
  assert.equal(store.listTemplates().some((template) => template.is_default), false);
});

test("the templates action tells the assistant the rule and the fields, without private details", async (t) => {
  const { tool, store, addTemplate } = setup(t, { GOVCHAT_OFFICE_WORD_TEMPLATE_MODE: "required" });
  const memo = await addTemplate("Memo");
  store.updateTemplate(memo.id, { description: "Voor memo's", is_default: true });
  const hidden = await addTemplate("Concept");
  store.updateTemplate(hidden.id, { enabled: false });
  const result = await tool("word", USER, { action: "templates" });
  assert.equal(result.template_rule, "required");
  assert.deepEqual(result.templates, [{ id: memo.id, name: "Memo", description: "Voor memo's", default: true, fields: ["afdeling"] }]);
});

test("template fields come from the request, unknown ones are ignored and reported", async (t) => {
  const { tool, store, addTemplate } = setup(t);
  await addTemplate("Memo");
  const result = await tool("word", USER, create({ template: "Memo", fields: { afdeling: "Ruimte", geheim: "x" } }));
  assert.deepEqual(result.ignored_fields, ["geheim"]);
  const file = store.readFile(USER, result.file.download_url.split("/").at(-2));
  assert.match(fixture.documentText(file.buffer).body, /Ruimte/);
});

test("a generated file belongs to one user and expires", async (t) => {
  const { tool, store, clock } = setup(t, { GOVCHAT_OFFICE_FILE_TTL_HOURS: "2" });
  const result = await tool("word", USER, create({ filename: "../Mijn memo.docx" }));
  assert.equal(result.file.name, "Mijn-memo.docx");
  assert.match(result.file.download_url, /^\/govchat-api\/office\/files\/[a-f0-9]{32}\/Mijn-memo\.docx$/);
  assert.equal(result.file.markdown_link, `[Mijn-memo.docx](${result.file.download_url})`);
  assert.equal(result.file.expires_at, "2026-12-15T12:00:00.000Z");
  const id = result.file.download_url.split("/").at(-2);
  assert.equal(store.readFile(USER, id).meta.filename, "Mijn-memo.docx");
  assert.equal(store.readFile(OTHER, id), null);
  assert.equal(store.readFile(USER, "../" + id), null);
  assert.equal(store.readFile("../" + USER, id), null);
  clock.now += 2 * 3600_000;
  assert.equal(store.readFile(USER, id), null);
  assert.equal(store.cleanupFiles(), 1);
});

test("input is validated and the tool can be switched off", async (t) => {
  const { tool, store } = setup(t);
  await rejects(tool("word", USER, { action: "create", markdown: "x" }), "INVALID_INPUT");
  await rejects(tool("word", USER, create({ title: "   " })), "INVALID_INPUT");
  await rejects(tool("word", USER, create({ markdown: "x".repeat(200001) })), "INVALID_INPUT");
  await rejects(tool("word", USER, create({ userId: OTHER })), "INVALID_INPUT");
  await rejects(tool("word", USER, { action: "delete" }), "INVALID_INPUT");
  await rejects(tool("word", USER, "tekst"), "INVALID_INPUT");
  await rejects(tool("visio", USER, create()), "UNKNOWN_TOOL");
  await rejects(tool("word", "x", create()), "USER_REQUIRED");
  store.saveSettings({ word: { enabled: false } });
  await rejects(tool("word", USER, create()), "TOOL_DISABLED");
  await rejects(tool("word", USER, { action: "templates" }), "TOOL_DISABLED");
});

test("a user cannot fill the disk: hourly limit and a cap on stored files", async (t) => {
  const { tool, root, clock } = setup(t);
  for (let i = 0; i < CREATES_PER_HOUR; i++) await tool("word", USER, create());
  await rejects(tool("word", USER, create()), "RATE_LIMITED");
  await tool("word", OTHER, create());
  clock.now += 3600_001;
  for (let i = 0; i < CREATES_PER_HOUR; i++) await tool("word", USER, create());
  const stored = fs.readdirSync(path.join(root, "data/office-files", USER)).filter((name) => name.endsWith(".bin"));
  assert.equal(stored.length, MAX_FILES_PER_USER);
});

test("chooseTemplate treats template names case-insensitively and ids exactly", () => {
  const templates = [{ id: "a".repeat(32), name: "Memo", enabled: true, is_default: false, description: "", fields: [] }];
  assert.equal(chooseTemplate("MEMO", "optional", templates).name, "Memo");
  assert.equal(chooseTemplate("", "optional", templates), null);
  assert.equal(chooseTemplate("zonder", "optional", templates), null);
});
