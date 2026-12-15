"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { NAV_MARKER, NAV_GROUPS, renderAdminNav, applyAdminShell, registerAdminAssetRoutes } = require("../../services/admin-overlay/admin/lib/admin-shell");

const views = path.resolve(__dirname, "../../services/admin-overlay/admin/views");
const pages = fs.readdirSync(views).filter(name => name.endsWith(".html") && name !== "login.html");
const navPages = NAV_GROUPS.flatMap(group => group.items.map(item => item.page));

test("every admin page uses the shared stylesheet and exactly one navigation marker", () => {
  assert.ok(pages.length >= 11);
  for (const name of [...pages, "login.html"]) {
    const html = fs.readFileSync(path.join(views, name), "utf8");
    assert.match(html, /<link rel="stylesheet" href="admin-assets\/admin\.css">/, name);
    assert.doesNotMatch(html, /class="navbar"|class="breadcrumb"/, name);
    assert.equal(html.split(NAV_MARKER).length - 1, name === "login.html" ? 0 : 1, name);
  }
});

test("the navigation lists every page once, marks the current one and stays relative", () => {
  assert.deepEqual([...navPages].sort(), pages.map(name => name.replace(/\.html$/, "")).sort());
  for (const page of navPages) {
    const html = renderAdminNav(page + ".html");
    assert.equal(html.match(/aria-current="page"/g).length, 1, page);
    assert.match(html, new RegExp(`<a href="${page}" aria-current="page">`));
    for (const other of navPages) assert.equal(html.split(`href="${other}"`).length - 1, other === "dashboard" ? 2 : 1, other);
    assert.match(html, /href="logout"/);
    assert.doesNotMatch(html, /\b(?:href|src)=["']\/|<script|\son[a-z]+=|style=/);
  }
  assert.doesNotMatch(renderAdminNav("onbekend.html"), /aria-current/);
});

test("rendering replaces only the marker and leaves pages without one untouched", () => {
  assert.equal(applyAdminShell("<p>geen markering</p>", "dashboard.html"), "<p>geen markering</p>");
  const html = applyAdminShell(`<body>${NAV_MARKER}<main>$& $1</main></body>`, "apps-editor.html");
  assert.ok(html.startsWith('<body><a class="admin-skip" href="#inhoud">'));
  assert.ok(html.endsWith("<main>$& $1</main></body>"));
  for (const name of pages) assert.match(fs.readFileSync(path.join(views, name), "utf8"), /id="inhoud"/, name);
});

test("only the fixed stylesheet is served as a panel asset", () => {
  const routes = new Map();
  registerAdminAssetRoutes({ get: (route, handler) => routes.set(route, handler) }, { directory: path.join(views, "admin-assets") });
  const handler = routes.get("/admin-assets/:asset");
  const call = asset => {
    const result = { headers: {} };
    const res = { set: (key, value) => { result.headers[key] = value; return res; }, type: value => { result.type = value; return res; },
      sendFile: file => { result.file = file; }, sendStatus: status => { result.status = status; } };
    handler({ params: { asset } }, res);
    return result;
  };
  const ok = call("admin.css");
  assert.equal(ok.file, path.join(views, "admin-assets", "admin.css"));
  assert.equal(ok.type, "text/css; charset=utf-8");
  assert.equal(ok.headers["X-Content-Type-Options"], "nosniff");
  for (const asset of ["../dashboard.html", "admin.css.map", "..%2fserver.js", "constructor", ""]) assert.equal(call(asset).status, 404, asset);
  const css = fs.readFileSync(path.join(views, "admin-assets", "admin.css"), "utf8");
  assert.doesNotMatch(css, /url\(|@import|https?:/);
});
