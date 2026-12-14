"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), Module = require("node:module");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { EventEmitter } = require("node:events");
const { createAuthority } = require("../../scripts/manual-request-authority");
const { installLifecycle } = require("../../scripts/librechat-manual-lifecycle");
const preload = require("../../scripts/librechat-manual-context-preload");
const request = (id = "alice") => Object.assign(new EventEmitter(), {
  originalUrl: "/api/agents/chat/govchat-orchestrator", user: { id },
  headers: { authorization: "Bearer " + id, "user-agent": "Original-client/1" },
  res: Object.assign(new EventEmitter(), { statusCode: 200 }),
});
function fixture(t, options = {}) {
  const original = Module._load;
  t.after(() => { Module._load = original; });
  const authority = createAuthority({ token: "synthetic-service", context: { user: async req => ({ userId: req.get("authorization").slice(7), capabilities: ["chat"], rights: [] }) }, ...options });
  const lifecycle = installLifecycle(authority);
  const makeJob = (streamId, userId, createdAt = 1) => ({ streamId, createdAt, status: "running", metadata: { userId }, emitter: new EventEmitter(), abortController: new AbortController() });
  const manager = { createJob: async (streamId, userId, createdAt) => makeJob(streamId, userId, createdAt), terminalClaimRuntimes: new WeakMap(), finishTerminalJob: async () => true,
    runtimeState: new Map(), eventTransport: { onAllSubscribersLeft: () => {} }, registerAllSubscribersLeft: () => {} };
  lifecycle.wrapManager(manager);
  const admit = async (req = request(), streamId = "stream", createdAt = 1) => {
    const proof = { ...await authority.issue(req), binding: "b".repeat(43) };
    const job = await lifecycle.run(req, () => manager.createJob(streamId, req.user.id, createdAt));
    assert.deepEqual(await authority.operate("bind", proof, "Bearer synthetic-service"), { ok: true });
    return { req, job, proof };
  };
  const resolve = proof => authority.operate("resolve", proof, "Bearer synthetic-service");
  return { authority, lifecycle, manager, admit, resolve };
}
test("launcher process guard accepts only the exact native API entrypoint and production install is inert elsewhere", () => {
  for (const entry of [undefined, "npm", "/usr/local/lib/node_modules/npm/bin/npm-cli.js", "/app/node_modules/cross-env/src/bin/cross-env.js", "/other/api/server/index.js", "/app/api/server/index.js.extra"]) assert.equal(preload.isApiProcess(entry), false);
  assert.equal(preload.isApiProcess("/app/api/server/index.js"), true);
  assert.equal(preload.install({ token: "synthetic-service" }), null);
});
test("resumable POST acknowledgement retains proof but the exact owned terminal claim revokes it", async t => {
  const { manager, admit, resolve } = fixture(t);
  const { req, job, proof } = await admit();
  req.res.emit("close"); assert.equal((await resolve(proof)).ok, true);
  const stale = { streamId: job.streamId, createdAt: job.createdAt + 1 }; manager.terminalClaimRuntimes.set(stale, {});
  await manager.finishTerminalJob(stale); assert.equal((await resolve(proof)).ok, true);
  await manager.finishTerminalJob({ streamId: job.streamId, createdAt: job.createdAt }); assert.equal((await resolve(proof)).ok, true);
  const owned = { streamId: job.streamId, createdAt: job.createdAt }; manager.terminalClaimRuntimes.set(owned, {});
  await manager.finishTerminalJob(owned); assert.equal(await resolve(proof), null);
});
test("last stream subscriber disconnect, provider abort, incoming abort and failed acknowledgement all revoke", async t => {
  const { admit, resolve } = fixture(t);
  for (const event of ["subscriber", "provider", "incoming", "failed"]) {
    const { req, job, proof } = await admit(request(), event);
    if (event === "subscriber") job.emitter.emit("allSubscribersLeft");
    if (event === "provider") job.abortController.abort();
    if (event === "incoming") { req.aborted = true; req.emit("aborted"); }
    if (event === "failed") { req.res.statusCode = 409; req.res.emit("close"); }
    assert.equal(await resolve(proof), null);
  }
});
test("startup/duplicate admission without an owned job closes; incompatible or foreign jobs fail closed", async t => {
  const { authority, lifecycle, resolve } = fixture(t);
  const req = request(), proof = { ...await authority.issue(req), binding: "b".repeat(43) };
  await authority.operate("bind", proof, "Bearer synthetic-service"); req.res.emit("close"); assert.equal(await resolve(proof), null);
  for (const job of [{}, { streamId: "foreign", createdAt: 1, status: "running", metadata: { userId: "bob" }, emitter: new EventEmitter(), abortController: new AbortController() }]) {
    const req = request(), proof = { ...await authority.issue(req), binding: "b".repeat(43) };
    assert.throws(() => lifecycle.attach(req, job)); assert.equal(await resolve(proof), null);
  }
});
test("scoped asynchronous job creation isolates requests and ordinary response-close revocation remains unchanged", async t => {
  const { admit, resolve, authority, manager } = fixture(t);
  const [a, b] = await Promise.all([admit(request("alice"), "a"), admit(request("bob"), "b")]);
  a.job.abortController.abort(); assert.equal(await resolve(a.proof), null); assert.equal((await resolve(b.proof)).context.userId, "bob");
  const ordinary = request(); ordinary.originalUrl = "/api/ask/custom/govchat-orchestrator";
  const proof = { ...await authority.issue(ordinary), binding: "b".repeat(43) };
  await authority.operate("bind", proof, "Bearer synthetic-service");
  await manager.createJob("unscoped", "alice"); ordinary.res.emit("close"); assert.equal(await resolve(proof), null);
  b.job.abortController.abort();
});
test("native controller module hook scopes asynchronous callbacks while preserving receiver and arguments", async t => {
  const originalLoad = Module._load, originalResolve = Module._resolveFilename;
  let runtime;
  Module._load = function (name) {
    if (name === "manual-contract-controller") return function (req, response, next) {
      assert.equal(this.owner, "native-controller"); assert.equal(response, req.res); assert.equal(next, "unchanged-next");
      return new Promise(resolve => setImmediate(resolve)).then(() => runtime.manager.createJob("callback", req.user.id, 1));
    };
    return originalLoad.apply(this, arguments);
  };
  Module._resolveFilename = function (name) {
    return name === "manual-contract-controller" ? "/app/api/server/controllers/agents/request.js" : originalResolve.apply(this, arguments);
  };
  runtime = fixture(t);
  t.after(() => { Module._load = originalLoad; Module._resolveFilename = originalResolve; });
  const req = request(), proof = { ...await runtime.authority.issue(req), binding: "b".repeat(43) };
  const controller = require("manual-contract-controller");
  const job = await controller.call({ owner: "native-controller" }, req, req.res, "unchanged-next");
  await runtime.authority.operate("bind", proof, "Bearer synthetic-service");
  req.res.emit("close"); assert.equal((await runtime.resolve(proof)).ok, true);
  job.abortController.abort(); assert.equal(await runtime.resolve(proof), null);
});
test("resumable acknowledgement never extends three-minute expiry, capacity, single binding or 64-read budget", async t => {
  let clock = 0;
  const { admit, resolve, authority } = fixture(t, { now: () => clock, maximum: 2 });
  const a = await admit(request(), "a"), b = await admit(request("bob"), "b");
  await assert.rejects(authority.issue(request("carol")), /capacity/);
  assert.equal(await authority.operate("bind", a.proof, "Bearer synthetic-service"), null);
  a.req.res.emit("close"); b.req.res.emit("close");
  for (let n = 0; n < 64; n++) assert.equal((await resolve(a.proof)).ok, true);
  assert.equal(await resolve(a.proof), null);
  clock = 179999; assert.equal((await resolve(b.proof)).ok, true);
  clock = 180000; assert.equal(await resolve(b.proof), null);
  a.job.abortController.abort(); b.job.abortController.abort();
});
test("close during identity issuance or a current-context read never admits or returns a revoked proof", async t => {
  let release, blocked = false;
  const { authority, admit, resolve } = fixture(t, { context: { user: async req => {
    if (blocked) await new Promise(r => { release = r; });
    return { userId: req.get("authorization").slice(7), capabilities: ["chat"], rights: [] };
  } } });
  blocked = true;
  const req = request(), pending = authority.issue(req); req.res.emit("close"); release();
  assert.equal(await pending, null); assert.equal(authority.size(), 0);
  blocked = false; const active = await admit(); blocked = true;
  const read = resolve(active.proof); active.job.abortController.abort(); release(); assert.equal(await read, null);
});
test("trusted public metadata reader bounds files, rejects symlinks and grants nothing from malformed metadata", t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "manual-metadata-")); t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "public.json"); fs.writeFileSync(file, '{"tools":{"calculator":true}}'); assert.equal(preload.readMetadata(file).tools.calculator, true);
  fs.writeFileSync(file, "x".repeat(250001)); assert.equal(preload.readMetadata(file), null);
  fs.writeFileSync(file, "bad JSON"); assert.equal(preload.readMetadata(file), null);
  assert.equal(preload.readMetadata(directory), null); assert.equal(preload.readMetadata(path.join(directory, "missing.json")), null);
  if (process.platform !== "win32") { fs.symlinkSync(file, path.join(directory, "link.json")); assert.equal(preload.readMetadata(path.join(directory, "link.json")), null); }
});
