"use strict";
const { ManualError, ID } = require("./manual-model");
const { safeTokenEqual } = require("./utility-tools");
const { eligibleObv, projectToolHealth } = require("./manual-tool-health");
function readManual(document, request, agent = false) {
  if (!agent && document.audience !== "browser") throw new ManualError("MANUAL_UNAVAILABLE", "De gebruikershandleiding is tijdelijk niet beschikbaar", 503);
  const allowed = ["action", "query", "id", "revision", "limit"];
  if (!request || typeof request !== "object" || Array.isArray(request) || Object.keys(request).some(k => !allowed.includes(k))) throw new ManualError("INVALID_INPUT", "Onbekende handleidinginvoer");
  const action = request.action || "toc";
  if (!["toc", "search", "get"].includes(action)) throw new ManualError("INVALID_INPUT", "Onbekende handleidingactie");
  if (request.revision !== undefined && request.revision !== document.revision) throw new ManualError("REVISION_CHANGED", "De handleiding is gewijzigd; open de actuele inhoudsopgave", 409);
  const limit = request.limit === undefined ? (agent ? 5 : 20) : Number(request.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > (agent ? 8 : 50)) throw new ManualError("INVALID_INPUT", "Ongeldige resultaatlimiet");
  const base = { ok: true, revision: document.revision };
  const passage = p => agent ? { id: p.id, title: p.title, text: p.text.slice(0, 12000), truncated: p.text.length > 12000, href: p.href, related: p.related.slice(0, 10) } : p;
  if (action === "toc") return { ...base, title: document.title, subtitle: document.subtitle, autoOpen: document.autoOpen, reviewedAt: document.reviewedAt, sections: agent ? document.sections.map(s => ({ id: s.id, title: s.title.slice(0, 120), itemCount: s.items.length })) : document.sections, errorCategories: agent ? document.errorCategories.map(c => ({ id: c.id, title: c.title.slice(0, 120), count: c.articles.length })) : document.errorCategories };
  if (action === "get") {
    if (typeof request.id !== "string" || !ID.test(request.id)) throw new ManualError("INVALID_INPUT", "Ongeldig passage-ID");
    const found = document.passages.find(p => p.id === request.id || p.aliases.includes(request.id));
    if (!found) throw new ManualError("PASSAGE_NOT_FOUND", "Deze passage is niet beschikbaar; open de inhoudsopgave", 404);
    return { ...base, passage: passage(found) };
  }
  if (typeof request.query !== "string" || !request.query.trim() || request.query.length > 200) throw new ManualError("INVALID_INPUT", "Zoektekst moet 1–200 tekens bevatten");
  const normalize = value => value.normalize("NFKC").toLocaleLowerCase("nl").trim().replace(/\s+/g, " ");
  const query = normalize(request.query), words = query.split(" ").slice(0, 20);
  // Rank only the already authorized/visibility-filtered compiled document.
  // Templates are searchable text, never an exact error identity or a matcher.
  const template = /\$\{|\{[^}]*\}|%[sdif]|<[^>]+>/;
  const ranked = document.passages.map((p, index) => {
    const title = normalize(p.title), text = normalize([p.text, ...p.codes, ...p.messages, ...p.aliases].join(" "));
    const exact = [...p.codes, ...p.messages].some(value => !template.test(value) && normalize(value) === query);
    const score = words.every(w => title.includes(w) || text.includes(w)) ? words.reduce((sum, w) => sum + (title.includes(w) ? 3 : 1), 0) : 0;
    return { p, index, exact, topic: p.kind !== "articles", score };
  }).filter(x => x.exact || x.score > 0).sort((a, b) => Number(b.exact) - Number(a.exact) || Number(b.topic) - Number(a.topic) || b.score - a.score || a.index - b.index);
  return { ...base, results: ranked.slice(0, limit).map(({ p }) => ({ id: p.id, title: p.title, snippet: p.text.slice(0, 240), href: p.href })), total: ranked.length };
}
function registerManualRoutes(app, { store, context, isAuthenticated, token, publicBaseUrl = "", sourceStatus = require("./manual-source-status").createSourceStatus(), toolHealthEnabled = false }) {
  const paths = ["/api/manual", "/api/admin/manual", "/api/internal/manual"];
  app.use(paths, (req, res, next) => { res.set("Cache-Control", "private, no-store"); res.set("Vary", "Authorization, Cookie"); res.set("X-Content-Type-Options", "nosniff"); next(); });
  function sameOrigin(req) {
    const origin = req.get("origin"), site = req.get("sec-fetch-site");
    if (site && !["same-origin", "none"].includes(site)) return false;
    if (!origin) return !site || site === "none" || site === "same-origin";
    try { const expected = publicBaseUrl ? new URL(publicBaseUrl).origin : `${req.protocol}://${req.get("host")}`; return new URL(origin).origin === origin && origin === expected; } catch { return false; }
  }
  const wrap = fn => async (req, res) => {
    try { return res.json(await fn(req)); } catch (e) { return res.status(e instanceof ManualError ? e.status : 503).json({ ok: false, error: { code: e instanceof ManualError ? e.code : "MANUAL_UNAVAILABLE", message: e instanceof ManualError ? e.message : "De handleiding is tijdelijk niet beschikbaar" }, fallback: "/c/new?manual=toc" }); }
  };
  const admin = (req, res, next) => {
    if (!isAuthenticated(req)) return res.status(401).json({ ok: false, error: { code: "UNAUTHORIZED", message: "Beheerdersaanmelding vereist" } });
    if (!sameOrigin(req)) return res.status(403).json({ ok: false, error: { code: "CROSS_ORIGIN", message: "Cross-site verzoek geweigerd" } });
    if (req.method !== "GET" && !req.is("application/json")) return res.status(415).json({ ok: false, error: { code: "JSON_REQUIRED", message: "JSON vereist" } });
    next();
  };
  const user = wrap(async req => {
    if (!sameOrigin(req)) throw new ManualError("CROSS_ORIGIN", "Cross-site verzoek geweigerd", 403);
    const trusted = await context.user(req);
    if (!trusted) throw new ManualError("UNAUTHORIZED", "Meld je aan om de handleiding te lezen", 401);
    const authorized = store.document({ ...trusted, agent: false });
    const request = { ...req.query, action: req.params.action || "toc" };
    if (req.params.action !== "document") readManual(authorized, request); // Validate before optional upstream probes.
    const statuses = await sourceStatus.read(authorized, { probeAllowed: eligibleObv(authorized),
      ...(typeof trusted.userId === "string" ? { cacheKey: JSON.stringify([trusted.userId, authorized.revision]) } : {}) });
    let document = store.document({ ...trusted, agent: false, sourceStatus: statuses });
    // A publication/visibility change during the bounded read cannot inherit old
    // observations. The next authorized read may establish its own fresh evidence.
    if (document.revision !== authorized.revision) document = store.document({ ...trusted, agent: false });
    if (req.params.action === "document") return { ok: true, ...(toolHealthEnabled === true ? projectToolHealth(document, document.revision === authorized.revision ? statuses : {}) : document) };
    return readManual(document, request);
  });
  app.get("/api/manual/config", wrap(() => ({ ok: true, ...store.metadata() })));
  // Express 5 accepts no inline regex in a path, so each action gets its own route.
  for (const action of ["toc", "search", "get", "document"]) {
    app.get(`/api/manual/${action}`, (req, res, next) => { req.params.action = action; return user(req, res, next); });
  }
  app.post("/api/internal/manual", wrap(async req => {
    if (!token) throw new ManualError("AUTH_NOT_CONFIGURED", "Interne authenticatie ontbreekt", 503);
    const authorization = req.get("authorization");
    if (!/^Bearer [^\s]+$/i.test(authorization || "") || !safeTokenEqual(authorization.replace(/^Bearer /i, ""), token)) throw new ManualError("UNAUTHORIZED", "Niet geautoriseerd", 401);
    if (!req.is("application/json")) throw new ManualError("JSON_REQUIRED", "JSON vereist", 415);
    if (Buffer.byteLength(JSON.stringify(req.body) || "", "utf8") > 2048) throw new ManualError("INPUT_TOO_LARGE", "Handleidinginvoer is te groot", 413);
    // Request schema contains no roles/capabilities/user IDs. Never trust tool-supplied context.
    // Validate before network/context work; local policy is not authorization.
    if (!req.body || Array.isArray(req.body) || typeof req.body !== "object" || Object.keys(req.body).some(k => !["action", "query", "id", "revision", "limit"].includes(k))) throw new ManualError("INVALID_INPUT", "Onbekende handleidinginvoer");
    const trusted = context.agent ? await context.agent(req) : context.general();
    const agentContext = { capabilities: trusted.capabilities, rights: trusted.scope === "user" ? trusted.rights : [], agent: true };
    const authorized = store.document(agentContext);
    readManual(authorized, req.body, true);
    const result = readManual(store.document({ ...agentContext, sourceStatus: await sourceStatus.read(authorized) }), req.body, true);
    return { ...result, contextScope: trusted.scope === "user" ? "user" : "common", ...(trusted.availability ? { availability: trusted.availability } : {}) };
  }));
  app.get("/api/admin/manual", admin, wrap(() => ({ ok: true, ...store.adminState() })));
  app.get("/api/admin/manual/export", admin, wrap(() => ({ ok: true, model: store.adminState().model })));
  app.put("/api/admin/manual/draft", admin, wrap(req => ({ ok: true, ...store.save(req.body.model, req.body) })));
  app.post("/api/admin/manual/import", admin, wrap(req => ({ ok: true, ...store.save(req.body.model?.schemaVersion === undefined ? require("./manual-model").migrate(req.body.model) : req.body.model, req.body, "admin-import") })));
  app.post("/api/admin/manual/preview", admin, wrap(req => ({ ok: true, ...store.preview(req.body.model, context.general()) })));
  app.post("/api/admin/manual/publish", admin, wrap(req => ({ ok: true, ...store.publish(req.body) })));
  app.post("/api/admin/manual/rollback", admin, wrap(req => ({ ok: true, ...store.publish(req.body, req.body.revision) })));
  app.post("/api/admin/manual/disable", admin, wrap(req => ({ ok: true, ...store.disable(req.body) })));
  app.post("/api/admin/manual/reset", admin, wrap(req => ({ ok: true, ...store.reset(req.body.path, req.body) })));
}
module.exports = { registerManualRoutes, readManual };
