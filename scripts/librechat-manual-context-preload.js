"use strict";

const Module = require("node:module");
const fs = require("node:fs");
const { createAuthority, HEADER, REQUEST } = require("./manual-request-authority");
const { createManualContext } = require(fs.existsSync(__dirname + "/manual-context.js") ? "./manual-context" : "../services/admin-overlay/admin/lib/manual-context");

function install({ token = process.env.CRAWLER_INTERNAL_TOKEN, port = 3091, context, policyFile = "/app/govchat-public/manual-config.json" } = {}) {
  if (!token || process.env.GOVCHAT_MANUAL_HARD_DISABLED === "true") return null;
  const requests = new WeakMap(), wrapped = new WeakMap();
  const authority = createAuthority({ token, context: context || createManualContext({ baseUrl: "http://127.0.0.1:3080", minimal: process.env.GOVCHAT_MINIMAL_UI === "true" }) });
  const server = authority.server(); server.listen(port, "0.0.0.0"); server.unref();
  server.on("error", () => { throw new Error("Private manual context listener unavailable"); });
  const original = Module._load;
  Module._load = function (request, parent, isMain) {
    const exported = original.apply(this, arguments);
    const filename = Module._resolveFilename(request, parent, isMain);
    if (filename === "/app/api/server/middleware/config/app.js" && typeof exported === "function") {
      if (!wrapped.has(exported)) wrapped.set(exported, (req, res, next) => exported(req, res, async error => {
        if (error) return next(error);
        const endpoint = req.body?.endpoint || req.body?.endpointOption?.endpoint;
        if (endpoint !== "govchat-orchestrator" || !req.user) return next();
        let policy;
        try { if (fs.lstatSync(policyFile).isSymbolicLink()) return next(); policy = JSON.parse(fs.readFileSync(policyFile, "utf8")); } catch { return next(); }
        if (policy.enabled !== true || policy.agentEnabled !== true) return next();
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
      }));
      return wrapped.get(exported);
    }
    return exported;
  };
  return { authority, server };
}
if (process.env.GOVCHAT_MANUAL_USER_CONTEXT === "true") install();
module.exports = { install };
