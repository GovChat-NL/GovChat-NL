"use strict";

// Loaded with Node's --require in the LibreChat container, only through the
// opt-in v0.8.9 Compose overlay. Without GOVCHAT_PROJECT_CONTEXT_ENABLED=true it
// does nothing, so the default v0.8.8 stack is unaffected.

const Module = require("node:module");
const lib = require("./librechat-project-context");

const CONFIG_MIDDLEWARE = "/app/api/server/middleware/config/app.js";

function isApiProcess(entry = process.argv[1]) {
  return String(entry || "").replace(/\\/g, "/") === "/app/api/server/index.js";
}

function lazyMongooseStore() {
  let store;
  return () => {
    if (!store) {
      // Resolve LibreChat's own mongoose instance, which holds the registered models.
      const mongoose = require(require.resolve("mongoose", { paths: ["/app/api", "/app"] }));
      // From v0.9.0 projects can be shared: let LibreChat's own access rule decide.
      let api, methods;
      try {
        api = require(require.resolve("@librechat/api", { paths: ["/app/api", "/app"] }));
        methods = require("/app/api/models");
      } catch { api = undefined; methods = undefined; }
      store = lib.supportsNativeAccess(api, methods)
        ? lib.nativeAccessStore({ mongoose, api, methods })
        : lib.mongooseStore(mongoose);
    }
    return store;
  };
}

/** Wraps LibreChat's config middleware; keeps attached helpers such as strictConfigMiddleware. */
function wrapConfigMiddleware(exported, options) {
  const wrapper = function (req, res, next) {
    return exported.call(this, req, res, async (error) => {
      if (error) return next(error);
      try {
        await lib.attachProjectGrant(req, options);
      } catch (cause) {
        options.logger?.error?.("[govchat-project-context] Could not resolve the chat project", { code: cause?.code || "error" });
        return next(new Error("Project context unavailable"));
      }
      return next();
    });
  };
  return Object.assign(wrapper, exported);
}

function install({ env = process.env, port = 3092, store, logger = console } = {}) {
  if (env.GOVCHAT_PROJECT_CONTEXT_ENABLED !== "true") return null;
  // NODE_OPTIONS reaches npm/cross-env too; port zero is an isolated test seam.
  if (!isApiProcess() && port !== 0) return null;
  const token = env.CRAWLER_INTERNAL_TOKEN, secret = env.JWT_SECRET;
  if (!token || !secret) throw new Error("GovChat project context requires CRAWLER_INTERNAL_TOKEN and JWT_SECRET");
  const endpoints = String(env.GOVCHAT_PROJECT_CONTEXT_ENDPOINTS || "govchat-orchestrator").split(",").map((v) => v.trim()).filter(Boolean);
  const getStore = store ? () => store : lazyMongooseStore();
  const ragQuery = lib.createRagQuery({ ragApiUrl: env.GOVCHAT_PROJECT_CONTEXT_RAG_URL || env.RAG_API_URL, jwtSecret: secret });
  const maxChars = Number(env.GOVCHAT_PROJECT_CONTEXT_MAX_CHARS) || lib.DEFAULTS.maxChars;
  const maxFiles = Number(env.GOVCHAT_PROJECT_CONTEXT_MAX_FILES) || lib.DEFAULTS.maxFiles;

  const server = lib.createServer({ token, secret, getStore, ragQuery, maxChars, maxFiles, logger });
  server.on("error", () => { throw new Error("Private project context listener unavailable"); });
  server.listen(port, port === 0 ? "127.0.0.1" : "0.0.0.0");
  server.unref();

  const options = { endpoints, secret, logger, getStore };
  const wrapped = new WeakMap(), original = Module._load;
  Module._load = function (request, parent, isMain) {
    const exported = original.apply(this, arguments);
    if (typeof exported !== "function") return exported;
    let filename;
    try { filename = Module._resolveFilename(request, parent, isMain); } catch { return exported; }
    if (filename !== CONFIG_MIDDLEWARE) return exported;
    if (!wrapped.has(exported)) wrapped.set(exported, wrapConfigMiddleware(exported, options));
    return wrapped.get(exported);
  };
  return { server, options };
}

if (process.env.GOVCHAT_PROJECT_CONTEXT_ENABLED === "true" && isApiProcess()) install();
module.exports = { install, isApiProcess, wrapConfigMiddleware, CONFIG_MIDDLEWARE };
