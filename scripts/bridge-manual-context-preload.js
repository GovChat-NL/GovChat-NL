"use strict";

const Module = require("node:module");
const crypto = require("node:crypto");
const { contact, SHAPE, HEADER, REQUEST, BINDING } = require("./manual-request-authority");
const transport = Symbol("private manual transport");

function install() {
  const original = Module._load, wrapped = new WeakMap();
  Module._load = function (request, parent, isMain) {
    const exported = original.apply(this, arguments);
    const filename = Module._resolveFilename(request, parent, isMain);
    if (filename === "/app/src/utils/userExtractor.js") {
      if (!wrapped.has(exported)) wrapped.set(exported, { ...exported, extractUserContext(req, config) {
        const value = exported.extractUserContext(req, config);
        const proof = { handle: req.headers[HEADER], request: req.headers[REQUEST], binding: crypto.randomBytes(32).toString("base64url") };
        delete req.headers[HEADER]; delete req.headers[REQUEST]; delete req.headers[BINDING];
        if (SHAPE.test(proof.handle || "") && SHAPE.test(proof.request || "")) Object.defineProperty(value, transport, { value: proof });
        return value;
      } });
      return wrapped.get(exported);
    }
    if (filename === "/app/src/utils/masking.js") {
      if (!wrapped.has(exported)) wrapped.set(exported, { ...exported, maskSensitiveHeaders(headers) {
        const result = exported.maskSensitiveHeaders(headers);
        for (const key of Object.keys(result)) if ([HEADER, REQUEST, BINDING].includes(key.toLowerCase())) result[key] = "[REDACTED]";
        return result;
      } });
      return wrapped.get(exported);
    }
    if (filename === "/app/src/n8nClient.js" && !wrapped.has(exported)) {
      const proto = exported.prototype, payload = proto.buildPayload, config = proto.buildRequestConfig;
      if (!payload || !config || !proto.streamCompletion || !proto.nonStreamingCompletion) throw new Error("Manual bridge runtime incompatible");
      proto.buildPayload = function (messages, session, user) {
        const result = payload.apply(this, arguments);
        if (user?.[transport]) Object.defineProperty(result, transport, { value: user[transport] });
        return result;
      };
      proto.buildRequestConfig = function (value, files) {
        const result = config.apply(this, arguments), proof = value[transport];
        if (proof) result.headers = { ...result.headers, [HEADER]: proof.handle, [REQUEST]: proof.request, [BINDING]: proof.binding };
        return result;
      };
      const bind = user => user?.[transport] ? contact(process.env.GOVCHAT_MANUAL_AUTHORITY_URL || "http://librechat:3091", "bind", user[transport], process.env.CRAWLER_INTERNAL_TOKEN) : Promise.resolve();
      const stream = proto.streamCompletion, once = proto.nonStreamingCompletion;
      proto.streamCompletion = async function* (url, messages, session, user, options) { await bind(user); yield* stream.apply(this, arguments); };
      proto.nonStreamingCompletion = async function (url, messages, session, user) { await bind(user); return once.apply(this, arguments); };
      wrapped.set(exported, exported);
    }
    return exported;
  };
}
if (process.env.GOVCHAT_MANUAL_USER_CONTEXT === "true") install();
module.exports = { install };
