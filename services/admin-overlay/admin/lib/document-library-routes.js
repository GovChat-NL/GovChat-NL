"use strict";
const express = require("express");
const cookieParser = require("cookie-parser");
const rateLimit = require("express-rate-limit");
const crypto = require("node:crypto");
const path = require("node:path");
const { safeTokenEqual } = require("./utility-tools");
const { withSourceLinks, originalResponse } = require("./document-library-links");
const { LibraryError, configuration, createClient, documentPath, identifier, filename, parseBody, query, pagination, previewQuery, toolBody, metadata, target, FORMATS, ingestionResult, fullReadResult } = require("./document-library");

function sameOrigin(req, publicBaseUrl, required = false) {
  const origin = req.get("origin"), site = req.get("sec-fetch-site");
  if (site && !["same-origin", "none"].includes(site)) return false;
  if (!origin) return !required;
  try { const expected = publicBaseUrl ? new URL(publicBaseUrl).origin : `${req.protocol}://${req.get("host")}`; return new URL(origin).origin === origin && origin === expected; } catch { return false; }
}
function protectLegacyLibraryChange(req, current, next, session, publicBaseUrl) {
  if (current.features.document_library === next.features.document_library) return;
  if (!session) throw new LibraryError(401, "UNAUTHORIZED");
  if (!sameOrigin(req, publicBaseUrl, true)) throw new LibraryError(403, "CROSS_ORIGIN");
  if (!safeTokenEqual(req.get("x-csrf-token"), session.documentLibraryCsrf)) throw new LibraryError(403, "CSRF_REJECTED");
  if (!req.is("application/json")) throw new LibraryError(415, "JSON_REQUIRED");
  if (req.get("content-encoding") && req.get("content-encoding") !== "identity") throw new LibraryError(415, "ENCODING_REJECTED");
  const length = req.get("content-length");
  if (req.get("transfer-encoding") || !/^(0|[1-9][0-9]*)$/.test(length || "")) throw new LibraryError(411, "LENGTH_REQUIRED");
  if (!Number.isSafeInteger(Number(length)) || Number(length) > 16384 || Buffer.byteLength(JSON.stringify(req.body)) > 16384) throw new LibraryError(413, "INPUT_TOO_LARGE");
}
function registerDocumentLibraryRoutes(app, { isAuthenticated, getSession, requireUser, token, readFeatures, getPolicy, setPolicy, sourceLinks = null, sourceOriginals = null, publicBaseUrl = "", config = configuration(), client = createClient(config), maxInflightBytes = 64 * 1024 * 1024 }) {
  // Bound aggregate raw bytes, including parser assembly's temporary second copy.
  // This internal injection is for deterministic tests, not another operator knob.
  if (!Number.isSafeInteger(maxInflightBytes) || maxInflightBytes < 1) throw new Error("Invalid body admission limit");
  let inflightBytes = 0;
  // Behind the proxy all requests can share one address: the limit is then per route, not per user.
  const assetLimit = rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: "draft-7", legacyHeaders: false, validate: { xForwardedForHeader: false } });
  const headers = (req, res, next) => { res.set("Cache-Control", "private, no-store"); res.set("Vary", "Authorization, Cookie"); res.set("X-Content-Type-Options", "nosniff"); next(); };
  const error = (res, e) => res.status(e instanceof LibraryError ? e.status : 503).json({ ok: false, error: { code: e instanceof LibraryError ? e.code : "SERVICE_UNAVAILABLE", message: "Verzoek niet uitgevoerd. Controleer de actuele documentstatus en probeer zo nodig opnieuw.", ...(e instanceof LibraryError && e.code === "FULL_DOCUMENT_TOO_LARGE" ? e.details : {}) } });
  const wrap = handler => (req, res, next) => Promise.resolve().then(() => handler(req, res, next)).catch(e => error(res, e));
  const admin = wrap((req, res, next) => {
    if (!isAuthenticated(req)) throw new LibraryError(401, "UNAUTHORIZED");
    const session = getSession(req); if (!session) throw new LibraryError(401, "UNAUTHORIZED");
    req.documentLibrarySession = session;
    const mutation = !["GET", "HEAD"].includes(req.method);
    if (!sameOrigin(req, publicBaseUrl, mutation)) throw new LibraryError(403, "CROSS_ORIGIN");
    if (mutation && !safeTokenEqual(req.get("x-csrf-token"), session.documentLibraryCsrf)) throw new LibraryError(403, "CSRF_REJECTED");
    next();
  });
  const configured = wrap((req, res, next) => { if (!config.adminConfigured) throw new LibraryError(503, "CONFIG_UNAVAILABLE"); next(); });
  const assertPolicy = async () => {
    if (!config.toolConfigured) throw new LibraryError(503, "CONFIG_UNAVAILABLE");
    let features; try { features = await readFeatures(); } catch { throw new LibraryError(503, "CONFIG_UNAVAILABLE"); }
    if (features?.toolAvailability?.document_library !== "available") throw new LibraryError(403, "TOOL_DISABLED");
  };
  const policy = wrap(async (req, res, next) => { await assertPolicy(); next(); });
  const raw = limit => [wrap((req, res, next) => {
    if (req.get("content-encoding") && req.get("content-encoding") !== "identity") throw new LibraryError(415, "ENCODING_REJECTED");
    const length = req.get("content-length");
    if (req.get("transfer-encoding") || !/^(0|[1-9][0-9]*)$/.test(length || "")) throw new LibraryError(411, "LENGTH_REQUIRED");
    if (!Number.isSafeInteger(Number(length)) || Number(length) > limit) throw new LibraryError(413, "INPUT_TOO_LARGE");
    const size = Number(length);
    if (inflightBytes + size > maxInflightBytes) throw new LibraryError(503, "BODY_CAPACITY_EXCEEDED");
    inflightBytes += size;
    const admission = { pending: false, controller: new AbortController(), released: false };
    admission.release = () => {
      if (admission.released) return;
      admission.released = true; inflightBytes -= size; req.body = undefined;
      req.off("aborted", terminal); res.off("finish", terminal); res.off("close", terminal);
    };
    const terminal = () => {
      admission.controller.abort();
      // An upstream send can still own the buffer after the browser disconnects.
      // The real client settles on abort; injected clients may settle later.
      if (!admission.pending) admission.release();
    };
    req.documentLibraryAdmission = admission;
    req.once("aborted", terminal); res.once("finish", terminal); res.once("close", terminal);
    next();
  }), express.raw({ type: () => true, inflate: false, limit })];
  const json = [wrap((req, res, next) => { if (!req.is("application/json")) throw new LibraryError(415, "JSON_REQUIRED"); next(); }), ...raw(16384), wrap((req, res, next) => { req.body = parseBody(req.body); next(); })];
  const send = async (res, path, options, project = value => value) => {
    const admission = res.req.documentLibraryAdmission;
    if (admission) admission.pending = true;
    try {
      const result = await client.request(path, { ...options, ...(admission ? { signal: admission.controller.signal } : {}) });
      return res.status(result.status).json(await project(result.data));
    } finally {
      if (admission) { admission.pending = false; admission.release(); }
    }
  };
  const router = express.Router(); router.use(headers, cookieParser(), admin);
  router.get("/csrf", wrap((req, res) => {
    query(req, []);
    const session = req.documentLibrarySession;
    if (!session.documentLibraryCsrf) session.documentLibraryCsrf = crypto.randomBytes(32).toString("base64url");
    res.json({ ok: true, csrfToken: session.documentLibraryCsrf });
  }));
  router.get("/config", wrap((req, res) => { query(req, []); res.json({ ok: true, configured: config.adminConfigured, maxUploadBytes: config.adminConfigured ? config.maxBytes : null, formats: FORMATS }); }));
  // Installation retrieval policy is manageable without a configured backend.
  // Missing/invalid current policy must never be treated as a disabled default.
  const currentPolicy = async () => {
    const enabled = await getPolicy();
    if (typeof enabled !== "boolean") throw new LibraryError(503, "CONFIG_UNAVAILABLE");
    return enabled;
  };
  router.get("/policy", wrap(async (req, res) => {
    query(req, []); res.json({ ok: true, enabled: await currentPolicy() });
  }));
  router.post("/policy", wrap((req, res, next) => { query(req, []); next(); }), ...json, wrap(async (req, res) => {
    if (Object.keys(req.body).length !== 1 || typeof req.body.enabled !== "boolean") throw new LibraryError(400, "INVALID_INPUT");
    await currentPolicy();
    await setPolicy(req.body.enabled);
    res.json({ ok: true, enabled: await currentPolicy() });
  }));
  // Clickable sources in the chat: environment default with an admin override.
  // Like the retrieval policy this is manageable without a configured backend.
  // The same holds for showing the original file to chat users in the reader.
  for (const [route, store] of [["/source-links", sourceLinks], ["/source-originals", sourceOriginals]]) {
    const setting = action => { if (!store) throw new LibraryError(503, "CONFIG_UNAVAILABLE"); try { return { ok: true, ...action() }; } catch { throw new LibraryError(503, "CONFIG_UNAVAILABLE"); } };
    router.get(route, wrap((req, res) => { query(req, []); res.json(setting(() => store.read())); }));
    router.post(route, wrap((req, res, next) => { query(req, []); next(); }), ...json, wrap((req, res) => {
      if (Object.keys(req.body).length !== 1 || typeof req.body.enabled !== "boolean") throw new LibraryError(400, "INVALID_INPUT");
      res.json(setting(() => store.save(req.body.enabled)));
    }));
    router.delete(route, wrap((req, res) => { query(req, []); res.json(setting(() => store.reset())); }));
  }
  router.use(configured);
  router.get("/health", wrap((req, res) => { query(req, []); return send(res, "/health"); }));
  router.get("/documents", wrap((req, res) => send(res, target("/v1/documents", { ...pagination(query(req, ["limit", "cursor", "query"])), admin: "true" }))));
  router.post("/documents", wrap((req, res, next) => {
    const values = query(req, ["filename", "document_id"]); filename(values.filename);
    if (values.document_id !== undefined) identifier(values.document_id);
    if (!req.is("application/octet-stream")) throw new LibraryError(415, "RAW_UPLOAD_REQUIRED");
    req.documentLibraryTarget = target("/v1/documents", values); next();
  }), ...raw(config.maxBytes), wrap((req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new LibraryError(400, "EMPTY_UPLOAD");
    // Replacement source is enforced authoritatively by the backend transaction;
    // never infer authorization from a stale UI catalog or allow folder overrides.
    return send(res, req.documentLibraryTarget, { method: "POST", body: req.body });
  }));
  router.patch("/documents/:id", wrap((req, res, next) => { identifier(req.params.id); query(req, []); next(); }), ...json, wrap((req, res) => send(res, documentPath(req.params.id), { method: "PATCH", body: metadata(req.body) })));
  router.post("/documents/:id/retry", wrap((req, res, next) => { identifier(req.params.id); query(req, []); next(); }), ...raw(0), wrap((req, res) => send(res, documentPath(req.params.id, "/retry"), { method: "POST", body: Buffer.alloc(0) })));
  router.delete("/documents/:id", wrap((req, res) => {
    identifier(req.params.id); query(req, []);
    if (req.get("x-document-library-confirm-delete") !== req.params.id) throw new LibraryError(409, "DELETE_CONFIRMATION_REQUIRED");
    return send(res, documentPath(req.params.id), { method: "DELETE" });
  }));
  router.get("/documents/:id/content", wrap((req, res) => { identifier(req.params.id); return send(res, target(documentPath(req.params.id, "/content"), previewQuery(req))); }));
  router.use((req, res) => error(res, new LibraryError(404, "NOT_FOUND")));
  router.use((err, req, res, next) => error(res, new LibraryError(err.status === 413 ? 413 : 400, err.status === 413 ? "INPUT_TOO_LARGE" : "INVALID_BODY")));
  // Must be registered before the legacy 20 MB global parsers.
  app.use("/api/admin/document-library", router);

  const retrieval = express.Router(); retrieval.use(headers, cookieParser());
  // Trusted utility coordination only: no model tool, user identity, source bytes,
  // provider credential or retrieval policy in this bounded drain-one route.
  retrieval.post("/ingestion/run", wrap((req, res, next) => {
    if (!token) throw new LibraryError(503, "AUTH_NOT_CONFIGURED");
    const authorization = req.get("authorization") || "";
    if (!/^Bearer [^\s]{1,8192}$/i.test(authorization) || !safeTokenEqual(authorization.slice(7), token)) throw new LibraryError(401, "UNAUTHORIZED");
    query(req, []);
    if (!config.adminConfigured) throw new LibraryError(503, "CONFIG_UNAVAILABLE");
    next();
  }), ...raw(0), wrap((req, res) => send(res, "/v1/ingestion/run", { method: "POST", body: Buffer.alloc(0) }, ingestionResult)));
  retrieval.post("/ingestion/status", wrap((req, res, next) => {
    if (!token) throw new LibraryError(503, "AUTH_NOT_CONFIGURED");
    const authorization = req.get("authorization") || "";
    if (!/^Bearer [^\s]{1,8192}$/i.test(authorization) || !safeTokenEqual(authorization.slice(7), token)) throw new LibraryError(401, "UNAUTHORIZED");
    query(req, []);
    if (!config.adminConfigured) throw new LibraryError(503, "CONFIG_UNAVAILABLE");
    next();
  }), ...json, wrap(async (req, res) => {
    const value = req.body;
    identifier(value.version_id);
    identifier(value.attempt_id);
    if (Object.keys(value).length !== 3 || !Number.isSafeInteger(value.attempt) || value.attempt < 1 || value.attempt > 1000000) throw new LibraryError(400, "INVALID_INPUT");
    return send(res, "/v1/ingestion/status", { method: "POST", body: { version_id: value.version_id, attempt: value.attempt, attempt_id: value.attempt_id } }, ingestionResult);
  }));
  retrieval.post("/tools", wrap((req, res, next) => {
    if (!token) throw new LibraryError(503, "AUTH_NOT_CONFIGURED");
    const authorization = req.get("authorization") || "";
    if (!/^Bearer [^\s]{1,8192}$/i.test(authorization) || !safeTokenEqual(authorization.slice(7), token)) throw new LibraryError(401, "UNAUTHORIZED");
    query(req, []); next();
   }), policy, ...json, wrap((req, res) => {
     const body = toolBody(req.body);
     // An unreadable link setting must not break retrieval: sources then stay plain.
     const linked = value => { let enabled = false; try { enabled = sourceLinks?.read().enabled === true; } catch { enabled = false; } return enabled ? withSourceLinks(value, body) : value; };
     return send(res, "/v1/tools", { method: "POST", credential: "tool", body }, async value => {
       if (body.action !== "read_full") return linked(value);
       const result = fullReadResult(value, body, config.fullReadMaxChars);
       await assertPolicy();
       return linked(result);
     });
   }));
  retrieval.get("/documents/:id/content", wrap((req, res, next) => requireUser(req, res, next)), wrap((req, res, next) => {
    if (!req.librechatUser?.id) throw new LibraryError(401, "UNAUTHORIZED");
    if (!sameOrigin(req, publicBaseUrl)) throw new LibraryError(403, "CROSS_ORIGIN");
    identifier(req.params.id); req.documentLibraryQuery = previewQuery(req); next();
  }), policy, wrap((req, res) => send(res, target(documentPath(req.params.id, "/content"), req.documentLibraryQuery), { credential: "tool" }, value => ({ ...value, original: originalsEnabled() }))));
  // The original file for the reader in the chat. Every authenticated installation
  // user may already read every published document; this adds the file itself and
  // can be switched off. An unreadable setting fails closed.
  const originalsEnabled = () => { try { return config.adminConfigured && sourceOriginals?.read().enabled === true; } catch { return false; } };
  retrieval.get("/documents/:id/original", wrap((req, res, next) => requireUser(req, res, next)), wrap((req, res, next) => {
    if (!req.librechatUser?.id) throw new LibraryError(401, "UNAUTHORIZED");
    if (!sameOrigin(req, publicBaseUrl)) throw new LibraryError(403, "CROSS_ORIGIN");
    identifier(req.params.id); identifier(query(req, ["version_id"]).version_id); next();
  }), policy, wrap(async (req, res) => {
    if (!originalsEnabled()) throw new LibraryError(403, "ORIGINAL_DISABLED");
    const controller = new AbortController(); res.once("close", () => controller.abort());
    const result = await client.download(target(documentPath(req.params.id, "/content"), { version_id: query(req, ["version_id"]).version_id, mode: "download" }), { signal: controller.signal });
    // Policy and setting can change while the bytes are fetched.
    await assertPolicy();
    if (!originalsEnabled()) throw new LibraryError(403, "ORIGINAL_DISABLED");
    const { type, disposition } = originalResponse(result.buffer, result.disposition);
    res.status(200).set({ "Content-Type": type, "Content-Disposition": disposition, "Content-Length": String(result.buffer.length), "Content-Security-Policy": "sandbox" }).end(result.buffer);
  }));
  retrieval.use((req, res) => error(res, new LibraryError(404, "NOT_FOUND")));
  retrieval.use((err, req, res, next) => error(res, new LibraryError(err.status === 413 ? 413 : 400, err.status === 413 ? "INPUT_TOO_LARGE" : "INVALID_BODY")));
  app.use("/api/document-library", retrieval);
  for (const asset of ["document-library.js", "document-library.css"]) app.get(`/document-library-assets/${asset}`, assetLimit, headers, cookieParser(), admin, (req, res) => res.sendFile(path.resolve(__dirname, "../views", asset)));
}
module.exports = { registerDocumentLibraryRoutes, sameOrigin, protectLegacyLibraryChange };
