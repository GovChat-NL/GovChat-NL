"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), Module = require("node:module");
const { EventEmitter } = require("node:events");
const { createAuthority } = require("../../scripts/manual-request-authority");
const { installLifecycle } = require("../../scripts/librechat-manual-lifecycle");

test("actual pinned native owned jobs retain POST acknowledgement proof and revoke on subscriber disconnect, abort and terminal finalization", async t => {
  if (!fs.existsSync("/app/api/server/controllers/agents/request.js")) return t.skip("requires pinned native LibreChat source/runtime");
  const manager = require("@librechat/api").GenerationJobManager;
  const originalLoad = Module._load, create = manager.createJob, finish = manager.finishTerminalJob, register = manager.registerAllSubscribersLeft, onLeft = manager.eventTransport.onAllSubscribersLeft;
  const authority = createAuthority({ token: "synthetic-service", context: { user: async () => ({ userId: "native-user", capabilities: ["chat"], rights: [] }) } });
  const lifecycle = installLifecycle(authority); lifecycle.wrapManager(manager);
  t.after(async () => {
    manager.createJob = create; manager.finishTerminalJob = finish; manager.registerAllSubscribersLeft = register; manager.eventTransport.onAllSubscribersLeft = onLeft; Module._load = originalLoad;
    if (manager.cleanupInterval) clearInterval(manager.cleanupInterval);
  });
  for (const action of ["subscribers", "abort", "finalize"]) {
    const req = Object.assign(new EventEmitter(), { originalUrl: "/api/agents/chat/govchat-orchestrator", user: { id: "native-user" }, headers: { authorization: "Bearer synthetic-access" }, res: Object.assign(new EventEmitter(), { statusCode: 200 }) });
    const proof = { ...await authority.issue(req), binding: "b".repeat(43) };
    const job = await lifecycle.run(req, () => manager.createJob("manual-contract-" + action, "native-user", "manual-contract-" + action));
    assert.equal(job.metadata.userId, "native-user"); assert.ok(Number.isSafeInteger(job.createdAt));
    assert.deepEqual(await authority.operate("bind", proof, "Bearer synthetic-service"), { ok: true });
    req.res.emit("close"); assert.equal((await authority.operate("resolve", proof, "Bearer synthetic-service")).ok, true);
    if (action === "subscribers") {
      const subscriber = manager.eventTransport.subscribe(job.streamId, { onChunk: () => {} });
      subscriber.unsubscribe();
    } else if (action === "abort") job.abortController.abort();
    else assert.equal(await manager.completeJob(job.streamId, undefined, job.createdAt), true);
    assert.equal(await authority.operate("resolve", proof, "Bearer synthetic-service"), null);
    if (action !== "finalize") await manager.completeJob(job.streamId, undefined, job.createdAt);
  }
});
