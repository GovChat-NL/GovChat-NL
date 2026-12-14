"use strict";

const Module = require("node:module");
const fs = require("node:fs");
const { createAuthority, HEADER, REQUEST } = require("./manual-request-authority");
const { createManualContext } = require(fs.existsSync(__dirname + "/manual-context.js") ? "./manual-context" : "../services/admin-overlay/admin/lib/manual-context");
const { configuredFeatures } = require(fs.existsSync(__dirname + "/manual-features.js") ? "./manual-features" : "../services/admin-overlay/admin/lib/manual-features");
const { installLifecycle } = require("./librechat-manual-lifecycle");

function isApiProcess(entry = process.argv[1]) {
  return String(entry || "").replace(/\\/g, "/") === "/app/api/server/index.js";
}
function readMetadata(filename) {
  try {
    const stat = fs.lstatSync(filename);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 250000) return null;
    const text = fs.readFileSync(filename, "utf8");
    return Buffer.byteLength(text) <= 250000 ? JSON.parse(text) : null;
  } catch { return null; }
}
function nativeContext() {
  const flag = name => process.env[name] === "true" ? true : process.env[name] === "false" ? false : undefined;
  return createManualContext({ baseUrl: "http://127.0.0.1:3080", minimal: process.env.GOVCHAT_MINIMAL_UI === "true",
    readTools: () => readMetadata("/app/govchat-public/orchestrator-config.json"),
    readApps: () => readMetadata("/app/govchat-public/apps.json"),
    readFeatures: () => configuredFeatures({ filename: process.env.GOVCHAT_ORCHESTRATOR_WORKFLOW_FILE || "/app/configured-orchestrator.json",
      policy: readMetadata("/app/govchat-public/orchestrator-config.json"),
      image: flag("N8N_ENABLE_IMAGE_TOOL"), topdesk: flag("N8N_ENABLE_TOPDESK_SEARCH") }) });
}

function wrapInvocationFetch(send, authority) {
  return function (input, init) {
    const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
    const handle = headers.get(HEADER), request = headers.get(REQUEST);
    if (!handle && !request) return send.call(this, input, init);
    const target = new URL(input instanceof Request ? input.url : String(input));
    if (target.origin !== "http://n8n-openai-bridge:3333" || target.pathname !== "/v1/chat/completions") throw new Error("Manual invocation destination rejected");
    const proof = authority.fork({ handle, request });
    headers.set(HEADER, proof.handle); headers.set(REQUEST, proof.request);
    return send.call(this, input, { ...init, headers });
  };
}

function install({ token = process.env.CRAWLER_INTERNAL_TOKEN, port = 3091, context, policyFile = "/app/govchat-public/manual-config.json" } = {}) {
  // NODE_OPTIONS reaches npm/cross-env too. Port zero is an explicit isolated
  // test seam; only the actual API entrypoint may own the production resolver.
  if ((!isApiProcess() && port !== 0) || !token || process.env.GOVCHAT_MANUAL_HARD_DISABLED === "true") return null;
  const requests = new WeakMap(), wrapped = new WeakMap();
  const authority = createAuthority({ token, context: context || nativeContext() });
  const lifecycle = installLifecycle(authority);
  // Both CommonJS and dynamically imported ESM SDKs obtain the native fetch.
  // Mint at the HTTP boundary, covering title calls and every retry/agent turn.
  globalThis.fetch = wrapInvocationFetch(globalThis.fetch, authority);
  const server = authority.server(); server.listen(port, port === 0 ? "127.0.0.1" : "0.0.0.0"); server.unref();
  server.on("error", () => { throw new Error("Private manual context listener unavailable"); });
  const original = Module._load;
  Module._load = function (request, parent, isMain) {
    const exported = original.apply(this, arguments);
    const filename = Module._resolveFilename(request, parent, isMain);
    if (filename === "/app/api/server/middleware/config/app.js" && typeof exported === "function") {
      // Object.assign keeps helpers attached to the export, such as LibreChat
      // v0.8.9's strictConfigMiddleware; dropping them breaks route registration.
      if (!wrapped.has(exported)) wrapped.set(exported, Object.assign((req, res, next) => exported(req, res, async error => {
        if (error) return next(error);
        const endpoint = req.body?.endpoint || req.body?.endpointOption?.endpoint;
        if (endpoint !== "govchat-orchestrator" || !req.user) return next();
        let policy;
        policy = readMetadata(policyFile);
        if (policy?.enabled !== true || policy?.agentEnabled !== true) return next();
        try {
          const configured = req.config?.endpoints?.custom?.find(item => item.name === endpoint);
          if (!configured || configured.baseURL !== "http://n8n-openai-bridge:3333/v1") return next();
          if (!requests.has(req)) requests.set(req, authority.issue(req));
          const proof = await requests.get(req);
          if (!proof) throw new Error("Authenticated manual context missing");
          const headers = { ...configured.headers };
          for (const key of Object.keys(headers)) if ([HEADER, REQUEST].includes(key.toLowerCase())) delete headers[key];
          headers[HEADER] = proof.handle; headers[REQUEST] = proof.request;
          // Clone the request config; never mutate the shared configuration cache.
          req.config = { ...req.config, endpoints: { ...req.config.endpoints, custom: req.config.endpoints.custom.map(item => item.name === endpoint ? { ...item, headers } : item) } };
          return next();
        } catch { return next(new Error("Authenticated manual context unavailable")); }
      }), exported));
      return wrapped.get(exported);
    }
    return exported;
  };
  return { authority, server, lifecycle };
}
if (process.env.GOVCHAT_MANUAL_USER_CONTEXT === "true" && isApiProcess()) install();
module.exports = { install, isApiProcess, readMetadata, nativeContext, wrapInvocationFetch };
