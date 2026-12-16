"use strict";
// Functionaliteiten in GovChat Admin: de schakelaar, het app-menu en de API.
// Zie docs/functionaliteiten.md.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const lib = require("../../services/admin-overlay/admin/lib/functionaliteiten");

const ROOT = path.resolve(__dirname, "../..");
const MANIFESTS = lib.loadManifests(path.join(ROOT, "functionaliteiten"));
const APPS = JSON.parse(fs.readFileSync(path.join(ROOT, "overlay/defaults/apps.json"), "utf8"));

function tempStore(t, env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "functionaliteiten-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return lib.createFunctionaliteitenStore({ dataDir: root, manifests: MANIFESTS, env });
}

function blocked(store, requestPath) {
  let status = 200;
  const res = { set() {}, status(code) { status = code; return { json() {} }; } };
  let passed = false;
  lib.blockDisabledApi(store)({ path: requestPath }, res, () => { passed = true; });
  return passed ? 200 : status;
}

test("keuze: niet gezet of 'alle' is alles aan, leeg is alles uit, onbekend wordt geweigerd", () => {
  const all = MANIFESTS.map((item) => item.id);
  assert.ok(all.length >= 6);
  assert.deepEqual(lib.parseSelection(undefined, MANIFESTS), all);
  assert.deepEqual(lib.parseSelection("alle", MANIFESTS), all);
  assert.deepEqual(lib.parseSelection("", MANIFESTS), []);
  assert.deepEqual(lib.parseSelection(" vertaler , versimpelaar ", MANIFESTS), ["versimpelaar", "vertaler"]);
  assert.throws(() => lib.parseSelection("bestaat-niet", MANIFESTS), /onbekende functionaliteit/);
});

for (const manifest of MANIFESTS) {
  test(`${manifest.id}: uit betekent geen knop, geen API en geen workflow; aan laat alles staan`, (t) => {
    const others = MANIFESTS.map((item) => item.id).filter((id) => id !== manifest.id);
    const off = tempStore(t, { GOVCHAT_FUNCTIONALITEITEN: others.join(",") });
    const state = off.read();
    assert.ok(!state.aan.includes(manifest.id));
    const visible = lib.filterApps(APPS, MANIFESTS, state.aan).apps.map((app) => app.id);
    for (const app of manifest.apps) {
      assert.ok(APPS.apps.some((item) => item.id === app), `app ${app} bestaat niet in overlay/defaults/apps.json`);
      assert.ok(!visible.includes(app), `app ${app} is nog zichtbaar`);
    }
    for (const prefix of manifest.api) {
      assert.equal(blocked(off, prefix), 404);
      assert.equal(blocked(off, `${prefix}/iets`), 404);
    }
    for (const id of manifest.workflows) assert.ok(state.uitgezetteWorkflows.includes(id), `workflow ${id} staat nog aan`);

    const on = tempStore(t, {}).read();
    const all = lib.filterApps(APPS, MANIFESTS, on.aan).apps.map((app) => app.id);
    for (const app of manifest.apps) assert.ok(all.includes(app));
    for (const prefix of manifest.api) assert.equal(blocked(tempStore(t, {}), prefix), 200);
    assert.deepEqual(on.uitgezetteWorkflows, []);
  });
}

test("API: een pad dat alleen op een uitgezet pad lijkt, wordt niet geblokkeerd", (t) => {
  const store = tempStore(t, { GOVCHAT_FUNCTIONALITEITEN: "" });
  assert.equal(blocked(store, "/api/vertaler"), 404);
  assert.equal(blocked(store, "/api/vertaler-editor"), 200);
  assert.equal(blocked(store, "/api/functionaliteiten"), 200);
  assert.equal(blocked(store, "/api/beleidskompas/state"), 200);
});

test("opslag: keuze in het paneel wint, reset gaat terug naar .env, kapotte opslag zet alles uit", (t) => {
  const store = tempStore(t, { GOVCHAT_FUNCTIONALITEITEN: "vertaler" });
  assert.deepEqual(store.read().aan, ["vertaler"]);
  assert.equal(store.read().source, "environment");
  assert.deepEqual(store.save(["versimpelaar"]).aan, ["versimpelaar"]);
  assert.equal(store.read().source, "admin");
  // Een lege opgeslagen keuze is ook een keuze: alles uit.
  assert.deepEqual(store.save([]).aan, []);
  assert.equal(store.reset().source, "environment");
  store.save(["vertaler"]);
  // Alleen de eigenaar mag de keuze lezen. Daarna maken we hetzelfde bestand kapot.
  const fd = fs.openSync(store.filename, "r+");
  try {
    assert.equal(fs.fstatSync(fd).mode & 0o777, 0o600);
    fs.ftruncateSync(fd, 0);
    fs.writeSync(fd, "{kapot", 0);
  } finally { fs.closeSync(fd); }
  assert.throws(() => store.read(), /herstel of reset/);
  assert.equal(store.current(), null);
  // Liever een knop te weinig dan iets onbedoeld aan.
  for (const manifest of MANIFESTS) for (const prefix of manifest.api) assert.equal(blocked(store, prefix), 404);
});

test("opslag: een verdwenen functionaliteit valt weg, een nieuwe staat uit", (t) => {
  const store = tempStore(t);
  fs.mkdirSync(path.dirname(store.filename), { recursive: true });
  fs.writeFileSync(store.filename, JSON.stringify({ version: 1, aan: ["vertaler", "oud-ding"] }));
  assert.deepEqual(store.read().aan, ["vertaler"]);
});

test("routes: beheerderssessie om te wijzigen, intern token voor de bootstrap", async (t) => {
  const store = tempStore(t, { GOVCHAT_FUNCTIONALITEITEN: "vertaler" });
  const app = express();
  app.use("/api/functionaliteiten", express.json());
  let admin = false;
  let changes = 0;
  lib.registerFunctionaliteitenRoutes(app, {
    store, isAuthenticated: () => admin, token: "test-token",
    extractToken: (req) => (req.get("authorization") || "").replace(/^Bearer /, ""),
    onChange: () => { changes += 1; },
  });
  const server = app.listen(0); t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const runtime = () => fetch(`${base}/api/internal/functionaliteiten`, { headers: { authorization: "Bearer test-token" } });
  assert.equal((await fetch(`${base}/api/functionaliteiten`)).status, 401);
  assert.equal((await fetch(`${base}/api/internal/functionaliteiten`)).status, 401);
  const first = await (await runtime()).json();
  assert.deepEqual(first.aan, ["vertaler"]);
  assert.equal(first.source, "environment");
  assert.ok(first.uitgezetteWorkflows.includes("govchat-versimpelaar-b1-litellm"));

  admin = true;
  const listed = await (await fetch(`${base}/api/functionaliteiten`)).json();
  assert.equal(listed.functionaliteiten.length, MANIFESTS.length);
  const post = (body, headers = {}) => fetch(`${base}/api/functionaliteiten`, { method: "POST",
    headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  assert.equal((await post({ aan: ["vertaler"] }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await post({ aan: ["bestaat-niet"] })).status, 400);
  assert.equal((await post({ aan: "vertaler" })).status, 400);
  const saved = await (await post({ aan: ["versimpelaar"] })).json();
  assert.deepEqual(saved.aan, ["versimpelaar"]);
  assert.equal(saved.source, "admin");
  assert.equal(changes, 1);
  assert.equal((await (await runtime()).json()).source, "admin");
  const reset = await (await fetch(`${base}/api/functionaliteiten`, { method: "DELETE" })).json();
  assert.equal(reset.source, "environment");
  assert.equal(changes, 2);
});

test("zonder map met functionaliteiten verandert er niets", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "functionaliteiten-leeg-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const manifests = lib.loadManifests(path.join(root, "bestaat-niet"));
  assert.deepEqual(manifests, []);
  const store = lib.createFunctionaliteitenStore({ dataDir: root, manifests, env: { GOVCHAT_FUNCTIONALITEITEN: "" } });
  assert.equal(blocked(store, "/api/vertaler"), 200);
  assert.deepEqual(lib.filterApps(APPS, manifests, []), APPS);
});

function writeManifests(t, items) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "functionaliteiten-vereist-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const item of items) {
    fs.mkdirSync(path.join(root, item.id));
    fs.writeFileSync(path.join(root, item.id, lib.MANIFEST), JSON.stringify({
      contract: lib.CONTRACT, naam: item.id, beschrijving: "Verzonnen testpakket.", versie: "1.0.0",
      kern: ">=2027.1.0", standaard: "uit", ...item,
    }));
  }
  return root;
}

test("vereist: een functionaliteit gaat alleen aan samen met wat ze nodig heeft", (t) => {
  const manifests = lib.loadManifests(writeManifests(t, [
    { id: "basis", versie: "1.2.0" },
    { id: "bovenop", vereist: { basis: ">=1.0.0 <2.0.0" } },
  ]));
  assert.deepEqual(lib.parseSelection("basis,bovenop", manifests), ["basis", "bovenop"]);
  assert.deepEqual(lib.parseSelection("basis", manifests), ["basis"]);
  assert.throws(() => lib.parseSelection("bovenop", manifests), /bovenop kan alleen aan als ook basis aan staat/);
});

test("vereist: ontbrekend pakket, verkeerde versie en een kring worden geweigerd", (t) => {
  assert.throws(() => lib.loadManifests(writeManifests(t, [{ id: "bovenop", vereist: { basis: ">=1.0.0" } }])), /bestaat niet/);
  assert.throws(() => lib.loadManifests(writeManifests(t, [
    { id: "basis", versie: "2.0.0" }, { id: "bovenop", vereist: { basis: ">=1.0.0 <2.0.0" } },
  ])), /heeft versie 2\.0\.0/);
  assert.throws(() => lib.loadManifests(writeManifests(t, [
    { id: "een", vereist: { twee: ">=1.0.0" } }, { id: "twee", vereist: { een: ">=1.0.0" } },
  ])), /kring/);
  assert.throws(() => lib.loadManifests(writeManifests(t, [{ id: "basis", vereist: { basis: ">=1.0.0" } }])), /vereist moet/);
  assert.throws(() => lib.loadManifests(writeManifests(t, [{ id: "basis", vereist: { andere: "^1.0.0" } }])), /vereist moet/);
});

test("contract: een manifest met een andere contractversie wordt geweigerd", (t) => {
  assert.throws(() => lib.loadManifests(writeManifests(t, [{ id: "basis", contract: 2 }])), /contract moet 1 zijn/);
});

test("versiebereik: eenvoudige vergelijkingen", () => {
  assert.ok(lib.satisfies("1.4.0", ">=1.0.0 <2.0.0"));
  assert.ok(!lib.satisfies("2.0.0", ">=1.0.0 <2.0.0"));
  assert.ok(lib.satisfies("1.0.0", "1.0.0"));
  assert.ok(!lib.satisfies("1.10.0", "<1.9.0"));
});
