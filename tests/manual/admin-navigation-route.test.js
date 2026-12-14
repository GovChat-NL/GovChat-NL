"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { startFixture } = require("./admin-navigation-fixture.cjs");

test("real admin routes preserve authentication, navigation and assets through a stripping proxy", async t => {
  const fixture = await startFixture();
  t.after(fixture.close);
  for (const base of fixture.bases) {
    for (const route of ["/", "/dashboard", "/ingest-history", "/api/ingest-history", "/help-editor-assets/editor.js"]) {
      const response = await fetch(base + route, { redirect: "manual" });
      assert.equal(response.status, 302);
      assert.equal(new URL(response.headers.get("location"), base + route).href, base + "/login");
    }
    const wrong = await fetch(base + "/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "invalid-fixture-password" }), redirect: "manual" });
    assert.equal(wrong.status, 200); assert.equal(wrong.headers.get("set-cookie"), null);
    const login = await fetch(base + "/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: fixture.password }), redirect: "manual" });
    assert.equal(login.status, 302);
    assert.equal(new URL(login.headers.get("location"), base + "/login").href, base + "/dashboard");
    const setCookie = login.headers.get("set-cookie");
    assert.match(setCookie, /HttpOnly/); assert.match(setCookie, /SameSite=Strict/); assert.match(setCookie, /Max-Age=/);
    const headers = { cookie: setCookie.split(";")[0] };
    for (const route of ["/dashboard", "/help-editor", "/apps-editor", "/crawler-editor", "/orchestrator-editor", "/beleidskompas-editor", "/ingest-history"]) {
      const page = await fetch(base + route, { headers });
      assert.equal(page.status, 200); assert.match(page.headers.get("cache-control"), /no-store/);
      const html = await page.text();
      for (const match of html.matchAll(/\b(?:href|action|src)="([^"#]+)"/g)) {
        if (/^(?:https?:|data:|\/\/)/.test(match[1])) continue;
        assert(new URL(match[1], base + route).href.startsWith(base + "/"));
      }
      const trailing = await fetch(base + route + "/", { headers, redirect: "manual" });
      assert.equal(trailing.status, 302);
      assert.equal(new URL(trailing.headers.get("location"), base + route + "/").href, base + route);
    }
    for (const asset of ["editor.js", "editor.css"]) {
      const response = await fetch(base + "/help-editor-assets/" + asset, { headers });
      assert.equal(response.status, 200); assert.match(response.headers.get("cache-control"), /no-store/);
    }
    const history = await fetch(base + "/api/ingest-history", { headers });
    assert.equal(history.status, 200); assert.equal((await history.json()).jobs.length, 2);
    assert.equal((await fetch(base + "/api/admin/manual")).status, 401);
    const crossSite = await fetch(base + "/api/admin/manual/preview", { method: "POST", headers: { ...headers, "content-type": "application/json", origin: "https://example.invalid", "sec-fetch-site": "cross-site" }, body: "{}" });
    assert.equal(crossSite.status, 403);
    const logout = await fetch(base + "/logout", { headers, redirect: "manual" });
    assert.equal(new URL(logout.headers.get("location"), base + "/logout").href, base + "/login");
    assert.equal((await fetch(base + "/api/ingest-history", { headers, redirect: "manual" })).status, 302);
  }
});
