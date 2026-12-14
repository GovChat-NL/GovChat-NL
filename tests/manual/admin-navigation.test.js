"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { adminRedirectPath, canonicalizeAdminPage } = require("../../services/admin-overlay/admin/lib/admin-navigation");
const views = path.resolve(__dirname, "../../services/admin-overlay/admin/views");

test("fixed admin redirects preserve direct and stripped proxy bases at every route depth", () => {
  for (const base of ["https://example.test", "https://example.test/management", "https://example.test/nested/admin"]) {
    for (const requestPath of ["/", "/login", "/login/", "/dashboard", "/api/ingest-history", "/help-editor-assets/editor.js"]) {
      for (const target of ["/login", "/dashboard"]) {
        assert.equal(new URL(adminRedirectPath(requestPath, target), base + requestPath).href, base + target);
      }
    }
  }
  for (const target of ["https://example.test", "//example.test", "/unknown", "/login?next=external"]) {
    assert.throws(() => adminRedirectPath("/login", target), TypeError);
  }
});

test("canonicalization only redirects GET requests for known trailing-slash admin pages", () => {
  for (const page of ["login", "logout", "dashboard", "help-editor", "apps-editor", "crawler-editor", "orchestrator-editor", "beleidskompas-editor", "ingest-history"]) {
    const calls = [];
    canonicalizeAdminPage({ method: "GET", path: "/" + page + "/" }, {
      set: (...args) => calls.push(args), redirect: target => calls.push(target),
    }, () => assert.fail("expected canonical redirect"));
    assert.deepEqual(calls, [["Cache-Control", "no-store"], "../" + page]);
  }
  for (const [method, requestPath] of [["POST", "/login/"], ["GET", "/dashboard"], ["GET", "/api/config/"], ["GET", "/unknown/"], ["GET", "/"]]) {
    let next = false;
    canonicalizeAdminPage({ method, path: requestPath }, {}, () => { next = true; });
    assert.equal(next, true);
  }
});

test("admin templates keep forms, navigation, API calls and downloads relative", () => {
  for (const name of fs.readdirSync(views).filter(name => name.endsWith(".html"))) {
    const html = fs.readFileSync(path.join(views, name), "utf8");
    assert.doesNotMatch(html, /\b(?:href|action|src)=["']\/(?!\/)/, name);
    assert.doesNotMatch(html, /["'`]\/api\//, name);
  }
  assert.match(fs.readFileSync(path.join(views, "login.html"), "utf8"), /action="login"/);
  assert.match(fs.readFileSync(path.join(views, "beleidskompas-editor.html"), "utf8"), /window\.open\(`api\//);
  assert.match(fs.readFileSync(path.join(views, "help-editor-assets/editor.js"), "utf8"), /new URL\("api\/admin\/manual"/);
});
