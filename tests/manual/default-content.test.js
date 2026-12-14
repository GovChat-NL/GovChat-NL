"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const m = require("../../services/admin-overlay/admin/lib/manual-model");
const { createManualStore } = require("../../services/admin-overlay/admin/lib/manual-store");
const { run } = require("../../scripts/govchat-manual");
const defaults = require("../../services/admin-overlay/admin/defaults/manual.json");
const source = require("../../docs/manual-content.json");
const context = { capabilities: m.CAPABILITIES, rights: m.RIGHTS };
function setup(t, extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "manual-content-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const options = { dataDir: path.join(root, "private"), publishDir: path.join(root, "public"), ...extra };
  return { options, store: createManualStore(options) };
}
function doc(organization = {}, extra = {}) {
  return m.compile(m.resolve({ enabled: true, organization }), { ...context, ...extra });
}
test("chapter source matches both bundled defaults and never hard-codes the deployment brand", () => {
  assert.deepEqual(defaults.sections, source);
  assert.deepEqual(defaults, require("../../overlay/defaults/manual.json"));
  assert.doesNotMatch(JSON.stringify(source), /GovChat(?:-NL)?|Doel: …/);
  assert.deepEqual(defaults.errorCategories, require("../../docs/manual-error-inventory.json").catalog.map(c => ({ ...c, parentId: "problemen" })));
});
test("central library guidance survives the reviewed-source migration with independent availability and full-read limits", () => {
  const tools = source.find(section => section.id === "apps-tools");
  const items = tools.items.filter(item => item.id === "tools-document-library");
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].requires, ["document_library"]);
  for (const pattern of [/read_full/, /FULL_DOCUMENT_TOO_LARGE/, /geen pagina/, /brondata/]) {
    assert.match(items[0].content, pattern);
  }
  assert.ok(tools.items.some(item => item.id === "tools-aanroepen"));
});
test("tool calling explains execution, input, cards, evidence, recovery and app differences", () => {
  const d = doc({ appName: "LAICA" });
  const p = d.passages.find(p => p.id === "tools-aanroepen");
  for (const pattern of [/invoer/, /meerdere toolaanroepen/, /toolkaart/, /geen bewijs/, /bronlinks/, /stopknop/, /opnieuw/]) assert.match(p.text, pattern);
  assert.match(d.passages.find(p => p.id === "apps-tools").text, /afzonderlijke app/);
  assert.match(d.passages.find(p => p.id === "probleem-tools").text, /dubbel werk/);
  assert.doesNotMatch(d.passages.find(p => p.id === "apps-tools").text, /toont beschikbaar, uitgeschakeld/);
  for (const p of d.passages) {
    assert.doesNotMatch(p.html + p.title, /\{\{[A-Z_]+\}\}|GovChat/);
    assert.ok(p.text.length > 40, p.id);
  }
});
test("new tool guidance respects chat rights and chapter hiding for browser and agent", () => {
  for (const audience of ["browser", "agent"]) {
    const noChat = doc({}, { capabilities: [], rights: [], audience });
    assert.ok(!noChat.passages.some(p => p.id === "tools-aanroepen" || p.id === "probleem-tools"));
    const hidden = m.compile(m.resolve({ enabled: true, visibility: { chapters: { "apps-tools": false } } }), { ...context, audience });
    assert.ok(!hidden.passages.some(p => p.id === "tools-aanroepen"));
    assert.ok(!hidden.passages.some(p => p.html.includes("manual=tools-aanroepen")));
  }
});
test("unset contacts and links omit whole rows and leave useful fallback guidance", () => {
  const d = doc();
  const contacts = d.passages.find(p => p.id === "organisatie-contacten");
  const learning = d.passages.find(p => p.id === "organisatie-leren");
  assert.doesNotMatch(contacts.html, /<a|Helpdesk:|Privacyvragen:/);
  assert.doesNotMatch(learning.html, /<a|Cursus:|Beleidsinformatie:|Incidentroute:/);
  assert.match(contacts.text, /helpdesk of het intranet/);
  assert.match(learning.text, /Ontbreekt een link/);
  const partial = doc({ helpdeskEmail: "support@example.org", policyUrl: "https://example.org/policy?a=1&b=2" });
  assert.match(partial.passages.find(p => p.id === contacts.id).html, /mailto:support@example.org/);
  assert.doesNotMatch(partial.passages.find(p => p.id === contacts.id).text, /AI-vragen en feedback:/);
  assert.match(partial.passages.find(p => p.id === learning.id).html, /policy\?a=1&amp;b=2/);
});
test("optional-link handling preserves configured legacy links, rejects unknown placeholders and escapes values", () => {
  const v = m.resolve({ enabled: true, organization: { appName: '<img src=x onerror="bad()">', helpdeskEmail: "help@example.org" } });
  v.sections[0].content = '<p>Help: <a href="mailto:{{SUPPORT_EMAIL}}">{{SUPPORT_EMAIL}}</a>. Privacy: <a href="mailto:{{PRIVACY_EMAIL}}">{{PRIVACY_EMAIL}}</a>.</p><p>{{APP_NAME}}</p>';
  const p = m.compile(v).passages[0];
  assert.match(p.html, /mailto:help@example.org/); assert.match(p.text, /Privacy: Niet ingesteld/);
  assert.doesNotMatch(p.html, /<img|href="mailto:"/); assert.match(p.html, /&lt;img/);
  v.sections[0].content = '<p>Privacy: <a href="mailto:{{PRIVACY_EMAIL}}">{{UNKNOWN}}</a></p>';
  assert.throws(() => m.validate(v), /Onbekende placeholder UNKNOWN/);
});
test("deployment branding applies across previews, browser/agent reads, imports, restarts and rollbacks", t => {
  const { store, options } = setup(t);
  store.init(); store.save({ enabled: true, organization: { appName: "Old brand" } }, store.adminState());
  store.publish(store.adminState());
  const revision = store.metadata().revision;
  const before = fs.readFileSync(path.join(store.directory, "state.json"), "utf8");
  const branded = createManualStore({ ...options, appTitle: "LAICA" });
  branded.init();
  assert.equal(branded.adminState().model.organization.appName, "LAICA");
  assert.equal(branded.adminState().sources["organization.appName"], "environment");
  assert.equal(branded.preview({ enabled: true, profile: "limburg", organization: { appName: "Override" } }).title, "Handleiding LAICA");
  for (const agent of [false, true]) {
    const d = branded.document({ ...context, agent });
    assert.equal(d.title, "Handleiding LAICA"); assert.equal(d.revision, revision);
    assert.match(d.passages.find(p => p.id === "sec1").text, /LAICA/);
  }
  assert.equal(fs.readFileSync(path.join(store.directory, "state.json"), "utf8"), before);
  branded.save({ enabled: true, organization: { appName: "Imported" } }, branded.adminState(), "script-import");
  branded.publish(branded.adminState());
  branded.publish(branded.adminState(), revision);
  assert.equal(branded.document(context).title, "Handleiding LAICA");
  assert.equal(createManualStore({ ...options, appTitle: "Next brand" }).document(context).title, "Handleiding Next brand");
});
test("file management uses deployment branding; absent branding retains explicit manual values", t => {
  const { store, options } = setup(t);
  store.init(); store.save({ organization: { appName: "" } }, store.adminState());
  assert.equal(store.adminState().model.organization.appName, "");
  const state = run(["state"], { DATA_DIR: options.dataDir, PUBLISH_DIR: options.publishDir, APP_TITLE: "LAICA" });
  assert.equal(state.model.organization.appName, "LAICA");
  assert.equal(state.sources["organization.appName"], "environment");
});
test("compose and server pass the same deployment application title to the manual store", () => {
  const root = path.resolve(__dirname, "../..");
  const compose = fs.readFileSync(path.join(root, "docker-compose.yml"), "utf8");
  assert.match(compose.slice(compose.indexOf("  govchat-overlay-admin:")), /- APP_TITLE=\$\{APP_TITLE:-GovChat-NL\}/);
  assert.match(fs.readFileSync(path.join(root, "services/admin-overlay/admin/server.js"), "utf8"), /appTitle: process\.env\.APP_TITLE/);
});
