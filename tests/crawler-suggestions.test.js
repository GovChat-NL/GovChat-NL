"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const { createCrawlerSuggestionsStore, registerCrawlerSuggestionsRoutes, validateSuggestions, suggestionsFromEnv, repositoryDefaults, toSource, DEFAULTS } = require("../services/admin-overlay/admin/lib/crawler-suggestions");

// A made-up source; the shipped list is checked separately below.
const OWN = { id: "eigen-kennisbank", name: "Eigen kennisbank", start_url: "https://kennis.example.org/ai/", maintainer: "Voorbeeldgemeente", license: "Alleen intern gebruik", checked_on: "2026-12-16" };

function tempStore(env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "suggestions-"));
  return { root, store: createCrawlerSuggestionsStore({ dataDir: root, env }) };
}

test("the shipped list is valid and every source says who keeps it, how it may be reused and when that was checked", () => {
  const list = repositoryDefaults();
  assert.ok(list.length >= 1);
  const algoritmekader = list.find(item => item.id === "algoritmekader");
  assert.equal(algoritmekader.start_url, "https://algoritmes.overheid.nl/nl/algoritmekader");
  assert.deepEqual(algoritmekader.allowed_domains, ["algoritmes.overheid.nl"]);
  assert.deepEqual(algoritmekader.allowed_path_prefixes, ["/nl/algoritmekader"]);
  for (const item of list) {
    assert.ok(item.maintainer && item.license && item.checked_on, item.id);
    assert.ok(new URL(item.start_url).protocol === "https:", `${item.id} over https`);
    // Large sites that change slowly: at most once a day.
    assert.ok(item.interval_minutes >= 1440, `${item.id} is not crawled more than once a day`);
  }
  // Nothing in the shipped crawler configuration is switched on.
  const config = JSON.parse(fs.readFileSync(path.join(__dirname, "../services/admin-overlay/admin/defaults/crawler-config.json"), "utf8"));
  assert.equal(config.enabled, false);
  assert.deepEqual(config.sources, []);
});

test("a suggestion becomes a crawler source that stays on its own site", () => {
  const [item] = validateSuggestions([OWN]);
  assert.deepEqual(item.allowed_domains, ["kennis.example.org"], "the domain of the start address by default");
  assert.equal(item.interval_minutes, DEFAULTS.interval_minutes);
  const source = toSource(item);
  assert.equal(source.id, "voorstel-eigen-kennisbank");
  assert.equal(source.include_subdomains, false);
  assert.equal(source.enabled, true);
  assert.deepEqual(Object.keys(source).sort(), ["allowed_domains", "allowed_path_prefixes", "enabled", "id", "include_subdomains", "interval_minutes", "max_depth", "max_pages", "name", "sitemap_urls", "start_url"]);
});

test("invalid suggestions are refused with a reason", () => {
  const bad = [
    "geen lijst", [{ ...OWN, id: "Met Spaties" }], [{ ...OWN, start_url: "javascript:alert(1)" }], [{ ...OWN, start_url: "https://a:b@example.org" }],
    [{ ...OWN, maintainer: "" }], [{ ...OWN, license: "" }], [{ ...OWN, checked_on: "16-12-2026" }], [{ ...OWN, checked_on: "2026-13-45" }],
    [{ ...OWN, interval_minutes: 5 }], [{ ...OWN, allowed_path_prefixes: ["geen-slash"] }], [{ ...OWN, allowed_domains: ["niet een domein"] }],
    [{ ...OWN, extra: true }], [OWN, OWN],
  ];
  for (const value of bad) assert.throws(() => validateSuggestions(value), undefined, JSON.stringify(value).slice(0, 90));
  assert.throws(() => suggestionsFromEnv({ GOVCHAT_CRAWLER_SUGGESTIONS: "{" }), /GOVCHAT_CRAWLER_SUGGESTIONS/);
});

test("precedence: admin panel, then environment, then the shipped list; an empty list hides the block", t => {
  const env = {};
  const { root, store } = tempStore(env);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.equal(store.read().source, "default");
  assert.ok(store.read().suggestions.some(item => item.id === "algoritmekader"));
  env.GOVCHAT_CRAWLER_SUGGESTIONS = JSON.stringify([OWN]);
  assert.deepEqual(store.read().suggestions.map(item => item.id), ["eigen-kennisbank"]);
  assert.equal(store.read().source, "environment");
  env.GOVCHAT_CRAWLER_SUGGESTIONS = "[]";
  assert.deepEqual(store.read(), { suggestions: [], source: "environment" });
  assert.deepEqual(store.save([OWN]).source, "admin");
  assert.equal(fs.statSync(store.filename).mode & 0o777, 0o600);
  assert.deepEqual(store.save([]).suggestions, []);
  assert.equal(store.reset().source, "environment");
});

test("routes need an admin session and validate what is saved", async t => {
  const { root, store } = tempStore({});
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let authenticated = false;
  const app = express();
  app.use(express.json());
  registerCrawlerSuggestionsRoutes(app, { store, isAuthenticated: () => authenticated });
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/crawler/suggestions`;
  const post = body => fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  assert.equal((await fetch(base)).status, 401);
  assert.equal((await post({ suggestions: [OWN] })).status, 401);
  authenticated = true;
  const initial = await (await fetch(base)).json();
  assert.equal(initial.source, "default");
  assert.equal(initial.sources.length, initial.suggestions.length);
  assert.equal(initial.sources[0].id, `voorstel-${initial.suggestions[0].id}`);
  const refused = await post({ suggestions: [{ ...OWN, license: "" }] });
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /licentie/);
  const crossSite = await fetch(base, { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://elders.example" }, body: JSON.stringify({ suggestions: [OWN] }) });
  assert.equal(crossSite.status, 403);
  assert.equal((await fetch(base, { method: "DELETE", headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403);
  const form = await fetch(base, { method: "POST", headers: { "Content-Type": "text/plain" }, body: "suggestions" });
  assert.equal(form.status, 415);
  assert.equal((await fetch(base)).headers.get("cache-control"), "no-store");
  assert.equal((await (await post({ suggestions: [OWN] })).json()).source, "admin");
  assert.equal((await (await fetch(base, { method: "DELETE" })).json()).source, "default");
});
