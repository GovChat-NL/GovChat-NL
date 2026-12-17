"use strict";
// Admin settings for shared links: store, routes and the image renderer.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const { createLinkPreviewStore, validateMetadata, PUBLIC_FILENAME, PUBLIC_IMAGE } = require("../../services/admin-overlay/admin/lib/link-preview");
const { registerLinkPreviewRoutes, createImageRenderer } = require("../../services/admin-overlay/admin/lib/link-preview-routes");

const root = path.resolve(__dirname, "../..");
const PNG = Buffer.from("89504e470d0a1a0a", "hex");

function dirs(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-link-admin-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return { dataDir: path.join(base, "data"), publishDir: path.join(base, "publish") };
}

const settings = { description: "Assistent van de provincie", image: "generated", imageURL: "", color: "#00695c" };

test("store: env first, admin override published with image, reset removes everything", async t => {
  const { dataDir, publishDir } = dirs(t);
  const rendered = [];
  const store = createLinkPreviewStore({ dataDir, publishDir, env: { APP_DESCRIPTION: "Uit env", APP_PREVIEW_COLOR: "#112233" },
    renderImage: async value => { rendered.push(value); return PNG; } });
  assert.deepEqual(store.read(), { description: "Uit env", image: "generated", imageURL: "", color: "#112233", source: "environment" });
  assert.equal(fs.existsSync(path.join(publishDir, PUBLIC_FILENAME)), false);

  assert.deepEqual(await store.save(settings), { ...settings, source: "admin" });
  assert.deepEqual(rendered, [settings]);
  const published = validateMetadata(JSON.parse(fs.readFileSync(path.join(publishDir, PUBLIC_FILENAME), "utf8")));
  assert.equal(published.description, settings.description);
  assert.match(published.imageHash, /^[0-9a-f]{64}$/);
  assert.deepEqual(fs.readFileSync(path.join(publishDir, PUBLIC_IMAGE)), PNG);
  assert.equal(fs.statSync(store.filename).mode & 0o777, 0o600);

  await store.save({ ...settings, image: "url", imageURL: "https://cdn.example.org/a.png" });
  assert.equal(fs.existsSync(path.join(publishDir, PUBLIC_IMAGE)), false);
  assert.equal(rendered.length, 1);

  assert.equal(store.reset().source, "environment");
  for (const file of [store.filename, path.join(publishDir, PUBLIC_FILENAME), path.join(publishDir, PUBLIC_IMAGE)]) {
    assert.equal(fs.existsSync(file), false);
  }
});

test("store: invalid input, symlinks and a public private directory are refused", async t => {
  const { dataDir, publishDir } = dirs(t);
  assert.throws(() => createLinkPreviewStore({ dataDir: publishDir, publishDir: path.join(publishDir, "private"), renderImage: async () => PNG }), /publiek/);
  const store = createLinkPreviewStore({ dataDir, publishDir, env: {}, renderImage: async () => PNG });
  await assert.rejects(store.save({ ...settings, description: "<script>" }), /punthaken/);
  fs.mkdirSync(publishDir, { recursive: true });
  fs.symlinkSync("/etc/hostname", path.join(publishDir, PUBLIC_FILENAME));
  assert.throws(() => store.read(), /symlink/);
});

async function server(t, { authenticated = true, renderer } = {}) {
  const { dataDir, publishDir } = dirs(t);
  const app = express();
  app.use("/api/link-preview", express.json({ limit: "4kb", strict: true }));
  const env = { APP_TITLE: "Mijn GovChat" };
  renderer = renderer || { render: async () => PNG, defaultColor: async () => "#154273", host: () => "chat.example.org" };
  registerLinkPreviewRoutes(app, {
    store: createLinkPreviewStore({ dataDir, publishDir, env, renderImage: value => renderer.render(value) }),
    renderer, isAuthenticated: () => authenticated, env,
  });
  const listener = app.listen(0, "127.0.0.1");
  t.after(() => new Promise(resolve => listener.close(resolve)));
  await new Promise(resolve => listener.once("listening", resolve));
  const base = `http://127.0.0.1:${listener.address().port}`;
  return (route, { method = "GET", body, headers = {} } = {}) => fetch(base + route, {
    method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined,
  });
}

test("routes: read, save, preview image and reset for a signed-in beheerder", async t => {
  const call = await server(t);
  const initial = await (await call("/api/link-preview")).json();
  assert.equal(initial.source, "environment");
  assert.equal(initial.appName, "Mijn GovChat");
  assert.equal(initial.defaultDescription, "Mijn GovChat — AI-chatassistent");
  assert.equal(initial.host, "chat.example.org");
  const saved = await call("/api/link-preview", { method: "POST", body: settings });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).source, "admin");
  const preview = await call("/api/link-preview/image", { method: "POST", body: { ...settings, color: "#ffffff" } });
  assert.equal(preview.headers.get("content-type"), "image/png");
  assert.equal(preview.headers.get("cache-control"), "no-store");
  const reset = await call("/api/link-preview", { method: "DELETE" });
  assert.equal((await reset.json()).source, "environment");
});

test("routes: refuse without a session, cross-site, non-JSON and invalid settings", async t => {
  const anonymous = await server(t, { authenticated: false });
  assert.equal((await anonymous("/api/link-preview")).status, 401);
  const call = await server(t);
  assert.equal((await call("/api/link-preview", { method: "POST", body: settings, headers: { Origin: "https://evil.example" } })).status, 403);
  assert.equal((await call("/api/link-preview", { method: "POST", body: settings, headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403);
  assert.equal((await call("/api/link-preview", { method: "POST", headers: { "Content-Type": "text/plain" }, body: undefined })).status, 415);
  const invalid = await call("/api/link-preview", { method: "POST", body: { ...settings, description: "a\nb" } });
  assert.equal(invalid.status, 400);
  assert.match((await invalid.json()).error, /regeleinden/);
  const failing = await server(t, { renderer: { render: async () => { throw new Error("stuk"); }, defaultColor: async () => "#154273", host: () => "" } });
  const failed = await failing("/api/link-preview", { method: "POST", body: settings });
  assert.equal(failed.status, 503);
  assert.doesNotMatch(JSON.stringify(await failed.json()), /stuk/);
});

test("renderer: logo and theme colour come from the running chat", async t => {
  const requested = [];
  const fetchImpl = async url => {
    requested.push(url);
    if (url.endsWith("/assets/logo.svg")) return new Response(fs.readFileSync(path.join(root, "branding/logo.svg")));
    if (url.endsWith("/manifest.webmanifest")) return new Response(JSON.stringify({ theme_color: "#AA0000" }));
    return new Response("", { status: 404 });
  };
  const fakeSharp = () => { throw new Error("not used"); };
  const renderer = createImageRenderer({ env: { BRANDING_MODE: "custom", PUBLIC_BASE_URL: "https://chat.example.org/" }, librechatURL: "http://librechat:3080", fetchImpl, sharp: fakeSharp });
  assert.equal(await renderer.defaultColor(), "#aa0000");
  assert.equal(renderer.host(), "chat.example.org");
  assert.equal(await createImageRenderer({ env: { APP_PREVIEW_COLOR: "#123456", BRANDING_MODE: "custom" }, librechatURL: "http://librechat:3080", fetchImpl, sharp: fakeSharp }).defaultColor(), "#123456");
  assert.equal(await createImageRenderer({ env: { BRANDING_MODE: "govchat" }, librechatURL: "http://librechat:3080", fetchImpl, sharp: fakeSharp }).defaultColor(), "#154273");
  const real = createImageRenderer({ env: { APP_TITLE: "Mijn GovChat", PUBLIC_BASE_URL: "https://chat.example.org" }, librechatURL: "http://librechat:3080", fetchImpl });
  const png = await real.render(settings);
  const sharp = require("sharp");
  assert.equal((await sharp(png).metadata()).width, 1200);
  assert.ok(requested.some(url => url === "http://librechat:3080/assets/logo.svg"));
});
