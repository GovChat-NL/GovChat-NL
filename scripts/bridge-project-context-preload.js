"use strict";

// Loaded with --require in the n8n-openai-bridge container (opt-in v0.8.9 overlay).
// Forwards LibreChat's signed project grant header to the n8n webhook payload as
// `govchatProjectGrant`. The grant holds no project content; n8n exchanges it at
// LibreChat's private listener. Request bodies cannot supply a grant.

const Module = require("node:module");
const HEADER = "x-govchat-project-context";
const SHAPE = /^[A-Za-z0-9_-]{16,512}\.[A-Za-z0-9_-]{43}$/;
const grant = Symbol("govchat project grant");

function install({ root = "/app/src" } = {}) {
  const files = { extractor: `${root}/utils/userExtractor.js`, masking: `${root}/utils/masking.js`, client: `${root}/n8nClient.js` };
  const original = Module._load, wrapped = new WeakMap();
  Module._load = function (request, parent, isMain) {
    const exported = original.apply(this, arguments);
    let filename;
    try { filename = Module._resolveFilename(request, parent, isMain); } catch { return exported; }
    if (filename === files.extractor && typeof exported?.extractUserContext === "function") {
      if (!wrapped.has(exported)) wrapped.set(exported, { ...exported, extractUserContext(req, config) {
        const value = exported.extractUserContext(req, config);
        const header = req?.headers?.[HEADER];
        if (req?.headers) delete req.headers[HEADER];
        if (value && typeof value === "object" && typeof header === "string" && SHAPE.test(header)) {
          Object.defineProperty(value, grant, { value: header });
        }
        return value;
      } });
      return wrapped.get(exported);
    }
    if (filename === files.masking && typeof exported?.maskSensitiveHeaders === "function") {
      if (!wrapped.has(exported)) wrapped.set(exported, { ...exported, maskSensitiveHeaders(headers) {
        const result = exported.maskSensitiveHeaders(headers);
        for (const key of Object.keys(result || {})) if (key.toLowerCase() === HEADER) result[key] = "[REDACTED]";
        return result;
      } });
      return wrapped.get(exported);
    }
    if (filename === files.client && typeof exported === "function" && !wrapped.has(exported)) {
      const proto = exported.prototype, build = proto?.buildPayload;
      if (typeof build !== "function") throw new Error("Project context bridge runtime incompatible");
      proto.buildPayload = function (messages, session, user) {
        const result = build.apply(this, arguments);
        if (result && typeof result === "object") {
          delete result.govchatProjectGrant;
          if (user?.[grant]) result.govchatProjectGrant = user[grant];
        }
        return result;
      };
      wrapped.set(exported, exported);
    }
    return exported;
  };
}

if (process.env.GOVCHAT_PROJECT_CONTEXT_ENABLED === "true") install();
module.exports = { install, HEADER };
