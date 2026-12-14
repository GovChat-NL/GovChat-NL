"use strict";

const Module = require("node:module");
const { AsyncLocalStorage } = require("node:async_hooks");
const { EventEmitter } = require("node:events");

// The POST only acknowledges a resumable stream. Authority belongs to the
// original request and its owned generation, never a later job with that ID.
function installLifecycle(authority) {
  const lifecycle = new WeakMap(), scope = new AsyncLocalStorage(), wrapped = new WeakMap();
  const jobs = new Map(), transports = new WeakSet();
  const issue = authority.issue;
  authority.issue = async function (req) {
    if (!/^\/api\/agents\/chat\/govchat-orchestrator(?:\?|$)/.test(req.originalUrl || req.url || "")) return issue(req);
    let state = lifecycle.get(req);
    if (!state) {
      state = { emitter: new EventEmitter(), attached: false, closed: false, cleanup: () => { clearTimeout(state.timer); } };
      lifecycle.set(req, state);
      state.revoke = () => {
        if (state.closed) return;
        state.closed = true;
        state.emitter.emit("close");
        state.cleanup();
      };
      // Bound lifecycle bookkeeping too. This can only shorten authority;
      // the authority's own three-minute deadline remains decisive on reads.
      state.timer = setTimeout(state.revoke, 180000); state.timer.unref();
      req.once?.("aborted", state.revoke);
      req.res?.once?.("close", () => {
        if (!state.attached || req.aborted || req.res.statusCode >= 400) state.revoke();
      });
    }
    if (state.closed || req.aborted) return null;
    const proof = await issue(new Proxy(req, { get(target, key) { return key === "res" ? state.emitter : Reflect.get(target, key); } }));
    // A disconnect during asynchronous identity verification must not admit a
    // fresh record after the close event has already been delivered.
    if (state.closed) { state.emitter.emit("close"); return null; }
    return proof;
  };
  function attach(req, job) {
    const state = lifecycle.get(req);
    if (!state) return;
    if (state.attached || !job?.abortController?.signal || !job?.emitter?.on ||
        typeof job.streamId !== "string" || !Number.isSafeInteger(job.createdAt) || job.metadata?.userId !== String(req.user?.id || req.user?._id || "")) {
      state.revoke();
      throw new Error("Manual native generation lifecycle incompatible");
    }
    state.attached = true;
    const signal = job.abortController.signal;
    const previous = jobs.get(job.streamId);
    if (previous) previous.revoke();
    jobs.set(job.streamId, state);
    state.createdAt = job.createdAt;
    state.cleanup = () => {
      clearTimeout(state.timer);
      signal.removeEventListener("abort", state.revoke);
      job.emitter.off?.("allSubscribersLeft", state.revoke);
      req.removeListener?.("aborted", state.revoke);
      if (jobs.get(job.streamId) === state) jobs.delete(job.streamId);
    };
    if (state.closed || signal.aborted || job.status !== "running") { state.revoke(); state.cleanup(); return; }
    signal.addEventListener("abort", state.revoke, { once: true });
    job.emitter.on("allSubscribersLeft", state.revoke);
  }
  function wrapManager(manager) {
    if (wrapped.has(manager)) return;
    const create = manager.createJob, finish = manager.finishTerminalJob, register = manager.registerAllSubscribersLeft;
    if (typeof create !== "function" || typeof finish !== "function" || typeof register !== "function" || !manager.terminalClaimRuntimes?.has || !manager.runtimeState?.get) throw new Error("Manual native generation manager incompatible");
    manager.registerAllSubscribersLeft = function () {
      // Native facade handlers run after asynchronous subscriber persistence.
      // Close proof at transport disconnect, without replacing native cleanup.
      // Install when registration occurs, also covering Redis initialization
      // that replaces the transport after the API package was first loaded.
      const transport = this.eventTransport;
      if (!transport || typeof transport.onAllSubscribersLeft !== "function") throw new Error("Manual native subscriber lifecycle incompatible");
      if (!transports.has(transport)) {
        const onLeft = transport.onAllSubscribersLeft;
        transport.onAllSubscribersLeft = function (streamId, callback) {
          const epoch = manager.runtimeState.get(streamId)?.createdAt;
          return onLeft.call(this, streamId, function () {
            const state = jobs.get(streamId);
            if (state && state.createdAt === epoch) state.revoke();
            return callback.apply(this, arguments);
          });
        };
        transports.add(transport);
      }
      return register.apply(this, arguments);
    };
    manager.createJob = async function () {
      const job = await create.apply(this, arguments), req = scope.getStore();
      if (req) attach(req, job);
      return job;
    };
    manager.finishTerminalJob = function (claim) {
      const state = jobs.get(claim?.streamId);
      // Only the manager-issued terminal claim for the original generation may
      // finalize its proof. Finalization errors still close authority safely.
      if (state && state.createdAt === claim.createdAt && this.terminalClaimRuntimes.has(claim)) state.revoke();
      return finish.apply(this, arguments);
    };
    wrapped.set(manager, manager);
  }
  const original = Module._load;
  Module._load = function (request, parent, isMain) {
    const exported = original.apply(this, arguments);
    const filename = Module._resolveFilename(request, parent, isMain);
    if (request === "@librechat/api" && exported?.GenerationJobManager) wrapManager(exported.GenerationJobManager);
    if (filename === "/app/api/server/controllers/agents/request.js" && typeof exported === "function") {
      if (!wrapped.has(exported)) wrapped.set(exported, function (req) { return scope.run(req, () => exported.apply(this, arguments)); });
      return wrapped.get(exported);
    }
    return exported;
  };
  return { attach, wrapManager, run: (req, callback) => scope.run(req, callback) };
}
module.exports = { installLifecycle };
